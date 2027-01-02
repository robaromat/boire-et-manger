// Recette depuis un lien. Le navigateur n'a pas le droit de lire directement une page d'un autre site : on passe par
// le relais public r.jina.ai, comme « Depuis un article » dans Culture (seule l'adresse de la page lui est transmise).
// La plupart des sites de recettes publient pour Google une fiche « Recipe » (schema.org, en JSON-LD) : si on la
// trouve, on n'envoie à ChatGPT que ses lignes (titre, portions, ingrédients, étapes) ; sinon, le texte de la page.
// Certains sites (stoneline.de) y oublient les quantités : on ajoute alors le passage de la page qui les affiche.

import { extractCaption, isInstagram, postCode } from './instagram';

const RELAY = 'https://r.jina.ai/';
const MAX_TEXT = 15000;

export class LinkError extends Error {}

export function normalizeUrl(raw: string): string | null {
  const t = raw.trim().match(/https?:\/\/\S+/)?.[0] ?? (/^[\w-]+(\.[\w-]+)+\//.test(raw.trim()) ? `https://${raw.trim()}` : null);
  if (!t) return null;
  try {
    return new URL(t).href;
  } catch {
    return null;
  }
}

export interface JsonLdRecipe {
  name: string;
  yield: string | null;
  ingredients: string[];
  steps: string[];
}

type Json = Record<string, unknown>;
const isRecipe = (o: Json) => {
  const t = o['@type'];
  return t === 'Recipe' || (Array.isArray(t) && t.includes('Recipe'));
};

function findRecipe(node: unknown): Json | null {
  if (Array.isArray(node)) {
    for (const n of node) {
      const r = findRecipe(n);
      if (r) return r;
    }
    return null;
  }
  if (!node || typeof node !== 'object') return null;
  const o = node as Json;
  if (isRecipe(o)) return o;
  return findRecipe(o['@graph']) ?? findRecipe(o['mainEntity']);
}

const decode = (s: string) =>
  s
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCharCode(Number(n)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

/** Étapes : texte simple, liste de textes ou de HowToStep, éventuellement regroupés en HowToSection. */
function stepsOf(node: unknown): string[] {
  if (Array.isArray(node)) return node.flatMap(stepsOf);
  if (typeof node === 'string') return [decode(node)].filter(Boolean);
  if (!node || typeof node !== 'object') return [];
  const o = node as Json;
  return o.itemListElement ? stepsOf(o.itemListElement) : stepsOf(o.text ?? o.name);
}

/** La fiche donne-t-elle des quantités ? (« sel, poivre » n'en ont jamais : la moitié des lignes suffit.) */
export const hasQuantities = (r: JsonLdRecipe) => r.ingredients.filter((i) => /[\d½¼¾⅓⅔⅛]/.test(i)).length * 2 >= r.ingredients.length;

/** Passage de la page où sont affichés les ingrédients de la fiche (avec leurs quantités), ou null. */
export function ingredientPassage(html: string, ingredients: string[]): string | null {
  const text = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|svg|template|head)\b[\s\S]*?<\/\1>/gi, '')
    .split(/<\/?(?:div|p|li|ul|ol|tr|table|h\d|br|section|dt|dd|dl)\b[^>]*>/i)
    .map(decode)
    .filter(Boolean)
    .join('\n');
  const low = text.toLowerCase();
  const names = ingredients.map((i) => i.toLowerCase());
  let best = { from: 0, to: 0, found: 0 };
  // Un ingrédient peut être cité ailleurs (présentation, avis) : on garde l'endroit qui en réunit le plus.
  for (let at = low.indexOf(names[0]!); at >= 0; at = low.indexOf(names[0]!, at + 1)) {
    const ends = names.map((n) => [low.indexOf(n, at), n.length] as const).filter(([k]) => k >= 0 && k < at + 6000);
    if (ends.length > best.found) best = { from: at, to: Math.max(...ends.map(([k, n]) => k + n)), found: ends.length };
  }
  return best.found * 2 > names.length ? text.slice(Math.max(0, best.from - 400), best.to + 400) : null;
}

/** Cherche la fiche Recipe dans les blocs <script type="application/ld+json"> d'une page HTML. */
export function extractJsonLdRecipe(html: string): JsonLdRecipe | null {
  const blocks = html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
  for (const m of blocks) {
    let json: unknown;
    try {
      json = JSON.parse(m[1]!.trim());
    } catch {
      continue;
    }
    const r = findRecipe(json);
    if (!r) continue;
    const ingredients = (Array.isArray(r.recipeIngredient) ? r.recipeIngredient : [])
      .map((x) => decode(String(x)))
      .filter(Boolean);
    if (!ingredients.length) continue;
    const y = r.recipeYield;
    const yieldText = Array.isArray(y) ? y.map(String).join(' / ') : y != null ? String(y) : null;
    return { name: decode(String(r.name ?? '')), yield: yieldText, ingredients, steps: stepsOf(r.recipeInstructions) };
  }
  return null;
}

export const jsonLdToText = (r: JsonLdRecipe) =>
  [`Titre : ${r.name}`, r.yield ? `Portions : ${r.yield}` : '', 'Ingrédients :', ...r.ingredients.map((i) => `- ${i}`), r.steps.length ? 'Étapes :' : '', ...r.steps.map((s) => `- ${s}`)]
    .filter(Boolean)
    .join('\n');

async function relay(url: string, html: boolean): Promise<Response> {
  return fetch(RELAY + url, html ? { headers: { 'X-Return-Format': 'html' } } : undefined);
}

/** Légende d'une publication Instagram : version intégrée d'abord, page normale ensuite. */
async function fetchInstagram(url: string): Promise<PageText> {
  let code = postCode(url);
  let busy = false;
  const read = async (target: string) => {
    try {
      const res = await relay(target, true);
      if (res.status === 429) busy = true;
      if (!res.ok) return null;
      const html = await res.text();
      code ??= postCode(html); // lien « /share/… » : la vraie adresse est dans la page
      return extractCaption(html);
    } catch {
      return null;
    }
  };
  const embed = () => (code ? read(`https://www.instagram.com/p/${code}/embed/captioned/`) : null);
  const known = !!code;
  const c = (await embed()) ?? (await read(url)) ?? (known ? null : await embed());
  if (c)
    return {
      text: c.text.slice(0, MAX_TEXT),
      structured: false,
      url: code ? `https://www.instagram.com/p/${code}/` : url,
      label: c.account ? `Instagram, @${c.account}` : 'Instagram',
    };
  if (busy) throw new LinkError('Trop de pages lues d’un coup : réessaie dans une minute.');
  throw new LinkError('Instagram n’a pas laissé lire cette légende. Déplie-la, fais une ou plusieurs captures d’écran, puis « Choisir dans la galerie ».');
}

export interface PageText {
  text: string;
  structured: boolean;
  /** Adresse et nom à garder sur la fiche, s'ils diffèrent du lien collé. */
  url?: string;
  label?: string;
}

/** Texte à faire lire pour une adresse de recette : la fiche Recipe si la page en a une, sinon son texte. */
export async function fetchRecipeText(url: string): Promise<PageText> {
  if (isInstagram(url)) return fetchInstagram(url);
  try {
    const res = await relay(url, true);
    if (res.ok) {
      const html = await res.text();
      const r = extractJsonLdRecipe(html);
      if (r && hasQuantities(r)) return { text: jsonLdToText(r).slice(0, MAX_TEXT), structured: true };
      const passage = r && ingredientPassage(html, r.ingredients);
      if (r && passage)
        return {
          text: `${jsonLdToText(r)}\n\nCette fiche oublie des quantités. Voici le passage de la page qui les affiche (même recette, n'additionne pas) :\n${passage}`.slice(0, MAX_TEXT),
          structured: true,
        };
    }
  } catch {
    /* on retente en texte simple ci-dessous */
  }
  let res: Response;
  try {
    res = await relay(url, false);
  } catch {
    throw new LinkError('Le service de lecture des pages ne répond pas. Fais plutôt une capture d’écran de la recette.');
  }
  if (res.status === 429) throw new LinkError('Trop de pages lues d’un coup : réessaie dans une minute.');
  if (!res.ok) throw new LinkError(`Page illisible (${res.status}). Fais plutôt une capture d’écran de la recette.`);
  const raw = await res.text();
  const body = raw.split(/^Markdown Content:\s*$/m)[1] ?? raw;
  if (body.trim().length < 80)
    throw new LinkError('Page vide ou réservée aux comptes connectés (TikTok, Facebook…). Fais plutôt une capture d’écran.');
  return { text: body.slice(0, MAX_TEXT), structured: false };
}

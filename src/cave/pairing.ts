import { normalizeName } from '../model/qty';
import { askJson } from '../recipe/read';
import { onlyPlace, pairingId, vintageLabel, windowLabel, windowState, wineName } from './ops';
import {
  COLORS, COLOR_LABELS, DRINK_LABELS, TONES, isWine,
  type CaveFile, type PairingBottle, type PairingResult, type SavedPairing, type Tone, type Wine, type WineColor,
} from './types';

// « Que boire avec… ? » : un plat (ou une recette du carnet) → les bouteilles de la cave qui vont le mieux avec, et
// l'accord idéal hors cave (type de vin et appellations, ou une autre boisson). ChatGPT définit d'abord l'accord idéal,
// puis juge la cave : dans l'autre sens, il forcerait une bouteille de la cave même quand rien ne va.
// L'app ne garde que les vrais accords et les classe : à accord égal, d'abord ce qui est à boire bientôt.

export interface PairingDish {
  title: string;
  /** Ingrédients de la recette, quand le plat vient du carnet. */
  detail?: string;
}

export type { PairingBottle, PairingIdeal, PairingResult, SavedPairing } from './types';
export const isColor = (t: Tone): t is WineColor => (COLORS as readonly string[]).includes(t);
export const toneLabel = (t: Tone) => (isColor(t) ? COLOR_LABELS[t] : DRINK_LABELS[t]);

const PROMPT = (year: number) => `Tu es sommelier. On te donne un plat (parfois avec ses ingrédients) et la liste numérotée des vins
d'une cave personnelle. Nous sommes en ${year}. Réponds en français, dans cet ordre :
- is_food : false si le texte ne désigne pas quelque chose qui se mange ; les listes sont alors vides.
- summary : ce que le plat demande à la boisson, en une phrase courte (gras, acidité, épices, sucre, sauce, cuisson).
- ideal : l'accord idéal, SANS tenir compte de la cave ; 1 à 3 propositions, la meilleure d'abord.
  - kind : rouge, blanc, rose, bulles (tout effervescent), doux (liquoreux, moelleux, vin muté), biere, cidre, spiritueux,
    jus, ou autre (saké, thé, sans alcool…). Propose une autre boisson que le vin quand elle va mieux ou aussi bien.
  - names : pour un vin, 1 à 3 appellations précises (« Chablis », « Crozes-Hermitage »), sans domaine ni millésime ;
    pour une autre boisson, 1 à 3 styles (« Bière blanche », « Cidre brut »).
  - why : la raison, en une phrase courte.
- cellar : les vins de la cave qui vont avec le plat, 0 à 6, le meilleur accord d'abord.
  - n : le numéro du vin dans la liste ; name : son nom, recopié exactement depuis la liste avec le millésime.
  - fit : « excellent » si c'est l'accord idéal ou tout proche, « bon » si l'accord est vraiment réussi,
    « moyen » si le vin passe sans plus. Sois exigeant : mieux vaut une liste vide qu'un accord forcé.
  - why : pourquoi ce vin va avec ce plat, en une phrase courte.
  Tiens compte du cépage, du style et de l'âge du vin ; un vin encore trop jeune est moins bon à table.`;

const SCHEMA = {
  name: 'accord',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['is_food', 'summary', 'ideal', 'cellar'],
    properties: {
      is_food: { type: 'boolean' },
      summary: { type: 'string' },
      ideal: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['kind', 'names', 'why'],
          properties: {
            kind: { type: 'string', enum: TONES },
            names: { type: 'array', items: { type: 'string' } },
            why: { type: 'string' },
          },
        },
      },
      cellar: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['n', 'name', 'fit', 'why'],
          properties: {
            n: { type: 'integer' },
            name: { type: 'string' },
            fit: { type: 'string', enum: ['excellent', 'bon', 'moyen'] },
            why: { type: 'string' },
          },
        },
      },
    },
  },
} as const;

export interface PairingRaw {
  is_food: boolean;
  summary: string;
  ideal: { kind: string; names: string[]; why: string }[];
  cellar: { n: number; name: string; fit: string; why: string }[];
}

/** Vins proposables : en stock, et rangés dans la cave choisie (vide = toutes ; les bouteilles de côté comptent alors). */
export const pairable = (wines: Wine[], place: string): Wine[] =>
  onlyPlace(wines.filter((w) => isWine(w) && (w.stock.some((s) => s.n > 0) || !!w.aside?.length)), place);

const listName = (w: Wine) => `${wineName(w)} ${vintageLabel(w)}`;

function wineLine(w: Wine, k: number, year: number): string {
  const win = windowState(w, year) === 'unknown' ? '' : `à boire ${windowLabel(w, year)}`;
  return [`${k + 1}. ${listName(w)}`, COLOR_LABELS[w.color], w.appellation, w.region, w.grapes, w.style, win].filter(Boolean).join(' | ');
}

export function buildPairingRequest(model: string, dish: PairingDish, wines: Wine[], year: number, withReasoning = true) {
  const user = [
    `Plat : ${dish.title}`,
    dish.detail && `Ingrédients : ${dish.detail}`,
    '',
    wines.length ? `Vins de la cave :\n${wines.map((w, k) => wineLine(w, k, year)).join('\n')}` : 'La cave est vide.',
  ]
    .filter((x) => x !== undefined)
    .join('\n');
  return {
    model,
    // Un peu de réflexion : il faut comparer toute la cave à l'accord idéal.
    ...(withReasoning && model.startsWith('gpt-5') ? { reasoning_effort: 'low' } : {}),
    max_completion_tokens: 6000,
    response_format: { type: 'json_schema', json_schema: SCHEMA },
    messages: [
      { role: 'system', content: PROMPT(year) },
      { role: 'user', content: user },
    ],
  };
}

/** Le nom renvoyé est-il bien celui du vin n° n ? Sinon ChatGPT s'est trompé de ligne : on écarte la proposition. */
function sameWine(w: Wine, name: string): boolean {
  const got = new Set(normalizeName(name).split(' '));
  const words = normalizeName(wineName(w)).split(' ').filter(Boolean);
  if (!words.length || !words.every((x) => got.has(x))) return false;
  const years = (name.match(/\b(?:19|20)\d{2}\b/g) ?? []).map(Number);
  return !years.length || w.vintage == null || years.includes(w.vintage);
}

/** Ordre de service à accord égal : prêts (fin de fenêtre la plus proche d'abord), fenêtre inconnue, trop jeunes. */
function urgency(w: Wine, year: number): number {
  const st = windowState(w, year);
  if (st === 'young') return 100000 + (w.from ?? 0);
  if (st === 'unknown') return 50000;
  return w.to ?? 40000;
}

/** Vérifie et classe la réponse. `null` si le texte n'était pas un plat. */
export function normalizePairing(r: Partial<PairingRaw>, wines: Wine[], year: number, max = 3): PairingResult | null {
  if (r.is_food === false) return null;
  const s = (x: unknown) => String(x ?? '').trim();
  const ideal = (r.ideal ?? [])
    .filter((i) => (TONES as readonly string[]).includes(i.kind))
    .map((i) => ({ tone: i.kind as Tone, names: [...new Set((i.names ?? []).map(s).filter(Boolean))].slice(0, 3), why: s(i.why) }))
    .slice(0, 3);
  const seen = new Set<string>();
  const found: { w: Wine; b: PairingBottle }[] = [];
  for (const c of r.cellar ?? []) {
    const w = wines[c.n - 1];
    if (!w || seen.has(w.id) || (c.fit !== 'excellent' && c.fit !== 'bon') || !sameWine(w, s(c.name))) continue;
    seen.add(w.id);
    found.push({ w, b: { id: w.id, fit: c.fit, why: s(c.why) } });
  }
  const rank = (b: PairingBottle) => (b.fit === 'excellent' ? 0 : 1);
  found.sort((a, b) => rank(a.b) - rank(b.b) || urgency(a.w, year) - urgency(b.w, year));
  return { summary: s(r.summary), ideal, bottles: found.slice(0, max).map((x) => x.b) };
}

export async function askPairing(
  key: string,
  dish: PairingDish,
  wines: Wine[],
  opts: { fetch?: typeof fetch; signal?: AbortSignal; year?: number } = {},
): Promise<PairingResult | null> {
  const year = opts.year ?? new Date().getFullYear();
  const r = await askJson<PairingRaw>(key, (model, wr) => buildPairingRequest(model, dish, wines, year, wr), opts);
  return normalizePairing(r, wines, year);
}

// ---------- Accords enregistrés ----------

/** Accord déjà trouvé pour ce plat (ou cette recette) dans cette cave. */
export const findPairing = (d: CaveFile, q: { dish: string; recipeId?: string; place: string }): SavedPairing | undefined => {
  const id = pairingId(q);
  return d.pairings?.find((p) => p.id === id);
};

/** Enregistre un accord ; une nouvelle recherche du même plat dans la même cave remplace la précédente. */
export function savePairing(d: CaveFile, q: { dish: string; recipeId?: string; place: string }, res: PairingResult, at = new Date().toISOString()): CaveFile {
  const p: SavedPairing = { id: pairingId(q), dish: q.dish, ...(q.recipeId ? { recipeId: q.recipeId } : {}), place: q.place, at, ...res };
  return { ...d, pairings: [p, ...(d.pairings ?? []).filter((x) => x.id !== p.id)] };
}

export const removePairing = (d: CaveFile, id: string): CaveFile => ({ ...d, pairings: (d.pairings ?? []).filter((p) => p.id !== id) });

/** Vins entrés en cave depuis la recherche : l'accord enregistré ne les a pas regardés. */
export const newSince = (d: CaveFile, p: SavedPairing): number =>
  pairable(d.wines, p.place).filter((w) => w.createdAt > p.at || w.purchases?.some((x) => x.date > p.at.slice(0, 10))).length;

// ---------- Cave retenue ----------

const PLACE_KEY = 'bm.pairing.place';
/** Dernière cave choisie sur cet appareil ; vide = toutes. */
export function lastPlace(): string {
  try {
    return localStorage.getItem(PLACE_KEY) ?? '';
  } catch {
    return '';
  }
}
export function rememberPlace(place: string): void {
  try {
    localStorage.setItem(PLACE_KEY, place);
  } catch {
    /* stockage indisponible : « Toutes » la prochaine fois */
  }
}

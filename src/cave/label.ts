import { RecipeError, askJson, askWebJson } from '../recipe/read';
import { emptyWineDraft, type WineDraft } from './ops';
import { COLORS, DRINKS, type DrinkKind, type Estimable, type WineColor, type WineLabel } from './types';

// Lecture d'une étiquette de vin par ChatGPT (photo), ou fiche complétée d'après le nom du vin (texte).
// Ce qui est lu sur l'étiquette est repris tel quel ; ce qui est déduit (région, cépages, style, fenêtre de dégustation,
// accords) est marqué « estimation » sur la fiche.

export interface LabelRead {
  is_wine: boolean; // en fait : « est une boisson » (nom gardé pour les réponses déjà en cache)
  drink: DrinkKind;
  domaine: string;
  cuvee: string;
  vintage: number | null;
  color: WineColor;
  appellation: string;
  region: string;
  country: string;
  grapes: string;
  style: string;
  drink_from: number | null;
  drink_to: number | null;
  pairings: string[];
  recipes: number[];
  organic: boolean;
  biodynamic: boolean;
  no_added_sulfites: boolean;
  /** Recherche par le nom : d'où vient la fiche (absent pour une photo). */
  origin?: LabelOrigin;
}

/** web : boisson retrouvée sur le web (`url` : page consultée) ; inconnue : pas retrouvée ; memoire : le web n'a pas répondu. */
export type LabelOrigin = { kind: 'web'; url?: string } | { kind: 'inconnue' } | { kind: 'memoire' };

export type LabelInput = { image: string } | { text: string };

const PROMPT = (year: number) => `Tu aides à tenir une cave et un carnet de dégustation personnels, en français. On te donne la photo
d'une étiquette de boisson — le plus souvent du vin, mais aussi bière, cidre, spiritueux, jus… — (ou la capture d'une carte,
d'une facture), ou bien le nom d'une boisson à compléter.
Renvoie :
- is_wine : false si l'image ne montre aucune boisson (malgré son nom, true pour toute boisson, pas seulement le vin).
- drink : vin (y compris champagne, porto et vins mutés), biere, cidre (cidre, poiré), spiritueux (whisky, rhum, cognac,
  armagnac, gin, liqueur…), jus (jus de fruits, nectar), autre (saké, kombucha, soda, cocktail…).
- domaine : le producteur (domaine, château, maison, brasserie, cidrerie, distillerie), tel qu'écrit sur l'étiquette.
- cuvee : le nom de la cuvée s'il y en a un, sinon chaîne vide. Ne répète pas l'appellation ni le domaine.
- vintage : le millésime (année) ; null s'il n'y en a pas (non millésimé).
- color : pour un vin, une valeur parmi rouge, blanc, rose, bulles (tout effervescent), doux (liquoreux, moelleux, vin muté) ;
  pour une autre boisson, blanc (ignoré).
- appellation : pour un vin, l'appellation (AOC, DOC…), sinon la dénomination ; pour une autre boisson, son type ou style
  (« IPA », « Bière blanche », « Cidre brut », « Single malt », « Rhum agricole »…).
- region : la région (viticole pour un vin : Loire, Bourgogne, Rhône, Piémont… ; sinon la région d'origine si connue).
- country : le pays, en français.
- grapes : pour un vin, les cépages, du principal au secondaire, séparés par des virgules (ce que tu sais du vin si l'étiquette
  ne le dit pas) ; pour une autre boisson, les ingrédients ou matières premières marquants (« Malt d'orge, houblon Citra »,
  « Pommes à cidre », « Orge maltée »), ou vide.
- style : 3 à 6 mots qui décrivent la boisson (« fruit rouge, frais, tanins souples », « amère, agrumes, 6,5 % »).
- drink_from, drink_to : pour un vin, l'année de début et de fin de la fenêtre où il sera bon à boire, pour ce millésime
  (nous sommes en ${year}) ; null si tu ne peux pas estimer, et toujours null pour une autre boisson.
- pairings : 2 à 4 plats qui vont bien avec cette boisson, courts (« Volaille rôtie », « Comté affiné ») ; liste vide si ça n'a pas de sens.
- recipes : les numéros (dans la liste donnée) des recettes du carnet qui s'accorderaient bien avec cette boisson, 0 à 3, les meilleures d'abord ;
  liste vide si aucune ne va vraiment.
- organic : true si l'étiquette porte un logo ou une mention bio (feuille européenne, AB, « vin biologique », « agriculture
  biologique »), ou si le domaine est notoirement certifié bio ; sinon false.
- biodynamic : true si l'étiquette porte Demeter, Biodyvin ou la mention biodynamie, ou si le domaine est notoirement
  certifié en biodynamie ; sinon false.
- no_added_sulfites : true seulement si l'étiquette dit « sans sulfites ajoutés » (ou « sans soufre ajouté », « zéro
  sulfite ajouté ») ou si cette cuvée est notoirement sans sulfites ajoutés ; sinon false.
N'invente pas un domaine ou une cuvée illisibles sur une photo : laisse vide.`;

/** Nom tapé à la main (« Chercher par le nom ») : ce n'est pas une photo, les règles changent. */
const TEXT_RULES = `
C'est un NOM TAPÉ À LA MAIN, pas une photo : c'est toujours une boisson, donc is_wine = true.
Le nom peut être approximatif, en minuscules, abrégé, mal orthographié, ou contenir des sigles de style :
NEIPA, IPA, DDH (double dry hopped), stout, sour, triple… désignent une bière ; « cidre », « poiré » un cidre ;
whisky, rhum, gin… un spiritueux. Sépare le producteur et le nom du produit (« popihn neipa ddh » → domaine « Popihn »,
cuvee « NEIPA DDH », appellation « NEIPA », drink biere). Remplis tout ce que tu sais ou peux raisonnablement déduire du
style ; si tu ne connais pas le producteur, garde les mots tapés (avec majuscules) plutôt que de laisser vide.`;

/** Recherche sur le web : les règles qui comptent quand on a de vraies pages sous les yeux. */
const WEB_RULES = `
CHERCHE D'ABORD SUR LE WEB, avant de remplir quoi que ce soit : le texte tapé peut n'être QUE le nom de la cuvée (souvent un jeu
de mots ou une phrase entière), que le producteur, ou les deux. Ne coupe jamais une phrase en deux pour fabriquer un domaine :
« tu vin plus aux soirées » est une cuvée, le domaine est à trouver.
Cherche le texte tel quel avec « vin » (ou « bière », « cidre »… selon le cas) ; si rien ne correspond, essaie une
orthographe voisine. Ne cherche que la boisson, jamais les recettes du carnet.
Remplis la fiche d'après les pages trouvées (site du producteur de préférence, sinon caviste) : domaine, cuvee avec son
orthographe exacte, appellation (« Vin de France » compris), region, country, cépages, couleur, bio, sulfites.
Si plusieurs boissons portent ce nom, prends celle qui correspond le mieux au texte tapé.
- vintage : seulement l'année tapée ; null si aucune, même si les pages en citent une.
- found : true si une page montre bien cette boisson ; false si aucune ne correspond vraiment.
- source : l'adresse complète de la page qui l'identifie le mieux, ou chaîne vide.
Si found = false, n'invente ni producteur, ni appellation, ni cépages : laisse vide ce que tu ne sais pas.`;

const SCHEMA = {
  name: 'vin',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['is_wine', 'drink', 'domaine', 'cuvee', 'vintage', 'color', 'appellation', 'region', 'country', 'grapes', 'style', 'drink_from', 'drink_to', 'pairings', 'recipes', 'organic', 'biodynamic', 'no_added_sulfites'],
    properties: {
      is_wine: { type: 'boolean' },
      drink: { type: 'string', enum: [...DRINKS] },
      domaine: { type: 'string' },
      cuvee: { type: 'string' },
      vintage: { type: ['integer', 'null'] },
      color: { type: 'string', enum: [...COLORS] },
      appellation: { type: 'string' },
      region: { type: 'string' },
      country: { type: 'string' },
      grapes: { type: 'string' },
      style: { type: 'string' },
      drink_from: { type: ['integer', 'null'] },
      drink_to: { type: ['integer', 'null'] },
      pairings: { type: 'array', items: { type: 'string' } },
      recipes: { type: 'array', items: { type: 'integer' } },
      organic: { type: 'boolean' },
      biodynamic: { type: 'boolean' },
      no_added_sulfites: { type: 'boolean' },
    },
  },
} as const;

const WEB_SCHEMA = {
  ...SCHEMA,
  schema: {
    ...SCHEMA.schema,
    required: ['found', 'source', ...SCHEMA.schema.required],
    properties: { found: { type: 'boolean' }, source: { type: 'string' }, ...SCHEMA.schema.properties },
  },
};

export interface RecipeRef {
  id: string;
  title: string;
  category: string;
}

const recipeIntro = (recipes: RecipeRef[]) =>
  `Recettes du carnet :\n${recipes.length ? recipes.map((r, i) => `${i}. ${r.title} (${r.category})`).join('\n') : '(carnet vide)'}\n\n`;

export function buildLabelRequest(model: string, input: LabelInput, recipes: RecipeRef[], year: number, withReasoning = true) {
  const intro = recipeIntro(recipes);
  const user =
    'image' in input
      ? [
          { type: 'text', text: `${intro}Voici l'étiquette.` },
          { type: 'image_url', image_url: { url: input.image, detail: 'high' } },
        ]
      : `${intro}Boisson à compléter (vin, bière, cidre, spiritueux… ; le nom peut être abrégé, mal orthographié ou contenir des sigles comme NEIPA, DDH, IPA) : ${input.text}`;
  return {
    model,
    ...(withReasoning && model.startsWith('gpt-5') ? { reasoning_effort: 'text' in input ? 'low' : 'minimal' } : {}),
    max_completion_tokens: 3000,
    response_format: { type: 'json_schema', json_schema: SCHEMA },
    messages: [
      { role: 'system', content: PROMPT(year) + ('text' in input ? TEXT_RULES : '') },
      { role: 'user', content: user },
    ],
  };
}

/** Une adresse citée par ChatGPT n'est gardée que s'il l'a vraiment consultée. */
function visited(url: string, sources: string[]): string | undefined {
  const bare = (u: string) => u.trim().replace(/^https?:\/\/(www\.)?/i, '').replace(/[?#].*$/, '').replace(/\/+$/, '').toLowerCase();
  if (!/^https?:\/\//i.test(url.trim())) return undefined;
  return sources.some((s) => bare(s) === bare(url)) ? url.trim() : undefined;
}

/** « Chercher par le nom » : recherche sur le web ; si elle est impossible, ChatGPT répond de mémoire. */
async function readName(key: string, typed: string, recipes: RecipeRef[], year: number, opts: { fetch?: typeof fetch; signal?: AbortSignal }): Promise<LabelRead> {
  let r: LabelRead;
  try {
    const { value, sources } = await askWebJson<LabelRead & { found: boolean; source: string }>(
      key,
      { system: PROMPT(year) + TEXT_RULES + WEB_RULES, user: `${recipeIntro(recipes)}Boisson à chercher : ${typed}`, format: WEB_SCHEMA },
      opts,
    );
    const { found, source, ...rest } = value;
    // Pas retrouvée : le nom reste entier, tel que tapé, plutôt qu'un domaine et une cuvée fabriqués avec ses mots.
    if (!found) r = { ...rest, domaine: typed, cuvee: '', origin: { kind: 'inconnue' } };
    else {
      const url = visited(source ?? '', sources);
      r = { ...rest, origin: { kind: 'web', ...(url ? { url } : {}) } };
    }
  } catch (e) {
    // Clé refusée, crédit épuisé, annulé : inutile d'insister.
    if (!(e instanceof RecipeError) || !['server', 'empty', 'network'].includes(e.kind)) throw e;
    r = { ...(await askJson<LabelRead>(key, (model, wr) => buildLabelRequest(model, { text: typed }, recipes, year, wr), opts)), origin: { kind: 'memoire' } };
  }
  // Un nom tapé est toujours une boisson : au pire la fiche reprend le nom.
  if (!r.domaine?.trim() && !r.cuvee?.trim()) r.domaine = typed;
  // Le millésime est celui de la bouteille : jamais celui d'une page de caviste.
  if (r.vintage != null && !typed.includes(String(r.vintage))) r.vintage = null;
  return { ...r, is_wine: true };
}

export async function readLabel(
  key: string,
  input: LabelInput,
  recipes: RecipeRef[],
  opts: { fetch?: typeof fetch; signal?: AbortSignal; year?: number } = {},
): Promise<LabelRead> {
  const year = opts.year ?? new Date().getFullYear();
  if ('text' in input) return readName(key, input.text.trim(), recipes.slice(0, 200), year, opts);
  const r = await askJson<LabelRead>(key, (model, wr) => buildLabelRequest(model, input, recipes.slice(0, 200), year, wr), opts);
  if (!r.is_wine) throw new RecipeError('empty', 'Pas d’étiquette de boisson reconnue. Essaie une photo plus nette, bien cadrée sur l’étiquette.');
  return r;
}

const clean = (s: string | null | undefined) => (s ?? '').trim();
const year = (n: number | null | undefined) => (typeof n === 'number' && n > 1800 && n < 2200 ? Math.round(n) : null);

/**
 * Fiche à vérifier d'après la lecture. Avec `base` (vin déjà en fiche, « Compléter avec ChatGPT »), seuls les champs
 * vides sont remplis.
 */
export function draftFromLabel(r: LabelRead, recipes: RecipeRef[], base?: WineDraft): WineDraft {
  const d = base ? { ...base } : emptyWineDraft();
  const est = new Set<Estimable>(d.estimated);
  const take = (k: 'domaine' | 'cuvee' | 'appellation' | 'country', v: string) => {
    if (!d[k].trim() && v) d[k] = v;
  };
  take('domaine', clean(r.domaine));
  take('cuvee', clean(r.cuvee));
  take('appellation', clean(r.appellation));
  take('country', clean(r.country));
  if (!base) {
    d.vintage = year(r.vintage);
    d.color = (COLORS as readonly string[]).includes(r.color) ? r.color : 'rouge';
    if (r.drink && r.drink !== 'vin' && (DRINKS as readonly string[]).includes(r.drink)) d.drink = r.drink;
  }
  const wine = (d.drink ?? 'vin') === 'vin';
  if (!d.region.trim() && clean(r.region)) {
    d.region = clean(r.region);
    est.add('region');
  }
  if (!d.grapes.trim() && clean(r.grapes)) {
    d.grapes = clean(r.grapes);
    est.add('grapes');
  }
  if (!d.style.trim() && clean(r.style)) {
    d.style = clean(r.style);
    est.add('style');
  }
  if (wine && d.from == null && d.to == null && (year(r.drink_from) || year(r.drink_to))) {
    d.from = year(r.drink_from);
    d.to = year(r.drink_to);
    if (d.from && d.to && d.from > d.to) [d.from, d.to] = [d.to, d.from];
    est.add('window');
  }
  if (!d.pairings.length && !d.pairRecipes.length) {
    d.pairings = (r.pairings ?? []).map(clean).filter(Boolean).slice(0, 4);
    d.pairRecipes = [...new Set((r.recipes ?? []).map((i) => recipes[i]?.id).filter((x): x is string => !!x))].slice(0, 3);
    if (d.pairings.length || d.pairRecipes.length) est.add('pairings');
  }
  // Classification : seulement si la fiche n'en a pas encore ; à vérifier sur l'écran de revue.
  if (!d.labels?.length) {
    const labels: WineLabel[] = [];
    if (r.organic || r.biodynamic) labels.push('bio');
    if (r.biodynamic) labels.push('biodynamie');
    if (r.no_added_sulfites) labels.push('sans-sulfites');
    d.labels = labels;
    if (labels.length) est.add('labels');
  }
  d.estimated = [...est];
  return d;
}

import type { PhotoId } from '../recettes/types';
import { migrateRating } from './rating';

// Modèle de cave.json (dépôt privé boire-et-manger-data), issu du grill du 18-19/11/2026
// et de la maquette Cave validée le 20/11/2026 (maquettes/maquette-bm-cave.html).
// Aucune valeur de cave n'est calculée ni affichée : seul le prix d'achat d'une bouteille est gardé.

export const COLORS = ['rouge', 'blanc', 'rose', 'bulles', 'doux'] as const;
export type WineColor = (typeof COLORS)[number];
export const COLOR_LABELS: Record<WineColor, string> = { rouge: 'Rouge', blanc: 'Blanc', rose: 'Rosé', bulles: 'Effervescent', doux: 'Liquoreux' };

/** Type de boisson. « Ma cave » ne range que du vin ; les autres boissons vont dans « Dégustés » et « Envies ». */
export const DRINKS = ['vin', 'biere', 'cidre', 'spiritueux', 'jus', 'autre'] as const;
export type DrinkKind = (typeof DRINKS)[number];
export const DRINK_LABELS: Record<DrinkKind, string> = { vin: 'Vin', biere: 'Bière', cidre: 'Cidre', spiritueux: 'Spiritueux', jus: 'Jus', autre: 'Autre' };
/** Teinte d'affichage (pastille, bouteille dessinée) : la couleur pour un vin, le type pour les autres boissons. */
export type Tone = WineColor | Exclude<DrinkKind, 'vin'>;
export const drinkOf = (w: { drink?: DrinkKind }): DrinkKind => w.drink ?? 'vin';
export const isWine = (w: { drink?: DrinkKind }) => drinkOf(w) === 'vin';
export const toneOf = (w: { color: WineColor | null; drink?: DrinkKind }): Tone => (isWine(w) ? (w.color ?? 'rouge') : (w.drink as Tone));
const asDrink = (x: unknown): DrinkKind | undefined => ((DRINKS as readonly string[]).includes(x as string) && x !== 'vin' ? (x as DrinkKind) : undefined);

/**
 * Pourquoi une bouteille quitte la cave (ou, pour « exterieur », une bouteille bue ailleurs qui n'était pas à toi).
 * Les trois premières sont des dégustations : elles ont une note et apparaissent dans « Dégustés ».
 */
export const REASONS = ['bue', 'ailleurs', 'exterieur', 'offerte', 'cuisine', 'defaut', 'cassee', 'disparue', 'vendue'] as const;
export type Reason = (typeof REASONS)[number];
export const TASTING_REASONS: readonly Reason[] = ['bue', 'ailleurs', 'exterieur'];
export const isTasting = (r: Reason) => TASTING_REASONS.includes(r);

/** Libellé dans l'historique d'un vin. */
export const REASON_LABELS: Record<Reason, string> = {
  bue: 'Bue',
  ailleurs: 'Bue ailleurs',
  exterieur: 'Dégustée ailleurs',
  offerte: 'Offerte',
  cuisine: 'Pour la cuisine',
  defaut: 'Défaut',
  cassee: 'Cassée',
  disparue: 'Disparue',
  vendue: 'Vendue ou échangée',
};

/** Bouteilles rangées à un endroit : un lieu (« Cave », « Armoire cuisine ») et une clayette (« B2 », vide = pas rangée). */
export interface Slot {
  place: string;
  shelf: string;
  n: number;
}

export interface Exit {
  id: string; // « x_… »
  date: string; // AAAA-MM-JJ
  reason: Reason;
  rating: number | null; // sur 10 (demi-points possibles), dégustations seulement
  comment: string;
  dish: string; // plat, en texte
  recipe?: string; // ou recette du carnet (id « r_… »)
  where: string; // « Chez les Martin », « Restaurant … »
  detail: string; // « à Paul », « bouchonnée, rapportée au caviste »
  photo?: PhotoId;
  /** D'où sortait la bouteille (pour Annuler, et pour l'historique). */
  from?: { place: string; shelf: string };
  /** Note d'origine sur 100 (import CellarTracker). */
  score?: number;
  ctId?: string; // identifiant CellarTracker, pour ne rien importer deux fois
  /** Lieu des Souvenirs où le vin a été bu (« l_… »). */
  place?: string;
  auteur: string;
}

/** Bouteille mise de côté pour être bue bientôt (frigo, dîner) : sortie de sa clayette, toujours à toi. */
export interface Aside {
  id: string; // « a_… »
  date: string; // AAAA-MM-JJ, jour où elle a été mise de côté
  /** Sa clayette d'origine, pour « Remettre en cave ». */
  from: { place: string; shelf: string };
}

/** Bouteilles entrées en cave (achat, cadeau reçu) : sert à retracer l'évolution de la cave dans les Rapports. */
export interface Purchase {
  id: string; // « p_… » ou « p:<iPurchase> » (import CellarTracker)
  date: string; // AAAA-MM-JJ
  n: number;
  price: number | null; // prix d'une bouteille ; null = offerte ou inconnu
  note: string; // « Vinissimus », « Offert par Clémence »
  ctId?: string;
}

/** Champs remplis par ChatGPT, affichés « estimation » tant que tu ne les as pas corrigés. */
export const ESTIMABLE = ['window', 'grapes', 'style', 'pairings', 'region', 'labels'] as const;
export type Estimable = (typeof ESTIMABLE)[number];

/** Classification du vin : lue sur l'étiquette (logos, mentions) ou cochée à la main. */
export const WINE_LABELS = ['bio', 'biodynamie', 'sans-sulfites'] as const;
export type WineLabel = (typeof WINE_LABELS)[number];
export const WINE_LABEL_NAMES: Record<WineLabel, string> = { bio: 'Bio', biodynamie: 'Biodynamie', 'sans-sulfites': 'Sans sulfites ajoutés' };

/** Une cave (lieu) et ses clayettes, réglées dans les Réglages. « Aucune » clayette (vide) est toujours possible. */
export interface PlaceDef {
  name: string;
  shelves: string[];
}
export const DEFAULT_PLACES: PlaceDef[] = [
  { name: 'Sens', shelves: ['0', '1', '2', '3', '4', '5'] },
  { name: 'Bozel', shelves: [] },
  { name: 'En attente', shelves: [] },
];

/** Conseils de service donnés par ChatGPT (« Donne-moi des infos »), gardés dans la fiche. */
export interface WineService {
  decant: 'oui' | 'non' | 'facultatif';
  decantDetail: string;
  temperature: string;
  temperatureTip: string;
  glass: string;
  timing: string;
  about: string;
  tips: string[];
  at: string; // date de la demande
}

export interface Wine {
  id: string; // « w_… »
  domaine: string;
  cuvee: string;
  vintage: number | null; // null = non millésimé
  /** Absent = vin. */
  drink?: DrinkKind;
  color: WineColor; // vins seulement (ignorée pour les autres boissons)
  appellation: string;
  region: string;
  country: string;
  size: string; // vide = 75 cl ; « Magnum »…
  grapes: string;
  style: string;
  /** Fenêtre de dégustation, en années. */
  from: number | null;
  to: number | null;
  pairings: string[]; // plats, en texte
  pairRecipes: string[]; // recettes du carnet (ids)
  estimated: Estimable[];
  price: number | null; // prix d'achat d'une bouteille, en euros
  bought: string; // « Caviste du quartier, déc. 2022 »
  notes: string;
  label?: PhotoId; // photo de l'étiquette
  stock: Slot[];
  /** Bouteilles « à déguster », hors des clayettes ; absent = aucune. */
  aside?: Aside[];
  history: Exit[]; // le plus récent en premier
  /** Entrées en cave, la plus récente en premier ; absent sur les vins créés avant la v1.9. */
  purchases?: Purchase[];
  ctId?: string; // iWine CellarTracker
  service?: WineService;
  labels: WineLabel[];
  createdAt: string;
  updatedAt: string;
}

export interface Wish {
  id: string; // « e_… »
  domaine: string;
  cuvee: string;
  drink?: DrinkKind; // absent = vin
  color: WineColor | null;
  appellation: string;
  why: string;
  wineId?: string; // vin déjà en fiche (« Racheter »)
  ctId?: string; // CellarTracker, pour ne pas importer deux fois
  createdAt: string;
}

/** Toutes les teintes possibles d'un accord : couleurs de vin, puis autres boissons. */
export const TONES: readonly Tone[] = [...COLORS, ...DRINKS.filter((d): d is Exclude<DrinkKind, 'vin'> => d !== 'vin')];

export interface PairingIdeal {
  tone: Tone;
  /** Appellations pour un vin, styles pour une autre boisson. */
  names: string[];
  why: string;
}
export interface PairingBottle {
  id: string; // vin de la cave
  fit: 'excellent' | 'bon';
  why: string;
}
/** Réponse de « Que boire avec… ? ». */
export interface PairingResult {
  /** Ce que le plat demande, en une phrase. */
  summary: string;
  ideal: PairingIdeal[];
  bottles: PairingBottle[];
}
/** Accord gardé, pour le retrouver sans redemander à ChatGPT. */
export interface SavedPairing extends PairingResult {
  /** Plat (ou recette) + cave : le même sur tous les téléphones. */
  id: string;
  dish: string;
  recipeId?: string;
  place: string; // vide = toutes les caves
  at: string; // date de la recherche
}

export interface CaveFile {
  schemaVersion: 1;
  /** Notes sur 10. Absent = ancien fichier, notes en étoiles (1 à 5) converties à la lecture. */
  ratingScale: 10;
  wines: Wine[];
  wishes: Wish[];
  /** Caves et clayettes proposées dans les listes ; absent = DEFAULT_PLACES. */
  places?: PlaceDef[];
  /** Accords mets et vins enregistrés ; absent = aucun. */
  pairings?: SavedPairing[];
}

export const sortPurchases = (xs: Purchase[]) => [...xs].sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));

export const CAVE_FILE = 'cave.json';
export const emptyCaveFile = (): CaveFile => ({ schemaVersion: 1, ratingScale: 10, wines: [], wishes: [] });

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const str = (x: unknown) => (typeof x === 'string' ? x : '');
const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const strs = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === 'string') : []);
const asColor = (x: unknown): WineColor => ((COLORS as readonly string[]).includes(x as string) ? (x as WineColor) : 'rouge');

function parsePurchase(x: Record<string, unknown>, i: number): Purchase | null {
  const date = str(x.date);
  const n = Math.round(num(x.n) ?? 0);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || n <= 0) return null;
  const ctId = str(x.ctId) || undefined;
  // Les achats écrits par l'import CellarTracker n'ont que leur ctId : il sert d'identifiant (stable d'un appareil à l'autre).
  return { id: str(x.id) || ctId || `p_${date}_${n}_${i}`, date, n, price: num(x.price), note: str(x.note), ...(ctId ? { ctId } : {}) };
}

function parseExit(x: Record<string, unknown>, stars: boolean): Exit | null {
  if (typeof x.id !== 'string' || !(REASONS as readonly string[]).includes(x.reason as string)) return null;
  const r = num(x.rating);
  return {
    ...(x as unknown as Exit),
    date: str(x.date) || '1970-01-01',
    // Ancien fichier : étoiles → sur 10 (une note > 5 était déjà sur 10, écrite par une version récente).
    rating: stars && !(r != null && r > 5) ? migrateRating(r, str(x.comment)) : r != null ? Math.min(10, r) : null,
    comment: str(x.comment),
    dish: str(x.dish),
    where: str(x.where),
    detail: str(x.detail),
    auteur: str(x.auteur) || 'Robin',
  };
}

function parsePairing(x: Record<string, unknown>): SavedPairing | null {
  if (typeof x.id !== 'string' || !str(x.dish)) return null;
  const list = (y: unknown) => (Array.isArray(y) ? y.filter(isObj) : []);
  return {
    id: x.id,
    dish: str(x.dish),
    ...(str(x.recipeId) ? { recipeId: str(x.recipeId) } : {}),
    place: str(x.place),
    at: str(x.at) || new Date(0).toISOString(),
    summary: str(x.summary),
    ideal: list(x.ideal).filter((i) => (TONES as readonly unknown[]).includes(i.tone)).map((i) => ({ tone: i.tone as Tone, names: strs(i.names), why: str(i.why) })),
    bottles: list(x.bottles).filter((b) => typeof b.id === 'string').map((b) => ({ id: b.id as string, fit: b.fit === 'excellent' ? 'excellent' : 'bon', why: str(b.why) })),
  };
}

/** Vérification minimale de cave.json ; complète les champs manquants plutôt que de tout refuser. */
export function parseCaveFile(raw: unknown): CaveFile | null {
  if (!isObj(raw) || raw.schemaVersion !== 1 || !Array.isArray(raw.wines)) return null;
  const stars = raw.ratingScale !== 10;
  const wines: Wine[] = [];
  for (const w of raw.wines) {
    if (!isObj(w) || typeof w.id !== 'string') continue;
    wines.push({
      ...(w as unknown as Wine),
      domaine: str(w.domaine),
      cuvee: str(w.cuvee),
      vintage: num(w.vintage),
      color: asColor(w.color),
      appellation: str(w.appellation),
      region: str(w.region),
      country: str(w.country),
      size: str(w.size),
      grapes: str(w.grapes),
      style: str(w.style),
      from: num(w.from),
      to: num(w.to),
      pairings: strs(w.pairings),
      pairRecipes: strs(w.pairRecipes),
      estimated: strs(w.estimated).filter((e): e is Estimable => (ESTIMABLE as readonly string[]).includes(e)),
      price: num(w.price),
      bought: str(w.bought),
      notes: str(w.notes),
      labels: strs(w.labels).filter((l): l is WineLabel => (WINE_LABELS as readonly string[]).includes(l)),
      drink: asDrink(w.drink),
      stock: Array.isArray(w.stock)
        ? w.stock.filter(isObj).map((s) => ({ place: str(s.place), shelf: str(s.shelf), n: Math.max(0, Math.round(num(s.n) ?? 0)) }))
        : [],
      ...(Array.isArray(w.aside) && w.aside.some(isObj)
        ? {
            aside: w.aside
              .filter((a): a is Record<string, unknown> => isObj(a) && typeof a.id === 'string')
              .map((a) => ({ id: a.id as string, date: str(a.date) || '1970-01-01', from: { place: str(isObj(a.from) ? a.from.place : ''), shelf: str(isObj(a.from) ? a.from.shelf : '') } })),
          }
        : { aside: undefined }),
      history: Array.isArray(w.history) ? w.history.filter(isObj).map((x) => parseExit(x, stars)).filter((e): e is Exit => !!e) : [],
      ...(Array.isArray(w.purchases)
        ? { purchases: sortPurchases(w.purchases.filter(isObj).map(parsePurchase).filter((e): e is Purchase => !!e)) }
        : {}),
      createdAt: str(w.createdAt) || new Date(0).toISOString(),
      updatedAt: str(w.updatedAt) || new Date(0).toISOString(),
    });
  }
  const wishes: Wish[] = Array.isArray(raw.wishes)
    ? raw.wishes
        .filter((e): e is Record<string, unknown> => isObj(e) && typeof e.id === 'string')
        .map((e) => ({
          ...(e as unknown as Wish),
          domaine: str(e.domaine),
          cuvee: str(e.cuvee),
          color: (COLORS as readonly string[]).includes(e.color as string) ? (e.color as WineColor) : null,
          appellation: str(e.appellation),
          why: str(e.why),
          drink: asDrink(e.drink),
          createdAt: str(e.createdAt) || new Date(0).toISOString(),
        }))
    : [];
  const places = Array.isArray(raw.places)
    ? raw.places.filter(isObj).map((p) => ({ name: str(p.name).trim(), shelves: strs(p.shelves).map((x) => x.trim()).filter(Boolean) })).filter((p) => p.name)
    : undefined;
  const pairings = Array.isArray(raw.pairings) ? raw.pairings.filter(isObj).map(parsePairing).filter((p): p is SavedPairing => !!p) : [];
  return { schemaVersion: 1, ratingScale: 10, wines, wishes, ...(places ? { places } : {}), ...(pairings.length ? { pairings } : {}) };
}

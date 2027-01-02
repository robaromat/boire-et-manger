// Lecture d'une recette en photo par l'API OpenAI (Chat Completions, vision + réponse JSON imposée).
// Appel direct depuis le téléphone avec la clé des Réglages : l'image ne passe par aucun autre serveur.

import { normalizeName } from '../model/qty';

const API = 'https://api.openai.com/v1';

/** Modèles essayés dans l'ordre : le premier disponible sur le compte est utilisé. */
export const PREFERRED_MODELS = ['gpt-5-mini', 'gpt-4.1-mini', 'gpt-4o-mini', 'gpt-5', 'gpt-4.1', 'gpt-4o'];

export interface RecipeIngredient {
  name: string;
  quantity: number | null;
  unit: string | null;
}

export interface Recipe {
  title: string;
  servings: number | null;
  ingredients: RecipeIngredient[];
  /** Pour le carnet de recettes : catégorie, tags, étapes (« {n} » = quantité de l'ingrédient n), source repérée. */
  category?: string | null;
  tags?: string[];
  steps?: string[];
  source?: string | null;
}

export class RecipeError extends Error {
  constructor(
    public kind: 'key' | 'quota' | 'network' | 'empty' | 'server' | 'aborted',
    message: string,
  ) {
    super(message);
  }
}

const PROMPT = `Tu lis une recette (photo de livre, fiche, capture d'écran, ou texte d'une page web) pour la ranger dans un carnet de recettes et préparer une liste de courses, en français.
Renvoie :
- title : le titre de la recette (ou une courte description si absent).
- servings : le nombre de portions/personnes indiqué, sinon null.
- ingredients : chaque ingrédient à acheter, dans l'ordre de la recette.
  - name : nom court tel qu'on l'écrit sur une liste de courses, en français, avec une majuscule, sans la préparation
    (« 2 oignons émincés » → « Oignons » ; « 200 g de comté râpé » → « Comté »). Garde ce qui change le produit acheté
    (« Lait de coco », « Farine T65 », « Tomates pelées »).
  - quantity : nombre (décimal avec un point) pour la quantité totale de la recette, ou null si non précisée.
  - unit : « g », « kg », « ml », « cl », « l » quand c'est un poids ou un volume ; sinon l'unité telle qu'écrite au singulier
    ou pluriel naturel (« gousses », « c. à s. », « c. à c. », « pincée », « bouquet », « boîte ») ; null pour un simple nombre d'unités.
Ignore l'eau du robinet. Si un ingrédient apparaît plusieurs fois, additionne. Si l'image contient plusieurs recettes, prends la principale.
- category : une seule parmi « Apéro », « Entrée », « Plat », « Dessert », « Boisson », « Bases & sauces », « Petit-déj & goûter ».
- tags : 0 à 3 mots-clés courts en minuscules, seulement s'ils sont évidents (« végé », « rapide », « sans gluten »…).
- steps : les étapes, fidèles à la recette, une phrase ou deux chacune, sans numéro. Quand une étape cite la quantité d'un
  ingrédient de la liste, remplace seulement cette quantité et son unité par le nom de cet ingrédient entre crochets,
  recopié exactement depuis ingredients (« Verser 400 ml de lait de coco » → « Verser [Lait de coco] de lait de coco »).
  Si l'étape n'utilise qu'une partie de la quantité totale (« 1 gousse d'ail » sur 2), garde le texte tel quel, sans crochets.
  Garde les durées et températures telles quelles. Tableau vide si la recette ne donne pas d'étapes.
- source : le titre du livre, du magazine, du site ou du compte visible sur l'image ou la page, sinon null.
Si l'image n'est pas une recette, renvoie une liste d'ingrédients vide.`;

const SCHEMA = {
  name: 'recette',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['title', 'servings', 'ingredients', 'category', 'tags', 'steps', 'source'],
    properties: {
      title: { type: 'string' },
      servings: { type: ['integer', 'null'] },
      category: { type: 'string', enum: ['Apéro', 'Entrée', 'Plat', 'Dessert', 'Boisson', 'Bases & sauces', 'Petit-déj & goûter'] },
      tags: { type: 'array', items: { type: 'string' } },
      steps: { type: 'array', items: { type: 'string' } },
      source: { type: ['string', 'null'] },
      ingredients: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['name', 'quantity', 'unit'],
          properties: {
            name: { type: 'string' },
            quantity: { type: ['number', 'null'] },
            unit: { type: ['string', 'null'] },
          },
        },
      },
    },
  },
} as const;

type Fetch = typeof fetch;
let cachedModel: { key: string; model: string } | null = null;

/** Choisit un modèle disponible sur le compte (liste des modèles : gratuit). */
export async function pickModel(key: string, f: Fetch = fetch, signal?: AbortSignal): Promise<string> {
  if (cachedModel?.key === key) return cachedModel.model;
  const res = await call(() => f(`${API}/models`, { headers: { Authorization: `Bearer ${key}` }, signal }));
  const body = (await res.json()) as { data?: { id: string }[] };
  const ids = new Set((body.data ?? []).map((m) => m.id));
  const model = PREFERRED_MODELS.find((m) => ids.has(m));
  if (!model) throw new RecipeError('server', 'Aucun modèle de vision connu n’est disponible sur ce compte OpenAI.');
  cachedModel = { key, model };
  return model;
}

export const MAX_IMAGES = 6;

/** Ce qu'on fait lire : une ou plusieurs images (data URL) d'une même recette, ou un texte (page, légende). */
export type RecipeInput = { images: string[] } | { text: string };

export function buildRequest(model: string, input: RecipeInput, withReasoning = true) {
  const user =
    'images' in input
      ? [
          {
            type: 'text',
            text:
              input.images.length > 1
                ? `Voici ${input.images.length} images d'une seule et même recette, peut-être dans le désordre. Assemble-les. Les captures se chevauchent souvent : une ligne visible sur deux images ne compte qu'une fois, n'additionne pas ses quantités.`
                : 'Voici la recette.',
          },
          ...input.images.map((url) => ({ type: 'image_url', image_url: { url, detail: 'high' } })),
        ]
      : `Voici le texte d'une page de recette :

${input.text}`;
  return {
    model,
    ...(withReasoning && model.startsWith('gpt-5') ? { reasoning_effort: 'minimal' } : {}),
    max_completion_tokens: 8000,
    response_format: { type: 'json_schema', json_schema: SCHEMA },
    messages: [
      { role: 'system', content: PROMPT },
      { role: 'user', content: user },
    ],
  };
}

/** Envoie l'image (data URL) ou le texte, et renvoie la recette lue. */
export async function readRecipe(key: string, input: string | RecipeInput, opts: { fetch?: Fetch; signal?: AbortSignal } = {}): Promise<Recipe> {
  const what: RecipeInput = typeof input === 'string' ? { images: [input] } : input;
  const recipe = await askJson<Recipe>(key, (model, withReasoning) => buildRequest(model, what, withReasoning), opts);
  if ('text' in what && !recipe.ingredients?.some((i) => i.name?.trim()))
    throw new RecipeError('empty', 'Pas d’ingrédients dans ce texte. Sur Instagram, la recette est parfois dite dans la vidéo ou écrite en commentaire : fais alors des captures d’écran.');
  return normalizeRecipe(recipe);
}

/**
 * Appel Chat Completions à réponse JSON imposée (recettes, étiquettes de vin) : choisit le modèle, réessaie sans
 * réglage de raisonnement si le modèle le refuse, et traduit les erreurs.
 */
export async function askJson<T>(
  key: string,
  request: (model: string, withReasoning: boolean) => object,
  opts: { fetch?: Fetch; signal?: AbortSignal } = {},
): Promise<T> {
  const f = opts.fetch ?? fetch;
  const k = key.trim();
  const model = await pickModel(k, f, opts.signal);
  const post = (withReasoning: boolean) =>
    f(`${API}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${k}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(request(model, withReasoning)),
      signal: opts.signal,
    });

  let res: Response;
  try {
    res = await call(() => post(true));
  } catch (e) {
    // Certains modèles refusent le réglage de raisonnement : on réessaie sans.
    if (e instanceof RecipeError && e.kind === 'server' && /reasoning/i.test(e.message)) res = await call(() => post(false));
    else throw e;
  }
  const body = (await res.json()) as {
    choices?: { message?: { content?: string | null; refusal?: string | null }; finish_reason?: string }[];
  };
  const msg = body.choices?.[0]?.message;
  if (!msg?.content) throw new RecipeError('empty', msg?.refusal ? `OpenAI a refusé : ${msg.refusal}` : 'OpenAI n’a rien renvoyé.');
  return JSON.parse(msg.content) as T;
}

/**
 * Même chose, avec une vraie recherche sur le web (API Responses, outil web_search). `sources` : les pages consultées,
 * pour ne montrer qu'un lien que ChatGPT a vraiment ouvert.
 */
export async function askWebJson<T>(
  key: string,
  ask: { system: string; user: string; format: { name: string; strict: boolean; schema: object } },
  opts: { fetch?: Fetch; signal?: AbortSignal } = {},
): Promise<{ value: T; sources: string[] }> {
  const f = opts.fetch ?? fetch;
  const k = key.trim();
  const model = await pickModel(k, f, opts.signal);
  const res = await call(() =>
    f(`${API}/responses`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${k}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        store: false,
        ...(model.startsWith('gpt-5') ? { reasoning: { effort: 'low' } } : {}),
        max_output_tokens: 10000, // réflexion comprise
        tools: [{ type: 'web_search', search_context_size: 'low', user_location: { type: 'approximate', country: 'FR' } }],
        tool_choice: 'required',
        max_tool_calls: 3,
        include: ['web_search_call.action.sources'],
        text: { format: { type: 'json_schema', ...ask.format } },
        input: [
          { role: 'system', content: ask.system },
          { role: 'user', content: ask.user },
        ],
      }),
      signal: opts.signal,
    }),
  );
  const body = (await res.json()) as {
    output?: {
      type: string;
      action?: { url?: string | null; sources?: { url?: string }[] | null };
      content?: { type: string; text?: string; annotations?: { url?: string }[] }[];
    }[];
  };
  const out = body.output ?? [];
  const parts = out.filter((o) => o.type === 'message').flatMap((o) => o.content ?? []);
  const text = parts.filter((c) => c.type === 'output_text').map((c) => c.text ?? '').join('');
  const urls = [
    ...out.flatMap((o) => [o.action?.url, ...(o.action?.sources ?? []).map((s) => s.url)]),
    ...parts.flatMap((c) => (c.annotations ?? []).map((a) => a.url)),
  ];
  try {
    return { value: JSON.parse(text) as T, sources: urls.filter((u): u is string => !!u) };
  } catch {
    throw new RecipeError('empty', 'La recherche web n’a rien donné d’exploitable.');
  }
}

/**
 * « [Lait de coco] » → « {1} ». ChatGPT cite les ingrédients par leur nom : quand il devait compter leur position,
 * il se trompait souvent d'un rang et l'étape affichait la quantité d'un autre ingrédient.
 * Nom introuvable : on garde le nom, sans quantité, plutôt que d'en deviner une fausse.
 */
export function linkIngredients(step: string, ingredients: { name: string }[]): string {
  const bare = (s: string) => normalizeName(s.replace(/\([^)]*\)/g, ' '));
  return step.replace(/\{\d+\}/g, '').replace(/\[([^\]]+)\]/g, (_, name: string) => {
    let k = ingredients.findIndex((i) => normalizeName(i.name) === normalizeName(name));
    if (k < 0) {
      // « [Citron] » pour « Citron (jus) » : accepté seulement si un seul ingrédient correspond.
      const same = ingredients.flatMap((i, j) => (bare(i.name) === bare(name) ? [j] : []));
      if (same.length === 1) k = same[0]!;
    }
    return k < 0 ? name : `{${k}}`;
  });
}

export function normalizeRecipe(r: Recipe): Recipe {
  const ingredients = (r.ingredients ?? [])
    .map((i) => ({
      name: (i.name ?? '').trim(),
      quantity: typeof i.quantity === 'number' && i.quantity > 0 ? i.quantity : null,
      unit: i.unit?.trim() || null,
    }))
    .filter((i) => i.name);
  if (!ingredients.length) throw new RecipeError('empty', 'Aucun ingrédient trouvé sur cette image. Essaie une photo plus nette, bien cadrée sur la liste des ingrédients.');
  const servings = typeof r.servings === 'number' && r.servings > 0 ? Math.round(r.servings) : null;
  const steps = (r.steps ?? [])
    .map((x) => String(x).trim())
    .filter(Boolean)
    .map((x) => linkIngredients(x, ingredients));
  return {
    title: r.title?.trim() || 'Recette',
    servings,
    ingredients,
    category: r.category ?? null,
    tags: (r.tags ?? []).map((t) => String(t).trim().toLowerCase()).filter(Boolean).slice(0, 5),
    steps,
    source: r.source?.trim() || null,
  };
}

/** Exécute une requête et traduit les erreurs HTTP en messages lisibles. */
async function call(doFetch: () => Promise<Response>): Promise<Response> {
  let res: Response;
  try {
    res = await doFetch();
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') throw new RecipeError('aborted', 'Annulé.');
    throw new RecipeError('network', 'Pas de connexion : la lecture par ChatGPT a besoin d’internet.');
  }
  if (res.ok) return res;
  let detail = '';
  let code = '';
  try {
    const b = (await res.json()) as { error?: { message?: string; code?: string } };
    detail = b.error?.message ?? '';
    code = b.error?.code ?? '';
  } catch {
    /* corps illisible */
  }
  if (res.status === 401) throw new RecipeError('key', 'Clé OpenAI refusée : vérifie-la dans les Réglages.');
  if (res.status === 429)
    throw new RecipeError(
      'quota',
      code === 'insufficient_quota'
        ? 'Crédit OpenAI épuisé : recharge ton compte sur platform.openai.com (Billing).'
        : 'OpenAI limite les requêtes : réessaie dans une minute.',
    );
  throw new RecipeError('server', `OpenAI a répondu ${res.status}${detail ? ` : ${detail}` : ''}`);
}

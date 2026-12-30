import { describe, expect, it } from 'vitest';
import { readLabel, type LabelRead } from '../cave/label';
import { checkRecipe, normalizeCheck } from './check';
import { normalizeAdvice, wineAdvice, wineDescription } from '../cave/advice';
import { emptyWineDraft } from '../cave/ops';
import type { Wine } from '../cave/types';

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function fakeOpenAI(reply: unknown, models = ['gpt-5-mini']) {
  const calls: any[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push(body);
    if (url.endsWith('/models')) return json(200, { data: models.map((id) => ({ id })) });
    return json(200, { choices: [{ message: { content: JSON.stringify(reply) } }] });
  }) as typeof fetch;
  return { f, calls };
}

describe('Challenger la recette', () => {
  it('envoie la recette en texte, avec un peu de réflexion, et range les alertes avant les doutes', async () => {
    const { f, calls } = fakeOpenAI({
      verdict: 'Deux points à vérifier',
      alerts: [
        { level: 'doute', topic: 'temps', problem: 'Marinade de 10 min, c’est court.', suggestion: '2 h' },
        { level: 'alerte', topic: 'quantite', problem: '500 g de sel pour 4.', suggestion: '5 g' },
      ],
    });
    const r = await checkRecipe('sk-test-check', 'Gratin\n- Sel : 500 g', { fetch: f });
    expect(r.alerts.map((a) => a.level)).toEqual(['alerte', 'doute']);
    expect(r.verdict).toBe('Deux points à vérifier');
    const req = calls[1];
    expect(req.reasoning_effort).toBe('low');
    expect(req.messages[1].content).toContain('500 g');
    expect(req.response_format.json_schema.name).toBe('verification');
  });

  it('complète une réponse incomplète', () => {
    expect(normalizeCheck({ alerts: [] })).toEqual({ verdict: 'Recette cohérente', alerts: [] });
    expect(normalizeCheck({ alerts: [{ level: 'zzz' as never, topic: 'yyy' as never, problem: ' Trop cuit ', suggestion: '' }] }).alerts[0]).toEqual({
      level: 'doute',
      topic: 'autre',
      problem: 'Trop cuit',
      suggestion: '',
    });
  });
});

describe('Donne-moi des infos (vin)', () => {
  const wine: Wine = {
    ...emptyWineDraft(),
    id: 'w_1',
    domaine: 'Château La Conseillante',
    vintage: 2016,
    color: 'rouge',
    appellation: 'Pomerol',
    region: 'Bordeaux',
    grapes: 'Merlot, cabernet franc',
    from: 2026,
    to: 2040,
    stock: [],
    history: [],
    createdAt: '',
    updatedAt: '',
  };

  it('décrit le vin et lit les conseils', async () => {
    expect(wineDescription(wine)).toContain('Millésime : 2016');
    expect(wineDescription(wine)).toContain('Fenêtre de dégustation notée : 2026–2040');
    const { f, calls } = fakeOpenAI({
      decant: 'oui',
      decant_detail: '1 h en carafe.',
      temperature: '16–17 °C',
      temperature_tip: 'Sortir de la cave 30 min avant.',
      glass: 'Verre à bordeaux',
      timing: 'Juste à son début d’apogée.',
      about: 'Grand Pomerol.',
      tips: ['', 'Bouchon long'],
    });
    const s = await wineAdvice('sk-test-advice', wine, { fetch: f, year: 2026 });
    expect(s).toMatchObject({ decant: 'oui', temperature: '16–17 °C', tips: ['Bouchon long'] });
    expect(calls[1].messages[0].content).toContain('nous sommes en 2026');
  });

  it('carafe inconnue : « facultatif »', () => {
    expect(normalizeAdvice({ decant: 'peut-être' }, 'x').decant).toBe('facultatif');
  });
});

describe('Chercher une boisson par son nom, sur le web', () => {
  const page = 'https://www.exemple.fr/tu-vin-plus-aux-soirees';
  const hit = { found: true, source: page + '?utm_source=openai', is_wine: true, drink: 'vin', domaine: 'Mas del Périé', cuvee: 'Tu vin plus aux soirées', vintage: 2024, color: 'rouge', appellation: 'Vin de France', region: 'Sud-Ouest', country: 'France', grapes: 'Malbec, Merlot', style: '', drink_from: null, drink_to: null, pairings: [], recipes: [], organic: true, biodynamic: false, no_added_sulfites: false };
  function web(reply: unknown, status = 200) {
    const calls: { url: string; body: any }[] = [];
    const f = (async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
      if (url.endsWith('/models')) return json(200, { data: [{ id: 'gpt-5-mini' }] });
      if (url.endsWith('/responses'))
        return json(status, status === 200 ? {
          output: [
            { type: 'reasoning' },
            { type: 'web_search_call', action: { type: 'search', sources: [{ type: 'url', url: page }] } },
            { type: 'message', content: [{ type: 'output_text', text: JSON.stringify(reply), annotations: [] }] },
          ],
        } : { error: { message: 'web_search indisponible' } });
      return json(200, { choices: [{ message: { content: JSON.stringify({ ...hit, domaine: 'De mémoire' }) } }] });
    }) as typeof fetch;
    return { f, calls };
  }
  const ask = (f: typeof fetch, text = 'tu vin plus aux soirées') => readLabel('sk-test-web', { text }, [], { fetch: f });

  it('cherche vraiment sur le web, garde la page consultée, pas le millésime du caviste', async () => {
    const { f, calls } = web(hit);
    const r = await ask(f);
    expect(r).toMatchObject({ domaine: 'Mas del Périé', cuvee: 'Tu vin plus aux soirées', vintage: null, origin: { kind: 'web', url: hit.source } });
    const req = calls.find((c) => c.url.endsWith('/responses'))!.body;
    expect(req.tools[0].type).toBe('web_search');
    expect(req.text.format).toMatchObject({ type: 'json_schema', strict: true });
    expect(req.text.format.schema.required.sort()).toEqual(Object.keys(req.text.format.schema.properties).sort());
    expect((await ask(f, 'tu vin plus aux soirées 2024')).vintage).toBe(2024);
  });
  it('n’affiche pas une adresse jamais consultée', async () => {
    expect((await ask(web({ ...hit, source: 'https://invente.fr/x' }).f)).origin).toEqual({ kind: 'web' });
  });
  it('pas retrouvé : le nom reste entier', async () => {
    const r = await ask(web({ ...hit, found: false, source: '', domaine: 'Tu vin', cuvee: 'plus aux soirées' }).f);
    expect(r).toMatchObject({ domaine: 'tu vin plus aux soirées', cuvee: '', origin: { kind: 'inconnue' } });
  });
  it('web indisponible : réponse de mémoire, signalée ; clé refusée : pas de second essai', async () => {
    expect(await ask(web(hit, 400).f)).toMatchObject({ domaine: 'De mémoire', origin: { kind: 'memoire' } });
    const { f, calls } = web(hit, 401);
    await expect(ask(f)).rejects.toThrow(/Clé OpenAI refusée/);
    expect(calls.some((c) => c.url.endsWith('/chat/completions'))).toBe(false);
  });
});

describe('Chercher une boisson par son nom', () => {
  const empty: LabelRead = { is_wine: false, drink: 'biere', domaine: '', cuvee: '', vintage: null, color: 'blanc', appellation: '', region: '', country: '', grapes: '', style: '', drink_from: null, drink_to: null, pairings: [], recipes: [], organic: false, biodynamic: false, no_added_sulfites: false };
  it('un nom tapé n’est jamais « rien trouvé » : la fiche reprend au moins le nom', async () => {
    const { f, calls } = fakeOpenAI(empty);
    const r = await readLabel('sk-test-nom', { text: 'popihn Neipa ddh' }, [], { fetch: f });
    expect(r.is_wine).toBe(true);
    expect(r.domaine).toBe('popihn Neipa ddh');
    const sys = calls.find((c) => c?.messages)?.messages[0].content as string;
    expect(sys).toContain('NOM TAPÉ À LA MAIN');
  });
  it('une photo sans boisson reste refusée', async () => {
    const { f } = fakeOpenAI(empty);
    await expect(readLabel('sk-test-nom', { image: 'data:image/jpeg;base64,AAAA' }, [], { fetch: f })).rejects.toThrow(/Pas d’étiquette/);
  });
});

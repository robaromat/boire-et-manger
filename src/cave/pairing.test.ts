import { describe, expect, it } from 'vitest';
import { buildPairingRequest, normalizePairing, pairable, askPairing } from './pairing';
import { addWine, emptyWineDraft, setAside, type WineDraft } from './ops';
import { emptyCaveFile, type CaveFile } from './types';

const Y = 2026;
const wine = (d: CaveFile, p: Partial<WineDraft>, place = 'Sens') => addWine(d, { ...emptyWineDraft(), ...p }, place ? [{ place, shelf: '1', n: 2 }] : []).data;

function cave(): CaveFile {
  let d = emptyCaveFile();
  d = wine(d, { domaine: 'Domaine A', vintage: 2020, appellation: 'Chablis', color: 'blanc', from: 2022, to: 2030 });
  d = wine(d, { domaine: 'Domaine B', vintage: 2021, appellation: 'Sancerre', color: 'blanc', from: 2022, to: 2026 });
  d = wine(d, { domaine: 'Domaine C', cuvee: 'Les Côtes', vintage: 2019, appellation: 'Crozes-Hermitage', from: 2028, to: 2035 }, 'Bozel');
  d = wine(d, { domaine: 'Bu', vintage: 2010 }, '');
  d = wine(d, { domaine: 'Brasserie', drink: 'biere' });
  return d;
}
const wines = (place = '') => pairable(cave().wines, place).sort((a, b) => a.domaine.localeCompare(b.domaine));
const c = (n: number, name: string, fit = 'excellent') => ({ n, name, fit, why: 'x' });

describe('que boire avec', () => {
  it('ne propose que les vins en stock, dans la cave choisie', () => {
    expect(wines().map((w) => w.domaine)).toEqual(['Domaine A', 'Domaine B', 'Domaine C']);
    expect(wines('bozel').map((w) => w.domaine)).toEqual(['Domaine C']);
  });

  it('une dernière bouteille mise de côté compte dans « Toutes », pas dans une cave', () => {
    let d = addWine(emptyCaveFile(), { ...emptyWineDraft(), domaine: 'Seul' }, [{ place: 'Sens', shelf: '', n: 1 }]);
    const data = setAside(d.data, d.id, { place: 'Sens', shelf: '' }).data;
    expect(pairable(data.wines, '')).toHaveLength(1);
    expect(pairable(data.wines, 'Sens')).toHaveLength(0);
  });

  it('envoie le plat, ses ingrédients et la cave numérotée', () => {
    const user = buildPairingRequest('gpt-5-mini', { title: 'Truite', detail: 'Truite, beurre' }, wines(), Y).messages[1]!.content;
    expect(user).toContain('Plat : Truite\nIngrédients : Truite, beurre');
    expect(user).toContain('1. Domaine A 2020 | Blanc | Chablis | à boire 2022–2030');
    expect(user).toContain('3. Domaine C · Les Côtes 2019 | Rouge | Crozes-Hermitage | à boire dès 2028');
    expect(buildPairingRequest('gpt-5-mini', { title: 'Truite' }, [], Y).messages[1]!.content).toContain('La cave est vide.');
  });

  it('écarte les accords moyens et les numéros qui ne correspondent pas au nom', () => {
    const ws = wines();
    const r = normalizePairing({ cellar: [c(1, 'Domaine B 2021'), c(9, 'Domaine A 2020'), c(1, 'Domaine A 2018'), c(3, 'Domaine C · Les Côtes 2019', 'moyen'), c(2, 'Domaine B 2021')] }, ws, Y);
    expect(r!.bottles.map((b) => b.id)).toEqual([ws[1]!.id]);
  });

  it('accord d’abord, puis ce qui est à boire bientôt, puis les trop jeunes', () => {
    const ws = wines();
    const ids = (cellar: ReturnType<typeof c>[]) => normalizePairing({ cellar }, ws, Y)!.bottles.map((b) => ws.findIndex((w) => w.id === b.id) + 1);
    expect(ids([c(3, 'Domaine C Les Cotes 2019'), c(1, 'Domaine A 2020'), c(2, 'Domaine B 2021')])).toEqual([2, 1, 3]);
    expect(ids([c(2, 'Domaine B 2021', 'bon'), c(3, 'Domaine C · Les Côtes 2019')])).toEqual([3, 2]);
  });

  it('accord idéal : types connus, trois noms au plus ; texte qui n’est pas un plat → rien', () => {
    const r = normalizePairing({ summary: ' Iode ', ideal: [{ kind: 'blanc', names: ['Muscadet', 'Muscadet', 'Chablis', 'Picpoul', 'Sancerre'], why: 'vif' }, { kind: 'soupe', names: [], why: '' }] }, [], Y)!;
    expect(r).toEqual({ summary: 'Iode', ideal: [{ tone: 'blanc', names: ['Muscadet', 'Chablis', 'Picpoul'], why: 'vif' }], bottles: [] });
    expect(normalizePairing({ is_food: false }, [], Y)).toBeNull();
  });

  it('appel complet', async () => {
    const ws = wines();
    const reply = { is_food: true, summary: 's', ideal: [], cellar: [c(2, 'Domaine B 2021')] };
    const f = (async (url: string) =>
      new Response(JSON.stringify(url.endsWith('/models') ? { data: [{ id: 'gpt-5-mini' }] } : { choices: [{ message: { content: JSON.stringify(reply) } }] }))) as typeof fetch;
    expect((await askPairing('sk-pair', { title: 'Huîtres' }, ws, { fetch: f, year: Y }))!.bottles[0]!.id).toBe(ws[1]!.id);
  });
});

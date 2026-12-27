import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import '../../styles/cave.css';
import { Icon } from '../../components/Icon';
import { Sheet, sheetsSettled } from '../../components/Sheet';
import { showSnack } from '../../components/Snack';
import { addWish, bottles, filterChoices, inCellar, pairingId, putBack, removeWish, setAside, slotLabel, vintageLabel, windowState, wineName } from '../../cave/ops';
import {
  askPairing, findPairing, isColor, lastPlace, newSince, pairable, rememberPlace, removePairing, savePairing, toneLabel,
  type PairingBottle, type PairingDish, type PairingIdeal, type SavedPairing,
} from '../../cave/pairing';
import { rememberReturn } from '../../cave/pairReturn';
import type { CaveFile, Wine } from '../../cave/types';
import { normalizeName } from '../../model/qty';
import { RecipeError } from '../../recipe/read';
import { navigate } from '../../router';
import { settings } from '../../settings/settings';
import { caveEngine, mutateCave, recipesEngine } from '../../sync/store';
import { shortDate } from '../recettes/bits';
import { Dot, WineArt, YEAR, whereText } from './bits';

// « Que boire avec… ? » : un plat ou une recette du carnet → les bouteilles de la cave qui vont avec, et l'accord idéal
// hors cave. Ouvert depuis la Cave (plat à saisir) ou depuis une fiche recette (demande lancée d'office).
// Chaque réponse est enregistrée dans cave.json : le même plat dans la même cave la retrouve sans redemander.

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

export function PairSheet({ recipeId, savedId, onOpen, onClose }: { recipeId?: string; /** Accord enregistré à rouvrir. */ savedId?: string; onOpen: (wineId: string) => void; onClose: () => void }) {
  const data = caveEngine.value?.data.value ?? null;
  const recipes = useMemo(() => recipesEngine.value?.data.value?.recipes ?? [], []);
  const start = useMemo(() => data?.pairings?.find((p) => p.id === savedId), []);
  const [text, setText] = useState(() => start?.dish ?? recipes.find((r) => r.id === recipeId)?.title ?? '');
  const places = data ? filterChoices(inCellar(data)).places : [];
  const [chosen, setChosen] = useState(() => start?.place ?? lastPlace());
  // Cave vidée ou renommée depuis : retour à « Toutes ».
  const place = places.find(([p]) => same(p, chosen))?.[0] ?? '';
  const [phase, setPhase] = useState<{ k: 'idle' } | { k: 'loading' } | { k: 'error'; text: string } | { k: 'done'; id: string }>(start ? { k: 'done', id: start.id } : { k: 'idle' });
  const saved = phase.k === 'done' ? data?.pairings?.find((p) => p.id === phase.id) : undefined;
  const abort = useRef<AbortController | null>(null);
  const key = settings.value.openaiKey;

  const reset = () => {
    abort.current?.abort();
    setPhase({ k: 'idle' });
  };

  const query = (at = place) => {
    const title = text.trim();
    const r = recipes.find((x) => x.id === recipeId && same(x.title, title)) ?? recipes.find((x) => same(x.title, title));
    return { r, q: { dish: title, ...(r ? { recipeId: r.id } : {}), place: at } };
  };

  const run = (fresh = false) => {
    const { r, q } = query();
    if (!q.dish || !data) return;
    const known = fresh ? undefined : findPairing(data, q);
    if (known) return setPhase({ k: 'done', id: known.id });
    if (!key) return;
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    setPhase({ k: 'loading' });
    const dish: PairingDish = { title: q.dish, ...(r?.ingredients.length ? { detail: r.ingredients.map((i) => i.name).join(', ') } : {}) };
    askPairing(key, dish, pairable(data.wines, place), { signal: ctrl.signal })
      .then((res) => {
        if (ctrl.signal.aborted) return;
        if (!res) return setPhase({ k: 'error', text: `« ${q.dish} » ne ressemble pas à un plat. Précise ce que tu manges.` });
        mutateCave((d) => savePairing(d, q, res));
        setPhase({ k: 'done', id: pairingId(q) });
      })
      .catch((e: unknown) => !ctrl.signal.aborted && setPhase({ k: 'error', text: e instanceof RecipeError ? e.message : 'Demande impossible : ' + String(e) }));
  };
  useEffect(() => {
    if (recipeId && !start) run();
    return () => abort.current?.abort();
  }, []);

  const pick = (p: string) => {
    if (p === place) return;
    setChosen(p);
    rememberPlace(p);
    reset(); // la réponse affichée portait sur une autre cave
    const known = data && text.trim() ? findPairing(data, query(p).q) : undefined;
    if (known) setPhase({ k: 'done', id: known.id });
  };

  const show = (p: SavedPairing) => {
    setText(p.dish);
    setChosen(p.place);
    setPhase({ k: 'done', id: p.id });
  };
  const forget = (p: SavedPairing) => {
    mutateCave((d) => removePairing(d, p.id));
    showSnack('Accord supprimé', () => mutateCave((d) => (d.pairings?.some((x) => x.id === p.id) ? d : { ...d, pairings: [p, ...(d.pairings ?? [])] })));
  };

  const open = async (id: string) => {
    if (saved) rememberReturn({ pairingId: saved.id, wineId: id, ...(recipeId ? { recipeId } : {}) });
    onClose();
    await sheetsSettled();
    onOpen(id);
  };

  // Depuis la recherche, une bouteille a pu être bue : on ne montre que celles encore là.
  const found = (saved?.bottles ?? []).flatMap((b) => {
    const w = data?.wines.find((x) => x.id === b.id);
    return w && bottles(w) > 0 ? [{ b, w }] : [];
  });
  const gone = (saved?.bottles.length ?? 0) - found.length;
  const added = saved && data ? newSince(data, saved) : 0;
  const typed = normalizeName(text);
  const kept = recipeId || phase.k !== 'idle' ? [] : (data?.pairings ?? []).filter((p) => normalizeName(p.dish).includes(typed)).sort((a, b) => b.at.localeCompare(a.at));

  return (
    <Sheet onClose={onClose} label="Que boire avec… ?">
      <div class="sheet-head">
        <h2>Que boire avec… ?</h2>
        <button class="btn ghost small" onClick={onClose}>
          Fermer
        </button>
      </div>
      {!key && (
        <div class="notice">
          Les accords sont proposés par ChatGPT : il faut une clé OpenAI, à coller dans les Réglages.
          <button class="btn small" onClick={() => { onClose(); void sheetsSettled().then(() => navigate({ name: 'settings' })); }}>
            Ouvrir les Réglages
          </button>
        </div>
      )}
      {(key || !!data?.pairings?.length) && (
        <form
          class="pair-form"
          onSubmit={(e) => {
            e.preventDefault();
            run();
          }}
        >
          <div class="field">
            <label for="pa-dish">Plat</label>
            <input
              id="pa-dish"
              class="input"
              list="pa-recipes"
              value={text}
              placeholder="Plat ou recette du carnet (ex. côte de bœuf)"
              enterKeyHint="search"
              autocomplete="off"
              onInput={(e) => {
                setText(e.currentTarget.value);
                if (phase.k !== 'idle') reset();
              }}
            />
            <datalist id="pa-recipes">
              {recipes.map((r) => (
                <option key={r.id} value={r.title} />
              ))}
            </datalist>
          </div>
          {places.length > 1 && (
            <div class="field">
              <label>Bouteilles de</label>
              <div class="choice" role="group" aria-label="Cave">
                <button type="button" aria-pressed={!place} onClick={() => pick('')}>
                  Toutes mes caves
                </button>
                {places.map(([p, n]) => (
                  <button type="button" key={p} aria-pressed={p === place} onClick={() => pick(p)}>
                    {p} <span class="meta">{n}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {key && phase.k !== 'loading' && phase.k !== 'done' && (
            <button class="btn primary block" type="submit" disabled={!text.trim() || !data}>
              <Icon name="glass" />
              Trouver l’accord
            </button>
          )}
        </form>
      )}
      {phase.k === 'loading' && (
        <div class="loading" role="status" style="padding:16px 0">
          <div class="spinner" aria-hidden="true" />
          <div>
            <b>ChatGPT cherche l’accord…</b>
            <p class="note">Il compare le plat à {place ? `ta cave de ${place}` : 'toutes tes bouteilles'}. Environ 10 à 30 secondes.</p>
          </div>
        </div>
      )}
      {phase.k === 'error' && (
        <div class="notice" role="alert">
          {phase.text}
        </div>
      )}
      {kept.length > 0 && (
        <section class="pair-kept">
          <h3>Accords enregistrés</h3>
          {kept.map((p) => (
            <div class="pair-row" key={p.id}>
              <button onClick={() => show(p)}>
                <b>{p.dish}</b>
                <span class="meta">
                  {p.place || 'Toutes mes caves'} · {shortDate(p.at)}
                </span>
              </button>
              <button class="iconbtn" aria-label={`Supprimer l’accord ${p.dish}`} onClick={() => forget(p)}>
                <Icon name="trash" />
              </button>
            </div>
          ))}
        </section>
      )}
      {saved && data && (
        <div class="pair-res" role="status">
          {saved.summary && <p>{saved.summary}</p>}
          <section>
            <h3>{saved.place ? `Dans ta cave : ${saved.place}` : 'Dans ta cave'}</h3>
            {found.length ? (
              found.map(({ b, w }) => <Bottle key={w.id} b={b} w={w} place={saved.place} onOpen={() => void open(w.id)} />)
            ) : (
              <p class="note">{gone ? 'Les bouteilles proposées ne sont plus en cave.' : `Aucune bouteille ${saved.place ? `de ${saved.place} ` : ''}ne va vraiment avec ce plat.`} Vois plutôt l’accord idéal.</p>
            )}
            {found.length > 0 && gone > 0 && <p class="note">{gone > 1 ? `${gone} bouteilles proposées ne sont plus en cave.` : 'Une bouteille proposée n’est plus en cave.'}</p>}
            {added > 0 && <p class="note">{added > 1 ? `${added} vins sont entrés` : 'Un vin est entré'} en cave depuis cette recherche.</p>}
          </section>
          {saved.ideal.length > 0 && (
            <section>
              <h3>{found.length ? 'Accord idéal, hors cave' : 'Accord idéal'}</h3>
              {saved.ideal.map((i, k) => (
                <Ideal key={k} i={i} dish={saved.dish} data={data} />
              ))}
            </section>
          )}
          <p class="note">Proposé par ChatGPT le {shortDate(saved.at)}, à titre d’idée. Accord enregistré.</p>
          {key && (
            <button class="btn ghost block" onClick={() => run(true)}>
              <Icon name="refresh" />
              Chercher à nouveau
            </button>
          )}
        </div>
      )}
    </Sheet>
  );
}

function Bottle({ b, w, place, onOpen }: { b: PairingBottle; w: Wine; place: string; onOpen: () => void }) {
  const [asideId, setAsideId] = useState('');
  const st = windowState(w, YEAR());
  const ripe = st === 'late' ? 'fenêtre dépassée' : st === 'young' ? `encore jeune (dès ${w.from})` : st === 'unknown' ? '' : w.to != null && w.to <= YEAR() + 1 ? 'à boire bientôt' : 'à boire maintenant';
  const slot = w.stock.find((s) => s.n > 0 && (!place || same(s.place, place)));
  const keep = () => {
    if (!slot) return;
    let id = '';
    mutateCave((d) => {
      const r = setAside(d, w.id, slot);
      id = r.asideId;
      return r.data;
    });
    setAsideId(id);
    showSnack(`Mise de côté (${slotLabel(slot)}) : à déguster`, () => {
      mutateCave((d) => putBack(d, w.id, id));
      setAsideId('');
    });
  };
  return (
    <article class="pair-item">
      <button class="aside-open" onClick={onOpen} aria-label={`Ouvrir ${wineName(w)}`}>
        <WineArt w={w} />
        <span class="t">
          <b>
            {wineName(w)} {vintageLabel(w)}
          </b>
          <span class="meta">{[w.appellation, whereText(w), w.aside?.length ? 'à déguster' : ''].filter(Boolean).join(' · ')}</span>
          <span class="pair-tags">
            <span class="wtag">{b.fit === 'excellent' ? 'Excellent accord' : 'Bon accord'}</span>
            {ripe && <span class={`wtag ${st === 'late' ? 'late' : 'plain'}`}>{ripe}</span>}
          </span>
        </span>
      </button>
      {b.why && <p>{b.why}</p>}
      {(slot || asideId) && (
        <button class="btn small" disabled={!!asideId} onClick={keep}>
          <Icon name={asideId ? 'check' : 'bookmark'} />
          {asideId ? 'Mise de côté' : 'Mettre de côté'}
        </button>
      )}
    </article>
  );
}

function Ideal({ i, dish, data }: { i: PairingIdeal; dish: string; data: CaveFile }) {
  const wish = (name: string) => {
    const before = new Set(data.wishes.map((w) => w.id));
    mutateCave((d) => addWish(d, { domaine: '', cuvee: '', appellation: name, why: `Avec ${dish}`, ...(isColor(i.tone) ? { color: i.tone } : { color: null, drink: i.tone }) }));
    showSnack(`${name} : ajouté à tes envies`, () =>
      mutateCave((d) => {
        const added = d.wishes.find((w) => !before.has(w.id) && w.appellation === name);
        return added ? removeWish(d, added.id) : d;
      }),
    );
  };
  return (
    <article class="pair-item">
      <b class="pair-kind">
        <Dot color={i.tone} />
        {toneLabel(i.tone)}
      </b>
      {i.why && <p>{i.why}</p>}
      <div class="choice" role="group" aria-label="Ajouter aux envies">
        {i.names.map((n) => {
          const done = data.wishes.some((w) => same(w.appellation, n) && !w.domaine);
          return (
            <button key={n} disabled={done} onClick={() => wish(n)} aria-label={done ? `${n}, déjà dans tes envies` : `Ajouter ${n} aux envies`}>
              {n} <Icon name={done ? 'check' : 'heart'} />
            </button>
          );
        })}
      </div>
    </article>
  );
}

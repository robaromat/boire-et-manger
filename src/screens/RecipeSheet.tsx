import type { ComponentChildren } from 'preact';
import { useMemo, useState } from 'preact/hooks';
import { Sheet } from '../components/Sheet';
import type { Entry } from '../model/lists';
import { formatQty } from '../model/qty';
import { RAYONS, type DataFile } from '../model/types';
import type { Recipe } from '../recipe/read';
import { linesToEntries, reviewLines } from '../recipe/review';
import { navigate } from '../router';
import { settings } from '../settings/settings';
import { RecipeSourceSheet, type ReadSource } from './RecipeSource';

// Recette en photo ou par lien : choisir l'image (ou coller l'adresse) → lecture par ChatGPT → revue (portions, cases, liste de destination) → ajout.
// Un seul panneau pour tout le parcours (le bouton Retour le ferme à n'importe quelle étape).

/** Recette à garder dans le carnet en même temps que l'ajout aux courses. */
export interface KeepRequest {
  recipe: Recipe;
  source: ReadSource;
}

export function RecipeSheet(props: {
  data: DataFile;
  listId: string;
  /** Lien reçu par le menu Partager d'une autre app : la lecture démarre tout de suite. */
  initialLink?: string;
  onClose: () => void;
  onAdd: (destId: string, entries: Entry[], title: string, keep: KeepRequest | null) => void;
}) {
  const key = settings.value.openaiKey;
  const [keep, setKeep] = useState(false);
  const [read, setRead] = useState<{ recipe: Recipe; source: ReadSource } | null>(null);

  if (!key) {
    return (
      <Sheet onClose={props.onClose} label="Ajouter une recette">
        <h2>Ajouter une recette</h2>
        <p class="lead">
          La lecture des recettes passe par ChatGPT. Colle d'abord ta clé OpenAI dans les Réglages : elle reste sur ce
          téléphone.
        </p>
        <button
          class="btn primary block"
          onClick={() => {
            props.onClose();
            setTimeout(() => navigate({ name: 'settings' }), 50);
          }}
        >
          Ouvrir les réglages
        </button>
      </Sheet>
    );
  }

  if (read) {
    const { recipe, source } = read;
    return (
      <Sheet onClose={props.onClose} label={`Recette : ${recipe.title}`} full>
        <Review
          {...props}
          recipe={recipe}
          onAdd={(dest, entries, title) => props.onAdd(dest, entries, title, keep ? { recipe, source } : null)}
          extra={
            <label class="switch">
              <span>
                Garder dans le carnet de recettes
                <small>Avec ses étapes et {source.kind === 'photo' ? 'la photo d’origine' : source.kind === 'link' ? 'le lien d’origine' : 'ses ingrédients'}, à retrouver dans Recettes</small>
              </span>
              <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.currentTarget.checked)} />
            </label>
          }
        />
      </Sheet>
    );
  }

  return (
    <RecipeSourceSheet
      initialLink={props.initialLink}
      loadingNote="Ingrédients, quantités, nombre de portions. Environ 10 à 30 secondes."
      note="La recette est envoyée à OpenAI pour être lue (une page passe d'abord par le relais r.jina.ai), puis tu vérifies tout avant l'ajout. Environ 1 centime par recette."
      onClose={props.onClose}
      onRead={(recipe, source) => setRead({ recipe, source })}
    />
  );
}

/** Écran de revue avant l'ajout aux courses (aussi utilisé depuis une fiche du carnet). */
export function Review(props: {
  data: DataFile;
  listId: string;
  recipe: Recipe;
  onClose: () => void;
  onAdd: (destId: string, entries: Entry[], title: string) => void;
  heading?: string;
  extra?: ComponentChildren;
  /** Nombre de portions de départ (celui choisi sur la fiche). */
  portions?: number;
}) {
  const { data, recipe } = props;
  const [portions, setPortions] = useState(props.portions ?? recipe.servings ?? 4);
  const [dest, setDest] = useState(props.listId);
  const lines = useMemo(() => reviewLines(data, dest, recipe, portions), [data, dest, recipe, portions]);
  // Basiques (« toujours à la maison ») décochés d'office.
  const [selected, setSelected] = useState<boolean[]>(() => reviewLines(data, props.listId, recipe, portions).map((l) => !l.staple));
  const count = selected.filter(Boolean).length;
  const destList = data.lists.find((l) => l.id === dest);

  return (
    <>
      <div class="sheet-head">
        <h2>{props.heading ?? recipe.title}</h2>
        <button class="btn ghost small" onClick={props.onClose}>
          Annuler
        </button>
      </div>
      <div class="portions">
        <span>
          Portions
          {!recipe.servings && <small>Non indiqué sur la recette : quantités telles quelles</small>}
        </span>
        {recipe.servings ? (
          <div class="stepper">
            <button aria-label="Moins de portions" onClick={() => setPortions(Math.max(1, portions - 1))}>
              −
            </button>
            <span aria-live="polite">{portions}</span>
            <button aria-label="Plus de portions" onClick={() => setPortions(Math.min(30, portions + 1))}>
              +
            </button>
          </div>
        ) : (
          <span class="muted">—</span>
        )}
      </div>
      <div class="ings">
        {lines.map((l, k) => (
          <label key={k} class={`ing${selected[k] ? '' : ' off'}`}>
            <input
              type="checkbox"
              checked={selected[k]}
              onChange={(e) => {
                const next = [...selected];
                next[k] = e.currentTarget.checked;
                setSelected(next);
              }}
            />
            <span class="t">
              <b>{l.name}</b>
              <span class="meta">
                <span class="tag" style={`--rc:var(--r-${l.rayon})`}>
                  <i />
                  {RAYONS[l.rayon]}
                </span>
                {l.staple && <span class="staple">toujours à la maison</span>}
                {l.existing && selected[k] && (
                  <span class="merge">
                    déjà dans la liste : {formatQty(l.existing) || '×1'} → {formatQty(l.merged ?? [])}
                  </span>
                )}
              </span>
            </span>
            <span class="q">{formatQty(l.qty)}</span>
          </label>
        ))}
      </div>
      <div class="field">
        <label for="r-dest">Ajouter à la liste</label>
        <select id="r-dest" class="select" value={dest} onChange={(e) => setDest(e.currentTarget.value)}>
          {data.lists.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
      </div>
      {props.extra}
      <button
        class="btn primary block"
        disabled={!count}
        onClick={() => props.onAdd(dest, linesToEntries(lines, selected), recipe.title)}
      >
        Ajouter {count} article{count > 1 ? 's' : ''} à {destList?.name ?? ''}
      </button>
    </>
  );
}

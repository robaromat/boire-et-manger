import { useEffect, useRef, useState } from 'preact/hooks';
import { Icon } from '../../components/Icon';
import { Sheet } from '../../components/Sheet';
import { showSnack } from '../../components/Snack';
import { imageToDataUrl } from '../../recipe/image';
import { RecipeError } from '../../recipe/read';
import { navigate } from '../../router';
import { settings } from '../../settings/settings';
import { draftFromLabel, readLabel, type LabelOrigin } from '../../cave/label';
import { emptyWineDraft, type WineDraft } from '../../cave/ops';
import type { CaveFile } from '../../cave/types';
import { recipeList } from './bits';
import { WineEditor, type WineEditorResult, type WineKind } from './WineEditor';

// « + Vin » : photo de l'étiquette (ou galerie), ou saisie à la main → fiche à vérifier → en cave, dégusté ailleurs, ou envie.

export interface AddWineResult extends WineEditorResult {
  labelFile: File | null;
}

type Phase =
  | { kind: 'pick'; error?: string }
  | { kind: 'loading'; preview?: string; text?: string }
  | { kind: 'edit'; draft: WineDraft; mode: 'read' | 'manual'; labelFile: File | null; n?: number; origin?: LabelOrigin };

export function AddSheet(props: {
  data: CaveFile;
  /** Envie achetée : la fiche s'ouvre pré-remplie, « En cave ». */
  prefill?: { draft: WineDraft; kind: WineKind };
  /** Choix proposé d'office pour une nouvelle fiche : « Dégustés » → dégustée, « Envies » → envie. */
  kind?: WineKind;
  onClose: () => void;
  onSave: (r: AddWineResult) => void;
}) {
  const key = settings.value.openaiKey;
  const [phase, setPhase] = useState<Phase>(props.prefill ? { kind: 'edit', draft: props.prefill.draft, mode: 'manual', labelFile: null } : { kind: 'pick' });
  const abort = useRef<AbortController | null>(null);
  const [name, setName] = useState('');
  useEffect(() => () => abort.current?.abort(), []);

  const onFile = async (input: HTMLInputElement) => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const preview = URL.createObjectURL(file);
    setPhase({ kind: 'loading', preview });
    const ctrl = new AbortController();
    abort.current = ctrl;
    try {
      const recipes = recipeList();
      const r = await readLabel(key, { image: await imageToDataUrl(file) }, recipes, { signal: ctrl.signal });
      if (!ctrl.signal.aborted) setPhase({ kind: 'edit', mode: 'read', labelFile: file, draft: draftFromLabel(r, recipes) });
    } catch (e) {
      if (!ctrl.signal.aborted) setPhase({ kind: 'pick', error: e instanceof RecipeError ? e.message : 'Lecture impossible : ' + String(e) });
    } finally {
      URL.revokeObjectURL(preview);
    }
  };

  // Saisie à la main : le domaine tapé est cherché par ChatGPT, qui remplit la fiche comme pour une étiquette.
  const lookup = async (q: string) => {
    setPhase({ kind: 'loading', text: q });
    const ctrl = new AbortController();
    abort.current = ctrl;
    try {
      const recipes = recipeList();
      const r = await readLabel(key, { text: q }, recipes, { signal: ctrl.signal });
      if (!ctrl.signal.aborted) setPhase({ kind: 'edit', mode: 'read', labelFile: null, draft: draftFromLabel(r, recipes), origin: r.origin });
    } catch (e) {
      if (!ctrl.signal.aborted)
        setPhase({ kind: 'edit', mode: 'manual', labelFile: null, draft: { ...emptyWineDraft(), domaine: q } });
      if (!ctrl.signal.aborted) showSnack(e instanceof RecipeError ? e.message : 'Recherche impossible : ' + String(e));
    }
  };

  if (phase.kind === 'edit') {
    const labelFile = phase.labelFile;
    const manualNew = phase.mode === 'manual' && !props.prefill;
    return (
      <WineEditor
        key={phase.n ?? 0}
        onPickKnown={manualNew ? (draft) => setPhase({ kind: 'edit', mode: 'manual', labelFile: null, draft, n: (phase.n ?? 0) + 1 }) : undefined}
        onLookup={manualNew && key ? (q) => void lookup(q) : undefined}
        data={props.data}
        initial={phase.draft}
        mode={phase.mode}
        origin={phase.origin}
        kind={props.prefill?.kind ?? props.kind}
        title={props.prefill ? (props.prefill.kind === 'cave' ? 'Ranger en cave' : 'Noter la dégustation') : undefined}
        onClose={props.onClose}
        onSave={(r) => props.onSave({ ...r, labelFile })}
      />
    );
  }

  if (phase.kind === 'loading')
    return (
      <Sheet onClose={props.onClose} label="Lecture de l’étiquette" full>
        <div class="loading" role="status">
          {phase.preview && <img src={phase.preview} alt="Photo de l’étiquette" />}
          <div class="spinner" aria-hidden="true" />
          <div>
            <b>{phase.text ? `ChatGPT cherche « ${phase.text} » sur le web…` : 'ChatGPT lit l’étiquette…'}</b>
            <p class="note">
              {phase.text
                ? 'Il retrouve la boisson sur le site du producteur ou d’un caviste, puis remplit la fiche. Compte jusqu’à une minute.'
                : 'Domaine, cuvée, millésime, appellation, puis une estimation de la fenêtre de dégustation et des accords.'}
            </p>
          </div>
          <button
            class="btn ghost"
            onClick={() => {
              abort.current?.abort();
              setPhase({ kind: 'pick' });
            }}
          >
            Annuler
          </button>
        </div>
      </Sheet>
    );

  const manual = () => setPhase({ kind: 'edit', mode: 'manual', labelFile: null, draft: emptyWineDraft() });

  return (
    <Sheet onClose={props.onClose} label={props.kind && props.kind !== 'cave' ? 'Ajouter une boisson' : 'Ajouter un vin'}>
      <h2>{props.kind && props.kind !== 'cave' ? 'Ajouter une boisson' : 'Ajouter un vin'}</h2>
      {phase.error && (
        <div class="notice" role="alert">
          {phase.error}
        </div>
      )}
      <div class="opts">
        {key ? (
          <>
            <label class="opt">
              <Icon name="camera" />
              <span>
                Photographier l’étiquette<small>ChatGPT lit le domaine, la cuvée, le millésime</small>
              </span>
              <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => void onFile(e.currentTarget)} />
            </label>
            <label class="opt">
              <Icon name="image" />
              <span>
                Choisir dans la galerie<small>Photo d’étiquette, capture d’une carte des vins</small>
              </span>
              <input type="file" accept="image/*" hidden onChange={(e) => void onFile(e.currentTarget)} />
            </label>
            <form
              class="opt optsearch"
              onSubmit={(e) => {
                e.preventDefault();
                if (name.trim()) void lookup(name.trim());
              }}
            >
              <Icon name="search" />
              <span>
                Chercher par le nom<small>Recherche sur le web, même avec la cuvée seule : « Château Musar 2015 », « Chimay bleue »…</small>
                <span class="addform">
                  <input class="input" value={name} placeholder="Domaine, cuvée, millésime…" aria-label="Nom à chercher" enterKeyHint="search" onInput={(e) => setName(e.currentTarget.value)} />
                  <button class="btn primary small" type="submit" disabled={!name.trim()}>
                    Chercher
                  </button>
                </span>
              </span>
            </form>
          </>
        ) : (
          <div class="notice">
            La lecture des étiquettes passe par ChatGPT : colle d’abord ta clé OpenAI dans les Réglages (elle reste sur ce téléphone).
            <button
              class="btn small"
              onClick={() => {
                props.onClose();
                setTimeout(() => navigate({ name: 'settings' }), 50);
              }}
            >
              Ouvrir les réglages
            </button>
          </div>
        )}
        <button class="opt" onClick={manual}>
          <Icon name="pen" />
          <span>Saisir à la main</span>
        </button>
      </div>
      <p class="note">Ensuite tu choisis : en cave, dégusté ailleurs, ou envie. Environ 1 centime par étiquette lue, quelques centimes par nom cherché sur le web.</p>
    </Sheet>
  );
}

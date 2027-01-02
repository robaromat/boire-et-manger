import { useEffect, useRef, useState } from 'preact/hooks';
import '../styles/recettes.css';
import type { ComponentChildren } from 'preact';
import { Icon } from '../components/Icon';
import { Sheet } from '../components/Sheet';
import { imageToDataUrl } from '../recipe/image';
import { LinkError, fetchRecipeText, normalizeUrl } from '../recipe/link';
import { MAX_IMAGES, RecipeError, readRecipe, type Recipe, type RecipeInput } from '../recipe/read';
import type { RecipeSource } from '../recettes/types';
import { settings } from '../settings/settings';

// Choisir d'où vient une recette (photo, captures, lien, texte collé) et la faire lire par ChatGPT.
// Partagé par « + Recette » (carnet) et « Recette » (courses).

export type ReadSource = { kind: 'photo'; file: File } | { kind: 'link'; url: string; host: string } | { kind: 'text' };

/** Source à noter sur la fiche du carnet. */
export const sourceForBook = (s: ReadSource): RecipeSource =>
  s.kind === 'link' ? { kind: 'link', url: s.url, label: s.host } : { kind: s.kind === 'photo' ? 'photo' : 'manual' };

export const sourceFileOf = (s: ReadSource): File | null => (s.kind === 'photo' ? s.file : null);

export function RecipeSourceSheet(props: {
  initialLink?: string;
  loadingNote: string;
  /** Autres choix, après la lecture (« Saisir à la main »). */
  extra?: ComponentChildren;
  note: string;
  onClose: () => void;
  onRead: (recipe: Recipe, source: ReadSource) => void;
}) {
  const key = settings.value.openaiKey;
  const [loading, setLoading] = useState<{ previews: string[]; what: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [link, setLink] = useState(props.initialLink ?? '');
  const [text, setText] = useState<string | null>(null); // null = zone de texte repliée
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    if (props.initialLink) void onLink(props.initialLink);
    return () => abort.current?.abort();
  }, []);

  const read = async (what: string, previews: string[], prepare: () => Promise<{ input: RecipeInput; source: ReadSource }>) => {
    const ctrl = new AbortController();
    abort.current = ctrl;
    setError(null);
    setLoading({ previews, what });
    try {
      const { input, source } = await prepare();
      if (ctrl.signal.aborted) return;
      const recipe = await readRecipe(key, input, { signal: ctrl.signal });
      if (!ctrl.signal.aborted) props.onRead(recipe, source);
    } catch (e) {
      if (ctrl.signal.aborted) return;
      setLoading(null);
      setError(e instanceof RecipeError || e instanceof LinkError ? e.message : 'Lecture impossible : ' + String(e));
    } finally {
      previews.forEach((p) => URL.revokeObjectURL(p));
    }
  };

  const onLink = async (raw: string) => {
    const url = normalizeUrl(raw);
    if (!url) return setError('Colle l’adresse complète de la page (elle commence par https://).');
    const host = new URL(url).hostname.replace(/^www\./, '');
    await read(host, [], async () => {
      const page = await fetchRecipeText(url);
      return { input: { text: page.text }, source: { kind: 'link', url: page.url ?? url, host: page.label ?? host } };
    });
  };

  const onText = async (raw: string) => {
    const t = raw.trim();
    if (/^https?:\/\/\S+$/.test(t)) return onLink(t);
    await read('Texte collé', [], async () => ({ input: { text: t.slice(0, 15000) }, source: { kind: 'text' } }));
  };

  const onFiles = async (input: HTMLInputElement) => {
    const files = [...(input.files ?? [])];
    input.value = '';
    if (!files.length) return;
    if (files.length > MAX_IMAGES) return setError(`${MAX_IMAGES} images au plus pour une recette : tu en as choisi ${files.length}.`);
    await read('Photo', files.map((f) => URL.createObjectURL(f)), async () => ({
      input: { images: await Promise.all(files.map(imageToDataUrl)) },
      source: { kind: 'photo', file: files[0]! },
    }));
  };

  if (loading) {
    const n = loading.previews.length;
    return (
      <Sheet onClose={props.onClose} label="Lecture de la recette" full>
        <div class="loading" role="status">
          {n ? <img src={loading.previews[0]} alt="Photo de la recette" /> : <p class="note">{loading.what}</p>}
          {n > 1 && <p class="note">{n} images, lues comme une seule recette</p>}
          <div class="spinner" aria-hidden="true" />
          <div>
            <b>ChatGPT lit la recette…</b>
            <p class="note">{props.loadingNote}</p>
          </div>
          <button
            class="btn ghost"
            onClick={() => {
              abort.current?.abort();
              setLoading(null);
            }}
          >
            Annuler
          </button>
        </div>
      </Sheet>
    );
  }

  return (
    <Sheet onClose={props.onClose} label="Ajouter une recette">
      <h2>Ajouter une recette</h2>
      {error && (
        <div class="notice" role="alert">
          {error}
        </div>
      )}
      <div class="opts">
        <label class="opt">
          <Icon name="camera" />
          <span>
            Prendre une photo<small>Livre, fiche manuscrite, écran</small>
          </span>
          <input type="file" accept="image/*" capture="environment" hidden onChange={(e) => void onFiles(e.currentTarget)} />
        </label>
        <label class="opt">
          <Icon name="image" />
          <span>
            Choisir dans la galerie<small>Une ou plusieurs captures de la même recette ({MAX_IMAGES} au plus)</small>
          </span>
          <input type="file" accept="image/*" multiple hidden onChange={(e) => void onFiles(e.currentTarget)} />
        </label>
        <form
          class="field"
          onSubmit={(e) => {
            e.preventDefault();
            void onLink(link);
          }}
        >
          <label for="a-link">Ou coller un lien (site de recettes, Instagram)</label>
          <div class="addform">
            <input
              id="a-link"
              type="url"
              inputMode="url"
              enterKeyHint="go"
              placeholder="https://…"
              value={link}
              onInput={(e) => setLink(e.currentTarget.value)}
            />
            <button type="submit" aria-label="Lire la recette" disabled={!link.trim()}>
              <Icon name="check" />
            </button>
          </div>
        </form>
        {text === null ? (
          <button class="opt" onClick={() => setText('')}>
            <Icon name="pen" />
            <span>
              Coller du texte<small>Légende copiée, message, e-mail</small>
            </span>
          </button>
        ) : (
          <div class="field">
            <label for="a-text">Texte de la recette</label>
            <textarea
              id="a-text"
              class="pastebox"
              rows={6}
              placeholder="Colle ici les ingrédients et les étapes"
              value={text}
              ref={(el) => {
                if (el && !text) el.focus();
              }}
              onInput={(e) => setText(e.currentTarget.value)}
            />
            <button class="btn primary block" disabled={text.trim().length < 20} onClick={() => void onText(text)}>
              Lire ce texte
            </button>
          </div>
        )}
        {props.extra}
      </div>
      <p class="note">{props.note}</p>
    </Sheet>
  );
}

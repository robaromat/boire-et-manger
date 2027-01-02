import { useState } from 'preact/hooks';
import { Icon } from '../../components/Icon';
import { Sheet } from '../../components/Sheet';
import { emptyDraft, draftFromRead } from '../../recettes/fromRead';
import type { RecipeDraft } from '../../recettes/ops';
import { navigate } from '../../router';
import { settings } from '../../settings/settings';
import { RecipeSourceSheet, sourceFileOf, sourceForBook, type ReadSource } from '../RecipeSource';
import { Editor, type EditorResult } from './Editor';

// « + Recette » : photo, captures, lien (ou menu Partager d'Android), texte collé, ou saisie à la main → fiche à vérifier.

type Phase = { kind: 'pick' } | { kind: 'edit'; draft: RecipeDraft; mode: 'read' | 'manual'; readFrom?: string; sourceFile: File | null };

const readFrom = (s: ReadSource) => (s.kind === 'photo' ? 'sur ta photo' : s.kind === 'text' ? 'dans ton texte' : `sur ${s.host}`);

export interface AddResult extends EditorResult {
  sourceFile: File | null;
}

export function AddSheet(props: { initialLink?: string; onClose: () => void; onSave: (r: AddResult) => void }) {
  const key = settings.value.openaiKey;
  const [phase, setPhase] = useState<Phase>({ kind: 'pick' });

  if (phase.kind === 'edit') {
    const sourceFile = phase.sourceFile;
    return (
      <Editor
        initial={phase.draft}
        mode={phase.mode}
        readFrom={phase.readFrom}
        onClose={props.onClose}
        onSave={(r) => props.onSave({ ...r, sourceFile })}
      />
    );
  }

  const manual = (
    <button class="opt" onClick={() => setPhase({ kind: 'edit', mode: 'manual', sourceFile: null, draft: emptyDraft() })}>
      <Icon name="pen" />
      <span>
        Saisir à la main<small>Une recette de famille, sans photo</small>
      </span>
    </button>
  );

  if (key)
    return (
      <RecipeSourceSheet
        initialLink={props.initialLink}
        loadingNote="Titre, ingrédients, étapes, portions, catégorie. Environ 10 à 40 secondes."
        extra={manual}
        note="Depuis Chrome ou Instagram, tu peux aussi partager une recette vers B&M. Tout est lu par ChatGPT (environ 1 centime par recette) ; tu vérifies avant d’enregistrer."
        onClose={props.onClose}
        onRead={(r, source) =>
          setPhase({ kind: 'edit', mode: 'read', readFrom: readFrom(source), sourceFile: sourceFileOf(source), draft: draftFromRead(r, sourceForBook(source)) })
        }
      />
    );

  return (
    <Sheet onClose={props.onClose} label="Ajouter une recette">
      <h2>Ajouter une recette</h2>
      <div class="opts">
        <div class="notice">
          La lecture des photos et des liens passe par ChatGPT : colle d’abord ta clé OpenAI dans les Réglages (elle reste sur ce
          téléphone).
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
        {manual}
      </div>
    </Sheet>
  );
}

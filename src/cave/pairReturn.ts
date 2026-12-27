import { route } from '../router';

// Retour aux accords : un vin ouvert depuis « Que boire avec… ? » ramène, par la flèche comme par le bouton Retour
// d'Android, à la liste proposée (dans la Cave ou sur la fiche recette d'où elle venait).

interface PairReturn {
  pairingId: string;
  wineId: string;
  /** Fiche recette d'origine ; absent = la Cave. */
  recipeId?: string;
  visited: boolean;
}
let ret: PairReturn | null = null;

export const rememberReturn = (r: Omit<PairReturn, 'visited'>) => void (ret = { ...r, visited: false });

/** Recette à laquelle revenir depuis la fiche `wineId`, s'il y en a une. */
export const returnRecipe = (wineId?: string) => (ret && ret.wineId === wineId ? ret.recipeId : undefined);

/** Accord à rouvrir en arrivant sur l'écran d'origine (une seule fois). */
export function takeReturn(recipeId?: string): string | null {
  if (!ret?.visited || ret.recipeId !== recipeId) return null;
  const id = ret.pairingId;
  ret = null;
  return id;
}

// Parti ailleurs (autre onglet, autre vin) : on oublie. Les Réglages, eux, s'ouvrent par-dessus.
route.subscribe((r) => {
  if (!ret || r.name !== 'tab') return;
  if (r.tab === 'cave' && r.sub === ret.wineId) ret.visited = true;
  else if (ret.recipeId ? r.tab !== 'recettes' || r.sub !== ret.recipeId : r.tab !== 'cave' || !!r.sub) ret = null;
});

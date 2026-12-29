import type { Shoe } from '../../engine/journal';
import type { Activity, PlannedSession } from './models';

/** Paire conseillée pour une séance ; `worn` : à remplacer, mais seule paire pour cet usage */
export interface ShoeHint {
  id: string;
  name: string;
  worn: boolean;
}

// shortcut: pas encore calculée, remplie par le lot Chaussures
export function recommendShoe(_s: PlannedSession, _shoes: Shoe[], _acts: Activity[]): ShoeHint | null {
  return null;
}

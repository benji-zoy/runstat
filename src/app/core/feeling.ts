import { type Legs, type Pain, type RunNote } from '../../engine/journal';

/** Ressenti d'une sortie, en mots (fiche, journal, export pour une IA). Donnée de santé : jamais dans la carte d'ami. */

/** Effort de 1 à 10 */
export const RPE_WORDS = ['Très facile', 'Facile', 'Facile', 'Modéré', 'Modéré', 'Soutenu', 'Dur', 'Très dur', 'Presque maximal', 'Maximal'] as const;
export const rpeWord = (rpe: number) => RPE_WORDS[rpe - 1] ?? '';
export const LEGS_LABELS: Record<Legs, string> = { light: 'Légères', normal: 'Normales', heavy: 'Lourdes', empty: 'Vides' };
export const PAIN_LABELS: Record<Pain, string> = { foot: 'Pied, cheville', knee: 'Genou, tibia', hip: 'Hanche, dos' };

/** « dur · jambes normales · gêne : genou, tibia » : ce qui accompagne la note sur 10, sans la note libre ; null sans ressenti */
export function feelingText(n: RunNote | undefined): string | null {
  const parts = [
    n?.rpe && rpeWord(n.rpe).toLowerCase(),
    n?.legs && `jambes ${LEGS_LABELS[n.legs].toLowerCase()}`,
    n?.pain && `gêne : ${PAIN_LABELS[n.pain].toLowerCase()}`,
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

/** Un ressenti a été saisi (le type corrigé et la paire, dans la même note, n'en sont pas un) */
export const hasFeeling = (n: RunNote | undefined): boolean => !!n && !!(n.rpe || n.legs || n.pain || n.note);

import { type PlanKind, type Step, type StepPart, isEasy, parseSteps, targetText } from '../../engine/plan/plan';
import { duration } from './format';
import type { Status } from './health';
import type { Freshness } from './insights';

/** L'accueil en mots courants : séances prévues sans notation compacte, mesures du jour dites par ce qu'elles veulent dire. */

const ZONE_WORDS = ['très facile', 'facile', 'à allure soutenue', 'assez vite', 'vite', 'très vite'];
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

function stepWords(s: Step, rest: string | null = null): string {
  const it = s.intensity;
  const size = s.target.type === 'time' && s.target.sec >= 3600 ? duration(s.target.sec) : targetText(s);
  if (rest && (!it || (it.type === 'zone' && it.zone <= 2))) return `${size} de ${rest}`;
  if (!it) return size;
  if (it.type === 'zone') return `${size} ${ZONE_WORDS[it.zone - 1]}`;
  const say = it.type === 'pace' ? mmss : String;
  const range = it.from === it.to ? `à ${say(it.from)}` : `entre ${say(it.from)} et ${say(it.to)}`;
  return it.type === 'pace' ? `${size} ${range} /km` : `${size} avec le cœur ${range} bpm`;
}

function partWords(p: StepPart): string {
  if ('step' in p) return stepWords(p.step);
  // Entre deux courses faciles, récupérer c'est marcher
  const rest = p.steps.every(isEasy) ? 'marche' : 'récupération';
  const list = p.steps.map((s, i) => stepWords(s, i > 0 ? rest : null)).join(', ');
  return `${p.repeat} fois ${p.steps.length > 2 ? `(${list})` : list}`;
}

/** Ce que `plannedWork` compte comme travail : répétitions, zone 3 ou plus, allure visée */
const isWork = (p: StepPart) => 'repeat' in p || p.step.intensity?.type === 'pace' || (p.step.intensity?.type === 'zone' && p.step.intensity.zone >= 3);

/**
 * « 5 fois 600 m vite, 4 min de récupération » : le travail d'une séance, sans l'échauffement ni le retour au calme (une séance sans
 * travail dit toutes ses étapes). Forme inconnue, répétitions imbriquées comprises : texte d'origine.
 */
export function stepsInWords(steps: string): string {
  const parts = parseSteps(steps);
  if (!parts) return steps;
  const work = parts.filter(isWork);
  return (work.length ? work : parts).map(partWords).join(', puis ');
}

/** Nom de séance : « VMA 5×(600 m Z5 / 4' Z1) » → « VMA 5 fois 600 m vite, 4 min de récupération » ; le reste inchangé */
export const nameInWords = (name: string) =>
  /\([^)]*\(/.test(name) ? name : name.replace(/\d{1,2}\s*[×x*]\s*\([^()]+\)/gi, stepsInWords);

/** Ligne sous le nom d'une séance : « 1 h 05 · 12 km, dont 6 fois 1000 m… » ; les étapes seulement si elles contiennent du travail */
export function withWork(total: string, p: { steps?: string; name: string; kind?: PlanKind }): string {
  const parts = p.steps && p.kind !== 'strength' ? parseSteps(p.steps) : null;
  if (!parts?.some(isWork)) return total;
  const words = stepsInWords(p.steps!);
  return nameInWords(p.name).includes(words) ? total : total ? `${total}, dont ${words}` : words;
}

// ---------------------------------------------------------------------------
// Forme du jour : mêmes seuils que `freshnessState`, `hrvStatus`, `rhrStatus` et `sessionLight`
// ---------------------------------------------------------------------------

const FRESH: Record<string, string> = {
  Désentraînement: 'Reposé, mais la forme baisse un peu',
  Frais: 'Peu de fatigue : idéal pour une course',
  Neutre: 'Bon équilibre',
  Productif: 'Fatigue qui fait progresser',
  Surcharge: 'Beaucoup de fatigue',
};
const HRV: Record<string, string> = {
  Basse: 'Fatigue ou stress marqués',
  Déséquilibrée: 'Fatigue ou stress',
  Élevée: 'Bonne récupération, ou repos inhabituel',
  Équilibrée: 'Dans tes habitudes',
};

export const freshWords = (f: Freshness) => FRESH[f.label] ?? f.text;
export const hrvWords = (s: Status) => HRV[s.label] ?? s.text;
export const rhrWords = (s: Status) =>
  s.tone === 'critical' ? 'Nettement en hausse' : s.tone === 'warning' ? 'En hausse' : 'Rien à signaler';
export const readinessWords = (score: number) => (score < 35 ? 'Récup très basse' : score < 50 ? 'Récup basse' : 'Récup suffisante');

export interface Term {
  title: string;
  text: string;
}

/** Explications au toucher (`ui/term.ts`) */
export const TERMS = {
  hrv: { title: 'VFC (variabilité cardiaque)', text: 'Les petits écarts de temps entre tes battements, la nuit, en moyenne sur 7 jours. Seul compte l’écart avec tes propres habitudes : une baisse peut venir de la fatigue, du stress ou d’un début de maladie.' },
  rhr: { title: 'Cœur au repos', text: 'Tes battements par minute au repos, en moyenne sur 7 jours. Entre parenthèses : l’écart avec les 30 jours d’avant. Une hausse de plus de 3 est un signe de fatigue.' },
  fresh: { title: 'Fraîcheur', text: 'Ton entraînement des six dernières semaines moins celui de la dernière. Positive, tu es reposé ; négative, tu portes la fatigue de tes séances. Au-dessus de 15, le repos dure et la forme commence à baisser.' },
  readiness: { title: 'Préparation', text: 'Une note de récupération sur 100, d’après ton cœur pendant la nuit et ton sommeil. Le signe ≈ : estimée par RunStat, quand ta montre ne la donne pas.' },
} satisfies Record<string, Term>;

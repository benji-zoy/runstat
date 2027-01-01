/**
 * Quel modèle de prédiction a raison pour toi : pour chaque course passée courue à fond, ce que chaque modèle annonçait la
 * veille avec les seules sorties connues ce jour-là, face au temps réel. Route et trail à part. La prédiction de la montre
 * n'a pas d'historique : elle n'est pas notée. Calcul pur ; gardé en cache par `HistoryService.raceChecks`.
 * Information seulement : pondérer le consensus par ces erreurs, essayé course après course, ne réduisait pas son erreur.
 */
import { Activity, Athlete, Goal } from './models';
import { ModelKey, consensus, goalContext, roadModels, trailModels } from './goals';
import { SessionType, raceDistance } from './science';
import { isTrailRun } from './durability';
import { fixed, num } from './format';
import { addDays, parseDay } from './stats';

/** En dessous, aucun classement : deux courses ne départagent pas des modèles */
export const MIN_RACES = 3;
/** Écart d'erreur sous lequel deux modèles se valent : le reste est du hasard sur quelques courses */
const CLEAR_LEAD = 0.01;
/** Biais moyen sous lequel un modèle n'est dit ni optimiste ni prudent */
const BIAS_NOISE = 0.005;

export type NotedKey = ModelKey | 'consensus';
export const MODEL_LABELS: Record<NotedKey, string> = {
  consensus: 'Consensus de RunStat',
  coros: 'Coros',
  reference: 'Course de référence projetée',
  vdot: 'VDOT de Daniels',
  riegel: 'Riegel pondéré',
  vdotEf: 'VDOT actualisé (EF)',
  cs: 'Vitesse critique',
  tanda: 'Tanda',
  vickers: 'Vickers',
  trails: 'Tes trails extrapolés',
  roadCoef: 'Niveau route × coefficient trail',
  ultra: 'Simulation à FC d\'ultra',
  fromRoad: 'Depuis la route',
};

export interface RaceCheck {
  trail: boolean;
  /** Erreur relative par modèle : annoncé / réel − 1 (négatif = trop optimiste) */
  errors: Partial<Record<NotedKey, number>>;
}

/**
 * Course qui dit quelque chose des modèles : classée course, du 5 km à 50 km sur route, et courue à fond d'après ce que
 * l'appli sait : poids pas réduit à la main (`raceWeights`), effort ressenti d'au moins 7 sur 10, et sur route FC moyenne
 * d'au moins 80 % de la FC max (le seuil « soutenu » de `classify`). Ressenti ou FC absents : on la garde.
 */
export function countsAsTest(a: Activity, types: Map<string, SessionType>, athlete: Athlete): boolean {
  if (types.get(a.id) !== 'race' || a.kind === 'indoor' || (athlete.raceWeights?.[a.id] ?? 1) < 1 || (a.journal?.rpe ?? 10) < 7) return false;
  if (isTrailRun(a)) return true;
  const m = raceDistance(a);
  return m >= 4900 && m <= 50_000 && (!a.avgHr || a.avgHr >= 0.8 * athlete.hrMax);
}

/** Chaque modèle la veille de la course `a`, face à `sec` ; null si aucun ne pouvait se prononcer */
export function raceCheck(a: Activity, sec: number, acts: Activity[], types: Map<string, SessionType>, athlete: Athlete): RaceCheck | null {
  const date = a.date.slice(0, 10);
  const trail = isTrailRun(a);
  const goal: Goal = {
    id: 'probe', name: '', date, kind: trail ? 'trail' : 'road', distanceKm: trail ? a.distanceKm : raceDistance(a) / 1000,
    ...(trail && { elevGain: a.elevGain ?? 0, elevLoss: a.elevLoss ?? a.elevGain ?? 0 }),
  };
  const ctx = goalContext(goal, acts, types, athlete, addDays(parseDay(date), -1), {}, null);
  const models = trail ? trailModels(goal, ctx) : roadModels(goal, ctx);
  const all = consensus(models);
  if (!all) return null;
  const errors: RaceCheck['errors'] = { consensus: all.seconds / sec - 1 };
  // Une famille peut compter plusieurs estimations (un trail chacune) : leur propre consensus
  for (const key of new Set(models.map((m) => m.key))) errors[key] = consensus(models.filter((m) => m.key === key))!.seconds / sec - 1;
  return { trail, errors };
}

export interface ModelAccuracy {
  key: NotedKey;
  label: string;
  races: number;
  /** Erreur typique (moyenne des écarts, sans leur signe) ; null sous `MIN_RACES` courses */
  error: number | null;
  /** « trop optimiste de 2 % » ; null sous `MIN_RACES` courses */
  bias: string | null;
}

export interface AccuracyReport {
  races: number;
  /** La conclusion en une phrase */
  title: string;
  /** Du plus juste au moins juste, puis les modèles trop peu notés ; vide sous `MIN_RACES` courses */
  rows: ModelAccuracy[];
}

const mean = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
const pct = (x: number) => `${fixed(x * 100, 1)} %`;

function biasText(bias: number): string {
  if (Math.abs(bias) < BIAS_NOISE) return 'sans penchant';
  return `trop ${bias < 0 ? 'optimiste' : 'prudent'} de ${pct(Math.abs(bias))}`;
}

/** Note de chaque modèle sur les courses d'une surface */
export function accuracyReport(checks: RaceCheck[], trail: boolean): AccuracyReport {
  const list = checks.filter((c) => c.trail === trail);
  const where = trail ? 'En trail' : 'Sur route';
  const races = list.length;
  if (races < MIN_RACES) {
    const have = races === 0 ? 'aucune' : races === 1 ? 'une seule' : `${races}`;
    return { races, rows: [], title: `${where}, trop peu de courses pour juger les modèles : ${have} pour l'instant, il en faut ${MIN_RACES}.` };
  }
  const rows = (Object.keys(MODEL_LABELS) as NotedKey[]).flatMap((key): ModelAccuracy[] => {
    const errors = list.map((c) => c.errors[key]).filter((e) => e !== undefined);
    if (!errors.length) return [];
    const enough = errors.length >= MIN_RACES;
    return [{
      key, label: MODEL_LABELS[key], races: errors.length,
      error: enough ? mean(errors.map(Math.abs)) : null, bias: enough ? biasText(mean(errors)) : null,
    }];
  }).sort((a, b) => (a.error ?? Infinity) - (b.error ?? Infinity) || b.races - a.races);

  // Un modèle noté sur moins de la moitié des courses n'a pas passé la même épreuve que les autres : jamais nommé premier
  const [first, second] = rows.filter((r) => r.key !== 'consensus' && r.error !== null && r.races >= races / 2);
  const all = rows.find((r) => r.key === 'consensus')!;
  const title = first && second && second.error! - first.error! >= CLEAR_LEAD
    ? `${where}, « ${first.label} » est le modèle le plus juste pour toi : ${pct(first.error!)} d'erreur typique sur ${num(first.races)} courses.`
    : `${where}, aucun modèle ne se détache ; leur consensus se trompe de ${pct(all.error!)} en moyenne sur ${num(races)} courses.`;
  return { races, title, rows };
}

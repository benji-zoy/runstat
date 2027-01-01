import type { Pain } from '../../engine/journal';
import type { PlanKind } from '../../engine/plan/plan';
import { STALE_DAYS, dataAge, daysBetween } from './freshness';
import { healthNow, hrvStatus, readinessFor, rhrStatus, sleepDebt } from './health';
import { freshnessState, pmc } from './insights';
import { Activity, Health } from './models';
import { LightColor, SessionLight, sessionLight } from './plan-view';
import type { SessionType } from './science';
import { parseDay } from './stats';

/**
 * Feu du jour : santé, fraîcheur et ressenti des derniers jours, avec sa raison en une phrase. La règle de couleur est celle du
 * feu d'une séance (`sessionLight`, plan-view.ts) ; ici, on rassemble les signaux et on les dit.
 */
export interface DayLight extends SessionLight {
  /** « Feu vert » */
  label: string;
  /** « Séance normale : bonne nuit, jambes légères. » */
  reason: string;
}

export interface DayLightInput {
  today: Date;
  /** Nature de la séance prévue aujourd'hui ; null sans séance */
  kind: PlanKind | null;
  health: Health | null;
  acts: Activity[];
  types: Map<string, SessionType>;
}

/** Une gêne notée deux fois dans ce délai (jours) revient : signal net */
const PAIN_BACK_DAYS = 10;
/** Footing noté à partir de cette note : anormalement dur */
export const HARD_EASY_RPE = 7;
/** Nuit (min) à partir de laquelle elle compte comme bonne */
const GOOD_NIGHT = 420;
const PAIN_LABELS: Record<Pain, string> = { foot: 'au pied ou à la cheville', knee: 'au genou ou au tibia', hip: 'à la hanche ou au dos' };
const LABELS: Record<LightColor, string> = { green: 'Feu vert', orange: 'Feu orange', red: 'Feu rouge' };

const ago = (n: number) => (n === 0 ? 'aujourd’hui' : n === 1 ? 'hier' : `il y a ${n} jours`);

/** Signaux de la dernière note de sortie, si elle a STALE_DAYS jours au plus : une note plus récente sans gêne efface la précédente */
export function noteSignals(acts: Activity[], types: Map<string, SessionType>, today: Date): { strong: string[]; weak: string[]; lightLegs: boolean } | null {
  const noted = acts.filter((a) => a.journal && (a.journal.rpe || a.journal.legs || a.journal.pain));
  const last = noted.at(-1);
  if (!last) return null;
  const days = daysBetween(parseDay(last.date), today);
  if (days > STALE_DAYS) return null;
  const { rpe, legs, pain } = last.journal!;
  const strong: string[] = [], weak: string[] = [];
  if (pain) {
    const again = noted.slice(0, -1).some((a) => a.journal!.pain === pain && daysBetween(parseDay(a.date), today) <= PAIN_BACK_DAYS);
    (again ? strong : weak).push(`gêne ${PAIN_LABELS[pain]} ${again ? 'qui revient' : `notée ${ago(days)}`}`);
  }
  if (legs === 'empty') strong.push(`jambes vides ${ago(days)}`);
  else if (legs === 'heavy') weak.push(`jambes lourdes ${ago(days)}`);
  const type = types.get(last.id);
  if (rpe && rpe >= HARD_EASY_RPE && (type === 'easy' || type === 'recovery')) weak.push(`footing ressenti dur ${ago(days)} (${rpe}/10)`);
  return { strong, weak, lightLegs: legs === 'light' };
}

export function dayLight(i: DayLightInput): DayLight | null {
  const now = i.health ? healthNow(i.health) : null;
  // Montre pas portée depuis plus de trois jours : la santé ne dit plus rien du jour
  const health = now && !dataAge(now.date, i.today)!.stale ? now : null;
  const load = pmc(i.acts, i.today).at(-1);
  const trained = !!load && load.ctl >= 1;
  const notes = noteSignals(i.acts, i.types, i.today);
  if (!health && !trained && !notes) return null;

  const fresh = trained ? freshnessState(load.tsb) : freshnessState(0);
  const hrv = health && hrvStatus(health.hrv);
  const base = sessionLight({
    kind: i.kind ?? 'easy',
    fresh,
    hrv: hrv?.tone,
    rhr: health && rhrStatus(health.rhr)?.tone,
    readiness: health && readinessFor(i.health!, health.date)?.score,
    sleepAvg: health && sleepDebt(i.health!, health.date)?.avg,
    notes,
  });

  const rested = fresh.label === 'Désentraînement';
  const good: string[] = [];
  if (health && dataAge(health.date, i.today)!.days <= 1 && (health.day.sleepMin ?? 0) >= GOOD_NIGHT) good.push('bonne nuit');
  if (notes?.lightLegs) good.push('jambes légères');
  if (trained && (rested || fresh.label === 'Frais')) good.push(rested && !i.kind ? 'tu as levé le pied' : 'peu de fatigue accumulée');
  if (hrv?.tone === 'good') good.push('récupération dans tes habitudes');
  const parts = base.color === 'green' ? (good.length ? good.slice(0, 2) : ['rien ne te freine']) : base.reasons.slice(0, 2);
  const advice = base.color === 'red' ? 'récupère d’abord'
    : base.color === 'orange' ? (i.kind ? 'allège la séance' : 'reste facile')
    : i.kind ? 'séance normale' : rested ? 'reprends en douceur' : 'journée normale';
  const text = `${advice} : ${parts.join(', ')}.`;
  return { ...base, label: LABELS[base.color], reason: text.charAt(0).toUpperCase() + text.slice(1) };
}

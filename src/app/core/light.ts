import type { Pause } from '../../engine/journal';
import type { PlanKind } from '../../engine/plan/plan';
import { PAIN_AT } from './feeling';
import { STALE_DAYS, dataAge, daysBetween } from './freshness';
import { healthNow, hrvStatus, readinessFor, rhrStatus, sleepDebt } from './health';
import { freshnessState, pmc } from './insights';
import { Activity, Health } from './models';
import { STOP_DAYS, comeback, injuriesOf } from './pause';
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
  /** Arrêts déclarés (core/pause.ts) */
  pauses?: readonly Pause[];
}

/** Une gêne notée deux fois dans ce délai (jours) revient : signal net */
export const PAIN_BACK_DAYS = 10;
/** Footing noté à partir de cette note : anormalement dur */
export const HARD_EASY_RPE = 7;
/** Nuit (min) à partir de laquelle elle compte comme bonne */
const GOOD_NIGHT = 420;
const LABELS: Record<LightColor, string> = { green: 'Feu vert', orange: 'Feu orange', red: 'Feu rouge' };

const ago = (n: number) => (n === 0 ? 'aujourd’hui' : n === 1 ? 'hier' : `il y a ${n} jours`);

/**
 * Signaux de la dernière note de sortie, si elle a STALE_DAYS jours au plus : une note plus récente sans gêne efface la précédente.
 * Une gêne suivie d'un arrêt reste active jusqu'à une sortie notée sans gêne ou la fin de la pause (sans note, deux semaines
 * après la reprise). `stop` : gêne qui revient, mieux vaut s'arrêter.
 */
export function noteSignals(acts: Activity[], types: Map<string, SessionType>, today: Date, pauses: readonly Pause[] = []): { strong: string[]; weak: string[]; lightLegs: boolean; stop: boolean } | null {
  const noted = acts.filter((a) => a.journal && (a.journal.rpe || a.journal.legs || a.journal.pain));
  const last = noted.at(-1);
  if (!last) return null;
  const days = daysBetween(parseDay(last.date), today);
  const recent = days <= STALE_DAYS;
  const { rpe, legs } = last.journal!;
  const after = acts.find((a) => a.date > last.date);
  const stopped = daysBetween(parseDay(last.date), after ? parseDay(after.date) : today) > STALE_DAYS && (!after || daysBetween(parseDay(after.date), today) <= STOP_DAYS);
  const healed = injuriesOf(pauses).some((p) => p.until && p.until >= last.date);
  const pain = (recent || stopped) && !healed ? last.journal!.pain : undefined;
  if (!recent && !pain) return null;
  const strong: string[] = [], weak: string[] = [];
  let stop = false;
  if (pain) {
    const again = noted.slice(0, -1).some((a) => a.journal!.pain === pain && daysBetween(parseDay(a.date), parseDay(last.date)) <= PAIN_BACK_DAYS);
    stop = again;
    (again ? strong : weak).push(`gêne ${PAIN_AT[pain]} ${again ? 'qui revient' : `notée ${ago(days)}`}`);
  }
  if (!recent) return { strong, weak, lightLegs: false, stop };
  if (legs === 'empty') strong.push(`jambes vides ${ago(days)}`);
  else if (legs === 'heavy') weak.push(`jambes lourdes ${ago(days)}`);
  const type = types.get(last.id);
  if (rpe && rpe >= HARD_EASY_RPE && (type === 'easy' || type === 'recovery')) weak.push(`footing ressenti dur ${ago(days)} (${rpe}/10)`);
  return { strong, weak, lightLegs: legs === 'light', stop };
}

export function dayLight(i: DayLightInput): DayLight | null {
  const now = i.health ? healthNow(i.health) : null;
  // Montre pas portée depuis plus de trois jours : la santé ne dit plus rien du jour
  const health = now && !dataAge(now.date, i.today)!.stale ? now : null;
  const load = pmc(i.acts, i.today).at(-1);
  const trained = !!load && load.ctl >= 1;
  const notes = noteSignals(i.acts, i.types, i.today, i.pauses);
  if (!health && !trained && !notes) return null;

  const fresh = trained ? freshnessState(load.tsb) : freshnessState(0);
  const hrv = health && hrvStatus(health.hrv);
  const rhr = health && rhrStatus(health.rhr);
  const ready = health && readinessFor(i.health!, health.date);
  // Note estimée par RunStat : face à une VFC et un cœur au repos normaux, elle ne freine pas un footing
  const trusted = ready && !(ready.estimated && (i.kind ?? 'easy') === 'easy' && (hrv?.tone === 'good' || hrv?.tone === 'neutral') && rhr?.tone === 'good');
  const light = sessionLight({
    kind: i.kind ?? 'easy',
    fresh,
    hrv: hrv?.tone,
    rhr: rhr?.tone,
    readiness: trusted ? ready.score : null,
    sleepAvg: health && sleepDebt(i.health!, health.date)?.avg,
    notes,
  });
  // Après un arrêt, une séance dure n'est jamais « verte »
  const back = comeback(i.acts, i.pauses ?? [], i.today);
  const ease = !!back && light.color !== 'red' && !!i.kind && ['quality', 'long', 'race'].includes(i.kind);
  const base: SessionLight = ease
    ? {
        ...light, color: 'orange', title: 'Feu orange : reprends en douceur',
        reasons: [`${back.days} jours d’arrêt`, ...(light.color === 'green' ? [] : light.reasons)],
        planB: i.kind === 'race' ? light.planB ?? 'Pars très prudemment, ou laisse passer cette course.' : 'Un footing facile de 20 à 30 min à la place ; la séance dure attendra.',
      }
    : light;

  const rested = fresh.label === 'Désentraînement' || (!!back && fresh.label === 'Frais');
  const good: string[] = [];
  if (health && dataAge(health.date, i.today)!.days <= 1 && (health.day.sleepMin ?? 0) >= GOOD_NIGHT) good.push('bonne nuit');
  if (notes?.lightLegs) good.push('jambes légères');
  if (trained && (rested || fresh.label === 'Frais')) good.push(rested && !i.kind ? 'tu as levé le pied' : 'peu de fatigue accumulée');
  if (hrv?.tone === 'good') good.push('récupération dans tes habitudes');
  const parts = base.color === 'green' ? (good.length ? good.slice(0, 2) : ['rien ne te freine']) : base.reasons.slice(0, 2);
  const advice = notes?.stop ? 'arrête-toi quelques jours'
    : base.color === 'red' ? 'récupère d’abord'
    : ease ? 'reprends en douceur'
    : base.color === 'orange' ? (i.kind ? 'allège la séance' : 'reste facile')
    : back ? 'reprends en douceur' : i.kind ? 'séance normale' : rested ? 'reprends en douceur' : 'journée normale';
  const text = `${advice} : ${parts.join(', ')}.`;
  return { ...base, label: LABELS[base.color], reason: text.charAt(0).toUpperCase() + text.slice(1) };
}

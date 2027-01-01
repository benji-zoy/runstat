import { PAINS, type Pain } from '../../engine/journal';
import { PAIN_AT } from './feeling';
import { daysBetween } from './freshness';
import { PAIN_BACK_DAYS } from './light';
import { Activity } from './models';
import { dailyLoads } from './science';
import { addDays, dayMs, parseDay } from './stats';

/** Gênes notées après les sorties (Comprendre › Charge). Donnée de santé, et un constat seulement : ni diagnostic, ni cause. */
export interface PainLog {
  /** Sorties avec une gêne, de la plus récente à la plus ancienne */
  runs: Activity[];
  /** Zones, de la plus notée à la moins notée ; `back` : notée deux fois à PAIN_BACK_DAYS jours d'écart au plus */
  zones: { pain: Pain; runs: Activity[]; back: boolean }[];
  /** Le constat, en une ou plusieurs phrases ; null sans gêne */
  text: string | null;
}

/** En dessous, rien à conclure */
const MIN_RUNS = 3;
/** Charge de la semaine face à l'habitude : même seuil que « charge en hausse » (`loadState`) */
const HIGH_LOAD = 1.3;

/** Charge des 7 jours d'avant ÷ moyenne par semaine des 4 précédentes ; null sans ces cinq semaines d'historique ou sans charge */
function loadBefore(acts: Activity[], date: string): number | null {
  const d = parseDay(date);
  if (dayMs(acts[0].date) > addDays(d, -35).getTime()) return null;
  const sum = (from: number, to: number) => dailyLoads(acts, addDays(d, from), addDays(d, to), (a) => a.trainingLoad ?? null).reduce((s, x) => s + x, 0);
  const usual = sum(-35, -8) / 4;
  return usual > 0 ? sum(-7, -1) / usual : null;
}

export function painLog(acts: Activity[], from: Date, to: Date): PainLog {
  const runs = acts.filter((a) => a.journal?.pain && dayMs(a.date) >= from.getTime() && dayMs(a.date) <= to.getTime());
  const zones = PAINS.map((pain) => {
    const own = runs.filter((a) => a.journal!.pain === pain);
    const back = own.some((a, k) => {
      const gap = k ? daysBetween(parseDay(own[k - 1].date), parseDay(a.date)) : 0;
      return gap > 0 && gap <= PAIN_BACK_DAYS;
    });
    return { pain, runs: own, back };
  }).filter((z) => z.runs.length).sort((a, b) => b.runs.length - a.runs.length);
  return { runs: [...runs].reverse(), zones, text: runs.length ? painText(acts, runs, zones) : null };
}

function painText(acts: Activity[], runs: Activity[], zones: PainLog['zones']): string {
  const where = zones.map((z) => `${PAIN_AT[z.pain]}${zones.length > 1 ? ` (${z.runs.length})` : ''}`).join(', ');
  const head = `Gêne notée sur ${runs.length} sortie${runs.length > 1 ? 's' : ''} : ${where}.`;
  if (runs.length < MIN_RUNS) return `${head} Trop peu pour en conclure quoi que ce soit.`;
  const back = zones.filter((z) => z.back).map((z) => PAIN_AT[z.pain]);
  const loads = runs.map((a) => loadBefore(acts, a.date)).filter((x): x is number => x !== null);
  const high = loads.filter((x) => x > HIGH_LOAD).length;
  return [
    head,
    back.length ? `Elle revient ${back.join(', ')} : notée au moins deux fois en ${PAIN_BACK_DAYS} jours.` : `Aucune zone notée deux fois en ${PAIN_BACK_DAYS} jours.`,
    loads.length >= MIN_RUNS
      ? `Charge des 7 jours d'avant au-dessus de ton habitude (+30 % ou plus face aux 4 semaines précédentes) : ${high ? `${high} fois sur ${loads.length}` : 'jamais'}.`
      : '',
  ].filter(Boolean).join(' ');
}

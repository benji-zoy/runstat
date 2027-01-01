import { COACH_VERSION, CoachCard, CoachDay, CoachWeek } from '../../engine/social/coach';
import type { PlanMatch } from '../../engine/plan/match';
import { sessionKey } from '../../engine/plan/links';
import { PAIN_AT } from './feeling';
import { day } from './format';
import { Activity, PlannedSession } from './models';
import type { SessionType } from './science';
import { addDays, isoDay, parseDay, startOfWeek } from './stats';

/**
 * Accès coach : ce que l'athlète envoie (`buildCoachCard`, src/engine/social/coach.ts) et ce qu'en lit le coach
 * (`athleteStatus`). Fonctions pures.
 */

export interface CoachInput {
  acts: Activity[];
  types: Map<string, SessionType>;
  match: PlanMatch | null;
  /** Calendrier des séances (pour les durées prévues) */
  calendar: PlannedSession[];
  race: CoachCard['race'] | null;
  /** Au moins un accord santé : ressenti et gênes joints */
  health: boolean;
  today: Date;
}

const DONE = ['done', 'adapted'];
const round = (v: number) => Math.round(v * 10) / 10;

export function buildCoachCard(input: CoachInput, updatedAt: string): CoachCard {
  const { acts, match, today } = input;
  const now = isoDay(today);
  const byId = new Map(acts.map((a) => [a.id, a]));
  const planned = new Map(input.calendar.map((p) => [sessionKey(p.date, p.name), p]));
  const sessions = match?.sessions ?? [];
  const typeOf = (a: Activity) => input.types.get(a.id) ?? 'easy';

  const monday = startOfWeek(today);
  const weeks: CoachWeek[] = [];
  for (let i = 7; i >= 0; i--) {
    const from = isoDay(addDays(monday, -7 * i));
    const to = isoDay(addDays(monday, -7 * i + 6));
    const runs = acts.filter((a) => a.date >= from && a.date <= to);
    const due = sessions.filter((s) => s.date >= from && s.date <= to && s.kind !== 'strength' && s.kind !== 'other' && s.state !== 'paused');
    weeks.push({
      w: from,
      km: round(runs.reduce((t, a) => t + a.distanceKm, 0)),
      min: Math.round(runs.reduce((t, a) => t + a.durationSec, 0) / 60),
      runs: runs.length,
      planned: due.length,
      done: due.filter((s) => DONE.includes(s.state)).length,
      missed: due.filter((s) => s.state === 'missed' || s.state === 'skipped').length,
    });
  }

  /** Ressenti des sorties : effort le plus fort, première gêne */
  const felt = (runs: Activity[]): Pick<CoachDay, 'effort' | 'pain'> => {
    if (!input.health) return {};
    const effort = Math.max(0, ...runs.map((a) => a.journal?.rpe ?? 0));
    const pain = runs.find((a) => a.journal?.pain)?.journal?.pain;
    return { ...(effort ? { effort } : {}), ...(pain ? { pain } : {}) };
  };
  const done = (runs: Activity[]) => ({
    min: Math.round(runs.reduce((t, a) => t + a.durationSec, 0) / 60),
    km: round(runs.reduce((t, a) => t + a.distanceKm, 0)),
  });

  const since = isoDay(addDays(today, -13));
  const recent: CoachDay[] = [];
  for (const s of sessions) {
    const runs = s.runs.map((id) => byId.get(id)).filter((a) => a !== undefined);
    const date = runs[0]?.date ?? s.date;
    if (date < since || date > now || s.state === 'upcoming' || (s.state === 'paused' && !input.health)) continue;
    const p = planned.get(s.key);
    const volume = runs.length ? done(runs) : { min: p?.durationSec ? Math.round(p.durationSec / 60) : null, km: p?.distanceKm ?? null };
    recent.push({ date, type: s.kind, ...volume, state: s.state, ...felt(runs) });
  }
  for (const a of acts) {
    if (a.date < since || a.date > now || match?.byRun.has(a.id)) continue;
    recent.push({ date: a.date, type: typeOf(a), ...done([a]), state: 'unplanned', ...felt([a]) });
  }

  const until = isoDay(addDays(today, 13));
  const card: CoachCard = {
    v: COACH_VERSION,
    updatedAt,
    weeks,
    recent: recent.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 60),
    upcoming: sessions
      .filter((s) => s.state === 'upcoming' && s.date >= now && s.date <= until)
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(0, 40)
      .map((s) => {
        const sec = planned.get(s.key)?.durationSec;
        return { date: s.date, type: s.kind, min: sec ? Math.round(sec / 60) : null };
      }),
  };
  if (input.race) card.race = input.race;
  return card;
}

export interface AthleteStatus {
  /** 0 gêne récente, 1 séances manquées, 2 rien à signaler, 3 aucun suivi reçu */
  rank: 0 | 1 | 2 | 3;
  /** Départage à rang égal, le plus grand d'abord */
  weight: number;
  reason: string;
}

/** Pourquoi regarder cet athlète, d'après les 14 derniers jours (à la date du coach : un suivi ancien n'alerte plus) */
export function athleteStatus(card: CoachCard | null, today: Date): AthleteStatus {
  if (!card) return { rank: 3, weight: 0, reason: 'Pas encore de suivi reçu' };
  const since = isoDay(addDays(today, -13));
  const recent = card.recent.filter((d) => d.date >= since);
  const missed = recent.filter((d) => d.state === 'missed' || d.state === 'skipped').length;
  const missedText = missed ? `${missed} séance${missed > 1 ? 's' : ''} non faite${missed > 1 ? 's' : ''} en 14 jours` : '';
  const pain = recent.filter((d) => d.pain).sort((a, b) => b.date.localeCompare(a.date))[0];
  if (pain?.pain) {
    const reason = `Gêne ${PAIN_AT[pain.pain]} le ${day(parseDay(pain.date))}${missedText ? ' · ' + missedText : ''}`;
    return { rank: 0, weight: parseDay(pain.date).getTime(), reason };
  }
  // Blessure déclarée (accord santé) : passe avant des séances non faites
  if (recent.some((d) => d.state === 'paused')) return { rank: 0, weight: 0, reason: 'En pause, blessure déclarée' };
  if (missed) return { rank: 1, weight: missed, reason: missedText };
  if (!recent.length) return { rank: 2, weight: 1, reason: 'Aucune sortie en 14 jours' };
  return { rank: 2, weight: 0, reason: 'Rien à signaler' };
}

export const byUrgency = (a: AthleteStatus, b: AthleteStatus) => a.rank - b.rank || b.weight - a.weight;

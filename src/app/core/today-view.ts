import type { SessionMatch } from '../../engine/plan/match';
import type { FriendWithCard } from './friends.service';
import { daysBetween } from './freshness';
import { clock, km, num } from './format';
import type { Activity } from './models';
import { isoDay, parseDay } from './stats';

/** Ce que dit l'écran Aujourd'hui selon le moment : fonctions pures autour des calculs existants. */

export type Moment = 'stale' | 'before' | 'after' | 'sunday' | 'paused' | 'stopped';

export interface MomentInput {
  /** Données en retard (ScienceService.frozen) */
  frozen: boolean;
  sunday: boolean;
  /** Une sortie a été faite aujourd'hui ; elle réalise une séance prévue ; c'est une course */
  ran: boolean;
  linked: boolean;
  race: boolean;
  /** Séance de course encore à faire aujourd'hui */
  left: boolean;
  /** La semaine a des séances de course prévues */
  planned: boolean;
  /** Blessure en cours ; longue absence pas encore expliquée (core/pause.ts) */
  paused?: boolean;
  stopped?: boolean;
}

/** Une course faite le dimanche garde son verdict : le bilan de la semaine attend dans Plan */
export function momentOf(i: MomentInput): Moment {
  if (i.paused) return 'paused';
  if (i.frozen) return 'stale';
  if (i.stopped) return 'stopped';
  if (i.sunday && !i.left && i.planned && !i.race) return 'sunday';
  return i.ran && (i.linked || !i.left) ? 'after' : 'before';
}

const weekday = new Intl.DateTimeFormat('fr-FR', { weekday: 'long' });
const dayMonth = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long' });

/** « mardi » pour un jour des six derniers ou prochains (`near`), sinon « le 12 janvier » */
export const dayRef = (d: Date, near: boolean) => (near ? weekday.format(d) : `le ${dayMonth.format(d)}`);
/** « jusqu'à mardi », « jusqu'au 12 janvier » */
export const untilDay = (d: Date, near: boolean) => (near ? `jusqu’à ${weekday.format(d)}` : `jusqu’au ${dayMonth.format(d)}`);
export const frozenAt = (d: Date) => `Figée au ${dayMonth.format(d)}`;
/** « demain », « jeudi », « le 12 janvier » */
export function nextDay(date: string, today: Date): string {
  const n = daysBetween(today, parseDay(date));
  return n === 1 ? 'demain' : dayRef(parseDay(date), n <= 6);
}

/** Année à raconter du 26 décembre au 6 janvier, sinon null */
export function yearInReview(today: Date): number | null {
  const m = today.getMonth(), d = today.getDate();
  return m === 11 && d >= 26 ? today.getFullYear() : m === 0 && d <= 6 ? today.getFullYear() - 1 : null;
}

export interface BlocksVerdict {
  /** « Bonne allure 3 fois sur 3 » */
  title: string;
  /** Allure moyenne des blocs faits (s/km) */
  pace: number;
  /** Dernier bloc face au premier, seulement entre blocs de même consigne */
  last: string | null;
}

/** Écart d'allure (s/km) en deçà duquel deux blocs se valent */
const SAME_PACE = 3;

/** Verdict d'une séance structurée faite ; null sans au moins deux blocs jugés */
export function blocksVerdict(match: Pick<SessionMatch, 'completion'> | null): BlocksVerdict | null {
  const checks = match?.completion?.checks ?? [];
  const judged = checks.filter((c) => c.status !== 'free');
  const done = checks.flatMap((c) => (c.done ? [c.done] : []));
  if (judged.length < 2 || !done.length) return null;
  const ok = judged.filter((c) => c.status === 'ok').length;
  const byPace = judged.every((c) => c.planned.pace);
  const m = done.reduce((t, b) => t + b.m, 0);
  const same = new Set(checks.map((c) => `${c.planned.sec}|${c.planned.m}`)).size === 1;
  const first = done[0], end = done.at(-1)!;
  const gap = end.pace - first.pace;
  return {
    title: `${byPace ? 'Bonne allure' : 'Bonne intensité'} ${ok} fois sur ${judged.length}`,
    pace: m ? done.reduce((t, b) => t + b.sec, 0) / (m / 1000) : first.pace,
    last: same && done.length >= 2
      ? `Dernier effort à ${clock(Math.round(end.pace))} : ${gap <= -SAME_PACE ? 'tu as fini plus vite que tu n’as commencé' : gap >= SAME_PACE ? 'tu as ralenti sur la fin' : 'allure tenue jusqu’au bout'}.`
      : null,
  };
}

/** « Bonne semaine, plan suivi à 92 % » */
export function weekTitle(done: number, planned: number): string {
  const pct = Math.round((100 * done) / Math.max(1, planned));
  return `${pct >= 80 ? 'Bonne semaine, plan' : 'Plan'} suivi à ${pct} %`;
}

/** « Semaine allégée : 38 km, 4 séances », face aux km prévus cette semaine */
export function nextWeekTitle(next: { km: number; sessions: number }, thisKm: number): string {
  const kind = thisKm && next.km < 0.85 * thisKm ? 'Semaine allégée' : thisKm && next.km > 1.1 * thisKm ? 'Semaine plus chargée' : 'Même volume';
  return `${kind} : ${num(next.km)} km, ${next.sessions} séance${next.sessions > 1 ? 's' : ''}`;
}

export interface FriendRun {
  id: string;
  name: string;
  /** « a couru 12 km hier » */
  text: string;
  date: string;
}

/** Sortie la plus récente d'un ami (deux jours au plus), d'après sa carte */
export function friendRun(cards: FriendWithCard[] | null, today: Date): FriendRun | null {
  const runs = (cards ?? []).flatMap((f) => (f.card?.volume?.days ?? [])
    .filter((d) => d.runs && d.km >= 1 && d.d <= isoDay(today) && daysBetween(parseDay(d.d), today) <= 2)
    .map((d) => ({ id: f.id, name: f.name, date: d.d, km: d.km })));
  const last = runs.sort((a, b) => b.date.localeCompare(a.date) || b.km - a.km)[0];
  if (!last) return null;
  const when = ['aujourd’hui', 'hier', 'avant-hier'][daysBetween(parseDay(last.date), today)];
  return { id: last.id, name: last.name, date: last.date, text: `a couru ${km(Math.round(last.km))} ${when}` };
}

/** Sorties d'une séance (échauffement et retour au calme parfois à part), ou la plus longue du jour */
export function mainRuns(today: Activity[], match: SessionMatch | null, all: Activity[]): Activity[] {
  if (match) return all.filter((a) => match.runs.includes(a.id));
  return [...today].sort((a, b) => b.distanceKm - a.distanceKm).slice(0, 1);
}

/** Numéro de semaine ISO 8601 */
export function isoWeek(d: Date): number {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
}

/** « Il y a un an » : la sortie la plus proche du même jour de l'année d'avant, à 3 jours près (à égalité, la plus longue) */
export function yearAgo<T extends { date: string; distanceKm: number }>(acts: readonly T[], today: Date): T | null {
  const day = Date.UTC(today.getFullYear() - 1, today.getMonth(), today.getDate());
  const off = (a: T) => Math.abs(Date.parse(a.date.slice(0, 10)) - day) / 86_400_000;
  return acts.filter((a) => off(a) <= 3).sort((a, b) => off(a) - off(b) || b.distanceKm - a.distanceKm)[0] ?? null;
}

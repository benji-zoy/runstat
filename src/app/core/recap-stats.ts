import { Activity } from './models';
import { addDays, isoDay, parseDay, startOfWeek } from './stats';
import { WEEKDAYS, startHour, weekday } from './insights';

export interface Rhythm {
  /** Jour de la semaine où tu cours le plus (par nombre de sorties) */
  favDay: { name: string; count: number } | null;
  /** Créneau préféré, d'après l'heure de départ */
  slot: { label: string; count: number } | null;
  /** Plus longue série de jours consécutifs avec une sortie */
  dayStreak: number;
  /** Semaine (lundi-dimanche) la plus chargée */
  bestWeek: { start: string; km: number } | null;
  /** Jour le plus chargé (km cumulés) */
  bestDay: { date: string; km: number } | null;
}

const SLOTS: [string, number, number][] = [
  ['tôt le matin', 4, 8],
  ['en fin de matinée', 8, 12],
  ['le midi', 12, 14],
  ['l\'après-midi', 14, 18],
  ['en soirée', 18, 24],
  ['de nuit', 0, 4],
];

/** Habitudes d'une année de sorties, à la façon des « moments » d'un récap annuel */
export function rhythm(acts: Activity[]): Rhythm {
  if (!acts.length) return { favDay: null, slot: null, dayStreak: 0, bestWeek: null, bestDay: null };

  const days = new Array(7).fill(0);
  for (const a of acts) days[weekday(a)]++;
  const di = days.indexOf(Math.max(...days));

  const slots = SLOTS.map(([label, from, to]) => ({
    label,
    count: acts.filter((a) => { const h = startHour(a); return h !== null && h >= from && h < to; }).length,
  }));
  const bestSlot = slots.reduce((b, s) => (s.count > b.count ? s : b), slots[0]);

  const dates = [...new Set(acts.map((a) => a.date))].sort();
  let dayStreak = 0, run = 0, prev: Date | null = null;
  for (const iso of dates) {
    const d = parseDay(iso);
    run = prev && isoDay(addDays(prev, 1)) === iso ? run + 1 : 1;
    dayStreak = Math.max(dayStreak, run);
    prev = d;
  }

  const weeks = new Map<string, number>();
  const perDay = new Map<string, number>();
  for (const a of acts) {
    const w = isoDay(startOfWeek(parseDay(a.date)));
    weeks.set(w, (weeks.get(w) ?? 0) + a.distanceKm);
    perDay.set(a.date, (perDay.get(a.date) ?? 0) + a.distanceKm);
  }
  const top = (m: Map<string, number>) => [...m.entries()].sort((x, y) => y[1] - x[1])[0];
  const w = top(weeks), d = top(perDay);

  return {
    favDay: { name: WEEKDAYS[di], count: days[di] },
    slot: bestSlot.count ? bestSlot : null,
    dayStreak,
    bestWeek: { start: w[0], km: w[1] },
    bestDay: { date: d[0], km: d[1] },
  };
}

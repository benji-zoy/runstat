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

  const days = weekdayCounts(acts);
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

/**
 * Année du récap ouverte par défaut : en décembre, l'année en cours (le récap se partage avant le réveillon, comme
 * ceux de Strava ou Spotify) ; le reste de l'année, la dernière année complète ; à défaut, la plus récente.
 * `years` : années qui ont au moins une sortie.
 */
export function defaultRecapYear(years: number[], today: Date): number | undefined {
  const current = today.getFullYear();
  if (today.getMonth() === 11 && years.includes(current)) return current;
  const sorted = [...years].sort((a, b) => b - a);
  return sorted.find((y) => y < current) ?? sorted[0];
}

/** Niveau d'un jour dans le calendrier en points : 0 = repos, 1 à 4 selon les km du jour */
export function dayLevel(km: number): 0 | 1 | 2 | 3 | 4 {
  if (km <= 0) return 0;
  if (km < 8) return 1;
  if (km < 15) return 2;
  if (km < 25) return 3;
  return 4;
}

export interface YearDot {
  /** AAAA-MM-JJ */
  date: string;
  km: number;
  level: 0 | 1 | 2 | 3 | 4;
  /** Jour pas encore arrivé (année en cours) */
  future: boolean;
}

/** L'année en points : une ligne par mois, un point par jour (28 à 31), niveau selon les km courus ce jour-là */
export function yearDots(acts: Activity[], year: number, today: Date): YearDot[][] {
  const perDay = new Map<string, number>();
  for (const a of acts) if (a.date.startsWith(`${year}-`)) perDay.set(a.date, (perDay.get(a.date) ?? 0) + a.distanceKm);
  const todayIso = isoDay(today);
  return Array.from({ length: 12 }, (_, m) => {
    const days = new Date(year, m + 1, 0).getDate();
    return Array.from({ length: days }, (_, d) => {
      const date = `${year}-${String(m + 1).padStart(2, '0')}-${String(d + 1).padStart(2, '0')}`;
      const km = perDay.get(date) ?? 0;
      return { date, km, level: dayLevel(km), future: date > todayIso };
    });
  });
}

/** Nombre de sorties par jour de la semaine, du lundi au dimanche */
export function weekdayCounts(acts: Activity[]): number[] {
  const days = new Array(7).fill(0);
  for (const a of acts) days[weekday(a)]++;
  return days;
}

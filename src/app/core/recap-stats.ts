import { Activity } from './models';
import { addDays, isoDay, parseDay, startOfWeek } from './stats';
import { EFFORT_DISTANCES, WEEKDAYS, startHour, topEfforts, weekday } from './insights';
import { BADGES, Badge, BadgeContext } from './badges';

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
  ['le matin', 8, 11],
  ['en fin de matinée', 11, 12],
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

/** Distances des records du récap, par ordre de priorité (les plus parlantes d'abord) */
const RECORD_PRIORITY = ['1000', '5000', '10000', '21097', '42195', '15000', '30000', '1609', '800', '400'];

export interface YearRecord {
  key: string;
  label: string;
  /** Meilleur temps de l'année sur la distance (s) */
  time: number;
  date: string;
  /** Record personnel : meilleur que tout ce qui précède l'année (ou premier temps sur la distance) */
  pr: boolean;
  /** Record d'avant l'année, s'il y en a un */
  previous: number | null;
}

/**
 * Meilleurs temps de l'année sur les distances suivies (`EFFORT_DISTANCES` : segments FIT, sinon sortie de la
 * distance, y compris un passage dans un ultra), `max` au plus, rangés par distance ; `pr` si le temps bat tous ceux
 * d'avant l'année.
 */
export function yearRecords(all: Activity[], year: number, max = 6): YearRecord[] {
  const start = `${year}-01-01`, end = `${year}-12-31`;
  const acts = all.filter((a) => a.date >= start && a.date <= end);
  const before = all.filter((a) => a.date < start);
  const out: YearRecord[] = [];
  for (const key of RECORD_PRIORITY) {
    if (out.length >= max) break;
    const e = EFFORT_DISTANCES.find((d) => d.key === key)!;
    const best = topEfforts(acts, e, 1)[0];
    if (!best) continue;
    const prev = topEfforts(before, e, 1)[0]?.time ?? null;
    out.push({ key, label: e.label, time: best.time, date: best.activity.date, pr: prev === null || best.time < prev, previous: prev });
  }
  return out.sort((a, b) => Number(a.key) - Number(b.key));
}

export interface YearBadge {
  badge: Badge;
  /** Nombre de fois remporté dans l'année (au moins 1) */
  times: number;
  /** Jamais obtenu avant l'année */
  isNew: boolean;
}

/**
 * Badges remportés dans l'année : chaque badge évalué sur les seules sorties de l'année (« 50 km dans une semaine »
 * compte les semaines de l'année, un cumul compte depuis le 1er janvier), avec le nombre de fois et la mention
 * « nouveau » s'il n'avait jamais été obtenu. Les nouveaux d'abord, puis les plus souvent remportés.
 */
export function yearBadges(all: Activity[], year: number, ctx?: BadgeContext): YearBadge[] {
  const start = `${year}-01-01`, end = `${year}-12-31`;
  const acts = all.filter((a) => a.date >= start && a.date <= end);
  const before = all.filter((a) => a.date < start);
  const out: YearBadge[] = [];
  for (const badge of BADGES) {
    const r = badge.eval(acts, ctx);
    if (!r.earned) continue;
    out.push({ badge, times: Math.max(1, r.times ?? 1), isNew: !badge.eval(before, ctx).earned });
  }
  return out.sort((a, b) => Number(b.isNew) - Number(a.isNew) || b.times - a.times);
}

/** Familles de badges, des plus marquantes aux plus anecdotiques */
const FAMILY_RANK = ['Courses', 'Distance', 'Dénivelé', 'Vitesse', 'Progrès', 'Cumul', 'Volume', 'Régularité', 'Exploration', 'Météo', 'Moments', 'Clins d\'œil'];

/**
 * Sélection des badges les plus marquants de l'année, pour les nommer sur une carte : dans chaque famille, une
 * première fois s'il y en a une, sinon le plus difficile remporté (le dernier de `BADGES`, rangés du plus facile au
 * plus dur : « Ultra » plutôt que « 5 km »),
 * puis les premières fois d'abord, ensuite par famille (`FAMILY_RANK`), `n` au plus.
 */
export function highlightBadges(year: YearBadge[], n = 6): YearBadge[] {
  const order = new Map(BADGES.map((b, i) => [b.id, i]));
  const top = new Map<string, YearBadge>();
  for (const b of year) {
    const cur = top.get(b.badge.family);
    const better = !cur || (b.isNew !== cur.isNew ? b.isNew : order.get(b.badge.id)! > order.get(cur.badge.id)!);
    if (better) top.set(b.badge.family, b);
  }
  const rank = (f: string) => (FAMILY_RANK.indexOf(f) + 1 || FAMILY_RANK.length + 1);
  return [...top.values()]
    .sort((a, b) => Number(b.isNew) - Number(a.isNew) || rank(a.badge.family) - rank(b.badge.family))
    .slice(0, n);
}

/** Distances de la carte bilan : 1 km, 5 km, 10 km, semi, marathon */
const SUMMARY_KEYS = ['1000', '5000', '10000', '21097', '42195'];

/** Records de la carte bilan : les PR de l'année parmi `SUMMARY_KEYS`, les `n` plus longues distances, rangées par distance */
export function summaryRecords(records: YearRecord[], n = 4): YearRecord[] {
  return records
    .filter((x) => x.pr && SUMMARY_KEYS.includes(x.key))
    .sort((a, b) => Number(a.key) - Number(b.key))
    .slice(-n);
}

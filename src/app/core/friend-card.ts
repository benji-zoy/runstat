import { CARD_VERSION, CardBranch, CardCareerYear, CardDay, CardRecords, CardVolume, CardWeek, FriendCard, Share } from '../../engine/social/card';
import { confirmedLevel, racePerformances } from './ffa';
import { PredictionPoint } from './history';
import { RunnerMatrix, ageFactor, withoutHealth, worldSpeed } from './matrix';
import { Activity } from './models';
import { SessionType, bestEfforts } from './science';
import { addDays, isoDay, parseDay, startOfWeek } from './stats';

/** Ce qu'il faut pour construire la carte : les calculs de l'interface, rien d'autre */
export interface CardInput {
  acts: Activity[];
  types: Map<string, SessionType>;
  sex: 'M' | 'F';
  /** Temps puce des bilans d'objectifs, par sortie */
  chip: Map<string, number>;
  matrix: RunnerMatrix | null;
  predicted: PredictionPoint | null;
  today: Date;
  share: Share;
  /** Date de naissance (AAAA-MM-JJ) : sert à ramener les records à l'âge ; seul le résultat sort de l'appareil */
  birthday?: string | null;
}

/** Distances des meilleurs efforts montrées aux amis */
const EFFORT_DISTANCES = [1000, 5000, 10000, 21097, 42195];
const round1 = (x: number) => Math.round(x * 10) / 10;

/** Pourcentage du niveau mondial ramené à l'âge du jour de la course (null sans date de naissance plausible) */
export function agedPct(world: number | null, sex: 'M' | 'F', birthday: string | null | undefined, date: string, distM = 21097.5): number | null {
  if (world == null || !birthday) return null;
  const b = parseDay(birthday), d = parseDay(date);
  if (Number.isNaN(b.getTime())) return null;
  const age = (d.getTime() - b.getTime()) / (365.25 * 86_400_000);
  return age < 10 || age > 100 ? null : round1(world / ageFactor(sex, age, distM));
}

/** Pourcentage du niveau mondial à cette durée (la loi puissance des records vaut de ~3 min à ~2 h 30) */
export function worldPct(sex: 'M' | 'F', distM: number, sec: number): number | null {
  if (sec < 150 || sec > 4 * 3600) return null;
  return round1(((distM / sec) / worldSpeed(sex, sec)) * 100);
}

/**
 * Carte d'ami : les seules parties cochées, sans nom ni identifiant de sortie, sans lieu ni heure, sans santé ni poids.
 * `updatedAt` est posé à la publication.
 */
export function buildFriendCard(input: CardInput, updatedAt: string): FriendCard {
  const card: FriendCard = { v: CARD_VERSION, updatedAt };
  if (input.share.records) card.records = records(input);
  if (input.share.volume) card.volume = volume(input.acts, input.today);
  if (input.share.matrix && input.matrix) card.matrix = { branches: branches(input.matrix) };
  if (input.share.career) card.career = { years: career(input) };
  return card;
}

function records({ acts, types, sex, chip, predicted, today, birthday }: CardInput): CardRecords {
  const races = acts.filter((a) => types.get(a.id) === 'race');
  const perfs = racePerformances(races, sex, chip);
  const best = new Map<number, (typeof perfs)[number]>();
  for (const p of perfs) if (!best.get(p.distM) || p.sec < best.get(p.distM)!.sec) best.set(p.distM, p);
  const efforts = bestEfforts(acts, today, null, false);
  return {
    sex,
    level: confirmedLevel(perfs, today),
    races: [...best.values()]
      .sort((a, b) => a.distM - b.distM)
      .map((p) => {
        const world = worldPct(sex, p.distM, p.sec);
        return { distM: p.distM, sec: Math.round(p.sec), date: p.activity.date, level: p.grade.level, world, aged: agedPct(world, sex, birthday, p.activity.date, p.distM) };
      }),
    efforts: EFFORT_DISTANCES.filter((d) => efforts.has(d)).map((d) => {
      const e = efforts.get(d)!;
      return { distM: d, sec: Math.round(e.time), date: e.activity.date, world: worldPct(sex, d, e.time) };
    }),
    predicted: Object.entries(predicted?.times ?? {}).map(([key, sec]) => ({ key, sec: Math.round(sec as number) })),
  };
}

function volume(acts: Activity[], today: Date): CardVolume {
  const firstDay = isoDay(addDays(today, -89));
  const lastDay = isoDay(today);
  const thisWeek = startOfWeek(today);
  const firstWeek = addDays(thisWeek, -51 * 7);
  const days = new Map<string, CardDay>();
  const weeks = new Map<string, CardWeek>();
  for (let i = 0; i < 52; i++) {
    const w = isoDay(addDays(firstWeek, i * 7));
    weeks.set(w, { w, km: 0, min: 0, dplus: 0, runs: 0 });
  }
  const add = (t: { km: number; min: number; dplus: number; runs: number }, a: Activity) => {
    t.km += a.distanceKm;
    t.min += a.durationSec / 60;
    t.dplus += a.elevGain ?? 0;
    t.runs += 1;
  };
  for (const a of acts) {
    if (a.date > lastDay) continue;
    if (a.date >= firstDay) {
      const d = days.get(a.date) ?? { d: a.date, km: 0, min: 0, dplus: 0, runs: 0 };
      add(d, a);
      days.set(a.date, d);
    }
    const w = weeks.get(isoDay(startOfWeek(parseDay(a.date))));
    if (w) add(w, a);
  }
  const tidy = <T extends { km: number; min: number; dplus: number }>(t: T): T => ({ ...t, km: round1(t.km), min: Math.round(t.min), dplus: Math.round(t.dplus) });
  const weekList = [...weeks.values()].map(tidy);
  // Série : semaines d'affilée avec une sortie ; la semaine en cours ne la casse pas tant qu'elle est vide
  let streakWeeks = 0;
  for (let i = weekList.length - 1; i >= 0; i--) {
    if (weekList[i].runs) streakWeeks++;
    else if (i !== weekList.length - 1) break;
  }
  return { days: [...days.values()].sort((a, b) => a.d.localeCompare(b.d)).map(tidy), weeks: weekList, streakWeeks };
}

function branches(m: RunnerMatrix): CardBranch[] {
  const r = (x: number | null) => (x === null ? null : Math.round(x));
  return withoutHealth(m).branches.map((b) => ({ id: b.id, score: r(b.score), scoreThen: r(b.scoreThen), abs: r(b.abs) }));
}

/** Années de pratique complètes ou en cours, d'après la première sortie connue (aucune date n'est partagée, seulement le rang) */
export function career({ acts, types, sex, chip, today }: CardInput): CardCareerYear[] {
  if (!acts.length) return [];
  const first = acts.reduce((m, a) => (a.date < m ? a.date : m), acts[0].date);
  const start = parseDay(first);
  const yearStart = (n: number) => new Date(start.getFullYear() + n - 1, start.getMonth(), start.getDate());
  const todayIso = isoDay(today);
  const years: CardCareerYear[] = [];
  for (let n = 1; n <= 40 && isoDay(yearStart(n)) <= todayIso; n++) {
    const from = isoDay(yearStart(n)), to = isoDay(yearStart(n + 1));
    const inYear = acts.filter((a) => a.date >= from && a.date < to && a.date <= todayIso);
    const tot = inYear.reduce((t, a) => ({ km: t.km + a.distanceKm, min: t.min + a.durationSec / 60, dplus: t.dplus + (a.elevGain ?? 0) }), { km: 0, min: 0, dplus: 0 });
    const efforts = bestEfforts(inYear, parseDay(to <= todayIso ? to : todayIso), null, false);
    const best = new Map<number, number>();
    for (const p of racePerformances(inYear.filter((a) => types.get(a.id) === 'race'), sex, chip)) {
      if (!best.has(p.distM) || p.sec < best.get(p.distM)!) best.set(p.distM, p.sec);
    }
    const y: CardCareerYear = {
      n,
      km: round1(tot.km),
      min: Math.round(tot.min),
      dplus: Math.round(tot.dplus),
      runs: inYear.length,
      efforts: EFFORT_DISTANCES.filter((d) => efforts.has(d)).map((d) => ({ distM: d, sec: Math.round(efforts.get(d)!.time) })),
      races: [...best.entries()].sort((a, b) => a[0] - b[0]).slice(0, 12).map(([distM, sec]) => ({ distM, sec: Math.round(sec) })),
    };
    if (to > todayIso) y.partial = true;
    years.push(y);
  }
  return years;
}

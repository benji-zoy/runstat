import type { CardAttack, CardForm, CardGear, CardMoment, CardSky, CardStamp, CardTrait, CardTraitScore, CardType, RunnerCard } from '../../engine/runner-card';
import { CARD_ATTACKS, CARD_SEASONS } from '../../engine/runner-card';
import { ffaTier, levelRank, racePerformances } from './ffa';
import { activeDays, startHour, startPlaces } from './insights';
import { BADGES, BadgeContext, LEVELS, levelFor } from './badges';
import { yearRecords } from './recap-stats';
import { worldPct } from './friend-card';
import { durability, isTrailRun, kmLaps } from './durability';
import { climbEfficiencySamples, descentEfficiencySamples } from './matrix';
import { median, personalCoefficients } from './conditions';
import { Activity } from './models';
import { SessionType, kmEffort } from './science';
import { addDays, isoDay, parseDay } from './stats';

export interface RunnerCardInput {
  acts: Activity[];
  types: Map<string, SessionType>;
  sex: 'M' | 'F';
  chip: Map<string, number>;
  today: Date;
  /** Objectifs, pour les badges qui en dépendent */
  ctx?: BadgeContext;
}

const STARS: Record<string, number> = { Départemental: 2, Régional: 3, Interrégional: 4, National: 5, International: 5 };

const sum = (acts: Activity[], f: (a: Activity) => number) => acts.reduce((s, a) => s + f(a), 0);
const round = (x: number, n = 1) => Math.round(x * 10 ** n) / 10 ** n;
/** Une sortie de plus de 45 km ou 60 km-effort (comme `raceCategory`) */
const isUltra = (a: Activity) => a.distanceKm > 45 || kmEffort(a) >= 60;

/** Du plus marquant au plus courant : la première condition remplie l'emporte */
function cardType(acts: Activity[], types: Map<string, SessionType>, weeks: number): CardType {
  if (acts.some(isUltra)) return 'ultra';
  if (sum(acts.filter(isTrailRun), (a) => a.distanceKm) >= 0.3 * sum(acts, (a) => a.distanceKm)) return 'trail';
  if (acts.some((a) => !isTrailRun(a) && a.distanceKm >= 30)) return 'fond';
  if (acts.filter((a) => a.kind === 'indoor').length >= 0.3 * acts.length) return 'tapis';
  if (acts.filter((a) => ['interval', 'tempo'].includes(types.get(a.id) ?? '')).length >= 0.25 * acts.length) return 'vitesse';
  if (startPlaces(acts).length >= 15) return 'voyageur';
  const monday = (a: Activity) => isoDay(addDays(parseDay(a.date), -((parseDay(a.date).getDay() + 6) % 7)));
  return weeks >= 20 && new Set(acts.map(monday)).size >= 0.9 * weeks ? 'regulier' : 'route';
}

/**
 * Repère et dispersion de chaque trait, pour comparer des mesures sans unité commune.
 * shortcut: calés sur les années d'un seul coureur (2024 à 2026), à revoir avec les données d'autres coureurs.
 */
const TRAIT_REF: Record<CardTrait, { ref: number; sd: number; higherIsBetter: boolean }> = {
  heat: { ref: 0.4, sd: 0.25, higherIsBetter: false },
  climb: { ref: 1.05, sd: 0.04, higherIsBetter: true },
  descent: { ref: 0.6, sd: 0.04, higherIsBetter: true },
  finish: { ref: 3, sd: 1, higherIsBetter: false },
  pace: { ref: 2, sd: 0.3, higherIsBetter: false },
};

/** Ce que le coureur encaisse ou craint, mesuré sur l'année ; un trait sans assez de sorties est absent */
export function cardTraits(acts: Activity[], types: Map<string, SessionType>): CardTraitScore[] {
  const steady = acts.filter((a) => !['interval', 'tempo'].includes(types.get(a.id) ?? ''));
  const enough = (xs: number[], n: number) => (xs.length >= n ? median(xs) : null);
  const values: Record<CardTrait, number | null> = {
    // Perte d'efficacité (%) par degré au-delà de 12 °C
    heat: personalCoefficients(acts, types).heatPerDeg,
    // Efficacité dans le raide rapportée à celle du plat
    climb: enough(climbEfficiencySamples(acts).map((s) => s.value), 5),
    descent: enough(descentEfficiencySamples(acts).map((s) => s.value), 5),
    // Perte d'efficacité (%) du premier au dernier tiers, dès 1 h 15
    finish: enough(steady.map(durability).filter((d) => d !== null && d.steady && d.hours >= 1.25).map((d) => d!.efLoss), 5),
    // Écart médian (%) d’un kilomètre à l'allure médiane de la sortie, sans le premier
    pace: enough(
      steady.filter((a) => !isTrailRun(a) && a.kind !== 'indoor').map((a) => kmLaps(a).slice(1).map((l) => l.gap)).filter((g) => g.length >= 5)
        .map((g) => median(g.map((x) => Math.abs(x / median(g) - 1) * 100))),
      8,
    ),
  };
  return (Object.keys(values) as CardTrait[]).flatMap((id) => {
    const value = values[id];
    if (value === null || !Number.isFinite(value)) return [];
    const { ref, sd, higherIsBetter } = TRAIT_REF[id];
    return [{ id, value: round(value, 3), score: round(((value - ref) / sd) * (higherIsBetter ? 1 : -1), 2) }];
  });
}

function attacks(all: Activity[], acts: Activity[], year: number, type: CardType, sex: 'M' | 'F'): CardAttack[] {
  const out: CardAttack[] = [];
  if (type === 'ultra') {
    const a = acts.reduce((m, x) => (x.distanceKm > m.distanceKm ? x : m));
    out.push({ id: 'long', value: Math.round(a.durationSec), km: round(a.distanceKm) });
  }
  if (type === 'trail') {
    const climb = Math.max(0, ...acts.map((a) => a.fit?.climb?.['3600'] ?? 0));
    if (climb >= 100) out.push({ id: 'climb', value: Math.round(climb) });
  }
  // Les distances les plus proches du niveau mondial : seule échelle commune à toutes
  const best = yearRecords(all, year, 10)
    .map((r) => ({ r, id: CARD_ATTACKS.find((k) => k === r.key), pct: worldPct(sex, Number(r.key), r.time) }))
    .filter((x) => x.id && x.pct !== null)
    .sort((a, b) => b.pct! - a.pct!);
  for (const { r, id, pct } of best.slice(0, 2 - out.length)) out.push({ id: id!, value: Math.round(r.time), pct: Math.round(pct!), ...(r.pr ? { pr: true } : {}) });
  return out;
}

/** Départ avant 8 h ou après 19 h : un sur six suffit, sinon presque toutes les cartes seraient de jour */
function moment(acts: Activity[]): CardMoment {
  const hours = acts.map(startHour).filter((h) => h !== null);
  const dawn = hours.filter((h) => h >= 4 && h < 8).length, night = hours.filter((h) => h >= 19 || h < 4).length;
  return Math.max(dawn, night) * 6 < hours.length || !hours.length ? 'day' : dawn > night ? 'dawn' : 'night';
}

/** Condition marquante de l'année : une sortie sur douze au moins (l'équivalent d'un mois) */
function sky(acts: Activity[]): CardSky {
  const known = acts.filter((a) => a.weather && a.kind !== 'indoor');
  const count: [CardSky, number][] = [
    ['heat', known.filter((a) => a.weather!.temp >= 25).length],
    ['frost', known.filter((a) => a.weather!.temp <= 5).length],
    ['wind', known.filter((a) => a.weather!.wind >= 25).length],
  ];
  const top = count.sort((a, b) => b[1] - a[1])[0];
  return top[1] && top[1] * 12 >= known.length ? top[0] : 'clear';
}

/** Accessoire d'après les badges de l'année, du plus rare au plus courant ; un badge jamais obtenu avant passe d'abord */
const GEAR: [CardGear, string[]][] = [
  ['crown', ['podium', 'sub3', 'sub90']],
  ['poles', ['kv', 'e1500', 'down', 'emb']],
  ['watch', ['metronome', 'negsplit', 'sub40', 'sub20', 'km4']],
  ['bottle', ['hot']],
  ['compass', ['places10']],
  ['lamp', ['insomnia', 'night']],
  ['glasses', ['early']],
  ['bib', ['bib1']],
];

function gear(acts: Activity[], before: Activity[], ctx?: BadgeContext): CardGear | null {
  const has = (list: Activity[], id: string) => !!BADGES.find((b) => b.id === id)?.eval(list, ctx).earned;
  const won = GEAR.map(([g, ids]) => ({ g, ids: ids.filter((id) => has(acts, id)) })).filter((x) => x.ids.length);
  return (won.find((x) => x.ids.some((id) => !has(before, id))) ?? won[0])?.g ?? null;
}

/**
 * Carte de coureur d'une année, calculée sur les sorties connues au 31 décembre de cette année.
 * Ni nom de sortie, ni lieu, ni santé : la carte est faite pour être partagée.
 */
export function runnerCard({ acts: all, types, sex, chip, today, ctx }: RunnerCardInput, year: number): RunnerCard | null {
  const acts = all.filter((a) => a.date.startsWith(`${year}-`));
  if (!acts.length) return null;
  const start = `${year}-01-01`, end = `${year}-12-31`, todayIso = isoDay(today);
  const before = all.filter((a) => a.date < start);
  const partial = todayIso <= end;
  const until = partial ? todayIso : end;
  const first = acts.reduce((m, a) => (a.date < m ? a.date : m), acts[0].date);
  const from = before.length ? start : first;
  const days = Math.max(1, Math.round((addDays(parseDay(until), 1).getTime() - parseDay(from).getTime()) / 86_400_000));
  const hp = activeDays(acts);
  const type = cardType(acts, types, days / 7);
  const km = sum(acts, (a) => a.distanceKm);

  const traits = cardTraits(acts, types).sort((a, b) => b.score - a.score);
  const known = traits.length >= 2;

  // Forme : face à la même période de l'année d'avant
  const last = before.filter((a) => a.date >= `${year - 1}-01-01` && a.date.slice(5) <= until.slice(5));
  const ratio = last.length ? km / sum(last, (a) => a.distanceKm) : 1;
  const form: CardForm = ratio >= 1.15 ? 'up' : ratio <= 0.85 ? 'rest' : 'steady';

  const bySeason = [0, 0, 0, 0];
  for (const a of acts) bySeason[Math.floor((Number(a.date.slice(5, 7)) % 12) / 3)] += a.distanceKm;

  const isNew = (test: (a: Activity) => boolean) => acts.some(test) && !before.some(test);
  const byYear = new Map<string, number>();
  for (const a of before) byYear.set(a.date.slice(0, 4), (byYear.get(a.date.slice(0, 4)) ?? 0) + a.distanceKm);
  const stamp: CardStamp | null = isNew(isUltra) ? 'ultra'
    : isNew((a) => a.distanceKm >= 42) ? 'marathon'
    : !before.length ? 'first'
    : km > Math.max(...byYear.values()) ? 'record' : null;

  const perfs = racePerformances(acts.filter((a) => types.get(a.id) === 'race' || a.result), sex, chip);
  const ffa = perfs.map((p) => p.grade.level).sort((a, b) => levelRank(a) - levelRank(b))[0] ?? null;
  return {
    year,
    partial,
    type,
    level: LEVELS.indexOf(levelFor(sum(before, (a) => a.distanceKm) + km).level),
    hp,
    km: round(km),
    runs: acts.length,
    dplus: Math.round(sum(acts, (a) => a.elevGain ?? 0)),
    rest: round(Math.max(0, ((days - hp) / days) * 7), 2),
    attacks: attacks(all, acts, year, type, sex),
    strength: known ? traits[0] : null,
    weakness: known ? traits.at(-1)! : null,
    ffa,
    stars: ffa ? STARS[ffaTier(ffa)] : 1,
    season: CARD_SEASONS[bySeason.indexOf(Math.max(...bySeason))],
    moment: moment(acts),
    sky: sky(acts),
    form,
    gear: gear(acts, before, ctx),
    stamp,
  };
}

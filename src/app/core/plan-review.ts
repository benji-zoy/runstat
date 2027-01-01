// Bilan du plan (spec docs/spec-qualites.md § 9) : sur une période (une semaine, un cycle, la préparation d'une course), ce qui
// était prévu face à ce qui a été fait, qualité par qualité, et ce qu'on en retient. Pur : assemble le rapprochement
// (`matchPlan`), les doses des qualités (prévues d'après les étapes, faites d'après les sorties) et quelques calculs existants
// (zones de FC, blocs, charge). Chaque constat porte le chiffre qui le prouve ; jamais de jugement sans donnée.

import type { PlanMatch, SessionMatch } from '../../engine/plan/match';
import { Activity, PlannedSession } from './models';
import { QUALITIES, QUALITY_INFO, Doses, Quality, fastFinish } from './qualities';
import { SessionType, acwr, efficiency, isComparableEasy } from './science';
import { addDays, isoDay, parseDay } from './stats';

export interface ReviewFinding {
  /** Constat de la liste fixe (spec § 9) */
  id: FindingId;
  /** Le constat, en une phrase */
  text: string;
  /** Le chiffre qui le prouve */
  proof: string;
  /** La même preuve sans le motif saisi par la personne (donnée de santé), pour un export sans la santé */
  proofNoReason?: string;
}

export type FindingId =
  | 'key' | 'easy-fast' | 'reps-fast' | 'reps-held' | 'reps-fade' | 'long-held' | 'hard-row' | 'load-jump'
  // Constats d'une sortie et d'une course (core/run-review.ts)
  | 'plan' | 'drift' | 'record' | 'prediction' | 'split'
  | 'missed-after-load' | 'strength' | 'quality';

export interface QualityBalance {
  quality: Quality;
  label: string;
  unit: string;
  planned: number;
  done: number;
}

export interface PlanReview {
  from: string;
  /** Dernier jour jugé : la fin de la période, ou aujourd'hui si elle n'est pas finie */
  to: string;
  /** Période pas encore finie (« à ce jour ») */
  partial: boolean;
  /** Séances de course échues / faites (adaptées comprises) */
  due: number;
  done: number;
  /** Plan suivi, en % des séances échues ; null sans séance échue */
  pct: number | null;
  verdict: string;
  km: { planned: number; done: number };
  /** Doses prévues jusqu'au dernier jour jugé face aux doses faites, hors base (le volume la dit) */
  qualities: QualityBalance[];
  keep: ReviewFinding[];
  fix: ReviewFinding[];
  /** Effet mesuré (cycle, course) : efficacité des footings comparables, 4 semaines avant / 4 dernières */
  effect: { efBefore: number; efAfter: number; pct: number } | null;
}

export interface ReviewInput {
  from: string;
  to: string;
  today: string;
  match: PlanMatch;
  /** Séances prévues, par clé (`sessionKey`) */
  calendar: Map<string, PlannedSession>;
  acts: Activity[];
  types: Map<string, SessionType>;
  /** Doses d'une sortie faite */
  doneDoses: (a: Activity) => Doses;
  /** Doses d'une séance prévue (renfo compris) */
  plannedDoses: (p: PlannedSession) => Doses;
  /** Dose d'économie d'une séance de renfo cochée */
  strengthDose: (name: string) => number;
  lt1: number;
  /** Allure des footings (s/km), pour les km d'une séance prévue à la durée */
  easyPace: number;
  /** Mesurer l'effet (cycle, course) */
  effect?: boolean;
  /** Plan de trail : montée et descente prévues comptent ; sur route, seule la montée des séances de côte nommées */
  trail?: boolean;
}

/** Au plus trois constats de chaque côté */
export const MAX_FINDINGS = 3;
/** Footing trop rapide : plus d'un quart du temps au-dessus de LT1 (les lignes droites restent en dessous) */
export const EASY_ABOVE_LT1 = 0.25;
/** Fractions : part de blocs hors cible au-delà de laquelle c'est un constat */
export const FAST_SHARE = 0.3;
/** Fraction qui s'effondre : la dernière plus lente que la moyenne des premières de plus de 4 % */
export const FADE = 0.04;
/** Ratio de charge aigu / chronique au-delà duquel la hausse est brutale */
export const ACWR_HIGH = 1.5;
/** Qualité en retrait : moins de 60 % du prévu ; au rendez-vous : 90 % au moins */
export const QUALITY_LOW = 0.6;
export const QUALITY_OK = 0.9;
/** Dose prévue minimale pour juger une qualité (minutes équivalentes) */
export const QUALITY_MIN = 10;

const dateFmt = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' });
const when = (iso: string) => dateFmt.format(parseDay(iso));
const day = (a: Activity) => a.date.slice(0, 10);
const fr = (x: number, d = 0) => (Math.round(x * 10 ** d) / 10 ** d).toLocaleString('fr-FR');
const isRunning = (m: SessionMatch) => m.kind !== 'strength' && m.kind !== 'other';
const isDone = (m: SessionMatch) => m.state === 'done' || m.state === 'adapted';
/** Échue : la date est passée (une séance « en retard » de la semaine en cours, ou pas encore synchronisée, ne l'est pas) */
const isDue = (m: SessionMatch, to: string) => m.date <= to && !['upcoming', 'late', 'unsynced', 'paused'].includes(m.state);
const HARD_TYPES: SessionType[] = ['interval', 'tempo', 'race', 'long'];
const HILL_NAME = /c[oô]tes?\b|hill|mont[ée]es?|d[ée]nivel/i;
const FATIGUE = /fatigu|cr[eè]v|[ée]puis|malade|douleur|bless|gêne|gene|lourd/i;

export function planReview(i: ReviewInput): PlanReview {
  const to = i.to < i.today ? i.to : i.today;
  const inWindow = (d: string) => d >= i.from && d <= to;
  const sessions = i.match.sessions.filter((m) => m.date >= i.from && m.date <= i.to);
  const running = sessions.filter(isRunning);
  const due = running.filter((m) => isDue(m, to));
  const done = due.filter(isDone);
  const byId = new Map(i.acts.map((a) => [a.id, a]));
  const runs = i.acts.filter((a) => inWindow(day(a)));
  const runsOf = (m: SessionMatch) => m.runs.map((id) => byId.get(id)).filter((a): a is Activity => !!a);

  // Prévu jusqu'au dernier jour jugé, face au fait ; la séance du jour pas encore faite ne compte pas
  const plannedSoFar = sessions.filter((m) => m.date <= to && m.state !== 'paused' && !(m.date === i.today && m.state === 'upcoming'));
  const plannedKm = (list: SessionMatch[]) =>
    list.filter((m) => isRunning(m) && m.state !== 'paused').reduce((t, m) => {
      const p = i.calendar.get(m.key);
      return t + (p?.distanceKm ?? (p?.durationSec ? p.durationSec / i.easyPace : 0));
    }, 0);
  const planned = zero();
  for (const m of plannedSoFar) {
    const p = i.calendar.get(m.key);
    if (!p) continue;
    const d = i.plannedDoses(p);
    // Sur route, la montée et la descente d'une séance sans côte viennent de tes habitudes de terrain, pas du plan
    if (!i.trail) {
      d.descent = 0;
      if (!HILL_NAME.test(p.name)) d.climb = 0;
    }
    add(planned, d);
  }
  const made = zero();
  for (const a of runs) add(made, i.doneDoses(a));
  for (const m of plannedSoFar) if (m.kind === 'strength' && m.state === 'done') made.economy += i.strengthDose(m.name);
  const qualities: QualityBalance[] = QUALITIES.filter((q) => q !== 'base' && (planned[q] >= 1 || made[q] >= 1)).map((q) => ({
    quality: q, label: q === 'economy' ? 'Économie' : QUALITY_INFO[q].label, unit: QUALITY_INFO[q].unit, planned: Math.round(planned[q]), done: Math.round(made[q]),
  }));

  const keep: (ReviewFinding & { rank: number })[] = [];
  const fix: (ReviewFinding & { rank: number })[] = [];

  // Séances clés
  const keyDue = due.filter((m) => m.isKey);
  const keyDone = keyDue.filter(isDone);
  if (keyDue.length >= 2 && keyDone.length / keyDue.length >= 0.9) {
    keep.push({ rank: 1, id: 'key', text: 'Séances clés au rendez-vous', proof: `${keyDone.length} sur ${keyDue.length} faites` });
  } else if (keyDue.length && keyDone.length / keyDue.length < 0.7) {
    const missed = keyDue.filter((m) => !isDone(m)).slice(0, 2).map((m) => `${m.name} du ${when(m.date)}`).join(', ');
    fix.push({ rank: 1, id: 'key', text: 'Des séances clés manquées', proof: `${keyDone.length} sur ${keyDue.length} faites (${missed})` });
  }

  // Hausse de charge brutale (ratio aigu / chronique)
  const loads = new Map<string, number>();
  for (const a of i.acts) loads.set(day(a), (loads.get(day(a)) ?? 0) + (a.trainingLoad ?? 0));
  const start = addDays(parseDay(i.from), -60);
  const daily: string[] = [];
  for (let d = start; isoDay(d) <= to; d = addDays(d, 1)) daily.push(isoDay(d));
  const ratios = acwr(daily.map((d) => loads.get(d) ?? 0));
  // Une course fait bondir la charge sans être une erreur d'entraînement : les jours qui la suivent ne comptent pas
  const races = i.acts.filter((a) => i.types.get(a.id) === 'race').map(day);
  const afterRace = (d: string) => races.some((r) => r <= d && r >= isoDay(addDays(parseDay(d), -6)));
  let peak: { d: string; r: number } | null = null;
  daily.forEach((d, k) => {
    if (d >= i.from && !afterRace(d) && (!peak || ratios[k] > peak.r)) peak = { d, r: ratios[k] };
  });
  const top = peak as { d: string; r: number } | null;
  if (top && top.r > ACWR_HIGH && daily.slice(0, 28).some((d) => (loads.get(d) ?? 0) > 0)) {
    fix.push({ rank: 2, id: 'load-jump', text: 'Charge en hausse brutale : risque de blessure accru', proof: `${fr(top.r, 2)} fois ta charge habituelle le ${when(top.d)} (prudence au-delà de ${fr(ACWR_HIGH, 1)})` });
  }

  // Deux séances dures d'affilée, quand le plan ne les avait pas mises ainsi
  const hard = runs.filter((a) => HARD_TYPES.includes(i.types.get(a.id) ?? 'easy')).sort((a, b) => (day(a) < day(b) ? -1 : 1));
  const sessionOf = (a: Activity) => sessions.find((m) => m.runs.includes(a.id)) ?? null;
  for (let k = 1; k < hard.length; k++) {
    const [x, y] = [hard[k - 1], hard[k]];
    if (isoDay(addDays(parseDay(day(x)), 1)) !== day(y)) continue;
    const [sx, sy] = [sessionOf(x), sessionOf(y)];
    const planned = sx && sy && !sx.moved && !sy.moved;
    if (planned) continue;
    fix.push({ rank: 3, id: 'hard-row', text: 'Deux séances dures d\'affilée, hors du plan', proof: `${when(day(x))} et ${when(day(y))}${sx?.moved || sy?.moved ? ' (séance déplacée)' : ' (sortie non prévue)'}` });
    break;
  }

  // Séance manquée après une semaine chargée, ou pour fatigue ou douleur (sans invoquer la charge si elle n'y est pour rien)
  for (const m of due.filter((m) => m.state === 'missed' || m.state === 'skipped')) {
    const before = isoDay(addDays(parseDay(m.date), -7));
    const prev = (d: string) => d >= before && d < m.date;
    const doneKm = i.acts.filter((a) => prev(day(a))).reduce((t, a) => t + a.distanceKm, 0);
    const planKm = plannedKm(i.match.sessions.filter((s) => prev(s.date)));
    const tired = m.reason && FATIGUE.test(m.reason);
    const loaded = planKm >= 10 && doneKm >= 1.2 * planKm;
    if (tired || loaded) {
      const after = loaded ? `, après ${fr(doneKm)} km sur ${fr(planKm)} prévus les 7 jours d'avant` : '';
      const proof = (why: string) => `${m.name} du ${when(m.date)}${why}${after}`;
      fix.push({
        rank: 4, id: 'missed-after-load',
        text: loaded ? 'Séance manquée après une semaine chargée : allège la semaine d\'avant' : m.state === 'skipped' ? 'Séance passée' : 'Séance non faite',
        ...(tired ? { proof: proof(` (« ${m.reason} »)`), proofNoReason: proof('') } : { proof: proof('') }),
      });
      break;
    }
  }

  // Footings trop rapides : temps au-dessus de LT1
  const easy = due.filter((m) => m.kind === 'easy' && isDone(m)).flatMap(runsOf).filter((a) => sum(a.fit?.zones3) > 600);
  const above = (a: Activity) => (a.fit!.zones3[1] + a.fit!.zones3[2]) / sum(a.fit!.zones3);
  const fastEasy = easy.filter((a) => above(a) > EASY_ABOVE_LT1);
  if (easy.length >= 3 && fastEasy.length >= 2 && fastEasy.length / easy.length >= 0.4) {
    const share = Math.round((100 * fastEasy.reduce((t, a) => t + above(a), 0)) / fastEasy.length);
    fix.push({ rank: 5, id: 'easy-fast', text: `Footings trop rapides : au-dessus de ${i.lt1} bpm, la limite de ton allure facile (LT1)`, proof: `${fastEasy.length} sur ${easy.length}, ${share} % du temps au-dessus en moyenne` });
  } else if (easy.length >= 3 && !fastEasy.length) {
    keep.push({ rank: 6, id: 'easy-fast', text: 'Footings vraiment faciles', proof: `${easy.length} sur ${easy.length} sous ${i.lt1} bpm presque tout du long, la limite de ton allure facile (LT1)` });
  }

  // Fractions : dans la cible, trop rapides, tenues ou qui s'effondrent
  const quality = due.filter((m) => (m.kind === 'quality' || m.kind === 'race') && isDone(m) && m.completion?.checks?.length);
  const checks = quality.flatMap((m) => m.completion!.checks!).filter((c) => c.status === 'ok' || c.status === 'fast' || c.status === 'slow');
  const fast = checks.filter((c) => c.status === 'fast').length;
  const ok = checks.filter((c) => c.status === 'ok').length;
  if (checks.length >= 4 && fast >= 3 && fast / checks.length >= FAST_SHARE) {
    fix.push({ rank: 6, id: 'reps-fast', text: 'Fractions plus intenses que prévu : la séance suivante en pâtit', proof: `${fast} blocs sur ${checks.length} au-delà de la cible` });
  } else if (checks.length >= 4 && ok / checks.length >= 0.8) {
    keep.push({ rank: 3, id: 'reps-fast', text: 'Fractions dans la cible', proof: `${ok} blocs sur ${checks.length}` });
  }
  let measured = 0;
  let worst: { m: SessionMatch; drop: number } | null = null;
  for (const m of quality) {
    const drop = fadeOf(m);
    if (drop === null) continue;
    measured++;
    if (drop > FADE && (!worst || drop > worst.drop)) worst = { m, drop };
  }
  const fade = worst as { m: SessionMatch; drop: number } | null;
  if (fade) {
    fix.push({ rank: 7, id: 'reps-fade', text: 'Des fractions qui s\'effondrent en fin de séance', proof: `${fade.m.name} du ${when(fade.m.date)} : la dernière ${fr(100 * fade.drop)} % plus lente que les premières` });
  } else if (measured >= 2) {
    keep.push({ rank: 4, id: 'reps-held', text: 'Fractions tenues jusqu\'au bout', proof: `${measured} séance${measured > 1 ? 's' : ''} sans baisse en fin de séance` });
  }

  // Sortie longue finie vite, sans dérive
  const longs = due.filter((m) => m.kind === 'long' && isDone(m)).flatMap(runsOf);
  const strong = longs.filter((a) => fastFinish(a).bonus > 0);
  if (strong.length) keep.push({ rank: 5, id: 'long-held', text: 'Sortie longue finie vite, sans perte d\'efficacité', proof: `${strong.length} sur ${longs.length}` });

  // Renfo
  const strength = plannedSoFar.filter((m) => m.kind === 'strength');
  const strengthDone = strength.filter((m) => m.state === 'done').length;
  if (strength.length >= 2 && strengthDone / strength.length >= 0.75) {
    keep.push({ rank: 7, id: 'strength', text: 'Renfo fait', proof: `${strengthDone} sur ${strength.length} séances cochées` });
  } else if (strength.length >= 2 && strengthDone / strength.length < 0.5) {
    fix.push({ rank: 9, id: 'strength', text: 'Renfo en retrait (coche-le dans le plan s\'il est fait)', proof: `${strengthDone} sur ${strength.length} séances cochées` });
  }

  // Qualités face au prévu
  const judged = qualities.filter((q) => q.planned >= QUALITY_MIN);
  const low = judged.filter((q) => q.done < QUALITY_LOW * q.planned).sort((a, b) => b.planned - b.done - (a.planned - a.done));
  const onTarget = judged.filter((q) => q.done >= QUALITY_OK * q.planned).sort((a, b) => b.planned - a.planned);
  const unchecked = strength.length > strengthDone && strength.some((m) => m.state !== 'done' && i.strengthDose(m.name) > 0);
  if (low.length) fix.push({
    rank: 8, id: 'quality', text: `${list(low.map((q) => q.label))} en dessous du prévu`,
    proof: low.slice(0, 2).map((q) => `${lower(q.label)} : ${q.done} ${q.unit} sur ${q.planned} prévues${q.quality === 'economy' && unchecked ? ' (renfo non coché compris)' : ''}`).join(' ; '),
  });
  if (onTarget.length) keep.push({ rank: 2, id: 'quality', text: `${list(onTarget.map((q) => q.label))} au rendez-vous`, proof: onTarget.slice(0, 2).map((q) => `${lower(q.label)} : ${q.done} ${q.unit} sur ${q.planned} prévues`).join(' ; ') });

  const pct = due.length ? Math.round((100 * done.length) / due.length) : null;
  const verdictParts = [
    onTarget.length ? `${list(onTarget.map((q) => q.label), false)} au rendez-vous` : null,
    low.length ? `${list(low.map((q) => q.label), false)} en retrait` : null,
  ].filter(Boolean);
  const verdict = pct === null
    ? 'Aucune séance échue pour l\'instant.'
    : `Plan suivi à ${pct} %${verdictParts.length ? ` : ${verdictParts.join(', ')}` : ''}.`;

  return {
    from: i.from,
    to,
    partial: to < i.to,
    due: due.length,
    done: done.length,
    pct,
    verdict,
    km: { planned: Math.round(plannedKm(plannedSoFar)), done: Math.round(runs.reduce((t, a) => t + a.distanceKm, 0)) },
    qualities,
    keep: trim(keep),
    fix: trim(fix),
    effect: i.effect ? effectOf(i, to) : null,
  };
}

/**
 * Baisse en fin de séance : allure du dernier bloc fait face à la moyenne de la première moitié, parmi les blocs de même
 * consigne (même durée ou distance prévue) ; null s'il y a moins de quatre blocs comparables.
 */
export function fadeOf(m: SessionMatch): number | null {
  const pairs = (m.completion?.checks ?? []).filter((c) => c.done && c.status !== 'free' && c.status !== 'missing');
  if (pairs.length < 4) return null;
  const sig = (c: (typeof pairs)[number]) => `${c.planned.sec ?? ''}|${c.planned.m ?? ''}`;
  const counts = new Map<string, number>();
  for (const c of pairs) counts.set(sig(c), (counts.get(sig(c)) ?? 0) + 1);
  const main = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
  if (main[1] < 4) return null;
  const same = pairs.filter((c) => sig(c) === main[0]).map((c) => c.done!.pace);
  const first = same.slice(0, Math.floor(same.length / 2));
  const avg = first.reduce((s, x) => s + x, 0) / first.length;
  return same.at(-1)! / avg - 1;
}

function effectOf(i: ReviewInput, to: string): PlanReview['effect'] {
  const efIn = (from: string, end: string) =>
    median(
      i.acts
        .filter((a) => day(a) >= from && day(a) <= end && isComparableEasy(a, i.types.get(a.id)))
        .map(efficiency)
        .filter((x): x is number => x !== null),
    );
  const before = efIn(isoDay(addDays(parseDay(i.from), -28)), isoDay(addDays(parseDay(i.from), -1)));
  const after = efIn(isoDay(addDays(parseDay(to), -27)), to);
  if (before === null || after === null) return null;
  return { efBefore: before, efAfter: after, pct: Math.round((1000 * (after / before - 1))) / 10 };
}

const zero = (): Doses => ({ base: 0, threshold: 0, vo2: 0, durability: 0, specific: 0, climb: 0, descent: 0, economy: 0 });
function add(to: Doses, d: Doses): void {
  for (const q of QUALITIES) to[q] += d[q] ?? 0;
}
const sum = (xs: number[] | null | undefined) => (xs ?? []).reduce((s, x) => s + x, 0);
/** Libellé en milieu de phrase : minuscule, sauf un sigle (VO₂max) */
const lower = (s: string) => (/^[A-Z]{2}/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));
/** Deux libellés au plus, « Seuil et montée » ; `start` : en début de phrase */
const list = (xs: string[], start = true) => {
  const t = xs.slice(0, 2).map(lower);
  const s = t.length > 1 ? `${t[0]} et ${t[1]}` : t[0];
  return start ? s.charAt(0).toUpperCase() + s.slice(1) : s;
};
function median(xs: number[]): number | null {
  if (xs.length < 3) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
const trim = (xs: (ReviewFinding & { rank: number })[]): ReviewFinding[] =>
  xs.sort((a, b) => a.rank - b.rank).slice(0, MAX_FINDINGS).map(({ rank, ...f }) => f);

import { PlanLink, PlanLinksFile, sessionKey } from '../../engine/plan/links';
import { PlanMatch, SessionMatch, SessionState, weekOf } from '../../engine/plan/match';
import { ZONE_HR, doneBlocks, plannedWork } from '../../engine/plan/structure';
import { PlanKind, Step, StepPart, parseSteps } from '../../engine/plan/plan';
import { Activity, PlannedSession } from './models';
import { duration } from './format';

/**
 * Vue du plan suivi (Plan › Semaine, fiche d'une séance) : semaines, anneaux, graphique des étapes, liens saisis à la main.
 * Fonctions pures autour du rapprochement (src/engine/plan/match.ts).
 */

export const STATE_LABELS: Record<SessionState, string> = {
  done: 'Faite',
  adapted: 'Adaptée',
  upcoming: 'À venir',
  late: 'Pas encore faite',
  missed: 'Manquée',
  skipped: 'Sautée',
  unsynced: 'Pas encore synchronisée',
  paused: 'En pause',
};

/** Couleur d'une note de complétion : vert dès 80, jaune dès 50, sinon orange */
export const scoreColor = (global: number | null | undefined): 'green' | 'yellow' | 'orange' | null =>
  global == null ? null : global >= 80 ? 'green' : global >= 50 ? 'yellow' : 'orange';

/** Séance de course (le renfo et le reste sont à part) */
export const isRunning = (m: SessionMatch) => m.kind !== 'strength' && m.kind !== 'other';

// ---------------------------------------------------------------------------
// Adresse d'une séance : /seance/<date>/<n>, n = rang parmi les séances du jour (ordre du rapprochement)
// ---------------------------------------------------------------------------

export function sessionIndex(match: PlanMatch, key: string): { date: string; n: number } | null {
  const m = match.sessions.find((s) => s.key === key);
  if (!m) return null;
  return { date: m.date, n: match.sessions.filter((s) => s.date === m.date).indexOf(m) };
}

export const sessionLink = (match: PlanMatch, key: string) => {
  const run = match.sessions.find((s) => s.key === key)?.runs[0];
  if (run) return ['/sortie', run];
  const i = sessionIndex(match, key);
  return i ? ['/seance', i.date, String(i.n)] : null;
};

export function sessionAt(match: PlanMatch, date: string, n: number): SessionMatch | null {
  return match.sessions.filter((s) => s.date === date)[n] ?? null;
}

// ---------------------------------------------------------------------------
// Semaine
// ---------------------------------------------------------------------------

export interface WeekRing {
  value: number;
  max: number;
}

export interface PlanWeekView {
  /** Lundi */
  start: string;
  sessions: SessionMatch[];
  /** Sorties de la semaine sans séance */
  unplanned: Activity[];
  rings: { sessions: WeekRing; km: WeekRing; quality: WeekRing };
  phase: string | null;
}

/** Semaines (lundis) couvertes par le calendrier, dans l'ordre */
export function planWeekStarts(match: PlanMatch): string[] {
  return [...new Set(match.sessions.map((m) => weekOf(m.date)))].sort();
}

/**
 * Numéro de la semaine `i` dans son plan, et nombre de semaines de ce plan : la liste contient aussi les plans passés (historique
 * COROS, objectifs et cycles terminés), séparés par au moins une semaine sans séance.
 * shortcut: deux plans qui se suivent sans semaine vide comptent comme un seul ; à revoir si les séances portent un jour leur plan.
 */
export function planWeekNumber(starts: string[], i: number): { n: number; of: number } {
  const near = (a: string, b: string) => Date.parse(b) - Date.parse(a) <= 7 * 86_400_000;
  let first = i;
  while (first > 0 && near(starts[first - 1], starts[first])) first--;
  let last = i;
  while (last < starts.length - 1 && near(starts[last], starts[last + 1])) last++;
  return { n: i - first + 1, of: last - first + 1 };
}

const plusDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/**
 * Une semaine du plan : séances, sorties non prévues, et trois anneaux (séances faites, km faits face aux km prévus,
 * minutes des séances de qualité faites face aux prévues).
 */
export function planWeek(
  match: PlanMatch,
  start: string,
  calendar: Map<string, PlannedSession>,
  acts: Activity[],
  easyPace: number,
): PlanWeekView {
  const end = plusDays(start, 6);
  const sessions = match.sessions.filter((m) => m.date >= start && m.date <= end);
  // Une séance tombée pendant une blessure n'est pas à faire
  const running = sessions.filter((m) => isRunning(m) && m.state !== 'paused');
  const byId = new Map(acts.map((a) => [a.id, a]));
  const weekRuns = acts.filter((a) => a.date >= start && a.date <= end);
  const unplannedIds = new Set(match.unplanned);
  const plannedKm = running.reduce((t, m) => {
    const p = calendar.get(m.key);
    return t + (p?.distanceKm ?? (p?.durationSec ? p.durationSec / easyPace : 0));
  }, 0);
  const quality = running.filter((m) => m.kind === 'quality' || m.kind === 'race');
  const qualityPlanned = quality.reduce((t, m) => t + (calendar.get(m.key)?.durationSec ?? 0) / 60, 0);
  const qualityDone = quality.reduce((t, m) => t + m.runs.reduce((u, id) => u + (byId.get(id)?.durationSec ?? 0) / 60, 0), 0);
  return {
    start,
    sessions,
    unplanned: weekRuns.filter((a) => unplannedIds.has(a.id)),
    rings: {
      sessions: { value: running.filter((m) => m.state === 'done' || m.state === 'adapted').length, max: running.length },
      km: { value: Math.round(weekRuns.reduce((t, a) => t + a.distanceKm, 0)), max: Math.round(plannedKm) },
      quality: { value: Math.round(qualityDone), max: Math.round(qualityPlanned) },
    },
    phase: sessions.map((m) => calendar.get(m.key)?.phase).find((p): p is string => !!p) ?? null,
  };
}

// ---------------------------------------------------------------------------
// Graphique des étapes
// ---------------------------------------------------------------------------

export interface StepBlock {
  /** Durée estimée (s) */
  sec: number;
  /** 1 (facile) à 5 (très intense) */
  level: number;
  /** Récupération entre deux répétitions */
  rest: boolean;
  label: string;
  /** Distance (m) : visée par l'étape, ou faite */
  m?: number;
  /** Bloc de travail prévu, dans l'ordre et selon la règle de `plannedWork` (structure.ts) */
  work?: boolean;
  /** Bloc de travail fait : sa clé (`blockKey`) */
  key?: string;
  /** Sortie sans blocs lus (pas de FIT, ou analyse à refaire) : toute la sortie en un bloc, à son allure moyenne */
  estimated?: boolean;
}

// Endurance (2) jusqu'à 10 % plus lent que l'allure facile habituelle : un footing tranquille reste un footing, pas de la récupération
const zoneOfPace = (paceSec: number, easyPace: number) => {
  const r = easyPace / paceSec;
  return r >= 1.42 ? 5 : r >= 1.25 ? 4 : r >= 1.15 ? 3 : r >= 0.9 ? 2 : 1;
};
const zoneOfHr = (hr: number, hrMax: number) => 1 + ZONE_HR.filter((z) => hr / hrMax >= z).length;
const mmss = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`;

/** Blocs à dessiner d'après les étapes (« 15' Z1 + 6×(1000 m @ 4:10-4:15 / 2' Z1) + 10' Z1 »), null si illisibles */
export function stepBlocks(steps: string | undefined, easyPace: number, hrMax: number): StepBlock[] | null {
  const parts: StepPart[] | null = steps ? parseSteps(steps) : null;
  if (!parts?.length) return null;
  const out: StepBlock[] = [];
  const push = (s: Step, inRepeat: boolean, index: number) => {
    const it = s.intensity;
    const level = !it ? 1 : it.type === 'zone' ? Math.min(5, Math.max(1, it.zone)) : it.type === 'pace' ? zoneOfPace((it.from + it.to) / 2, easyPace) : zoneOfHr((it.from + it.to) / 2, hrMax);
    const pace = it?.type === 'pace' ? (it.from + it.to) / 2 : level >= 3 ? easyPace * 0.85 : easyPace;
    const sec = s.target.type === 'time' ? s.target.sec : (s.target.m / 1000) * pace;
    const what = s.target.type === 'time' ? `${Math.round(s.target.sec / 60)} min` : s.target.m >= 1000 ? `${s.target.m / 1000} km` : `${s.target.m} m`;
    const how = !it ? '' : it.type === 'zone' ? ` Z${it.zone}` : it.type === 'pace' ? ` @ ${mmss(it.from)}-${mmss(it.to)}` : ` @ FC ${it.from}-${it.to}`;
    const work = inRepeat ? index === 0 : it?.type === 'pace' || (it?.type === 'zone' && it.zone >= 3);
    out.push({
      sec, level, rest: inRepeat && index > 0 && level <= 2, label: what + how,
      ...(s.target.type === 'distance' ? { m: s.target.m } : {}),
      ...(work ? { work } : {}),
    });
  };
  for (const p of parts) {
    if ('step' in p) push(p.step, false, 0);
    else for (let r = 0; r < p.repeat; r++) p.steps.forEach((s, i) => push(s, true, i));
  }
  return out;
}

/**
 * Blocs d'une séance prévue : ses étapes, sinon un seul bloc sur sa durée (ou sa distance à l'allure facile) à l'intensité de
 * sa nature. Null pour le renfo et une séance sans durée ni distance.
 */
export function plannedBlocks(
  p: Pick<PlannedSession, 'steps' | 'durationSec' | 'distanceKm' | 'kind'> | null | undefined,
  easyPace: number,
  hrMax: number,
): StepBlock[] | null {
  if (!p || p.kind === 'strength') return null;
  const steps = stepBlocks(p.steps, easyPace, hrMax);
  if (steps) return steps;
  const level = p.kind === 'race' ? 4 : p.kind === 'quality' ? 3 : 2;
  const sec = p.durationSec ?? (p.distanceKm ? p.distanceKm * (level >= 3 ? easyPace * 0.85 : easyPace) : 0);
  if (!sec) return null;
  return [{ sec, level, rest: false, label: p.durationSec ? `${Math.round(p.durationSec / 60)} min` : `${p.distanceKm} km`, ...(p.durationSec ? {} : { m: p.distanceKm! * 1000 }) }];
}

/**
 * Cible d'une séance en quelques mots : « blocs à 4:35-4:45 », « blocs en Z4 », « 5:35-5:55 /km » (footing, sortie longue : l'étape
 * la plus longue, ni les lignes droites ni la fin rapide). Null si les étapes n'en donnent pas.
 */
export function sessionTarget(p: Pick<PlannedSession, 'steps' | 'kind'>): string | null {
  const hard = p.kind === 'quality' || p.kind === 'race';
  const steps = (p.steps && parseSteps(p.steps)) || [];
  // Durée comparable d'une étape en distance : à 5 min/km
  const size = ({ target: t }: Step) => (t.type === 'time' ? t.sec : t.m * 0.3);
  const longest = steps.flatMap((x) => ('step' in x && x.step.intensity ? [x.step] : [])).sort((a, b) => size(b) - size(a))[0];
  const work = hard ? (plannedWork(p.steps) ?? []) : [];
  const w = work[0];
  const it = w ? null : longest?.intensity;
  const pace = w?.pace ?? (it?.type === 'pace' ? [it.from, it.to] : null);
  const hr = w?.hr ?? (it?.type === 'hr' ? [it.from, it.to] : null);
  const zone = w?.zone ?? (it?.type === 'zone' ? it.zone : null);
  const range = ([a, b]: number[], f: (n: number) => string) => (a === b ? f(a) : `${f(a)}-${f(b)}`);
  const blocks = work.length > 1;
  if (pace) return blocks ? `blocs à ${range(pace, mmss)}` : `${range(pace, mmss)} /km`;
  if (hr) return `${blocks ? 'blocs à ' : ''}FC ${range(hr, String)}`;
  return zone ? `${blocks ? 'blocs en ' : ''}Z${zone}` : null;
}

// ---------------------------------------------------------------------------
// Liens saisis à la main
// ---------------------------------------------------------------------------

const EMPTY: PlanLinksFile = { v: 1, links: [] };

/** Un lien de plus : remplace tout lien qui visait la même séance ou l'une des mêmes sorties */
export function withLink(file: PlanLinksFile | null | undefined, link: PlanLink): PlanLinksFile {
  const runs = new Set([...(link.activities ?? []), ...(link.activity ? [link.activity] : [])]);
  const kept = (file ?? EMPTY).links.filter(
    (l) => (!link.session || l.session !== link.session) && ![...(l.activities ?? []), ...(l.activity ? [l.activity] : [])].some((id) => runs.has(id)),
  );
  return { v: 1, links: [...kept, link] };
}

/** « Détection auto » : retire les liens d'une séance, ou d'une sortie */
export function withoutLinks(file: PlanLinksFile | null | undefined, target: { session?: string; activity?: string }): PlanLinksFile {
  return {
    v: 1,
    links: (file ?? EMPTY).links.filter(
      (l) => !(target.session && l.session === target.session) && !(target.activity && (l.activity === target.activity || l.activities?.includes(target.activity))),
    ),
  };
}

/** Le lien saisi à la main d'une séance, s'il y en a un */
export const manualLink = (file: PlanLinksFile | null | undefined, key: string) => file?.links.find((l) => l.session === key) ?? null;

export { sessionKey };

/** Clé d'un bloc fait, pour retrouver sa case (core/plan-slots.ts) */
export const blockKey = (b: { startM: number; sec: number }) => `${Math.round(b.startM)}|${Math.round(b.sec)}`;

/** Tour parasite (bouton pressé deux fois, mauvaise étape lancée puis quittée) : moins de 20 s et de 20 m */
export const isStrayLap = ([, sec, m]: number[]) => sec < 20 && m < 20;

/** Trou d'au moins 10 s entre deux blocs : une récupération, même à l'arrêt */
const GAP_MIN_SEC = 10;

/**
 * Déroulé d'une sortie faite, au même format que le prévu : blocs de travail (fit.blocks) à leur intensité réelle, entre
 * eux le reste de la sortie. Avec le chrono de départ de chaque bloc (FIT_VERSION 9), chaque intervalle garde sa vraie
 * durée (échauffement, récupérations lentes) ; sans lui, le reste est réparti à son allure moyenne. Une sortie sans
 * fit.blocks donne un seul bloc `estimated` à son allure moyenne. Null sans sortie. Avec les tours de la montre
 * (`watchLaps`), un morceau par tour (échauffement relancé, récupération, retour au calme), sans les tours parasites.
 */
export function doneSteps(
  runs: { distanceKm: number; durationSec: number; fit?: { blocks?: (number | null)[][]; watchLaps?: number[][] } | null }[],
  easyPace: number,
): StepBlock[] | null {
  if (!runs.length) return null;
  const out: StepBlock[] = [];
  for (const r of runs) {
    const D = r.distanceKm * 1000;
    if (!Array.isArray(r.fit?.blocks)) {
      if (r.durationSec > 0 && D > 0) {
        out.push({ sec: r.durationSec, level: zoneOfPace(r.durationSec / r.distanceKm, easyPace), rest: false, label: `${Math.round(D)} m`, m: D, estimated: true });
      }
      continue;
    }
    const blocks = doneBlocks(r.fit!.blocks)!.sort((a, b) => a.startM - b.startM);
    const easy = (sec: number, m: number, rest: boolean): StepBlock =>
      ({ sec, level: Math.min(2, zoneOfPace(sec / (Math.max(1, m) / 1000), easyPace)), rest, label: `${Math.round(m)} m en ${Math.round(sec)} s`, m });
    const work = (b: (typeof blocks)[number]): StepBlock =>
      ({ sec: b.sec, level: zoneOfPace(b.pace, easyPace), rest: false, label: `${Math.round(b.m)} m en ${Math.round(b.sec)} s`, m: b.m, key: blockKey(b) });
    const laps = r.fit!.watchLaps;
    if (laps && blocks.length) {
      const [first, last] = [blocks[0].startSec!, blocks.at(-1)!.startSec!];
      for (const l of laps) {
        const b = blocks.find((x) => x.startSec === l[0] && x.sec === l[1]);
        if (b) out.push(work(b));
        else if (l[1] > 0 && !isStrayLap(l)) out.push(easy(l[1], l[2], l[0] > first && l[0] < last));
      }
      continue;
    }
    const timed = blocks.length > 0 && blocks.every((b) => b.startSec !== null);
    const workM = blocks.reduce((t, b) => t + b.m, 0);
    const workSec = blocks.reduce((t, b) => t + b.sec, 0);
    const restSpeed = D - workM > 0 && r.durationSec - workSec > 0 ? (D - workM) / (r.durationSec - workSec) : D / Math.max(1, r.durationSec);
    let atM = 0, atSec = 0;
    const gap = (toM: number, toSec: number | null) => {
      const m = toM - atM;
      const sec = toSec !== null ? toSec - atSec : m / restSpeed;
      if (toSec !== null ? sec >= GAP_MIN_SEC : m > 20 && sec > 0) out.push(easy(sec, Math.max(0, m), out.length > 0 && toM < D - 20));
    };
    for (const b of blocks) {
      gap(b.startM, timed ? b.startSec : null);
      out.push(work(b));
      atM = b.startM + b.m;
      atSec = timed ? b.startSec! + b.sec : atSec;
    }
    gap(D, timed ? r.durationSec : null);
  }
  return out.length ? out : null;
}

// ---------------------------------------------------------------------------
// Feu d'une séance à venir
// ---------------------------------------------------------------------------

export type LightColor = 'green' | 'orange' | 'red';
type Tone = 'good' | 'neutral' | 'warning' | 'critical';

export interface LightInput {
  kind: PlanKind;
  /** Fraîcheur (forme du jour, insights.freshnessState) */
  fresh: { tone: Tone; label: string };
  /** Absent sans santé */
  hrv?: Tone | null;
  rhr?: Tone | null;
  /** Préparation 0-100 */
  readiness?: number | null;
  /** Sommeil moyen des 7 dernières nuits (min) */
  sleepAvg?: number | null;
  /** Signaux du ressenti des derniers jours (core/light.ts) */
  notes?: { strong: string[]; weak: string[]; stop?: boolean } | null;
}

export interface SessionLight {
  color: LightColor;
  title: string;
  reasons: string[];
  /** Plan B (orange, rouge) */
  planB: string | null;
  /** Feu sur la fraîcheur seule (pas de santé) */
  freshOnly: boolean;
}

/** Sous ce sommeil moyen (min), la nuit compte comme un signal */
export const SHORT_SLEEP = 360;

const PLAN_B: Partial<Record<PlanKind, Record<'orange' | 'red', string>>> = {
  quality: {
    orange: 'Garde l’échauffement et fais la moitié des répétitions, un cran sous l’allure ; ou décale-la d’un ou deux jours dans la semaine.',
    red: 'Remplace-la par 30 à 40 min faciles ou par du repos ; la séance clé se décale plus tard dans la semaine.',
  },
  long: {
    orange: 'Raccourcis-la d’un quart et reste en endurance fondamentale (Z2), sans accélération.',
    red: 'Un footing court ou le repos ; la sortie longue attendra la semaine prochaine.',
  },
  easy: {
    orange: 'Raccourcis-la et reste vraiment facile, quitte à marcher dans les côtes.',
    red: 'Repos, ou 20 min de marche.',
  },
  race: {
    orange: 'Pars plus prudemment que prévu et cours à la sensation.',
    red: 'Si un signe de maladie s’ajoute, mieux vaut ne pas prendre le départ.',
  },
  strength: {
    orange: 'Allège les charges ou le nombre de séries.',
    red: 'Reporte-la : quelques étirements suffisent aujourd’hui.',
  },
};

/**
 * Feu d'une séance (spec § 11) : rouge si deux signaux nets se cumulent, si la VFC s'effondre ou si une gêne revient, orange sur un signal,
 * vert sinon. Signaux : VFC sous la base, FC de repos en hausse, préparation basse, sommeil court, surcharge. Sans santé,
 * la fraîcheur seule décide (et c'est dit).
 */
export function sessionLight(i: LightInput): SessionLight {
  const strong: string[] = [...(i.notes?.strong ?? [])];
  const weak: string[] = [...(i.notes?.weak ?? [])];
  if (i.hrv === 'critical') strong.push('fatigue ou stress marqués (VFC très basse)');
  else if (i.hrv === 'warning') weak.push('fatigue ou stress (VFC basse)');
  if (i.rhr === 'critical') strong.push('cœur au repos nettement en hausse');
  else if (i.rhr === 'warning') weak.push('cœur au repos en hausse');
  if (typeof i.readiness === 'number') {
    if (i.readiness < 35) strong.push(`récupération très basse (${i.readiness}/100)`);
    else if (i.readiness < 50) weak.push(`récupération basse (${i.readiness}/100)`);
  }
  if (typeof i.sleepAvg === 'number' && i.sleepAvg < SHORT_SLEEP) {
    weak.push(`nuits courtes (${duration(i.sleepAvg * 60)} en moyenne)`);
  }
  if (i.fresh.tone === 'critical') weak.push('beaucoup de fatigue d’entraînement');
  const freshOnly = i.hrv == null && i.rhr == null && i.readiness == null && i.sleepAvg == null;
  const color: LightColor =
    i.notes?.stop || i.hrv === 'critical' || strong.length >= 2 || (strong.length && weak.length) ? 'red' : strong.length || weak.length ? 'orange' : 'green';
  const reasons = [...strong, ...weak];
  if (color === 'green') reasons.push(freshOnly ? `fraîcheur : ${i.fresh.label.toLowerCase()}` : 'VFC, FC de repos et sommeil dans ta plage habituelle');
  return {
    color,
    title: i.notes?.stop ? 'Feu rouge : arrête-toi quelques jours' : color === 'green' ? 'Feu vert : fais la séance comme prévue' : color === 'orange' ? 'Feu orange : allège la séance' : 'Feu rouge : récupère d’abord',
    reasons,
    planB: i.notes?.stop ? 'Arrête de courir quelques jours. Si la douleur dure ou revient encore, vois un professionnel de santé.' : color === 'green' ? null : (PLAN_B[i.kind]?.[color] ?? null),
    freshOnly,
  };
}

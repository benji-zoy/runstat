import { PlanLink, PlanLinksFile, sessionKey } from '../../engine/plan/links';
import { PlanMatch, SessionMatch, SessionState, weekOf } from '../../engine/plan/match';
import { Step, StepPart, parseSteps } from '../../engine/plan/plan';
import { Activity, PlannedSession } from './models';

/**
 * Vue du plan suivi (Journal › Plan, fiche d'une séance) : semaines, anneaux, graphique des étapes, liens saisis à la main.
 * Fonctions pures autour du rapprochement (src/engine/plan/match.ts).
 */

export const STATE_LABELS: Record<SessionState, string> = {
  done: 'Faite',
  adapted: 'Adaptée',
  upcoming: 'À venir',
  late: 'À rattraper',
  missed: 'Manquée',
  skipped: 'Sautée',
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
  const running = sessions.filter(isRunning);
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
}

const zoneOfPace = (paceSec: number, easyPace: number) => {
  const r = easyPace / paceSec;
  return r >= 1.42 ? 5 : r >= 1.25 ? 4 : r >= 1.15 ? 3 : r >= 1 ? 2 : 1;
};
const zoneOfHr = (hr: number, hrMax: number) => {
  const p = hr / hrMax;
  return p >= 0.9 ? 5 : p >= 0.84 ? 4 : p >= 0.78 ? 3 : p >= 0.7 ? 2 : 1;
};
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
    out.push({ sec, level, rest: inRepeat && index > 0 && level <= 2, label: what + how });
  };
  for (const p of parts) {
    if ('step' in p) push(p.step, false, 0);
    else for (let r = 0; r < p.repeat; r++) p.steps.forEach((s, i) => push(s, true, i));
  }
  return out;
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

// Tracé de course partagé avec les amis : la chronologie entière d'une course déclarée (une course a lieu sur un parcours
// public : pas de rognage), sans fréquence cardiaque. Construit sur l'appareil (`shareableTimeline`), stocké en clair sur le
// NAS (scripts/sync/social-store.mjs) et servi aux seuls amis acceptés. `validateTrace` en refait une copie champ par champ :
// la FC est retirée à la validation et n'est jamais gardée, et `race` doit être vrai (jamais une sortie d'entraînement).
import type { TimelinePoint } from '../fit/timeline.ts';

export const TRACE_VERSION = 1;
export const MAX_TRACE_BYTES = 300 * 1024;
export const MAX_TRACES = 50;
const MAX_POINTS = 30_000;

/** [distance m, temps s, latitude, longitude, altitude m] : une chronologie sans FC, avec position à chaque point */
export type SharedPoint = [number, number, number, number, number | null];

export interface SharedTrace {
  v: number;
  /** Nom de l'épreuve (ou de l'objectif) */
  event: string;
  date: string;
  distanceKm: number;
  officialSec?: number;
  race: true;
  timeline: SharedPoint[];
}

/** Ce que l'index d'un compte dit d'un tracé (le tracé lui-même se lit à part) */
export interface TraceInfo {
  id: string;
  event: string;
  date: string;
  distanceKm: number;
  officialSec: number | null;
  /** Point de départ : préfiltre des comparaisons sans télécharger tous les tracés */
  start: [number, number];
  bytes: number;
}

export class InvalidTrace extends Error {}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** Identifiant d'un tracé : empreinte de la sortie, jamais son identifiant */
export const TRACE_ID = /^[a-z0-9][a-z0-9_-]{0,39}$/;

function fail(path: string): never {
  throw new InvalidTrace(`tracé : ${path} invalide`);
}
function num(v: unknown, path: string, min: number, max: number, digits: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) fail(path);
  const f = 10 ** digits;
  return Math.round((v as number) * f) / f;
}

/** Nom d'épreuve : une ligne, sans balise ni caractère de commande */
function cleanEvent(v: unknown): string {
  if (typeof v !== 'string') fail('épreuve');
  // eslint-disable-next-line no-control-regex
  const s = (v as string).replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s || s.length > 80) fail('épreuve');
  return s;
}

/** Copie stricte d'un tracé reçu : champs connus seulement, valeurs bornées, FC retirée ; lève InvalidTrace sinon */
export function validateTrace(input: unknown): SharedTrace {
  if (!input || typeof input !== 'object' || Array.isArray(input)) fail('corps');
  const t = input as Record<string, unknown>;
  if (t['v'] !== TRACE_VERSION) fail('version');
  if (t['race'] !== true) throw new InvalidTrace('tracé : seule une course déclarée se partage');
  if (typeof t['date'] !== 'string' || !DAY.test(t['date']) || Number.isNaN(Date.parse(t['date']))) fail('date');
  const raw = t['timeline'];
  if (!Array.isArray(raw) || raw.length < 20 || raw.length > MAX_POINTS) fail('chronologie');
  const timeline: SharedPoint[] = [];
  let lastD = -1, lastT = -1;
  for (const p of raw as unknown[]) {
    // Cinq valeurs, ou six (la sixième, la FC, est écartée sans être lue)
    if (!Array.isArray(p) || (p.length !== 5 && p.length !== 6)) fail('chronologie');
    const d = num(p[0], 'distance', 0, 400_000, 0);
    const s = num(p[1], 'temps', 0, 500_000, 0);
    if (d < lastD || s < lastT) fail('chronologie (ordre)');
    lastD = d;
    lastT = s;
    timeline.push([d, s, num(p[2], 'latitude', -90, 90, 5), num(p[3], 'longitude', -180, 180, 5), p[4] == null ? null : num(p[4], 'altitude', -500, 9000, 1)]);
  }
  const out: SharedTrace = {
    v: TRACE_VERSION,
    event: cleanEvent(t['event']),
    date: t['date'] as string,
    distanceKm: num(t['distanceKm'], 'distance', 0.5, 400, 3),
    race: true,
    timeline,
  };
  if (t['officialSec'] != null) out.officialSec = num(t['officialSec'], 'temps officiel', 60, 500_000, 0);
  if (JSON.stringify(out).length > MAX_TRACE_BYTES) throw new InvalidTrace('tracé : trop volumineux (300 Kio au plus)');
  return out;
}

export function traceInfo(id: string, t: SharedTrace): TraceInfo {
  return {
    id,
    event: t.event,
    date: t.date,
    distanceKm: t.distanceKm,
    officialSec: t.officialSec ?? null,
    start: [t.timeline[0][2], t.timeline[0][3]],
    bytes: JSON.stringify(t).length,
  };
}

/** Ce que la personne cache du début et de la fin avant de partager (jamais envoyé : seul le résultat l'est) */
export type TraceMask =
  | { kind: 'none' }
  /** Les `startM` premiers et les `endM` derniers mètres (0 à 2 000) */
  | { kind: 'ends'; startM: number; endM: number }
  /** Tout ce qui est dans un rayon (50 à 2 000 m) d'un point, au début et à la fin du tracé seulement */
  | { kind: 'zone'; lat: number; lon: number; radiusM: number };

export const MAX_MASK_M = 2000;
const MIN_MASKED_POINTS = 20;

function metres(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const k = Math.PI / 180;
  const dy = (lat2 - lat1) * k * 6_371_000;
  const dx = (lon2 - lon1) * k * 6_371_000 * Math.cos(((lat1 + lat2) / 2) * k);
  return Math.hypot(dx, dy);
}

/**
 * Retire le début et la fin d'une chronologie. Le reste est recalé : la distance et le temps repartent de zéro au premier point
 * gardé. Les points sans position ne comptent pas dans une zone (ils sont gardés s'ils sont à l'intérieur du tracé). Null s'il ne
 * reste pas de quoi faire un tracé (le masque mange tout) : on ne partage alors rien plutôt qu'un tracé tronqué.
 */
export function maskTimeline(timeline: TimelinePoint[], mask: TraceMask): TimelinePoint[] | null {
  if (mask.kind === 'none') return timeline;
  let from = 0, to = timeline.length;
  if (mask.kind === 'ends') {
    const startM = Math.min(Math.max(mask.startM, 0), MAX_MASK_M), endM = Math.min(Math.max(mask.endM, 0), MAX_MASK_M);
    const total = timeline.length ? timeline[timeline.length - 1][0] : 0;
    while (from < to && timeline[from][0] < startM) from++;
    while (to > from && timeline[to - 1][0] > total - endM) to--;
  } else {
    const r = Math.min(Math.max(mask.radiusM, 50), MAX_MASK_M);
    const inside = (p: TimelinePoint) => p[2] != null && p[3] != null && metres(mask.lat, mask.lon, p[2], p[3]) <= r;
    while (from < to && inside(timeline[from])) from++;
    while (to > from && inside(timeline[to - 1])) to--;
  }
  const kept = timeline.slice(from, to);
  if (kept.length < MIN_MASKED_POINTS) return null;
  const [d0, t0] = kept[0];
  return kept.map(([d, t, lat, lon, alt, hr]) => [d - d0, t - t0, lat, lon, alt, hr]);
}

/** Distance publiée : avec un masque, seulement la partie visible (la distance réelle dirait ce qui est caché) */
export function sharedDistanceKm(km: number, mask: TraceMask, shown: TimelinePoint[]): number {
  return mask.kind === 'none' ? km : Math.max(0.5, shown[shown.length - 1][0] / 1000);
}

/**
 * Chronologie d'une sortie prête à partager : sans FC, positions arrondies, points sans position écartés ; allégée d'un point
 * sur deux (puis un sur trois…) tant que le tracé dépasse la taille permise (un ultra à 10 m par point : 600 Ko).
 * Null sans GPS exploitable.
 */
export function shareableTimeline(timeline: TimelinePoint[]): SharedPoint[] | null {
  const pts: SharedPoint[] = [];
  for (const [d, s, lat, lon, alt] of timeline) {
    if (lat == null || lon == null) continue;
    pts.push([Math.round(d), Math.round(s), Math.round(lat * 1e5) / 1e5, Math.round(lon * 1e5) / 1e5, alt == null ? null : Math.round(alt * 10) / 10]);
  }
  if (pts.length < 20) return null;
  for (let step = 1; step <= 16; step++) {
    // Toujours le dernier point : la distance et le temps d'arrivée restent justes
    const thin = step === 1 ? pts : pts.filter((_, i) => i % step === 0 || i === pts.length - 1);
    if (JSON.stringify(thin).length <= MAX_TRACE_BYTES - 1024) return thin;
  }
  return null;
}

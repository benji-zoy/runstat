// Accès coach : ce qu'un athlète ouvre en lecture à un ami précis, à part de la carte d'ami (jamais mêlé à elle). Construit sur
// l'appareil (src/app/core/coach.ts), gardé en clair sur le NAS (social-store.mjs) tant qu'un accord est actif, lu par les seuls
// amis à qui il est ouvert. `validateCoachCard` en refait une copie champ par champ : jamais de lieu, de nom ou d'identifiant
// de sortie, de poids, de FC, de VFC, de sommeil, de texte libre ni d'heure. Ressenti et gênes : seulement avec l'accord santé.

import { PAINS, RUN_TYPES, type Pain } from '../journal.ts';
import { PLAN_KINDS } from '../plan/plan.ts';

export const COACH_VERSION = 1;
/** Nature d'une séance prévue (plan) ou d'une sortie */
export const COACH_TYPES: readonly string[] = [...new Set<string>([...PLAN_KINDS, ...RUN_TYPES])];
/** États du rapprochement, plus `unplanned` (sortie sans séance) ; `paused` dit une blessure : accord santé seulement */
export const COACH_STATES = ['done', 'adapted', 'upcoming', 'late', 'missed', 'skipped', 'unsynced', 'paused', 'unplanned'] as const;
export type CoachState = (typeof COACH_STATES)[number];

export interface CoachWeek {
  /** Lundi */
  w: string;
  km: number;
  min: number;
  runs: number;
  planned: number;
  done: number;
  missed: number;
}
export interface CoachDay {
  date: string;
  type: string;
  min: number | null;
  km: number | null;
  state: CoachState;
  /** Effort ressenti 1-10 (accord santé seulement) */
  effort?: number;
  /** Zone d'une gêne (accord santé seulement) */
  pain?: Pain;
}
export interface CoachNext {
  date: string;
  type: string;
  min: number | null;
}
export interface CoachCard {
  v: number;
  updatedAt: string;
  weeks: CoachWeek[];
  recent: CoachDay[];
  upcoming: CoachNext[];
  /** `confidence` null : objectif sans chrono (« finir ») */
  race?: { name: string; date: string; confidence: number | null };
}

export class InvalidCoach extends Error {}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
function fail(path: string): never {
  throw new InvalidCoach(`accès coach : ${path} invalide`);
}
function obj(v: unknown, path: string): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) fail(path);
  return v as Record<string, unknown>;
}
function arr(v: unknown, path: string, max: number): Record<string, unknown>[] {
  if (!Array.isArray(v) || v.length > max) fail(path);
  return (v as unknown[]).map((x) => obj(x, path));
}
function num(v: unknown, path: string, max: number, min = 0): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) fail(path);
  return Math.round((v as number) * 10) / 10;
}
const numOrNull = (v: unknown, path: string, max: number) => (v === null || v === undefined ? null : num(v, path, max));
function day(v: unknown, path: string): string {
  if (typeof v !== 'string' || !DAY.test(v)) fail(path);
  return v as string;
}
function one<T extends string>(v: unknown, path: string, of: readonly T[]): T {
  if (!of.includes(v as T)) fail(path);
  return v as T;
}

/** Copie stricte d'un envoi : champs connus seulement, valeurs bornées ; lève InvalidCoach sinon */
export function validateCoachCard(input: unknown): CoachCard {
  const c = obj(input, 'carte');
  if (c['v'] !== COACH_VERSION) fail('version');
  const updatedAt = c['updatedAt'];
  if (typeof updatedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(updatedAt)) fail('updatedAt');
  const out: CoachCard = {
    v: COACH_VERSION,
    updatedAt: updatedAt as string,
    weeks: arr(c['weeks'], 'weeks', 8).map((o) => ({
      w: day(o['w'], 'w'),
      km: num(o['km'], 'km', 2000),
      min: num(o['min'], 'min', 20_000),
      runs: num(o['runs'], 'runs', 100),
      planned: num(o['planned'], 'planned', 50),
      done: num(o['done'], 'done', 50),
      missed: num(o['missed'], 'missed', 50),
    })),
    recent: arr(c['recent'], 'recent', 60).map((o) => {
      const d: CoachDay = {
        date: day(o['date'], 'date'),
        type: one(o['type'], 'type', COACH_TYPES),
        min: numOrNull(o['min'], 'min', 20_000),
        km: numOrNull(o['km'], 'km', 1000),
        state: one(o['state'], 'state', COACH_STATES),
      };
      if (o['effort'] !== undefined) d.effort = num(o['effort'], 'effort', 10, 1);
      if (o['pain'] !== undefined) d.pain = one(o['pain'], 'pain', PAINS);
      return d;
    }),
    upcoming: arr(c['upcoming'], 'upcoming', 40).map((o) => ({
      date: day(o['date'], 'date'),
      type: one(o['type'], 'type', COACH_TYPES),
      min: numOrNull(o['min'], 'min', 20_000),
    })),
  };
  if (c['race'] !== undefined) {
    const r = obj(c['race'], 'race');
    const name = typeof r['name'] === 'string' ? r['name'].replace(/\s+/g, ' ').trim().slice(0, 80) : '';
    if (!name) fail('race.name');
    out.race = { name, date: day(r['date'], 'race.date'), confidence: numOrNull(r['confidence'], 'confidence', 100) };
  }
  return out;
}

/** La même sans ressenti, gênes ni séances en pause (blessure) */
export function withoutCoachHealth(c: CoachCard): CoachCard {
  return { ...c, recent: c.recent.filter((d) => d.state !== 'paused').map(({ effort, pain, ...d }) => d) };
}

// Carte d'ami : ce qu'un compte montre à ses amis, rangé par partie cochée (records, volume, profil). Construite sur
// l'appareil (src/app/core/friend-card.ts), stockée en clair sur le NAS (scripts/sync/social-store.mjs) et servie aux seuls
// amis acceptés. `validateCard` en refait une copie champ par champ : rien d'autre que ces champs ne peut y être gardé.
// Jamais : santé, poids, lieux, noms ou identifiants de sortie, heures (seulement des jours).

export const CARD_VERSION = 1;
export const MAX_CARD_BYTES = 256 * 1024;
export const SHARE_PARTS = ['records', 'volume', 'matrix', 'career'] as const;
export type SharePart = (typeof SHARE_PARTS)[number];
export type Share = Record<SharePart, boolean>;
export const NO_SHARE: Share = { records: false, volume: false, matrix: false, career: false };

export interface CardRace {
  /** Distance du barème FFA (m) */
  distM: number;
  sec: number;
  date: string;
  /** Niveau FFA de la performance (IA, N1… D7) */
  level: string | null;
  /** Pourcentage du niveau mondial (record du monde à cette durée) */
  world: number | null;
  /** Pourcentage ramené à l'âge (au moment de la course) : comparable entre amis d'âges différents ; l'âge reste chez soi */
  aged?: number | null;
}

export interface CardEffort {
  distM: number;
  sec: number;
  date: string;
  world: number | null;
}

export interface CardRecords {
  sex: 'M' | 'F';
  /** Niveau FFA acquis sur 12 mois (deux perfs) */
  level: string | null;
  /** Meilleure course par distance du barème */
  races: CardRace[];
  /** Meilleurs efforts mesurés (FIT, non ajustés à la pente) */
  efforts: CardEffort[];
  /** Chronos probables aujourd'hui (consensus des modèles) */
  predicted: { key: string; sec: number }[];
}

export interface CardDay {
  d: string;
  km: number;
  min: number;
  dplus: number;
  runs: number;
}

export interface CardWeek {
  /** Lundi de la semaine */
  w: string;
  km: number;
  min: number;
  dplus: number;
  runs: number;
}

export interface CardVolume {
  /** 90 derniers jours, jours courus seulement */
  days: CardDay[];
  /** 52 dernières semaines, toutes */
  weeks: CardWeek[];
  /** Semaines d'affilée avec au moins une sortie, jusqu'à la semaine en cours */
  streakWeeks: number;
}

export interface CardBranch {
  id: string;
  score: number | null;
  scoreThen: number | null;
  abs: number | null;
}

/** Une année de pratique (de la première sortie à un an plus tard, puis ainsi de suite) : sert à se comparer à ancienneté égale */
export interface CardCareerYear {
  /** Rang de l'année : 1 = la première */
  n: number;
  /** Année en cours (pas encore terminée) */
  partial?: boolean;
  km: number;
  min: number;
  dplus: number;
  runs: number;
  /** Meilleurs efforts mesurés dans l'année (FIT, non ajustés à la pente) */
  efforts: { distM: number; sec: number }[];
  /** Meilleure course de l'année par distance du barème */
  races: { distM: number; sec: number }[];
}

export interface FriendCard {
  v: number;
  updatedAt: string;
  records?: CardRecords;
  volume?: CardVolume;
  matrix?: { branches: CardBranch[] };
  /** Années de pratique, sans date : seulement leur rang */
  career?: { years: CardCareerYear[] };
}

export class InvalidCard extends Error {}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const LEVEL = /^[A-Z]{1,3}\d{0,2}$/;
const KEY = /^[a-z0-9]{1,16}$/;
const BRANCH = /^[a-z]{1,20}$/;

function fail(path: string): never {
  throw new InvalidCard(`carte d’ami : ${path} invalide`);
}
function obj(v: unknown, path: string): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) fail(path);
  return v as Record<string, unknown>;
}
function arr(v: unknown, path: string, max: number): unknown[] {
  if (!Array.isArray(v) || v.length > max) fail(path);
  return v as unknown[];
}
function num(v: unknown, path: string, min: number, max: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) fail(path);
  return Math.round((v as number) * 100) / 100;
}
function numOrNull(v: unknown, path: string, min: number, max: number): number | null {
  return v === null || v === undefined ? null : num(v, path, min, max);
}
function str(v: unknown, path: string, re: RegExp): string {
  if (typeof v !== 'string' || !re.test(v)) fail(path);
  return v as string;
}
function strOrNull(v: unknown, path: string, re: RegExp): string | null {
  return v === null || v === undefined ? null : str(v, path, re);
}

/** Copie stricte d'une carte reçue : champs connus seulement, valeurs bornées ; lève InvalidCard sinon */
export function validateCard(input: unknown): FriendCard {
  const c = obj(input, 'carte');
  if (c['v'] !== CARD_VERSION) fail('version');
  const updatedAt = str(c['updatedAt'], 'updatedAt', /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/);
  const out: FriendCard = { v: CARD_VERSION, updatedAt };
  if (c['records'] !== undefined) {
    const r = obj(c['records'], 'records');
    const sex = r['sex'] === 'F' ? 'F' : r['sex'] === 'M' ? 'M' : fail('records.sex');
    out.records = {
      sex,
      level: strOrNull(r['level'], 'records.level', LEVEL),
      races: arr(r['races'], 'records.races', 12).map((x, i) => {
        const o = obj(x, `records.races[${i}]`);
        return {
          distM: num(o['distM'], 'distM', 100, 200_000),
          sec: num(o['sec'], 'sec', 1, 400_000),
          date: str(o['date'], 'date', DAY),
          level: strOrNull(o['level'], 'level', LEVEL),
          world: numOrNull(o['world'], 'world', 0, 110),
          aged: numOrNull(o['aged'], 'aged', 0, 140),
        };
      }),
      efforts: arr(r['efforts'], 'records.efforts', 20).map((x, i) => {
        const o = obj(x, `records.efforts[${i}]`);
        return {
          distM: num(o['distM'], 'distM', 100, 200_000),
          sec: num(o['sec'], 'sec', 1, 400_000),
          date: str(o['date'], 'date', DAY),
          world: numOrNull(o['world'], 'world', 0, 110),
        };
      }),
      predicted: arr(r['predicted'], 'records.predicted', 8).map((x, i) => {
        const o = obj(x, `records.predicted[${i}]`);
        return { key: str(o['key'], 'key', KEY), sec: num(o['sec'], 'sec', 1, 400_000) };
      }),
    };
  }
  if (c['volume'] !== undefined) {
    const v = obj(c['volume'], 'volume');
    const amounts = (o: Record<string, unknown>) => ({
      km: num(o['km'], 'km', 0, 5000),
      min: num(o['min'], 'min', 0, 20_000),
      dplus: num(o['dplus'], 'dplus', 0, 200_000),
      runs: num(o['runs'], 'runs', 0, 100),
    });
    out.volume = {
      days: arr(v['days'], 'volume.days', 92).map((x, i) => {
        const o = obj(x, `volume.days[${i}]`);
        return { d: str(o['d'], 'd', DAY), ...amounts(o) };
      }),
      weeks: arr(v['weeks'], 'volume.weeks', 53).map((x, i) => {
        const o = obj(x, `volume.weeks[${i}]`);
        return { w: str(o['w'], 'w', DAY), ...amounts(o) };
      }),
      streakWeeks: num(v['streakWeeks'], 'volume.streakWeeks', 0, 5000),
    };
  }
  if (c['matrix'] !== undefined) {
    const m = obj(c['matrix'], 'matrix');
    out.matrix = {
      branches: arr(m['branches'], 'matrix.branches', 10).map((x, i) => {
        const o = obj(x, `matrix.branches[${i}]`);
        return {
          id: str(o['id'], 'id', BRANCH),
          score: numOrNull(o['score'], 'score', 0, 100),
          scoreThen: numOrNull(o['scoreThen'], 'scoreThen', 0, 100),
          abs: numOrNull(o['abs'], 'abs', 0, 110),
        };
      }),
    };
  }
  if (c['career'] !== undefined) {
    const k = obj(c['career'], 'career');
    const times = (v: unknown, path: string) =>
      arr(v, path, 12).map((x, i) => {
        const o = obj(x, `${path}[${i}]`);
        return { distM: num(o['distM'], 'distM', 100, 200_000), sec: num(o['sec'], 'sec', 1, 400_000) };
      });
    out.career = {
      years: arr(k['years'], 'career.years', 40).map((x, i) => {
        const o = obj(x, `career.years[${i}]`);
        const y: CardCareerYear = {
          n: num(o['n'], 'n', 1, 100),
          km: num(o['km'], 'km', 0, 50_000),
          min: num(o['min'], 'min', 0, 400_000),
          dplus: num(o['dplus'], 'dplus', 0, 2_000_000),
          runs: num(o['runs'], 'runs', 0, 1000),
          efforts: times(o['efforts'], 'efforts'),
          races: times(o['races'], 'races'),
        };
        if (o['partial'] === true) y.partial = true;
        return y;
      }),
    };
  }
  return out;
}

export function validateShare(input: unknown): Share {
  const o = obj(input, 'partage');
  if (Object.keys(o).some((k) => !(SHARE_PARTS as readonly string[]).includes(k))) fail('partage');
  return { records: o['records'] === true, volume: o['volume'] === true, matrix: o['matrix'] === true, career: o['career'] === true };
}

// ---------- codes d'ami : 8 caractères Crockford base32 (sans I, L, O, U), affichés XXXX-XXXX ----------

export const CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** Code saisi → forme canonique (majuscules, sans tiret ni espace, I/L → 1, O → 0), ou null s'il ne peut pas en être un */
export function normalizeFriendCode(input: unknown): string | null {
  if (typeof input !== 'string' || input.length > 40) return null;
  const s = input.toUpperCase().replace(/[\s-]/g, '').replace(/[IL]/g, '1').replace(/O/g, '0');
  return s.length === 8 && [...s].every((ch) => CODE_ALPHABET.includes(ch)) ? s : null;
}

export const formatFriendCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;

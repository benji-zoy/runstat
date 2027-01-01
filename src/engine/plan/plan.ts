// Plan d'entraînement rendu par une IA (export « Plan d'entraînement » de l'appli) : lecture du bloc ```runstat-plan```
// (sinon d'un tableau Markdown de même forme), étapes des séances, fusion avec le plan déjà enregistré.
// Fonctions pures, partagées par le NAS (validation, envoi à COROS) et l'appli (import, aperçu).

import { sessionKey, uniqueNames } from './links.ts';

/** Nature d'une séance, telle que l'IA l'écrit dans la colonne « type » */
export type PlanKind = 'easy' | 'quality' | 'long' | 'race' | 'strength' | 'other';
export const PLAN_KINDS: readonly PlanKind[] = ['easy', 'quality', 'long', 'race', 'strength', 'other'];

export interface PlanSession {
  /** AAAA-MM-JJ */
  date: string;
  kind: PlanKind;
  name: string;
  durationMin?: number;
  distanceKm?: number;
  /** Étapes au format court (« 15' Z1 + 6×(1000 m @ 4:10-4:15 / 2' Z1) + 10' Z1 ») */
  steps?: string;
  /** Phase du plan (« Foncier », « Développement »…) */
  phase?: string;
}

export interface CorosPlanStatus {
  /** Dernier envoi réussi */
  sentAt?: string;
  /** Premier jour du plan COROS (AAAA-MM-JJ) */
  start?: string;
  weeks?: number;
  sessions?: number;
  /** Séances au-delà de 16 semaines, non envoyées (dernière date envoyée) */
  until?: string;
  /** Dernier envoi en échec */
  error?: string;
  errorAt?: string;
  /** Plan modifié à la main depuis le dernier envoi : à renvoyer dans COROS */
  editedAt?: string;
}

/** data-raw/plans/<goalId>.json */
export interface TrainingPlan {
  goalId: string;
  importedAt: string;
  sessions: PlanSession[];
  coros?: CorosPlanStatus;
}

export const PLAN_MAX_SESSIONS = 400;

// ---------------------------------------------------------------------------
// Étapes : « 15' Z1 + 6×(1000 m @ 4:10-4:15 / 2' Z1) + 10' Z1 »
// ---------------------------------------------------------------------------

export type StepIntensity =
  | { type: 'zone'; zone: number }
  | { type: 'pace'; from: number; to: number }
  | { type: 'hr'; from: number; to: number };

export interface Step {
  /** Durée (s) ou distance (m) */
  target: { type: 'time'; sec: number } | { type: 'distance'; m: number };
  intensity?: StepIntensity;
}

export type StepPart = { step: Step } | { repeat: number; steps: Step[] };

/** Durée (s) : « 45' », « 45 min », « 1 h 10 », « 1h10 », « 90 s », « 30" », « 1:10:00 » ; null sinon */
export function parseDurationText(s: string): number | null {
  const t = s.trim().toLowerCase().replace(/,/g, '.');
  let m = t.match(/^(\d+):(\d{2}):(\d{2})$/);
  if (m) return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  m = t.match(/^(\d+(?:\.\d+)?)\s*h\s*(\d{1,2})?\s*(?:min|mn|')?$/);
  if (m) return Math.round(Number(m[1]) * 3600 + Number(m[2] ?? 0) * 60);
  m = t.match(/^(\d+(?:\.\d+)?)\s*(?:'|’|min|mn|minutes?)\s*(\d{1,2})?\s*(?:"|”|s)?$/);
  if (m) return Math.round(Number(m[1]) * 60 + Number(m[2] ?? 0));
  m = t.match(/^(\d+)\s*(?:"|”|s|sec|secondes?)$/);
  if (m) return Number(m[1]);
  return null;
}

/** Distance (km) : « 11 km », « 11,5 km », « 800 m » ; null sinon */
export function parseDistanceText(s: string): number | null {
  const t = s.trim().toLowerCase().replace(/,/g, '.').replace(/^≈\s*/, '');
  let m = t.match(/^(\d+(?:\.\d+)?)\s*km$/);
  if (m) return Number(m[1]);
  m = t.match(/^(\d+(?:\.\d+)?)\s*m$/);
  if (m) return Number(m[1]) / 1000;
  return null;
}

const paceSec = (s: string) => {
  const m = s.match(/^(\d{1,2})[:'’](\d{2})$/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

function parseIntensity(s: string): StepIntensity | null {
  const t = s.trim().toLowerCase().replace(/\s*\/\s*km$/, '').replace(/\s+/g, ' ');
  let m = t.match(/^z\s*([1-6])$/);
  if (m) return { type: 'zone', zone: Number(m[1]) };
  m = t.match(/^(?:fc\s*)?(\d{2,3})\s*[-–à]\s*(\d{2,3})\s*(?:bpm)?$/);
  if (m && (t.includes('fc') || t.includes('bpm'))) return { type: 'hr', from: Number(m[1]), to: Number(m[2]) };
  m = t.match(/^(?:fc\s*)?(\d{2,3})\s*(?:bpm)$/) ?? t.match(/^fc\s*(\d{2,3})$/);
  if (m) return { type: 'hr', from: Number(m[1]), to: Number(m[1]) };
  m = t.match(/^(\d{1,2}[:'’]\d{2})\s*[-–à]\s*(\d{1,2}[:'’]\d{2})$/);
  if (m) {
    const [a, b] = [paceSec(m[1])!, paceSec(m[2])!];
    return { type: 'pace', from: Math.min(a, b), to: Math.max(a, b) };
  }
  const one = paceSec(t);
  return one ? { type: 'pace', from: one, to: one } : null;
}

function parseStep(s: string): Step | null {
  const [amount, intensity] = s.split('@').map((x) => x.trim());
  // « 15' Z1 » : l'intensité peut suivre la quantité sans @
  let qty = amount;
  let zone: StepIntensity | null = null;
  const tail = amount.match(/^(.*?)\s+(z\s*[1-6])$/i);
  if (tail) {
    qty = tail[1];
    zone = parseIntensity(tail[2]);
  }
  const sec = parseDurationText(qty);
  const km = sec == null ? parseDistanceText(qty) : null;
  if (sec == null && km == null) return null;
  const step: Step = { target: sec != null ? { type: 'time', sec } : { type: 'distance', m: Math.round(km! * 1000) } };
  const it = intensity ? parseIntensity(intensity) : zone;
  if (intensity && !it) return null;
  if (it) step.intensity = it;
  return step;
}

/** Étapes d'une séance ; null si le texte ne suit pas le format court */
export function parseSteps(text: string): StepPart[] | null {
  const parts: StepPart[] = [];
  // Découpe sur « + » hors parenthèses
  let depth = 0;
  let cur = '';
  const chunks: string[] = [];
  // « 4:10/km » : l'unité gênerait la découpe des répétitions sur « / »
  for (const ch of text.replace(/\s*\/\s*km\b/gi, '')) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === '+' && depth === 0) {
      chunks.push(cur);
      cur = '';
    } else cur += ch;
  }
  chunks.push(cur);
  for (const raw of chunks.map((c) => c.trim()).filter(Boolean)) {
    const group = raw.match(/^(\d{1,2})\s*[×x*]\s*\((.+)\)$/i);
    if (group) {
      const steps = group[2].split('/').map((x) => parseStep(x)).filter((x): x is Step => !!x);
      if (!steps.length || steps.length !== group[2].split('/').length) return null;
      parts.push({ repeat: Math.max(1, Number(group[1])), steps }); // jamais tronqué : la montre recevrait une autre séance
      continue;
    }
    const step = parseStep(raw);
    if (!step) return null;
    parts.push({ step });
  }
  return parts.length ? parts : null;
}

/** Étape en zone 1 ou 2 : dans une répétition, course et marche alternées, pas du fractionné */
export const isEasy = (s: Step) => s.intensity?.type === 'zone' && s.intensity.zone <= 2;

const mmss = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

/** « 8 min », « 1 min 30 », « 30 s », « 1000 m », « 5 km » */
export function targetText({ target: t }: Step): string {
  if (t.type === 'distance') return t.m >= 3000 ? `${String(t.m / 1000).replace('.', ',')} km` : `${t.m} m`;
  const [min, sec] = [Math.floor(t.sec / 60), t.sec % 60];
  return min ? `${min} min${sec ? ` ${sec}` : ''}` : `${sec} s`;
}

/** Étapes au format court : l'inverse de `parseSteps` */
export function formatSteps(parts: StepPart[]): string {
  const one = (s: Step) => {
    const it = s.intensity;
    const how = !it ? '' : it.type === 'zone' ? ` Z${it.zone}` : it.type === 'pace' ? ` @ ${mmss(it.from)}-${mmss(it.to)}` : ` @ FC ${it.from}-${it.to}`;
    return targetText(s) + how;
  };
  return parts.map((p) => ('step' in p ? one(p.step) : `${p.repeat}×(${p.steps.map(one).join(' / ')})`)).join(' + ');
}

// ---------------------------------------------------------------------------
// Lecture du plan
// ---------------------------------------------------------------------------

const KIND_WORDS: [RegExp, PlanKind][] = [
  [/^(facile|footing|ef|endurance|r[ée]cup)/i, 'easy'],
  [/^(qualit[ée]|fractionn[ée]|seuil|tempo|vma|intervalles?|sp[ée]cifique|c[ôo]tes?)/i, 'quality'],
  [/^(longue|sortie longue|sl)/i, 'long'],
  [/^(course|comp[ée]tition|objectif|test)/i, 'race'],
  [/^(renfo|renforcement|muscu|gainage|ppg)/i, 'strength'],
  [/^(autre|v[ée]lo|natation|cross)/i, 'other'],
];
const REST = /^(repos|off|rest)\b/i;

function kindOf(s: string): PlanKind | 'rest' | null {
  const t = s.trim();
  if (REST.test(t)) return 'rest';
  return KIND_WORDS.find(([re]) => re.test(t))?.[1] ?? null;
}

/** AAAA-MM-JJ ou JJ/MM/AAAA → AAAA-MM-JJ, null sinon */
function dateOf(s: string): string | null {
  const t = s.trim().replace(/\*\*/g, '');
  let m = t.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (!m) {
    const fr = t.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (fr) m = [fr[0], fr[3], fr[2].padStart(2, '0'), fr[1].padStart(2, '0')] as RegExpMatchArray;
  }
  if (!m) return null;
  const iso = `${m[1]}-${m[2]}-${m[3]}`;
  const d = new Date(`${iso}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null;
}

const EMPTY = /^[-–—]?$|^(n\/a|aucune?)$/i;

export interface ParsedPlan {
  sessions: PlanSession[];
  /** Lignes de séance non comprises (texte d'origine) */
  ignored: string[];
  /** Jours de repos lus (non enregistrés) */
  rest: number;
  /** Bloc ```runstat-plan``` trouvé (sinon : tableau Markdown) */
  fenced: boolean;
  /** Bloc ```runstat-plan-update``` : seulement les jours modifiés, à fusionner par `mergePlanDays` */
  update: boolean;
  /** Mise à jour : jours de repos (lignes `date | repos`), à vider dans le plan */
  restDays: string[];
}

/**
 * Lit le plan d'un texte Markdown : le bloc ```runstat-plan``` s'il existe, sinon toutes les lignes de tableau qui commencent
 * par une date. Colonnes : date | type | nom | durée | distance | étapes | phase (les dernières sont facultatives).
 */
export function parsePlanMarkdown(text: string): ParsedPlan {
  // La mise à jour est cherchée d'abord : « runstat-plan » seul ne doit pas en prendre le nom pour préfixe
  const upd = text.match(/```\s*runstat-plan-update[^\n]*\n([\s\S]*?)```/i);
  const fence = upd ?? text.match(/```\s*runstat-plan(?![\w-])[^\n]*\n([\s\S]*?)```/i);
  const lines = (fence ? fence[1] : text).split(/\r?\n/);
  const sessions: PlanSession[] = [];
  const ignored: string[] = [];
  let rest = 0;
  const restDays = new Set<string>();
  for (const line of lines) {
    const raw = line.trim();
    if (!raw.includes('|')) continue;
    const cells = raw.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
    const date = dateOf(cells[0] ?? '');
    if (!date) {
      // En-tête, séparateur ou ligne de texte : ignorés sans bruit, sauf dans le bloc dédié
      if (fence && !/^[-:\s|]+$/.test(raw) && !/^date\b/i.test(cells[0] ?? '')) ignored.push(raw);
      continue;
    }
    const kind = kindOf(cells[1] ?? '');
    if (kind === 'rest') {
      rest++;
      restDays.add(date);
      continue;
    }
    const name = (cells[2] ?? '').replace(/\*\*/g, '').trim();
    if (!kind || !name) {
      ignored.push(raw);
      continue;
    }
    const s: PlanSession = { date, kind, name: name.slice(0, 100) };
    const dur = cells[3] && !EMPTY.test(cells[3]) ? parseDurationText(cells[3].replace(/^≈\s*/, '')) : null;
    if (dur) s.durationMin = Math.round(dur / 60);
    const km = cells[4] && !EMPTY.test(cells[4]) ? parseDistanceText(cells[4]) : null;
    if (km) s.distanceKm = Math.round(km * 10) / 10;
    if (cells[5] && !EMPTY.test(cells[5])) s.steps = cells[5].replace(/`/g, '').slice(0, 300);
    if (cells[6] && !EMPTY.test(cells[6])) s.phase = cells[6].replace(/\*\*/g, '').slice(0, 40);
    sessions.push(s);
  }
  sessions.sort((a, b) => a.date.localeCompare(b.date));
  // Un jour cité avec une séance et en repos : la séance gagne
  const kept = [...restDays].filter((d) => !sessions.some((x) => x.date === d)).sort();
  return { sessions: uniqueNames(sessions), ignored, rest, fenced: !!fence, update: !!upd, restDays: upd ? kept : [] };
}

/**
 * Nouveau plan importé sur l'ancien : les séances des jours couverts par le nouveau (de sa première à sa dernière date)
 * sont remplacées, les autres gardées. L'état de l'envoi à COROS est conservé.
 */
export function mergePlan(previous: TrainingPlan | null, goalId: string, incoming: PlanSession[], now = new Date()): TrainingPlan {
  const sorted = [...incoming].sort((a, b) => a.date.localeCompare(b.date));
  const from = sorted[0]?.date;
  const to = sorted.at(-1)?.date;
  const kept = (previous?.sessions ?? []).filter((s) => !from || s.date < from || s.date > to!);
  const sessions = [...kept, ...sorted].sort((a, b) => a.date.localeCompare(b.date)).slice(0, PLAN_MAX_SESSIONS);
  return { goalId, importedAt: now.toISOString(), sessions, ...(previous?.coros ? { coros: previous.coros } : {}) };
}

/**
 * Mise à jour du plan par l'IA (bloc ```runstat-plan-update```) : seuls les jours cités changent. Les séances d'un jour
 * cité sont remplacées par les nouvelles, un jour de repos est vidé ; tout le reste du plan est intact. Les jours
 * antérieurs à aujourd'hui ne sont jamais touchés (ce qui est fait est fait). L'état de l'envoi à COROS est conservé.
 */
export function mergePlanDays(previous: TrainingPlan | null, goalId: string, sessions: PlanSession[], restDays: string[], now = new Date()): TrainingPlan {
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const incoming = sessions.filter((s) => s.date >= today);
  const touched = new Set([...incoming.map((s) => s.date), ...restDays.filter((d) => d >= today)]);
  const kept = (previous?.sessions ?? []).filter((s) => !touched.has(s.date));
  const merged = [...kept, ...incoming].sort((a, b) => a.date.localeCompare(b.date)).slice(0, PLAN_MAX_SESSIONS);
  return { goalId, importedAt: now.toISOString(), sessions: merged, ...(previous?.coros ? { coros: previous.coros } : {}) };
}

/** Séance modifiable : les champs facultatifs à `undefined` sont retirés */
export type SessionPatch = Partial<PlanSession>;

export interface EditResult {
  plan: TrainingPlan;
  /** Ancienne clé (`sessionKey`) → nouvelle, quand la séance a changé de jour ou de nom ; `null` : supprimée */
  moved: { from: string; to: string | null } | null;
}

const cleanSession = (s: PlanSession): PlanSession => {
  const out: any = {};
  for (const [k, v] of Object.entries(s)) if (v !== undefined && v !== null && v !== '') out[k] = v;
  return out;
};

const sortSessions = (list: PlanSession[]) => [...list].sort((a, b) => a.date.localeCompare(b.date));

/** Un plan déjà envoyé à COROS devient « à renvoyer » dès qu'on y touche */
/** `strengthOnly` : seul du renfo a changé, que COROS ne reçoit pas : le plan envoyé reste à jour */
function touched(plan: TrainingPlan, sessions: PlanSession[], now: Date, strengthOnly = false): TrainingPlan {
  const coros = plan.coros?.sentAt && !strengthOnly ? { ...plan.coros, editedAt: now.toISOString() } : plan.coros;
  const { coros: _, ...rest } = plan;
  return { ...rest, sessions: sortSessions(sessions), ...(coros ? { coros } : {}) };
}

/**
 * Modifie (`patch`) ou supprime (`null`) la séance de clé `key` (`sessionKey(date, nom)`) ; changer la date la déplace.
 * `moved` dit comment la clé a changé, pour garder les liens manuels cohérents. Sans séance de cette clé : plan inchangé.
 */
export function editSession(plan: TrainingPlan, key: string, patch: SessionPatch | null, now = new Date()): EditResult {
  const i = plan.sessions.findIndex((s) => sessionKey(s.date, s.name) === key);
  if (i < 0) return { plan, moved: null };
  if (patch === null) return { plan: touched(plan, plan.sessions.filter((_, j) => j !== i), now), moved: { from: key, to: null } };
  const next = cleanSession({ ...plan.sessions[i], ...patch });
  // Un champ effacé dans le formulaire (undefined explicite) disparaît
  for (const [k, v] of Object.entries(patch)) if (v === undefined) delete (next as any)[k];
  const to = sessionKey(next.date, next.name);
  const sessions = plan.sessions.map((s, j) => (j === i ? next : s));
  return { plan: touched(plan, sessions, now), moved: to === key ? null : { from: key, to } };
}

/** Ajoute une séance au plan (400 au plus : `RangeError` au-delà) */
export function addSession(plan: TrainingPlan, session: PlanSession, now = new Date()): TrainingPlan {
  if (plan.sessions.length >= PLAN_MAX_SESSIONS) throw new RangeError(`${PLAN_MAX_SESSIONS} séances au plus`);
  return touched(plan, [...plan.sessions, cleanSession(session)], now, session.kind === 'strength');
}

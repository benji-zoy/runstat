// Synchronisation des sources choisies (sources.json) dans la zone raw, portable : run.mjs sur le NAS (NodeStore, secrets/),
// appli publique dans le navigateur (IndexedDB, jetons chiffrés dans la sauvegarde). Mêmes fichiers des deux côtés :
//   activités COROS : records.txt (fusion par fenêtre), details/part-*.jsonl, fitness.txt, load.txt, fit/<id>.fit ;
//   calendrier COROS (séances prévues, avec les activités ou la santé COROS) : planned.json ;
//   activités Strava : strava/activities.json, tracks/strava-<id>.json.gz (streams et tours) ;
//   activités Garmin : garmin/activities.json, fit/garmin-<id>.fit ; FC réglées sur la montre : garmin/heart-rate.json ;
//   santé : health-api.json (Google Health), health-coros.json (COROS), health-garmin.json (Garmin) ;
//   état : sync-state.json (dernier succès, dernière erreur, ré-autorisation), réponses brutes raw/<source>/<type>/ (option).
// La reconstruction (build-fit, snapshot, météo) reste à l'appelant.
import * as pc from '../parsers/coros.ts';
import { DAILY_TYPES, healthFromGoogle, mergeHealth, type HealthData } from '../parsers/google.ts';
import { healthFromCoros } from '../parsers/coros-health.ts';
import { activityFromGarmin, healthFromGarmin, watchHrFromGarmin, type GarminActivity } from '../parsers/garmin.ts';
import { activityFromApi, GEAR_MAX, mergeStravaActivities, type StravaActivity, type StravaApiActivity } from '../parsers/strava.ts';
import { gzip } from '../archive/zip.ts';
import { gunzip } from '../fit/fit-magic.ts';
import { fileKey, normalizeSources, STRAVA_FILE, type Sources } from '../sources.ts';
import { decodeText, encodeText, readJson, type FileStore } from '../storage/types.ts';
import { fetchRetry, RateLimited, ReauthRequired, type TokenStore } from './http.ts';
import { sessionKey } from '../plan/links.ts';
import type { CorosClient } from './coros.ts';
import type { StravaClient } from './strava.ts';
import type { GoogleClient } from './google.ts';
import { GARMIN_KEY_FILE, type GarminClient } from './garmin.ts';

export const SYNC_STATE = 'sync-state.json';
/** Horizon du calendrier des séances prévues */
export const PLAN_DAYS = 120;
/** Fenêtre d'une requête d'historique EvoLab (COROS : 366 jours au plus) et tranches remontées par synchro */
const EVOLAB_SPAN = 366;
const EVOLAB_CHUNKS = 12;
export type SourceKey = 'coros' | 'strava' | 'google' | 'corosHealth' | 'garmin' | 'garminHealth';
export const GARMIN_FILE = 'garmin/activities.json';
export const GARMIN_HR_FILE = 'garmin/heart-rate.json';

export interface SourceState {
  lastAttempt?: string;
  lastSuccess?: string;
  lastSuccessDate?: string;
  lastSummary?: string;
  lastError?: string;
  lastErrorAt?: string;
  reauthSince?: string;
  fitFailures?: Record<string, number>;
  fitQuotaHitAt?: string;
  streamFailures?: Record<string, number>;
  /** Historique EvoLab repris jusqu'à la première sortie (evolab.txt) : ensuite, seulement les derniers jours */
  evolabDone?: boolean;
  /** Lectures de paire en échec (gear.json) : redemandées après les autres sorties */
  gearFailures?: Record<string, number>;
  /** Paires Strava déjà nommées, par `gear_id` : une seule requête par paire */
  gearNames?: Record<string, string>;
}

export type SyncState = Partial<Record<SourceKey, SourceState>> & Record<string, any>;

export interface SourceClients {
  coros?: CorosClient;
  strava?: StravaClient;
  google?: GoogleClient;
  garmin?: GarminClient;
  tokens: TokenStore;
}

export interface SyncOptions {
  /** Ne synchroniser qu'une source (--only) */
  only?: SourceKey | null;
  overlapDays?: number;
  fitPerRun?: number;
  /** Taille au plus d'un FIT COROS téléchargé (MAX_FIT_BYTES) */
  maxFitBytes?: number;
  detailsPerRun?: number;
  /** Paires de chaussures lues par synchro COROS (une requête par sortie) */
  gearPerRun?: number;
  streamsPerRun?: number;
  /** Conserver les réponses brutes (raw/<source>/…) : sur le NAS, pas sur l'appareil (sauvegarde plus légère) */
  stage?: boolean;
  log?: (...m: unknown[]) => void;
  sleep?: (ms: number) => Promise<void>;
  /** Date du jour (AAAA-MM-JJ), fuseau local */
  today?: () => string;
}

const TOKEN_FILE: Record<SourceKey, string> = {
  coros: 'coros-tokens.json',
  strava: 'strava-tokens.json',
  google: 'google-tokens.json',
  corosHealth: 'coros-tokens.json',
  // Sans refresh token : seule une nouvelle clé lève la pause
  garmin: GARMIN_KEY_FILE,
  garminHealth: GARMIN_KEY_FILE,
};

/** Un FIT COROS fait quelques centaines de Ko (quelques Mo pour un ultra) : au-delà, la réponse n'est pas lue */
export const MAX_FIT_BYTES = 32 * 1024 * 1024;

/** Corps d'une réponse, null s'il dépasse `max` octets (annoncés ou reçus) : lu par morceaux, jamais au-delà */
async function readCapped(res: Response, max: number): Promise<Uint8Array | null> {
  if (Number(res.headers.get('content-length') ?? 0) > max) return void (await res.body?.cancel()), null;
  if (!res.body) return new Uint8Array(0);
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) return void (await reader.cancel()), null;
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let p = 0;
  for (const c of chunks) (out.set(c, p), (p += c.length));
  return out;
}

const localToday = () => new Date().toLocaleDateString('sv-SE');
export const addDays = (date: string, n: number): string => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const compact = (date: string) => date.replaceAll('-', '');
/** Retour en arrière au plus de cette durée avant la dernière donnée connue, quelle que soit la dernière réussite */
export const MAX_CATCHUP_DAYS = 30;
/**
 * Début de la fenêtre d'une synchro (avant recouvrement) : la plus ancienne de la dernière réussite et de la dernière donnée
 * connue, mais jamais plus de MAX_CATCHUP_DAYS avant celle-ci. Sans cette borne, un échec partiel répété (une portée Google
 * non accordée) gelait la dernière réussite et chaque run retéléchargeait une fenêtre de plus en plus longue.
 */
export function windowStart(lastSuccess: string | undefined, latest: string | undefined): string | undefined {
  const base = [lastSuccess, latest].filter((x): x is string => Boolean(x)).sort()[0];
  if (!base || !latest) return base;
  const floor = addDays(latest, -MAX_CATCHUP_DAYS);
  return base < floor ? floor : base;
}
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);

/** Contexte d'une synchro : zone raw, clients, état, options */
/** data-raw/planned-history.json : séances COROS passées, même forme que planned.json sans fenêtre */
export type PlannedHistory = Omit<pc.PlannedFile, 'from' | 'to'>;

export function sourceSync(raw: FileStore, clients: SourceClients, opts: SyncOptions = {}) {
  const {
    overlapDays = 3,
    fitPerRun = 50,
    maxFitBytes = MAX_FIT_BYTES,
    detailsPerRun = 60,
    gearPerRun = 40,
    streamsPerRun = 40,
    stage: keepRaw = true,
    log = (...m: unknown[]) => console.log(...m),
    sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
    today = localToday,
  } = opts;
  // Chargé une fois (loadState) : run.mjs y ajoute ses propres champs (reconstruction, archive) et l'enregistre aussi
  let state: SyncState = {};
  let loaded = false;

  const writeJson = (path: string, value: unknown) => raw.write(path, JSON.stringify(value));
  async function loadState(): Promise<SyncState> {
    if (!loaded) (state = (await readJson<SyncState>(raw, SYNC_STATE)) ?? {}), (loaded = true);
    return state;
  }
  const saveState = () => writeJson(SYNC_STATE, state);
  // Source sans client (Google sans compte sur l'appareil) : comme sans jetons, à connecter dans Réglages
  const need = <T>(c: T | undefined, source: string): T => {
    if (!c) throw new ReauthRequired(source, 'non connecté');
    return c;
  };

  /** Réponse brute conservée pour pouvoir ré-analyser sans re-télécharger */
  async function stage(source: string, type: string, key: string, payload: Record<string, unknown>) {
    if (keepRaw) await writeJson(`raw/${source}/${type}/${key}.json`, { source, type, fetchedAt: new Date().toISOString(), ...payload });
  }

  /**
   * Lance la synchro d'une source. Une erreur d'autorisation la met en pause jusqu'à ce que ses jetons changent
   * (reconnexion) ; toute autre erreur est retentée à la synchro suivante.
   */
  async function runSource(name: SourceKey, fn: (s: SourceState) => Promise<string>): Promise<boolean> {
    const s = (state[name] ??= {});
    if (s.reauthSince) {
      const saved = await clients.tokens.savedAt(TOKEN_FILE[name]);
      if (!(saved != null && saved > Date.parse(s.reauthSince))) {
        log(`${name.toUpperCase()} : en pause, ré-autorisation nécessaire depuis ${s.reauthSince}.`);
        return false;
      }
      delete s.reauthSince;
    }
    s.lastAttempt = new Date().toISOString();
    try {
      const summary = await fn(s);
      s.lastSuccess = s.lastAttempt;
      s.lastSuccessDate = today();
      s.lastSummary = summary;
      delete s.lastError;
      log(`${name.toUpperCase()} : ${summary}`);
      return true;
    } catch (e) {
      s.lastError = (e as Error).message;
      s.lastErrorAt = new Date().toISOString();
      if (e instanceof ReauthRequired) s.reauthSince = s.lastErrorAt;
      log(`${name.toUpperCase()} : ÉCHEC — ${(e as Error).message}`);
      return false;
    } finally {
      await saveState();
    }
  }

  // ---------- COROS ----------

  const readRecordsText = async () => pc.unwrap((await raw.readText('records.txt')) ?? '');

  async function knownDetails(): Promise<Set<string>> {
    const ids = new Set<string>();
    for (const f of (await raw.list('details')).filter((f) => f.endsWith('.jsonl'))) {
      for (const line of ((await raw.readText(`details/${f}`)) ?? '').split('\n')) {
        const id = line.match(/"id"\s*:\s*"?(\d+)/)?.[1];
        if (id) ids.add(id);
      }
    }
    return ids;
  }

  async function toolText(name: string, args: Record<string, unknown>) {
    const coros = need(clients.coros, 'coros');
    const result = await coros.callTool(name, args);
    return { text: pc.unwrap(coros.toolText(result)), isError: Boolean(result?.isError) };
  }

  /**
   * Étape secondaire d'une synchro COROS (détails, forme, charge) : son échec (outil retiré ou renommé par COROS, réponse
   * illisible) est noté et la synchro continue (calendrier, FIT). Seules une ré-autorisation ou une limite de débit arrêtent tout.
   * Renvoie le message d'échec à ajouter au résumé, ou '' si l'étape a réussi.
   */
  async function optionalStep(label: string, step: () => Promise<void>): Promise<string> {
    try {
      await step();
      return '';
    } catch (e) {
      if (e instanceof ReauthRequired || e instanceof RateLimited) throw e;
      log(`  ${label} : ${(e as Error).message}`);
      return `${label} indisponible (${(e as Error).message.slice(0, 120)})`;
    }
  }

  /** Détail d'une sortie (queryActivitySummary) ajouté à details/part-<jour>.jsonl ; false si la réponse est inexploitable */
  async function fetchDetail(r: pc.RecordBlock, day: string, staged = true): Promise<boolean> {
    const d = await toolText('queryActivitySummary', { labelId: r.id, sportType: r.sportType });
    if (staged) await stage('coros', 'queryActivitySummary', r.id, { args: { labelId: r.id, sportType: r.sportType }, text: d.text });
    const detail = pc.parseDetail(r.id, d.text);
    if (d.isError || !pc.isUsableDetail(detail)) {
      log(`  détail inexploitable pour ${r.id} (${r.date}) : « ${d.text.slice(0, 120)} »`);
      return false;
    }
    const part = `details/part-${compact(day)}.jsonl`;
    await raw.write(part, ((await raw.readText(part)) ?? '') + JSON.stringify(detail) + '\n');
    return true;
  }

  async function syncCoros(s: SourceState): Promise<string> {
    await need(clients.coros, 'coros').initialize();
    const to = today();
    const existing = await readRecordsText();
    const latest = pc.recordBlocks(existing).reduce((m, r) => (r.date && r.date > m ? r.date : m), '');
    // Premier passage (aucune sortie connue) : tout l'historique, quelle que soit la dernière réussite ;
    // ensuite la dernière date connue moins le recouvrement
    const from = latest ? addDays(windowStart(s.lastSuccessDate, latest)!, -overlapDays) : '2010-01-01';

    // 1. Activités de la fenêtre, fusionnées dans records.txt. Réponse limitée à LIMIT sorties : une fenêtre pleine est coupée
    // en deux, jusqu'à ce que chaque morceau tienne (sinon, au premier passage, l'historique au-delà des 1 000 premières
    // sorties n'était jamais redemandé). Ordre de la réponse indifférent.
    const LIMIT = latest ? 200 : 1000;
    const baseArgs = {
      sportTypeCodes: [100, 101, 102, 103],
      minDistanceKm: 0,
      maxDistanceKm: 1000,
      minDurationMinutes: 0,
      maxDurationMinutes: 10000,
      maxAveragePace: '',
      locationKeyword: '',
      limit: LIMIT,
    };
    const pages: { from: string; to: string; text: string; truncated: boolean }[] = [];
    let fetchedCount = 0;
    const query = async (a: string, b: string, depth: number): Promise<void> => {
      const recArgs = { startDate: compact(a), endDate: compact(b), ...baseArgs };
      const rec = await toolText('querySportRecords', recArgs);
      await stage('coros', 'querySportRecords', depth ? `${a}_${b}` : to, { args: recArgs, text: rec.text });
      const blocks = pc.recordBlocks(rec.text);
      if (rec.isError || (!blocks.length && !/Sport Records/i.test(rec.text))) {
        throw new Error(`querySportRecords : réponse inattendue « ${rec.text.slice(0, 160)} »`);
      }
      const span = Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
      if (blocks.length >= LIMIT && span >= 1 && depth < 16) {
        const mid = addDays(a, Math.floor(span / 2));
        await query(a, mid, depth + 1);
        return query(addDays(mid, 1), b, depth + 1);
      }
      fetchedCount += blocks.length;
      // Sans en-tête reconnu, on n'efface rien : seule une vraie liste vide prouve une suppression
      pages.push({ from: a, to: b, text: rec.text, truncated: blocks.length >= LIMIT || !/Sport Records/i.test(rec.text) });
    };
    await query(from, to, 0);
    let merged = { text: existing ?? '', added: [] as pc.RecordBlock[], removed: [] as pc.RecordBlock[] };
    for (const p of pages) {
      const m = pc.mergeRecords(merged.text, p.text, { from: p.from, to: p.to, truncated: p.truncated });
      merged = { text: m.text, added: [...merged.added, ...m.added], removed: [...merged.removed, ...m.removed] };
    }
    await raw.write('records.txt', merged.text);

    // 2. Détails des activités qui n'en ont pas
    const have = await knownDetails();
    const all = pc.recordBlocks(merged.text);
    const missing = all.filter((r) => !have.has(r.id)).slice(0, detailsPerRun);
    // Une erreur de l'outil (retiré par COROS) arrête les détails, pas la synchro ; une réponse inexploitable passe à la suivante
    let details = 0;
    const detailsFailed = await optionalStep('détails', async () => {
      for (const r of missing) if (await fetchDetail(r, to)) details++;
    });

    // 3. Forme et charge (EvoLab), chacune sans bloquer la suite
    const fitnessFailed = await optionalStep('forme', async () => {
      const fit = await toolText('queryEvoLab', { section: 'overview' });
      await stage('coros', 'queryEvoLab-overview', to, { args: { section: 'overview' }, text: fit.text });
      if (fit.isError || !/VO2max/i.test(fit.text)) throw new Error(`réponse inattendue « ${fit.text.slice(0, 120)} »`);
      await raw.write('fitness.txt', fit.text + '\n');
    });
    // Seulement `days` (pas de dates) ; COROS renvoie ~31 jours, l'historique s'accumule dans load.txt
    const loadFailed = await optionalStep('charge', async () => {
      const args = { section: 'trainingLoad', days: 365 };
      const load = await toolText('queryEvoLab', args);
      await stage('coros', 'queryEvoLab-trainingLoad', to, { args, text: load.text });
      if (load.isError || !/Load Ratio/i.test(load.text)) throw new Error(`réponse inattendue « ${load.text.slice(0, 120)} »`);
      await raw.write('load.txt', pc.mergeLoad(await raw.readText('load.txt'), load.text));
    });

    // Historique EvoLab (VO2max, niveau, seuil jour par jour) : courbe VO2max de la montre
    let evolab = '';
    const evolabFailed = await optionalStep('historique EvoLab', async () => {
      evolab = await syncEvoLab(s, all);
    });

    const plan = await syncCorosPlan();

    // 4. Fichiers FIT : nouvelles sorties d'abord, puis la file triée par utilité (fit-queue.txt)
    const fits = await syncFits(s, merged, all);

    // 5. Paire de chaussures de chaque sortie, en dernier : rien d'autre n'en dépend
    let gear = '';
    const gearFailed = await optionalStep('chaussures', async () => {
      gear = await syncGear(s, all);
    });

    return [
      `${fetchedCount} activités du ${from} au ${to}`,
      merged.added.length && `${merged.added.length} nouvelles`,
      merged.removed.length && `${merged.removed.length} retirées (supprimées dans COROS)`,
      `${details} détails`,
      evolab,
      plan,
      fits,
      gear,
      detailsFailed,
      fitnessFailed,
      loadFailed,
      evolabFailed,
      gearFailed,
    ]
      .filter(Boolean)
      .join(', ');
  }

  /**
   * Historique EvoLab → evolab.txt, fusionné par date. Les derniers jours (depuis la dernière ligne connue moins le recouvrement)
   * à chaque synchro ; puis, tant que `evolabDone` n'est pas posé, l'historique plus ancien par tranches de 366 jours (12 par
   * synchro), jusqu'à la date de la première sortie connue.
   */
  async function syncEvoLab(s: SourceState, all: pc.RecordBlock[]): Promise<string> {
    const to = today();
    let text = await raw.readText('evolab.txt');
    const known = [...pc.evolabLines(text).keys()].sort();
    let added = 0;
    const fetch = async (from: string, end: string) => {
      const args = { section: 'overview', startDate: compact(from), endDate: compact(end) };
      const res = await toolText('queryEvoLab', args);
      await stage('coros', 'queryEvoLab-history', `${from}_${end}`, { args, text: res.text });
      if (res.isError || !/EvoLab/i.test(res.text)) throw new Error(`réponse inattendue « ${res.text.slice(0, 120)} »`);
      const m = pc.mergeEvoLab(text, res.text);
      (text = m.text), (added += m.added);
    };
    // Derniers jours (premier passage : la dernière année)
    const since = known.length ? addDays(known.at(-1)!, -overlapDays) : addDays(to, -(EVOLAB_SPAN - 1));
    for (let from = since; from <= to; from = addDays(from, EVOLAB_SPAN)) await fetch(from, [addDays(from, EVOLAB_SPAN - 1), to].sort()[0]);
    // Historique plus ancien, une tranche après l'autre, jusqu'à la première sortie
    const floor = all.reduce((m, r) => (r.date && r.date < m ? r.date : m), to);
    if (!s.evolabDone) {
      let end = addDays([known[0] ?? since, since].sort()[0], -1);
      for (let n = 0; n < EVOLAB_CHUNKS && end >= floor; n++) {
        const from = [addDays(end, -(EVOLAB_SPAN - 1)), floor].sort().at(-1)!;
        await fetch(from, end);
        end = addDays(from, -1);
      }
      if (end < floor) s.evolabDone = true;
    }
    await raw.write('evolab.txt', text!);
    return `${added} jour${added > 1 ? 's' : ''} EvoLab${s.evolabDone ? '' : ' (historique en cours)'}`;
  }

  /**
   * Paire choisie sur la montre → gear.json ({ "<id>": nom, ou null si aucune }). Les sorties les plus récentes d'abord, puis
   * l'historique par lots. Une sortie des 14 derniers jours sans paire est relue : on peut la choisir plus tard dans COROS.
   */
  async function syncGear(s: SourceState, all: pc.RecordBlock[]): Promise<string> {
    const gear = (await readJson<Record<string, string | null>>(raw, 'gear.json')) ?? {};
    const failed = (s.gearFailures ??= {});
    const recent = addDays(today(), -14);
    const todo = all
      .filter((r) => gear[r.id] === undefined || (gear[r.id] === null && (r.date ?? '') >= recent))
      .sort((a, b) => (failed[a.id] ?? 0) - (failed[b.id] ?? 0) || b.start - a.start);
    let read = 0;
    try {
      for (const r of todo.slice(0, gearPerRun)) {
        // Comptée en échec avant l'appel : une sortie qui fait échouer l'outil ne bloque pas les autres à la synchro suivante
        failed[r.id] = (failed[r.id] ?? 0) + 1;
        const d = await toolText('queryActivityDetail', { labelId: r.id, sportType: r.sportType });
        const name = d.isError ? undefined : pc.parseGear(d.text);
        if (name !== undefined) {
          gear[r.id] = name;
          delete failed[r.id];
          read++;
        } else if (pc.isRateLimit(d.text)) {
          delete failed[r.id];
          log('  chaussures : limite de débit COROS, suite à la prochaine synchro');
          break;
        }
        await sleep(300);
      }
    } finally {
      // Gardé même si l'étape s'arrête en route (réseau, ré-autorisation)
      if (read) await writeJson('gear.json', gear);
    }
    const left = all.filter((r) => gear[r.id] === undefined).length;
    return read ? `chaussures de ${read} sortie${read > 1 ? 's' : ''}${left ? ` (reste ${left})` : ''}` : '';
  }

  async function syncFits(s: SourceState, merged: { added: { id: string }[] }, all: pc.RecordBlock[]): Promise<string> {
    const have = new Set((await raw.list('fit')).map((f) => f.replace(/\.fit$/, '')));
    const byId = new Map(all.map((r) => [r.id, r]));
    const queue = ((await raw.readText('fit-queue.txt')) ?? '')
      .split('\n')
      .map((l) => l.split(' ')[0])
      .filter(Boolean);
    const recent = all.filter((r) => (r.date ?? '') >= addDays(today(), -14)).map((r) => r.id);
    const failed = (s.fitFailures ??= {});
    const order = [...new Set([...merged.added.map((r) => r.id), ...recent, ...queue, ...all.map((r) => r.id)])].filter(
      (id) => byId.has(id) && !have.has(id) && (failed[id] ?? 0) < 3,
    );

    let ok = 0;
    for (const id of order.slice(0, fitPerRun)) {
      const got = await downloadFit(s, byId.get(id)!);
      if (got === 'quota') return `${ok} FIT (quota de 50/jour atteint, reste ${order.length - ok})`;
      if (got !== 'ok') continue;
      ok++;
      await sleep(1000);
    }
    return `${ok} FIT${order.length > ok ? ` (reste ${order.length - ok})` : ''}`;
  }

  /** Télécharge le FIT d'une activité : 'ok' | 'quota' | 'failed' */
  async function downloadFit(s: SourceState, r: pc.RecordBlock): Promise<'ok' | 'quota' | 'failed'> {
    const failed = (s.fitFailures ??= {});
    // Uniquement labelId + sportType : les requêtes par plage de dates déclenchent l'anti-abus
    const res = await toolText('queryActivityFitFileDownloadUrls', { labelId: r.id, sportType: r.sportType });
    if (pc.isFitQuota(res.text)) {
      s.fitQuotaHitAt = new Date().toISOString();
      return 'quota';
    }
    // Seulement l'hôte des FIT COROS (fitUrls) et une taille bornée
    const url = pc.fitUrls(res.text)[0];
    const buf = url ? await readCapped(await fetchRetry(need(clients.coros, 'coros').fetch, url), maxFitBytes) : null;
    if (!buf || !pc.isFitFile(buf)) {
      failed[r.id] = (failed[r.id] ?? 0) + 1;
      log(`  FIT indisponible pour ${r.id} (${r.date}) : « ${res.text.slice(0, 120)} »`);
      return 'failed';
    }
    await raw.write(`fit/${r.id}.fit`, buf);
    delete failed[r.id];
    return 'ok';
  }

  // ---------- Strava (API REST) ----------

  /** Sorties qui ont déjà un tracé (FIT de l'archive ou streams) */
  async function tracked(): Promise<Set<string>> {
    const keys = new Set<string>();
    for (const dir of ['fit', 'tracks']) for (const f of await raw.list(dir)) keys.add(f.replace(/\.(fit|gpx|tcx|json)(\.gz)?$/, ''));
    return keys;
  }

  /** Streams et tours d'une sortie → tracks/strava-<id>.json.gz : 'ok' | 'empty' */
  async function downloadStreams(a: StravaActivity): Promise<'ok' | 'empty'> {
    const strava = need(clients.strava, 'strava');
    const id = a.id.slice('strava:'.length);
    const st = await strava.streams(id);
    if (!st?.time?.data?.length || !st?.distance?.data?.length) return 'empty';
    // Tours en échec (limite de débit comprise) : les streams sont gardés, les tours redemandés par addLaps
    const laps = await strava.laps(id).catch(() => undefined);
    await raw.write(`tracks/${fileKey(a.id)}.json.gz`, await gzip(encodeText(JSON.stringify({ start: a.start, ...st, laps }))));
    a.file = 'streams';
    a.laps = laps !== undefined;
    return 'ok';
  }

  /** Tours ajoutés à un tracé déjà téléchargé sans eux, à analyser de nouveau */
  async function addLaps(a: StravaActivity): Promise<void> {
    const path = `tracks/${fileKey(a.id)}.json.gz`;
    const laps = await need(clients.strava, 'strava').laps(a.id.slice('strava:'.length));
    // Un seul tour = la sortie entière : rien à apprendre
    if (laps.length > 1) {
      const st = JSON.parse(decodeText(await gunzip((await raw.read(path))!)));
      await raw.write(path, await gzip(encodeText(JSON.stringify({ ...st, laps }))));
      await raw.remove(`fit-derived/${fileKey(a.id)}.json`);
    }
    a.laps = true;
  }

  /**
   * Paire de chaussures des sorties reçues → gear.json, comme pour COROS. Les activités ne portent que `gear_id` : le nom vient
   * du détail d'une sortie qui la porte (GET /activities/<id>, permis par activity:read_all ; la doc ne dit pas l'autorisation
   * de GET /gear/<id>). Jamais bloquant : un refus ou une limite de débit sera jugé par la suite de la synchro.
   */
  async function syncStravaGear(s: SourceState, list: StravaApiActivity[]): Promise<string> {
    const gear = (await readJson<Record<string, string | null>>(raw, 'gear.json')) ?? {};
    const names = (s.gearNames ??= {});
    const failed = (s.gearFailures ??= {});
    const asked = new Set<string>();
    let stopped = false;
    let changed = 0;
    for (const a of list) {
      if (a.gear_id === undefined || !activityFromApi(a)) continue;
      const g = a.gear_id;
      if (g && !names[g] && !asked.has(g) && !stopped && (failed[g] ?? 0) < 3) {
        asked.add(g);
        try {
          const name = (await need(clients.strava, 'strava').get(`/activities/${a.id}`))?.gear?.name;
          if (typeof name !== 'string' || !name.trim()) throw new Error('nom absent');
          names[g] = name.trim().slice(0, GEAR_MAX);
          delete failed[g];
        } catch (e) {
          if (e instanceof RateLimited || e instanceof ReauthRequired) stopped = true;
          else failed[g] = (failed[g] ?? 0) + 1;
          log(`  paire de chaussures Strava illisible : ${(e as Error).message}`);
        }
      }
      const name = g ? names[g] : null;
      if (name === undefined || gear[`strava:${a.id}`] === name) continue;
      gear[`strava:${a.id}`] = name;
      if (name) changed++;
    }
    await writeJson('gear.json', gear);
    return changed ? `chaussures de ${changed} sortie${changed > 1 ? 's' : ''}` : '';
  }

  async function syncStrava(s: SourceState): Promise<string> {
    const strava = need(clients.strava, 'strava');
    const existing = (await readJson<StravaActivity[]>(raw, STRAVA_FILE)) ?? [];
    const to = today();
    const latest = existing.reduce((m, a) => (a.date > m ? a.date : m), '');
    const from = addDays(windowStart(s.lastSuccessDate, latest || undefined) ?? addDays(to, -30), -overlapDays);
    // Un jour de marge : `after` est un instant UTC, les dates des sorties sont locales
    const after = Math.floor(Date.parse(`${addDays(from, -1)}T00:00:00Z`) / 1000);
    const list = await strava.activitiesSince(after);
    await stage('strava', 'activities', to, { args: { after }, activities: list });
    const fetched = list.map(activityFromApi).filter((a): a is StravaActivity => a != null);
    // Sans activity:read_all, les sorties privées manquent à la réponse : on ne retire rien
    const complete = /activity:read_all/.test((await clients.tokens.read('strava-tokens.json'))?.scope ?? '');
    const merged = mergeStravaActivities(existing, fetched, { window: complete ? { from, to } : null });
    await writeJson(STRAVA_FILE, merged.list);
    const gear = await syncStravaGear(s, list);

    // Streams (seconde par seconde) : nouvelles sorties et 14 derniers jours d'abord, puis le reste de l'historique
    const have = await tracked();
    const failed = (s.streamFailures ??= {});
    const recent = addDays(to, -14);
    const todo = [...merged.list]
      .filter((a) => !have.has(fileKey(a.id)) && (failed[a.id] ?? 0) < 3)
      .sort((a, b) => Number(b.date >= recent) - Number(a.date >= recent) || b.date.localeCompare(a.date));
    let ok = 0;
    let limited = '';
    for (const a of todo.slice(0, streamsPerRun)) {
      try {
        if ((await downloadStreams(a)) === 'ok') (ok++, delete failed[a.id]);
        else failed[a.id] = 3; // saisie manuelle, sans capteur : inutile de redemander
      } catch (e) {
        if (e instanceof RateLimited) {
          limited = ' (limite de débit atteinte)';
          break;
        }
        if (e instanceof ReauthRequired) throw e;
        failed[a.id] = (failed[a.id] ?? 0) + 1;
        log(`  streams indisponibles pour ${a.id} (${a.date}) : ${(e as Error).message}`);
      }
      await sleep(500);
    }
    // Tours des tracés téléchargés sans eux, les plus récents d'abord, avec ce qui reste du run
    const tracks = new Set(await raw.list('tracks'));
    const noLaps = merged.list.filter((a) => !a.laps && (failed[`laps:${a.id}`] ?? 0) < 3 && tracks.has(`${fileKey(a.id)}.json.gz`)).reverse();
    let lapped = 0;
    for (const a of limited ? [] : noLaps.slice(0, Math.max(0, streamsPerRun - todo.length))) {
      try {
        await addLaps(a);
        lapped++;
        delete failed[`laps:${a.id}`];
      } catch (e) {
        if (e instanceof RateLimited) {
          limited = ' (limite de débit atteinte)';
          break;
        }
        if (e instanceof ReauthRequired) throw e;
        failed[`laps:${a.id}`] = (failed[`laps:${a.id}`] ?? 0) + 1;
        log(`  tours indisponibles pour ${a.id} (${a.date}) : ${(e as Error).message}`);
      }
      await sleep(500);
    }
    await writeJson(STRAVA_FILE, merged.list);
    const rest = todo.length - ok;
    return [
      `${fetched.length} sorties du ${from} au ${to}`,
      merged.added.length && `${merged.added.length} nouvelles`,
      merged.removed.length && `${merged.removed.length} retirées (supprimées dans Strava)`,
      `${ok} tracés${rest > 0 ? ` (reste ${rest})` : ''}${limited}`,
      gear,
      lapped && `tours ajoutés à ${lapped} tracés${noLaps.length > lapped ? ` (reste ${noLaps.length - lapped})` : ''}`,
    ]
      .filter(Boolean)
      .join(', ');
  }

  /** « Affiner avec le tracé » pour une sortie Strava : ses streams */
  async function syncOneStreams(id: string): Promise<string> {
    const list = (await readJson<StravaActivity[]>(raw, STRAVA_FILE)) ?? [];
    const a = list.find((x) => x.id === id);
    if (!a) throw new Error(`activité ${id} inconnue de data-raw/strava`);
    if ((await tracked()).has(fileKey(id))) return `tracé de ${id} déjà présent`;
    try {
      if ((await downloadStreams(a)) !== 'ok') throw new Error(`aucun tracé pour ${id} (saisie manuelle ?)`);
    } catch (e) {
      if (e instanceof RateLimited) throw new Error('limite de débit Strava atteinte, réessaie dans un quart d’heure');
      if (e instanceof ReauthRequired) (state.strava ??= {}).reauthSince = new Date().toISOString();
      throw e;
    }
    await writeJson(STRAVA_FILE, list);
    return `tracé de ${id} (${a.date}) téléchargé`;
  }

  // ---------- calendrier COROS ----------

  /**
   * Avant de remplacer planned.json : ses séances antérieures à aujourd'hui passent dans planned-history.json (le calendrier
   * demandé commence à aujourd'hui, une séance passée disparaîtrait). Clé = sessionKey (une séance déjà gardée est remplacée),
   * un an gardé. Une séance d'aujourd'hui reste dans planned.json jusqu'au lendemain.
   */
  async function keepPlannedHistory(today: string): Promise<void> {
    const old = await readJson<pc.PlannedFile>(raw, 'planned.json');
    const past = (old?.sessions ?? []).filter((x) => x.date < today);
    const hist = await readJson<PlannedHistory>(raw, 'planned-history.json');
    if (!past.length && !hist) return;
    const byKey = new Map((hist?.sessions ?? []).map((x) => [sessionKey(x.date, x.name), x]));
    for (const x of past) byKey.set(sessionKey(x.date, x.name), x);
    const oldest = addDays(today, -365);
    const sessions = [...byKey.values()].filter((x) => x.date >= oldest).sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
    await writeJson('planned-history.json', { source: 'coros', fetchedAt: old?.fetchedAt ?? new Date().toISOString(), sessions } satisfies PlannedHistory);
  }

  /**
   * Séances prévues de la montre (plans d'entraînement et séances isolées) sur PLAN_DAYS jours, à partir d'aujourd'hui :
   * planned.json est remplacé à chaque fois. Jamais bloquant : en cas d'échec, l'ancien calendrier reste.
   */
  async function syncCorosPlan(): Promise<string> {
    const from = today();
    const to = addDays(from, PLAN_DAYS);
    try {
      const res = await toolText('queryTrainingSchedule', { startDate: compact(from), endDate: compact(to) });
      await stage('coros', 'queryTrainingSchedule', from, { args: { from, to }, text: res.text });
      if (res.isError || !/Training Schedule|\d{4}-\d{2}-\d{2}|no (scheduled )?workouts?/i.test(res.text)) {
        log(`  calendrier : réponse inattendue « ${res.text.slice(0, 120)} »`);
        return '';
      }
      const sessions = pc.parseSchedule(res.text).filter((x) => x.date >= from && x.date <= to);
      const file: pc.PlannedFile = { source: 'coros', fetchedAt: new Date().toISOString(), from, to, sessions };
      await keepPlannedHistory(from);
      await writeJson('planned.json', file);
      const n = sessions.length;
      return `${n} séance${n > 1 ? 's' : ''} prévue${n > 1 ? 's' : ''}`;
    } catch (e) {
      if (e instanceof ReauthRequired || e instanceof RateLimited) throw e;
      log(`  calendrier : ${(e as Error).message}`);
      return '';
    }
  }

  // ---------- santé COROS ----------

  async function syncCorosHealth(s: SourceState): Promise<string> {
    await need(clients.coros, 'coros').initialize();
    const existing = await readJson<HealthData & { days: Record<string, unknown> }>(raw, 'health-coros.json');
    const latest = Object.keys(existing?.days ?? {}).sort().at(-1);
    const to = today();
    // Premier passage : un an d'historique ; ensuite la dernière date connue moins le recouvrement
    const from = latest ? addDays(windowStart(s.lastSuccessDate, latest)!, -overlapDays) : addDays(to, -365);
    const days = daysBetween(from, to) + 1;
    // Sommeil et FC de repos du jour (« Test RHR ») dans la même réponse (queryRestingHeartRate a disparu en décembre 2026)
    const daily = await toolText('queryDailyHealthData', { days });
    if (daily.isError) throw new Error(`santé COROS : « ${daily.text.slice(0, 160)} »`);
    // VFC : 7 jours au plus par appel
    const hrv: string[] = [];
    for (let d = from; d <= to; d = addDays(d, 7)) {
      const end = [addDays(d, 6), to].sort()[0];
      const r = await toolText('querySleepHrv', { startDate: compact(d), endDate: compact(end), days: 7 });
      if (!r.isError) hrv.push(r.text);
    }
    await stage('coros', 'health', to, { args: { from, days }, daily: daily.text, hrv });
    const health = healthFromCoros({ daily: [daily.text], hrv });
    await writeJson('health-coros.json', mergeHealth(existing, health, new Date().toISOString()));
    const list = Object.values(health.days);
    const count = (k: string) => list.filter((d) => (d as Record<string, unknown>)[k] != null).length;
    const plan = await syncCorosPlan();
    return `${list.length} jours du ${from}, ${count('sleepMin')} nuits, ${count('hrv')} VFC, ${count('rhr')} FC de repos${plan ? `, ${plan}` : ''}`;
  }

  // ---------- Garmin (Personal API) ----------

  /** FIT d'une sortie Garmin → fit/garmin-<id>.fit : 'ok' | 'empty' (saisie manuelle, sans fichier) */
  async function downloadGarminFit(a: GarminActivity): Promise<'ok' | 'empty'> {
    const bytes = await need(clients.garmin, 'garmin').fit(a.id.slice('garmin:'.length));
    if (!bytes) return 'empty';
    await raw.write(`fit/${fileKey(a.id)}.fit`, bytes);
    a.file = 'fit';
    return 'ok';
  }

  let watchHrRead = false;
  /** FC max, de repos et au seuil réglées dans Garmin Connect ; un échec, même un refus d'accès, n'arrête pas la synchro */
  async function syncWatchHr(): Promise<void> {
    if (watchHrRead) return;
    watchHrRead = true;
    try {
      const hr = watchHrFromGarmin(await need(clients.garmin, 'garmin').heartRateZones());
      if (hr) await writeJson(GARMIN_HR_FILE, hr);
    } catch (e) {
      log(`  zones de FC Garmin indisponibles : ${(e as Error).message}`);
    }
  }

  async function syncGarmin(s: SourceState): Promise<string> {
    const garmin = need(clients.garmin, 'garmin');
    const existing = (await readJson<GarminActivity[]>(raw, GARMIN_FILE)) ?? [];
    const to = today();
    const latest = existing.reduce((m, a) => (a.date > m ? a.date : m), '');
    // Premier passage : tout l'historique ; ensuite la dernière date connue moins le recouvrement
    const from = latest ? addDays(windowStart(s.lastSuccessDate, latest)!, -overlapDays) : '2000-01-01';
    const list = await garmin.activities(from, to);
    await stage('garmin', 'activities', to, { args: { from, to }, activities: list });
    const fetched = list.map(activityFromGarmin).filter((a): a is GarminActivity => a != null);
    const merged = mergeStravaActivities(existing, fetched, { window: { from, to } });
    await writeJson(GARMIN_FILE, merged.list);

    // FIT : nouvelles sorties, courses et 14 derniers jours d'abord, puis le reste de l'historique
    const have = await tracked();
    const failed = (s.fitFailures ??= {});
    const recent = addDays(to, -14);
    const added = new Set(merged.added);
    const rank = (a: GarminActivity) => (added.has(a.id) ? 3 : 0) + (a.race ? 2 : 0) + (a.date >= recent ? 1 : 0);
    const todo = merged.list
      .filter((a) => !have.has(fileKey(a.id)) && (failed[a.id] ?? 0) < 3)
      .sort((a, b) => rank(b) - rank(a) || b.date.localeCompare(a.date));
    let ok = 0;
    let none = 0;
    let limited = '';
    for (const a of todo.slice(0, fitPerRun)) {
      try {
        if ((await downloadGarminFit(a)) === 'ok') (ok++, delete failed[a.id]);
        else (none++, (failed[a.id] = 3)); // saisie manuelle, sans fichier : inutile de redemander
      } catch (e) {
        if (e instanceof RateLimited) {
          limited = ' (limite de débit atteinte)';
          break;
        }
        if (e instanceof ReauthRequired) throw e;
        failed[a.id] = (failed[a.id] ?? 0) + 1;
        log(`  FIT indisponible pour ${a.id} (${a.date}) : ${(e as Error).message}`);
      }
      await sleep(500);
    }
    await writeJson(GARMIN_FILE, merged.list);
    await syncWatchHr();
    const rest = todo.length - ok - none;
    return [
      `${fetched.length} sorties du ${from} au ${to}`,
      merged.added.length && `${merged.added.length} nouvelles`,
      merged.removed.length && `${merged.removed.length} retirées (supprimées dans Garmin Connect)`,
      `${ok} FIT${rest > 0 ? ` (reste ${rest})` : ''}${limited}`,
    ]
      .filter(Boolean)
      .join(', ');
  }

  /** « Affiner avec le tracé » pour une sortie Garmin : son FIT */
  async function syncOneGarmin(id: string): Promise<string> {
    const list = (await readJson<GarminActivity[]>(raw, GARMIN_FILE)) ?? [];
    const a = list.find((x) => x.id === id);
    if (!a) throw new Error(`activité ${id} inconnue de data-raw/garmin`);
    if ((await tracked()).has(fileKey(id))) return `FIT de ${id} déjà présent`;
    try {
      if ((await downloadGarminFit(a)) !== 'ok') throw new Error(`aucun fichier pour ${id} (saisie manuelle ?)`);
    } catch (e) {
      if (e instanceof RateLimited) throw new Error('limite de débit Garmin atteinte, réessaie plus tard');
      if (e instanceof ReauthRequired) (state.garmin ??= {}).reauthSince = new Date().toISOString();
      throw e;
    }
    await writeJson(GARMIN_FILE, list);
    return `FIT de ${id} (${a.date}) téléchargé`;
  }

  async function syncGarminHealth(s: SourceState): Promise<string> {
    const garmin = need(clients.garmin, 'garmin');
    const existing = await readJson<HealthData>(raw, 'health-garmin.json');
    const latest = Object.keys(existing?.days ?? {}).sort().at(-1);
    const to = today();
    // Premier passage : un an d'historique ; ensuite la dernière date connue moins le recouvrement
    const from = latest ? addDays(windowStart(s.lastSuccessDate, latest)!, -overlapDays) : addDays(to, -365);
    const points = await garmin.health(from, to);
    await stage('garmin', 'health', to, { args: { from, to }, ...points });
    const health = healthFromGarmin(points);
    await writeJson('health-garmin.json', mergeHealth(existing, health, new Date().toISOString()));
    await syncWatchHr();
    const list = Object.values(health.days);
    const count = (k: string) => list.filter((d) => d[k] != null).length;
    return `${list.length} jours du ${from}, ${count('sleepMin')} nuits, ${count('hrv')} VFC, ${count('rhr')} FC de repos, ${health.weight.length} pesées`;
  }

  // ---------- Google Health ----------

  async function syncGoogle(s: SourceState): Promise<string> {
    const google = need(clients.google, 'google');
    const existing = await readJson<HealthData>(raw, 'health-api.json');
    const takeout = await readJson<HealthData>(raw, 'health.json');
    const latest = [...Object.keys(existing?.days ?? {}), ...Object.keys(takeout?.days ?? {})].sort().at(-1);
    const to = addDays(today(), 1);
    const from = addDays(windowStart(s.lastSuccessDate, latest || undefined) ?? addDays(today(), -30), -overlapDays);

    const filters: Record<string, string> = Object.fromEntries(
      DAILY_TYPES.map((t) => {
        const f = google.filterField(t);
        return [t, `${f}.date >= "${from}" AND ${f}.date < "${to}"`];
      }),
    );
    filters['sleep'] = `sleep.interval.end_time >= "${from}T00:00:00Z"`;
    filters['weight'] = `weight.sample_time.physical_time >= "${from}T00:00:00Z"`;

    const points: Record<string, any[]> = {};
    const errors: string[] = [];
    for (const [type, filter] of Object.entries(filters)) {
      try {
        points[type] = await google.dataPoints(type, filter);
        await stage('google', type, today(), { filter, dataPoints: points[type] });
      } catch (e) {
        if (e instanceof ReauthRequired) throw e;
        errors.push((e as Error).message);
      }
    }
    const health = healthFromGoogle(points);
    await writeJson('health-api.json', mergeHealth(existing, health, new Date().toISOString()));
    const nights = Object.values(health.days).filter((d) => d.sleepMin != null).length;
    const summary = `${Object.keys(health.days).length} jours du ${from}, ${nights} nuits, ${health.weight.length} pesées`;
    if (errors.length) throw new Error(`${summary} ; échecs : ${errors.join(' | ')}`);
    return summary;
  }

  // ---------- points d'entrée ----------

  /** Toutes les sources choisies, l'une après l'autre ; renvoie les sources choisies et l'état final */
  async function syncAll(): Promise<{ sources: Sources; state: SyncState }> {
    await loadState();
    const sources = normalizeSources((await readJson(raw, 'sources.json')) ?? {});
    const want = (name: SourceKey) => !opts.only || opts.only === name;
    log(`Synchronisation (activités ${sources.activities}, santé ${sources.health})…`);
    if (sources.activities === 'coros' && want('coros')) await runSource('coros', syncCoros);
    if (sources.activities === 'strava' && want('strava')) await runSource('strava', syncStrava);
    if (sources.activities === 'garmin' && want('garmin')) await runSource('garmin', syncGarmin);
    if (sources.health === 'google' && want('google')) await runSource('google', syncGoogle);
    if (sources.health === 'coros' && want('corosHealth')) await runSource('corosHealth', syncCorosHealth);
    if (sources.health === 'garmin' && want('garminHealth')) await runSource('garminHealth', syncGarminHealth);
    return { sources, state };
  }

  /**
   * Bouton « Affiner avec le tracé » : le FIT (COROS, Garmin) ou les streams (Strava) d'une seule sortie. Ne touche pas à la date de
   * dernière synchro. Erreur dans state.lastFitError.
   */
  async function syncOne(id: string): Promise<{ ok: boolean; message: string }> {
    await loadState();
    try {
      let message: string;
      if (id.startsWith('strava:')) message = await syncOneStreams(id);
      else if (id.startsWith('garmin:')) message = await syncOneGarmin(id);
      else {
        const s = (state.coros ??= {});
        const r = pc.recordBlocks(await readRecordsText()).find((x) => x.id === id);
        if (!r) throw new Error(`activité ${id} inconnue de records.txt`);
        if ((await raw.read(`fit/${id}.fit`)) != null) message = `FIT de ${id} déjà présent`;
        else {
          await need(clients.coros, 'coros').initialize();
          const got = await downloadFit(s, r);
          if (got === 'quota') throw new Error('quota de 50 FIT par jour atteint, réessaie demain');
          if (got !== 'ok') throw new Error(`FIT indisponible pour ${id}`);
          message = `FIT de ${id} (${r.date}) téléchargé`;
        }
      }
      delete state['lastFitError'];
      log(message);
      return { ok: true, message };
    } catch (e) {
      state['lastFitError'] = `${id} : ${(e as Error).message}`;
      if (e instanceof ReauthRequired && /^\d/.test(id)) (state.coros ??= {}).reauthSince = new Date().toISOString();
      log(`FIT : ÉCHEC — ${(e as Error).message}`);
      return { ok: false, message: (e as Error).message };
    } finally {
      await saveState();
    }
  }

  /**
   * Bouton « Relancer les FIT » : pour les sorties des `days` derniers jours de la source d'activités choisie, retélécharge le
   * fichier (FIT COROS ou Garmin, streams Strava) en écrasant l'ancien, rafraîchit les données de la sortie (détails COROS dont
   * le dénivelé, liste Strava ou Garmin) et supprime l'analyse en cache pour que la reconstruction la refasse.
   * Erreur dans state.lastFitError ; ne touche pas à la date de dernière synchro.
   */
  async function refetchRecent(days = 14): Promise<{ ok: boolean; message: string }> {
    await loadState();
    try {
      const sources = normalizeSources((await readJson(raw, 'sources.json')) ?? {});
      const to = today();
      const from = addDays(to, -days);
      const dropDerived = (key: string) => raw.remove(`fit-derived/${key}.json`);
      let message: string;
      if (sources.activities === 'strava') message = await refetchStrava(from, to, dropDerived);
      else if (sources.activities === 'garmin') message = await refetchGarmin(from, to, dropDerived);
      else message = await refetchCoros(from, to, dropDerived);
      delete state['lastFitError'];
      log(message);
      return { ok: true, message };
    } catch (e) {
      state['lastFitError'] = `refit : ${(e as Error).message}`;
      if (e instanceof ReauthRequired) {
        const src = (await readJson<Sources>(raw, 'sources.json'))?.activities ?? 'coros';
        (state[src as SourceKey] ??= {}).reauthSince = new Date().toISOString();
      }
      log(`FIT : ÉCHEC — ${(e as Error).message}`);
      return { ok: false, message: (e as Error).message };
    } finally {
      await saveState();
    }
  }

  async function refetchCoros(from: string, to: string, dropDerived: (key: string) => Promise<void>): Promise<string> {
    await need(clients.coros, 'coros').initialize();
    const s = (state.coros ??= {});
    const recent = pc.recordBlocks(await readRecordsText()).filter((r) => (r.date ?? '') >= from);
    if (!recent.length) return `aucune sortie depuis le ${from}`;
    let fits = 0;
    let details = 0;
    let detailsFailed = '';
    let limited = '';
    for (const r of recent.slice(0, fitPerRun)) {
      // Détails (dénivelé, cadence, charge…) : une nouvelle ligne, la dernière gagne à la lecture. Outil en échec : les FIT continuent
      if (!detailsFailed) detailsFailed = await optionalStep('détails', async () => void ((await fetchDetail(r, to, false)) && details++));
      const got = await downloadFit(s, r);
      if (got === 'quota') {
        limited = ' (quota de 50 FIT par jour atteint)';
        break;
      }
      if (got === 'ok') {
        fits++;
        await dropDerived(r.id);
        await sleep(1000);
      }
    }
    return `${fits} FIT et ${details} détails retéléchargés sur ${recent.length} sorties depuis le ${from}${limited}${detailsFailed ? `, ${detailsFailed}` : ''}`;
  }

  async function refetchStrava(from: string, to: string, dropDerived: (key: string) => Promise<void>): Promise<string> {
    const strava = need(clients.strava, 'strava');
    const existing = (await readJson<StravaActivity[]>(raw, STRAVA_FILE)) ?? [];
    const after = Math.floor(Date.parse(`${addDays(from, -1)}T00:00:00Z`) / 1000);
    const list = await strava.activitiesSince(after);
    const fetched = list.map(activityFromApi).filter((a): a is StravaActivity => a != null);
    // Sans fenêtre : on rafraîchit seulement, on ne retire rien
    const merged = mergeStravaActivities(existing, fetched).list;
    await syncStravaGear((state.strava ??= {}), list);
    const recent = merged.filter((a) => a.date >= from);
    let ok = 0;
    let limited = '';
    for (const a of recent.slice(0, streamsPerRun)) {
      try {
        if ((await downloadStreams(a)) === 'ok') {
          ok++;
          await dropDerived(fileKey(a.id));
        }
      } catch (e) {
        if (e instanceof RateLimited) {
          limited = ' (limite de débit atteinte)';
          break;
        }
        if (e instanceof ReauthRequired) throw e;
        log(`  streams indisponibles pour ${a.id} (${a.date}) : ${(e as Error).message}`);
      }
      await sleep(500);
    }
    await writeJson(STRAVA_FILE, merged);
    return `${ok} tracés retéléchargés sur ${recent.length} sorties depuis le ${from}${limited}`;
  }

  async function refetchGarmin(from: string, to: string, dropDerived: (key: string) => Promise<void>): Promise<string> {
    const garmin = need(clients.garmin, 'garmin');
    const existing = (await readJson<GarminActivity[]>(raw, GARMIN_FILE)) ?? [];
    const fetched = (await garmin.activities(from, to)).map(activityFromGarmin).filter((a): a is GarminActivity => a != null);
    const merged = mergeStravaActivities(existing, fetched).list;
    const recent = merged.filter((a) => a.date >= from);
    let ok = 0;
    let limited = '';
    for (const a of recent.slice(0, fitPerRun)) {
      try {
        if ((await downloadGarminFit(a)) === 'ok') {
          ok++;
          await dropDerived(fileKey(a.id));
        }
      } catch (e) {
        if (e instanceof RateLimited) {
          limited = ' (limite de débit atteinte)';
          break;
        }
        if (e instanceof ReauthRequired) throw e;
        log(`  FIT indisponible pour ${a.id} (${a.date}) : ${(e as Error).message}`);
      }
      await sleep(500);
    }
    await writeJson(GARMIN_FILE, merged);
    return `${ok} FIT retéléchargés sur ${recent.length} sorties depuis le ${from}${limited}`;
  }

  return { syncAll, syncOne, refetchRecent, loadState, saveState };
}

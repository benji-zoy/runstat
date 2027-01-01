// Routes de l'API du site (/api/…), pour une zone de confiance (accounts.mjs) : chaque requête est d'abord rattachée à un
// compte, puis ne touche qu'aux dossiers de ce compte (userPaths). server.mjs monte une instance par port d'écoute.
//   GET  /api/me    → { id, name, role, mode, multi, admin, consent? } (compte de la requête)
//   POST /api/me/consent → accord daté d'un proche hébergé (users/<id>/consent.json)
//   GET  /api/data/coros.json | routes.json → instantané du compte (nginx y renvoie /data/)
//   GET  /api/data/timelines/<clé>.json.gz → chronologie d'une sortie du compte (gzip, comparaison de tracés) : 200 | 404
//   GET  /api/sync  → { running, queued, startedAt, nextAt, state (sync-state.json), log (fin du dernier run),
//                       stravaClient, stravaConnected, stravaAthlete, corosConnected, googleConnected, googleClient,
//                       garminConnected, garminExpiresOn (présence des applis, jetons et clés, jamais leur contenu),
//                       stravaOrigin (adresse du site pour la connexion Strava) }
//   POST /api/sync  → 202 lancée ou en file | 409 déjà en cours | 429 trop tôt après la précédente
//   POST /api/fit?days=<n> (défaut 14) → retélécharge les FIT / tracés des n derniers jours : 202 | 409
//   POST /api/fit?id=<labelId | strava:id | garmin:id> → tracé d'une seule sortie (« Affiner avec le tracé ») : 202 | 400 | 409
//   GET|PUT /api/goals, GET|PUT /api/athlete, GET|PUT /api/sources, GET|PUT|DELETE /api/results/<id>[?replaces=date-….json]
//     → saisie depuis le site (scripts/sync/entries.mjs), puis reconstruction seule (run.mjs --rebuild) : 200 | 400 | 404
//   GET|PUT /api/plan-links → liens manuels séances prévues ↔ sorties (data-raw/plan-links.json), sans reconstruction
//   GET|PUT /api/pause        → arrêts déclarés (data-raw/pause.json), puis reconstruction
//   GET|PUT /api/course-names → noms des parcours (data-raw/course-names.json), puis reconstruction
//   GET|PUT /api/shoes        → paires de chaussures (data-raw/shoes.json), puis reconstruction
//   GET|PUT /api/run-notes/<id> → ressenti, type corrigé et paire d'une sortie (data-raw/run-notes/), puis reconstruction
//   GET|PUT /api/runner-cards → cartes de coureur générées, une par année (data-raw/runner-cards.json), puis reconstruction
//   GET|PUT /api/cycles → cycles d'entraînement sans course (data-raw/cycles.json), puis reconstruction
//   GET|PUT|DELETE /api/plans/<goalId> → plan d'entraînement importé (data-raw/plans/<goalId>.json), puis reconstruction
//   POST /api/plans/<goalId>/coros → envoi du plan dans le calendrier COROS (run.mjs --coros-plan, en file) : 202 | 404 | 409
//   POST /api/strava/archive (corps application/zip, 2 Gio au plus) → import de l'archive Strava puis reconstruction :
//     202 | 400 | 413 | 507
//   PUT /api/strava/client, GET /api/strava/connect, GET /api/strava/callback → connexion Strava depuis Réglages
//     (scripts/sync/strava-connect.mjs : les deux GET sont des navigations, protégées par le state lié au compte)
//   GET /api/coros/connect|callback, /api/google/connect|callback → connexion COROS et Google (oauth-connect.mjs)
//   PUT|DELETE /api/garmin/key { apiKey, days } → clé personnelle Garmin, essayée auprès de Garmin avant d'être
//     enregistrée (scripts/sync/garmin.mjs) : 200 | 400
//   GET|PUT /api/admin/users → comptes de l'instance (propriétaire, par le tailnet seulement)
//   POST /api/admin/invitations { id, name } → lien d'invitation d'un proche local-first (compte créé au besoin, 7 jours)
//   POST /api/admin/users/<id>/reset → passkeys, sessions et codes du compte local-first révoqués, nouvelle invitation
//   GET  /api/export → zip des données du compte (data-raw sans les secrets, snapshot), droit à la portabilité
//   GET|PUT|DELETE /api/push → notifications du compte (push.mjs)
//   DELETE /api/account { confirm: <id> } → suppression du compte d'un proche hébergé par lui-même (tailnet ; pas le propriétaire)
import { chmodSync, createReadStream, createWriteStream, existsSync, mkdirSync, openSync, readFileSync, readSync, closeSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import {
  ACTIVITY_ID, GOAL_ID, InvalidEntry, deleteResult, readJsonFile, saveResult, validateAthlete, validateCourseNames, validateCycles, validateGoals, validatePauses, validatePlan, validatePlanLinks, validateRunNote, validateRunnerCards, validateShoes, validateSources,
  writeJsonAtomic,
} from './entries.mjs';
import { fileKey, readSources } from './sources.mjs';
import { CALLBACK_PATH, preferredOrigin, stravaStatus } from './strava-connect.mjs';
import { CONNECT_PATHS, connectStatus } from './oauth-connect.mjs';
import { garminStatus, removeGarminKey, saveGarminKey } from './garmin.mjs';
import { renameUser, resolveUser, saveUsers, userPaths } from './accounts.mjs';
import { AuthStore } from './auth-store.mjs';
import { BackupStore } from './backup-store.mjs';
import { handlePush } from './push.mjs';
import { SOCIAL_BODY_LIMIT, SocialError, createSocial } from './social.mjs';
import { jobs } from './queue.mjs';
import { exported, README, zipStream } from '#engine/archive/zip-writer.ts';
import { lanHostAllowed, parseUrl, pipeFile } from './http-safe.mjs';

const MAX_BODY = 64 * 1024;
const MIN_GAP_MS = 20_000; // anti-rebond des clics
const SIZE_TTL_MS = 60_000;
const DATA_FILES = new Set(['coros.json', 'routes.json']);
/** Chronologie d'une sortie (zone snapshot, src/engine/snapshot/build.ts) : clé de fichier de l'identifiant (fileKey) */
const TIMELINE_FILE = /^timelines\/(\d{1,30}|(?:strava|garmin)-\d{1,30})\.json\.gz$/;
const ENTRY = /^\/api\/(goals|cycles|plan-links|runner-cards|shoes|course-names|pause|athlete|sources|run-notes\/[^/]+|results\/[^/]+|plans\/[^/]+)$/;
const PLAN_COROS = /^\/api\/plans\/([^/]+)\/coros$/;
const STRAVA_NAV = ['/api/strava/connect', CALLBACK_PATH];
const LAN_LOCKED = ['/api/export', '/api/strava/client', '/api/garmin/key', '/api/strava/archive', '/api/strava/connect', '/api/coros/connect', '/api/google/connect'];
/**
 * Zone `lan` d'une instance à comptes = lecture seule : elle n'a aucune authentification (HTTP clair, tout appareil du Wi-Fi
 * agit en propriétaire). Refusés : toute méthode autre que GET/HEAD (saisie, suppressions, synchro, envoi dans COROS…), l'export
 * complet, les connexions aux sources et tout le Club (lecture comprise : carte, tracés, export). Les callbacks OAuth restent ouverts : sans state valide (créé par un connect, donc en
 * tailnet) ils n'écrivent rien. Instance mono-utilisateur (sans users.json : poste, ng serve, ancien NAS) : comportement
 * historique, la zone n'y distingue rien.
 */
export function lanLocked(zone, multi, path, method = 'GET') {
  if (zone !== 'lan' || !multi) return false;
  if (LAN_LOCKED.includes(path)) return true;
  if (path === '/api/social' || path.startsWith('/api/social/')) return true;
  // Lecture seule : aucune écriture, saisie ni synchro (choix du propriétaire, 19 déc. 2026)
  return method !== 'GET' && method !== 'HEAD';
}

const LAN_REFUSED = 'possible seulement par l’adresse Tailscale (réseau local non protégé)';

const send = (res, status, body, headers = {}) => {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(JSON.stringify(body));
};

/** Corps JSON d'une requête, limité à MAX_BODY */
function readBody(req, limit = MAX_BODY) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new InvalidEntry(['requête trop volumineuse']));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null'));
      } catch {
        reject(new InvalidEntry(['JSON invalide']));
      }
    });
    req.on('error', reject);
  });
}

function readState(raw) {
  const file = join(raw, 'sync-state.json');
  try {
    return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  } catch {
    return {}; // fichier en cours d'écriture
  }
}

/** Taille d'un dossier (octets), récursive */
export function dirSize(dir) {
  let total = 0;
  // Un run écrit en .tmp puis renomme : un fichier ou dossier peut disparaître entre la liste et la mesure
  for (const e of listDir(dir)) {
    const p = join(dir, e.name);
    total += e.isDirectory() ? dirSize(p) : e.isFile() ? (statSync(p, { throwIfNoEntry: false })?.size ?? 0) : 0;
  }
  return total;
}

/** Version de la liste des comptes (ETag de GET /api/admin/users, exigé en If-Match par le PUT) */
const usersTag = (users) => `"${createHash('sha256').update(JSON.stringify(users.map(({ legacy, ...u }) => u))).digest('base64url').slice(0, 22)}"`;

/** Entrées d'un dossier, vide s'il n'existe pas (ou plus) */
function listDir(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
}

/**
 * Dossiers d'un compte créés au besoin, droits explicites (secrets lisibles par le seul service) : sur le NAS, les ACL
 * héritées de DSM ouvriraient sinon les nouveaux dossiers en écriture à tous (rwxrwxrwx+).
 */
export function ensureUserDirs(paths) {
  const dirs = [[paths.base, 0o755], [paths.raw, 0o755], [paths.snapshot, 0o755], [paths.secrets, 0o700]];
  for (const [dir, mode] of dirs) {
    if (!dir) continue;
    const fresh = !existsSync(dir);
    mkdirSync(dir, { recursive: true, mode });
    if (fresh || mode === 0o700) chmodSync(dir, mode);
  }
}

/**
 * `zone` : 'lan' | 'tailnet' ; `accounts()` : comptes (accountsLoader) ; `queue` : RunQueue partagée par les zones ;
 * `strava` : routes de connexion (stravaConnectRoutes) ; `nextAt()` : prochaine synchro planifiée ;
 * `quotaBytes` : place par compte hébergé (instance à plusieurs comptes) ; `maxArchive` : taille d'une archive Strava.
 */
/** Chemins relatifs (avec « / ») de tous les fichiers d'un dossier, sous-dossiers compris ; [] s'il n'existe pas */
function walk(dir, prefix = '') {
  const out = [];
  for (const e of listDir(dir).sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = prefix ? `${prefix}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...walk(join(dir, e.name), rel));
    else if (e.isFile()) out.push(rel);
  }
  return out;
}

export function createApp({ zone, accounts, queue, strava, oauth, appUrl = null, publicUrl = null, nextAt = () => null, quotaBytes = 2048 * 2 ** 20, maxArchive = 2 * 2 ** 30, log = console, now = Date.now }) {
  const sizes = new Map();
  /** Place occupée par un compte, recalculée au plus une fois par minute */
  const used = (id, base) => {
    const hit = sizes.get(id);
    if (hit && now() - hit.at < SIZE_TTL_MS) return hit.bytes;
    const bytes = dirSize(base);
    sizes.set(id, { bytes, at: now() });
    return bytes;
  };
  const overQuota = (acc, user, paths) => acc.multi && used(user.id, paths.base) > quotaBytes;
  /** Comptes dont une archive est en cours d'envoi : une à la fois (sinon N envois simultanés passent tous le quota) */
  const uploading = new Set();

  const enqueue = (user, job) => queue.enqueue(user.id, job);
  const syncStatus = (user) => {
    const q = queue.status(user.id);
    return { running: q.running || q.queued, queued: q.queued && !q.running, startedAt: q.startedAt, log: q.log };
  };

  /** Saisie : lecture, ou écriture validée suivie d'une reconstruction des données du site */
  async function entries(req, res, path, url, user, paths) {
    const { raw } = paths;
    const goalsFile = join(raw, 'goals.json');
    const athleteFile = join(raw, 'athlete.json');
    const sourcesFile = join(raw, 'sources.json');
    const result = path.match(/^\/api\/results\/([^/]+)$/);
    if (result && !ACTIVITY_ID.test(result[1])) return send(res, 400, { error: 'identifiant de sortie invalide' });
    const note = path.match(/^\/api\/run-notes\/([^/]+)$/);
    if (note && !ACTIVITY_ID.test(note[1])) return send(res, 400, { error: 'identifiant de sortie invalide' });
    const noteFile = note && join(raw, 'run-notes', `${fileKey(note[1])}.json`);
    const plan = path.match(/^\/api\/plans\/([^/]+)$/);
    if (plan && !GOAL_ID.test(plan[1])) return send(res, 400, { error: 'identifiant d’objectif invalide' });
    const planFile = plan && join(raw, 'plans', `${plan[1]}.json`);
    if (req.method === 'GET' && plan) return send(res, 200, readJsonFile(planFile, null));
    if (req.method === 'DELETE' && plan) {
      if (!existsSync(planFile)) return send(res, 404, { error: 'aucun plan pour cet objectif' });
      rmSync(planFile);
      enqueue(user, jobs.rebuild());
      return send(res, 200, { saved: null });
    }
    if (req.method === 'GET') {
      if (path === '/api/goals') return send(res, 200, readJsonFile(goalsFile, []));
      if (path === '/api/cycles') return send(res, 200, readJsonFile(join(raw, 'cycles.json'), []));
      if (path === '/api/plan-links') return send(res, 200, readJsonFile(join(raw, 'plan-links.json'), { v: 1, links: [] }));
      if (path === '/api/runner-cards') return send(res, 200, readJsonFile(join(raw, 'runner-cards.json'), { v: 1, cards: [] }));
      if (path === '/api/pause') return send(res, 200, readJsonFile(join(raw, 'pause.json'), { v: 1, pauses: [] }));
      if (path === '/api/course-names') return send(res, 200, readJsonFile(join(raw, 'course-names.json'), { v: 1, names: {} }));
      if (path === '/api/shoes') return send(res, 200, readJsonFile(join(raw, 'shoes.json'), { v: 1, shoes: [] }));
      if (note) return send(res, 200, readJsonFile(noteFile, {}));
      if (path === '/api/athlete') return send(res, 200, readJsonFile(athleteFile, null));
      if (path === '/api/sources') return send(res, 200, readSources(raw));
      return send(res, 200, readJsonFile(join(raw, 'results', `${fileKey(result[1])}.json`), null));
    }
    if (req.method !== 'PUT' && !(req.method === 'DELETE' && result)) return send(res, 405, { error: 'méthode non autorisée' });
    if (req.method === 'PUT' && overQuota(accounts(), user, paths)) return send(res, 507, { error: 'espace du compte plein' });
    const replaces = url.searchParams.get('replaces');
    let saved;
    try {
      mkdirSync(raw, { recursive: true });
      if (req.method === 'DELETE') {
        if (!deleteResult(raw, result[1], replaces)) return send(res, 404, { error: 'aucun classement pour cette sortie' });
      } else {
        const body = await readBody(req);
        if (path === '/api/goals') writeJsonAtomic(goalsFile, (saved = validateGoals(body)));
        else if (path === '/api/cycles')
          writeJsonAtomic(join(raw, 'cycles.json'), (saved = validateCycles(body, readJsonFile(goalsFile, []).map((g) => g.id))));
        else if (path === '/api/plan-links') writeJsonAtomic(join(raw, 'plan-links.json'), (saved = validatePlanLinks(body)));
        else if (path === '/api/runner-cards') writeJsonAtomic(join(raw, 'runner-cards.json'), (saved = validateRunnerCards(body)));
        else if (path === '/api/pause') writeJsonAtomic(join(raw, 'pause.json'), (saved = validatePauses(body)));
        else if (path === '/api/course-names') writeJsonAtomic(join(raw, 'course-names.json'), (saved = validateCourseNames(body)));
        else if (path === '/api/shoes') writeJsonAtomic(join(raw, 'shoes.json'), (saved = validateShoes(body)));
        else if (note) {
          saved = validateRunNote(note[1], body);
          if (Object.keys(saved).length) writeJsonAtomic(noteFile, saved);
          else rmSync(noteFile, { force: true });
        }
        else if (path === '/api/athlete') writeJsonAtomic(athleteFile, (saved = validateAthlete(body)));
        else if (path === '/api/sources') writeJsonAtomic(sourcesFile, (saved = validateSources(body)));
        else if (plan) writeJsonAtomic(planFile, (saved = validatePlan(plan[1], body)));
        else saved = saveResult(raw, result[1], body, replaces);
      }
    } catch (e) {
      if (e instanceof InvalidEntry) return send(res, 400, { error: e.message, errors: e.errors });
      throw e;
    }
    // Écritures atomiques : sans risque pendant un run, qui sera simplement suivi d'une reconstruction
    // (les liens du plan se lisent côté client : le site recharge le fichier, sans reconstruction)
    if (path !== '/api/plan-links') enqueue(user, jobs.rebuild());
    const st = syncStatus(user);
    send(res, 200, { saved: saved ?? null, running: st.running, startedAt: st.startedAt });
  }

  /**
   * Archive Strava : corps écrit en flux dans data-raw/import/ (jamais en mémoire), signature zip vérifiée,
   * puis run.mjs --import-strava en file (le fichier est supprimé après l'import).
   */
  async function stravaArchive(req, res, user, paths) {
    if (!/^application\/(zip|x-zip-compressed|octet-stream)$/.test(req.headers['content-type'] ?? ''))
      return send(res, 400, { error: 'archive zip attendue' });
    const length = Number(req.headers['content-length'] ?? NaN);
    if (length > maxArchive) return send(res, 413, { error: 'archive trop volumineuse' });
    if (overQuota(accounts(), user, paths)) return send(res, 507, { error: 'espace du compte plein' });
    // Taille annoncée comprise (archives déjà en attente aussi : elles sont dans data-raw/import/)
    if (accounts().multi && Number.isFinite(length) && used(user.id, paths.base) + length > quotaBytes)
      return send(res, 507, { error: 'archive trop volumineuse pour l’espace restant du compte' });
    if (uploading.has(user.id)) return send(res, 409, { error: 'une archive est déjà en cours d’envoi' });
    uploading.add(user.id);
    try {
      return await receiveArchive(req, res, user, paths);
    } finally {
      uploading.delete(user.id);
      sizes.delete(user.id);
    }
  }

  async function receiveArchive(req, res, user, paths) {
    const dir = join(paths.raw, 'import');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `strava-${now()}.zip`);
    const ok = await new Promise((resolve) => {
      let size = 0;
      const out = createWriteStream(file);
      req.on('data', (c) => {
        size += c.length;
        if (size > maxArchive) (req.unpipe(out), out.destroy(), req.destroy(), resolve(413));
      });
      req.on('error', () => resolve(400));
      // Envoi interrompu (onglet fermé, réseau coupé)
      req.on('close', () => !req.complete && (out.destroy(), resolve(400)));
      out.on('finish', () => resolve(size > 0 ? 200 : 400));
      out.on('error', () => resolve(500));
      req.pipe(out);
    });
    const magic = Buffer.alloc(4);
    if (ok === 200) {
      const fd = openSync(file, 'r');
      readSync(fd, magic, 0, 4, 0);
      closeSync(fd);
    }
    if (ok !== 200 || magic.readUInt32LE(0) !== 0x04034b50) {
      rmSync(file, { force: true });
      if (ok === 413) return send(res, 413, { error: 'archive trop volumineuse' });
      return send(res, ok === 500 ? 500 : 400, { error: 'ce fichier n’est pas une archive zip' });
    }
    // Le fichier est sur le disque : l'import attend son tour, même si une synchro tourne
    if (enqueue(user, jobs.archive(file)) === 'busy') {
      rmSync(file, { force: true });
      return send(res, 409, { error: 'des archives attendent déjà leur import, réessaie plus tard' });
    }
    send(res, 202, { running: true, startedAt: syncStatus(user).startedAt });
  }

  /** Instantané du compte (coros.json, routes.json), avec ETag pour les requêtes conditionnelles du site */
  function data(req, res, name, paths) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'méthode non autorisée' });
    const timeline = TIMELINE_FILE.test(name);
    if (!DATA_FILES.has(name) && !timeline) return send(res, 404, { error: 'introuvable' });
    const file = join(paths.snapshot, name);
    if (!existsSync(file)) return send(res, 404, { error: timeline ? 'pas de chronologie pour cette sortie' : 'aucune donnée pour l’instant' });
    const st = statSync(file);
    const etag = `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
    // Chronologie : octets gzip tels quels (décompressés par l'appli), sans Content-Encoding que nginx ou le navigateur
    // pourraient défaire en route
    const type = timeline ? 'application/gzip' : 'application/json; charset=utf-8';
    const headers = { 'Content-Type': type, 'Cache-Control': 'private, no-cache', ETag: etag };
    if (req.headers['if-none-match'] === etag) return res.writeHead(304, headers).end();
    res.writeHead(200, { ...headers, 'Content-Length': st.size });
    if (req.method === 'HEAD') return res.end();
    pipeFile(createReadStream(file), res);
  }

  /** Export : data-raw (sans secrets ni fichiers techniques) et snapshot du compte, en flux */
  async function exportAccount(res, user, acc, paths) {
    const day = new Date(now()).toISOString().slice(0, 10);
    async function* files() {
      yield { path: 'LISEZMOI.txt', data: new TextEncoder().encode(README(new Date(now()))) };
      for (const [dir, prefix] of [[paths.raw, 'data-raw'], [paths.snapshot, 'snapshot']]) {
        for (const rel of walk(dir)) {
          if (prefix === 'snapshot' ? !DATA_FILES.has(rel) : !exported(rel)) continue;
          const file = join(dir, rel);
          // Fichier retiré par un run depuis la liste : sauté plutôt que l'export coupé au milieu
          let data, date;
          try {
            data = readFileSync(file);
            date = statSync(file).mtime;
          } catch (e) {
            if (e.code === 'ENOENT') continue;
            throw e;
          }
          yield { path: `${prefix}/${rel}`, data, date };
        }
      }
      // Données du Club (amis, défis, encouragements, tracés partagés) : seulement sur une instance à comptes
      if (acc.multi) yield { path: 'club/club.json', data: new TextEncoder().encode(JSON.stringify(socialOf(acc).exportOf(user), null, 2)) };
    }
    res.writeHead(200, {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="runstat-${user.id}-${day}.zip"`,
      'Cache-Control': 'no-store',
    });
    try {
      for await (const chunk of zipStream(files(), new Date(now()))) if (!res.write(chunk)) await new Promise((r) => res.once('drain', r));
      res.end();
    } catch (e) {
      log.error?.('Export :', e.message);
      res.destroy(e);
    }
  }

  /** Un proche hébergé supprime son compte : données, secrets et accès effacés, compte retiré de users.json */
  async function deleteAccount(req, res, user, acc, paths) {
    if (!acc.multi || zone !== 'tailnet') return send(res, 403, { error: 'suppression possible seulement par l’adresse Tailscale, sur une instance à plusieurs comptes' });
    if (user.role === 'owner') return send(res, 403, { error: 'le propriétaire ne supprime pas son compte depuis le site' });
    const body = await readBody(req).catch(() => null);
    if (body?.confirm !== user.id) return send(res, 400, { error: `confirme en recopiant l’identifiant du compte (${user.id})` });
    if (queue.status(user.id).running) return send(res, 409, { error: 'une synchro est en cours : réessaie dans quelques minutes' });
    queue.forget(user.id);
    acc = accounts(); // relu après le corps : une liste lue avant écraserait un changement fait entre-temps
    saveUsers(acc.dir, acc.users.filter((u) => u.id !== user.id).map(({ legacy, ...u }) => u));
    authStore().revokeAll(user.id);
    socialOf(acc).store.forget(user.id);
    rmSync(paths.base, { recursive: true, force: true });
    sizes.delete(user.id);
    log.log?.(`Compte supprimé par son titulaire : ${user.id}`);
    return send(res, 200, { deleted: user.id });
  }

  const authStore = () => new AuthStore(accounts().dir, now);
  /** Amis (social.mjs) : un seul magasin pour l'instance, dans le dossier des comptes */
  let social = null;
  const socialOf = (acc) => (social ??= createSocial({ usersDir: acc.dir, accounts, now }));
  /** Lien d'invitation vers l'appli publique (le fragment n'est jamais envoyé au serveur de l'appli) */
  function invitation(userId) {
    const { code, expiresAt } = authStore().createCode(userId, 'invite');
    return { link: `${appUrl}rejoindre#nas=${encodeURIComponent(publicUrl)}&code=${code}`, expiresAt };
  }

  /** Invitation d'un proche local-first : compte créé s'il n'existe pas (mode local, sans login Tailscale) */
  async function invite(req, res) {
    if (!appUrl || !publicUrl) return send(res, 503, { error: 'accès public non configuré (RUNSTAT_APP_URL, RUNSTAT_PUBLIC_URL)' });
    try {
      const body = await readBody(req);
      const acc = accounts(); // relu après le corps, comme toute écriture de users.json
      if (!body || typeof body !== 'object' || typeof body.id !== 'string') throw new InvalidEntry(['identifiant attendu']);
      let target = acc.users.find((u) => u.id === body.id);
      if (!target) {
        const users = saveUsers(acc.dir, [...acc.users.map(({ legacy, ...u }) => u), { id: body.id, name: body.name, role: 'member', mode: 'local', logins: [] }]);
        target = users.find((u) => u.id === body.id);
        log.log?.(`Compte local-first créé : ${target.id}`);
      }
      if (target.mode !== 'local') throw new InvalidEntry([`${target.id} est un compte hébergé (login Tailscale), pas local-first`]);
      return send(res, 201, invitation(target.id));
    } catch (e) {
      if (e instanceof InvalidEntry) return send(res, 400, { error: e.message, errors: e.errors });
      throw e;
    }
  }

  /** Comptes de l'instance : le propriétaire garde son compte, son rôle et le login de la requête */
  async function admin(req, res, user, headers) {
    if (req.method === 'GET') {
      const acc = accounts();
      return send(res, 200, acc.users, { ETag: usersTag(acc.users) });
    }
    if (req.method !== 'PUT') return send(res, 405, { error: 'méthode non autorisée' });
    try {
      const body = await readBody(req);
      // Liste relue après le corps et comparée à celle que la page a modifiée : une liste périmée ferait revenir un compte
      // supprimé entre-temps, ou en retirerait un invité depuis un autre onglet
      const acc = accounts();
      if (headers['if-match'] !== usersTag(acc.users))
        return send(res, 412, { error: 'la liste des comptes a changé entre-temps : rouvre Proches et recommence' });
      const me = Array.isArray(body) ? body.find((u) => u?.id === user.id) : null;
      const login = String(headers['tailscale-user-login'] ?? '').trim().toLowerCase();
      const errors = [];
      if (!me || me.role !== 'owner') errors.push('ton compte reste dans la liste, propriétaire');
      else if (!(me.logins ?? []).some((l) => String(l).trim().toLowerCase() === login)) errors.push(`garde ton login ${login} dans ton compte`);
      if (errors.length) throw new InvalidEntry(errors);
      const users = saveUsers(acc.dir, body);
      for (const u of users) if (u.mode === 'hosted') ensureUserDirs(userPaths(acc, u));
      // Compte retiré ou passé en hébergé : plus d'accès public (passkeys, sessions, invitations)
      for (const old of acc.users) if (old.mode === 'local' && !users.some((u) => u.id === old.id && u.mode === 'local')) authStore().revokeAll(old.id);
      // Compte local-first retiré : sa sauvegarde chiffrée part en suppression douce (purgée après 30 jours par le ménage)
      for (const old of acc.users) if (old.mode === 'local' && !users.some((u) => u.id === old.id)) new BackupStore(userPaths(acc, old).base, now).softDelete();
      // Compte retiré : plus d'amis, de code ni de carte
      for (const old of acc.users) if (!users.some((u) => u.id === old.id)) socialOf(acc).store.forget(old.id);
      log.log?.(`Comptes mis à jour par ${user.id} : ${users.map((u) => u.id).join(', ')}`);
      return send(res, 200, users, { ETag: usersTag(users) });
    } catch (e) {
      if (e instanceof InvalidEntry) return send(res, 400, { error: e.message, errors: e.errors });
      throw e;
    }
  }

  return async function handle(req, res) {
    const url = parseUrl(req.url);
    if (!url) return send(res, 400, { error: 'adresse invalide' });
    const path = url.pathname;
    if (!path.startsWith('/api/')) return send(res, 404, { error: 'introuvable' });
    if (zone === 'lan' && !lanHostAllowed(req.headers.host)) return send(res, 421, { error: 'hôte non reconnu sur le réseau local' });
    const acc = accounts();
    const who = resolveUser(acc, zone, req.headers);
    if (!who.user) return send(res, who.status, { error: who.error });
    const { user } = who;
    const paths = userPaths(acc, user);
    const owner = acc.users.find((u) => u.role === 'owner');
    const ctx = {
      id: user.id,
      raw: paths.raw,
      secrets: paths.secrets,
      // Client Google du propriétaire : un seul projet Google Cloud par instance
      googleClientFile: join(userPaths(acc, owner).secrets, 'google-client.json'),
      // Connexion d'une source : synchro lancée aussitôt si le compte l'utilise
      onConnected: (source = 'strava') => {
        const s = readSources(paths.raw);
        const used =
          source === 'strava' ? s.activities === 'strava'
          : source === 'google' ? s.health === 'google'
          : s.activities === source || s.health === source;
        if (used) enqueue(user, jobs.full(`${source} connecté`));
      },
    };

    if (lanLocked(zone, acc.multi, path, req.method)) return send(res, 403, { error: LAN_REFUSED });

    // Navigations du navigateur (redirections OAuth) : sans en-tête X-RunStat, protégées par le state lié au compte
    if (STRAVA_NAV.includes(path)) {
      if (req.method !== 'GET') return send(res, 405, { error: 'méthode non autorisée' });
      try {
        return path === CALLBACK_PATH ? await strava.callback(ctx, req, res, url) : strava.connect(ctx, req, res);
      } catch (e) {
        log.error?.('Connexion Strava :', e.message);
        return send(res, 500, { error: 'connexion Strava impossible' });
      }
    }
    if (CONNECT_PATHS.includes(path)) {
      if (req.method !== 'GET') return send(res, 405, { error: 'méthode non autorisée' });
      try {
        return await oauth.handle(path, ctx, req, res, url);
      } catch (e) {
        log.error?.('Connexion :', e.message);
        return send(res, 500, { error: 'connexion impossible' });
      }
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      // En-tête propre au site : une page d'un autre domaine ne peut pas l'envoyer sans pré-vérification CORS (refusée)
      if (req.headers['x-runstat'] !== 'sync') return send(res, 403, { error: 'en-tête X-RunStat manquant' });
    }
    if (path === '/api/me/consent') {
      if (req.method !== 'POST') return send(res, 405, { error: 'méthode non autorisée' });
      if (!acc.multi || user.role !== 'member') return send(res, 404, { error: 'aucun accord demandé pour ce compte' });
      writeJsonAtomic(join(paths.base, 'consent.json'), { at: new Date(now()).toISOString() });
      return res.writeHead(204, { 'Cache-Control': 'no-store' }).end();
    }
    if (path === '/api/me') {
      // Accord daté d'un proche hébergé (le propriétaire du NAS peut lire ses données) : dans son dossier, effacé avec lui
      const consent = () => join(paths.base, 'consent.json');
      const me = (u) => ({ id: u.id, name: u.name, role: u.role, mode: u.mode, multi: acc.multi, admin: who.admin, zone, ...(acc.multi && u.role === 'member' && { consent: readJsonFile(consent(), null)?.at ?? null }) });
      if (req.method === 'GET') return send(res, 200, me(user));
      if (req.method !== 'PUT') return send(res, 405, { error: 'méthode non autorisée' });
      // Nom affiché (au lieu de « Moi ») : le compte de la requête seulement, aucun autre champ
      try {
        const body = await readBody(req);
        const keys = body && typeof body === 'object' && !Array.isArray(body) ? Object.keys(body) : null;
        if (!keys || keys.some((k) => k !== 'name')) throw new InvalidEntry(['seul le champ name est accepté']);
        return send(res, 200, me(renameUser(acc.dir, accounts(), user.id, body.name)));
      } catch (e) {
        if (e instanceof InvalidEntry) return send(res, 400, { error: e.message, errors: e.errors });
        throw e;
      }
    }
    if (path === '/api/social' || path.startsWith('/api/social/')) {
      if (!acc.multi) return send(res, 404, { error: 'les amis demandent une instance à plusieurs comptes' });
      try {
        const out = await socialOf(acc).handle({ method: req.method, sub: path.slice('/api/social'.length), user, readJson: () => readBody(req, SOCIAL_BODY_LIMIT) });
        if (out.status === 204) return res.writeHead(204, { 'Cache-Control': 'no-store' }).end();
        return send(res, out.status, out.body);
      } catch (e) {
        if (e instanceof SocialError) return send(res, e.status, { error: e.message });
        if (e instanceof InvalidEntry) return send(res, 400, { error: e.message });
        throw e;
      }
    }
    if (path.startsWith('/api/data/')) return data(req, res, path.slice('/api/data/'.length), paths);
    if (path === '/api/push') {
      if (!['GET', 'PUT', 'DELETE'].includes(req.method)) return send(res, 405, { error: 'méthode non autorisée' });
      try {
        return send(res, 200, handlePush(req.method, paths, req.method === 'GET' ? null : await readBody(req)));
      } catch (e) {
        if (e instanceof InvalidEntry) return send(res, 400, { error: e.message });
        throw e;
      }
    }
    if (path === '/api/export') {
      if (req.method !== 'GET') return send(res, 405, { error: 'méthode non autorisée' });
      return await exportAccount(res, user, acc, paths);
    }
    if (path === '/api/account') {
      if (req.method !== 'DELETE') return send(res, 405, { error: 'méthode non autorisée' });
      return await deleteAccount(req, res, user, acc, paths);
    }
    if (path.startsWith('/api/admin/') && !who.admin) return send(res, 403, { error: 'réservé au propriétaire, par l’adresse Tailscale' });
    if (path === '/api/admin/invitations') {
      if (req.method !== 'POST') return send(res, 405, { error: 'méthode non autorisée' });
      return await invite(req, res);
    }
    const reset = path.match(/^\/api\/admin\/users\/([a-z0-9-]{1,32})\/reset$/);
    if (reset) {
      if (req.method !== 'POST') return send(res, 405, { error: 'méthode non autorisée' });
      const target = acc.users.find((u) => u.id === reset[1]);
      if (!target || target.mode !== 'local') return send(res, 404, { error: 'aucun compte local-first à ce nom' });
      authStore().revokeAll(target.id);
      log.log?.(`Accès réinitialisé pour ${target.id} par ${user.id}`);
      if (!appUrl || !publicUrl) return send(res, 200, { link: null });
      return send(res, 200, invitation(target.id));
    }
    if (path === '/api/admin/users') {
      try {
        return await admin(req, res, user, req.headers);
      } catch (e) {
        log.error?.('Comptes :', e);
        return send(res, 500, { error: 'écriture impossible' });
      }
    }
    if (path === '/api/strava/client') {
      if (req.method !== 'PUT') return send(res, 405, { error: 'méthode non autorisée' });
      try {
        return send(res, 200, strava.saveClient(ctx, await readBody(req)));
      } catch (e) {
        if (e instanceof InvalidEntry) return send(res, 400, { error: e.message, errors: e.errors });
        log.error?.('Appli Strava :', e.message);
        return send(res, 500, { error: 'écriture impossible' });
      }
    }
    if (path === '/api/garmin/key') {
      if (req.method !== 'PUT' && req.method !== 'DELETE') return send(res, 405, { error: 'méthode non autorisée' });
      try {
        if (req.method === 'DELETE') return send(res, 200, removeGarminKey(paths.secrets));
        const status = await saveGarminKey(paths.secrets, await readBody(req));
        ctx.onConnected('garmin');
        return send(res, 200, status);
      } catch (e) {
        if (e instanceof InvalidEntry) return send(res, 400, { error: e.message, errors: e.errors });
        log.error?.('Clé Garmin :', e.message);
        return send(res, 502, { error: 'Garmin injoignable, réessaie plus tard' });
      }
    }
    if (path === '/api/strava/archive') {
      if (req.method !== 'POST') return send(res, 405, { error: 'méthode non autorisée' });
      try {
        return await stravaArchive(req, res, user, paths);
      } catch (e) {
        log.error?.('Archive Strava :', e);
        return send(res, 500, { error: 'envoi impossible' });
      }
    }
    if (ENTRY.test(path)) {
      try {
        return await entries(req, res, path, url, user, paths);
      } catch (e) {
        log.error?.('Saisie :', e);
        return send(res, 500, { error: 'écriture impossible' });
      }
    }
    const toCoros = path.match(PLAN_COROS);
    if (toCoros) {
      if (req.method !== 'POST') return send(res, 405, { error: 'méthode non autorisée' });
      if (!GOAL_ID.test(toCoros[1]) || !existsSync(join(paths.raw, 'plans', `${toCoros[1]}.json`))) return send(res, 404, { error: 'aucun plan pour cet objectif' });
      if (enqueue(user, jobs.corosPlan(toCoros[1])) === 'busy') return send(res, 409, { error: 'un autre envoi attend déjà' });
      return send(res, 202, { running: true, startedAt: queue.status(user.id).startedAt });
    }
    if (path !== '/api/sync' && path !== '/api/fit') return send(res, 404, { error: 'introuvable' });
    if (req.method === 'POST') {
      const q = queue.status(user.id);
      if (path === '/api/fit' && !url.searchParams.has('id')) {
        const d = url.searchParams.get('days') ?? '14';
        if (!/^\d{1,2}$/.test(d) || Number(d) < 1 || Number(d) > 60) return send(res, 400, { error: 'durée invalide (1 à 60 jours)' });
        if (q.running && q.kind === 'refit') return send(res, 409, { error: 'retéléchargement déjà en cours', startedAt: q.startedAt });
        const r = enqueue(user, jobs.refit(Number(d)));
        return send(res, 202, { running: true, queued: r !== 'started', startedAt: queue.status(user.id).startedAt });
      }
      if (path === '/api/fit') {
        const id = url.searchParams.get('id') ?? '';
        if (!ACTIVITY_ID.test(id)) return send(res, 400, { error: 'identifiant de sortie invalide' });
        if (enqueue(user, jobs.fit(id)) === 'busy') return send(res, 409, { error: 'un autre tracé attend déjà', startedAt: q.startedAt });
        return send(res, 202, { running: true, startedAt: queue.status(user.id).startedAt });
      }
      if (q.running && q.kind === 'full') return send(res, 409, { error: 'synchro déjà en cours', startedAt: q.startedAt });
      // Anti-rebond après une synchro complète (une reconstruction après saisie ne compte pas)
      const wait = q.fullAt + MIN_GAP_MS - now();
      if (!q.running && wait > 0) return send(res, 429, { error: 'synchro toute récente', retryInSec: Math.ceil(wait / 1000) });
      const r = enqueue(user, jobs.full('manuelle'));
      return send(res, 202, { running: true, queued: r !== 'started', startedAt: queue.status(user.id).startedAt });
    }
    if (req.method !== 'GET' || path !== '/api/sync') return send(res, 405, { error: 'méthode non autorisée' });
    send(res, 200, {
      ...syncStatus(user),
      nextAt: user.mode === 'hosted' ? nextAt() : null,
      state: readState(paths.raw),
      ...stravaStatus(paths.secrets),
      ...connectStatus(paths.secrets, ctx.googleClientFile),
      ...garminStatus(paths.secrets),
      stravaOrigin: preferredOrigin(),
    });
  };
}

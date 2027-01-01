// Comptes et autorisation (accounts.mjs, app.mjs, queue.mjs, migrate-users.sh) : identité selon la zone d'écoute,
// cloisonnement des comptes (A ne lit ni n'écrit rien de B), administration, file des runs, environnement des runs,
// migration de l'instance mono-utilisateur. Dossiers temporaires, vrai serveur HTTP sur un port libre, runs factices.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { InvalidEntry } from './entries.mjs';
import { accountsLoader, resolveUser, runEnv, userPaths, validateUsers } from './accounts.mjs';
import { createApp } from './app.mjs';
import { RunQueue, jobs } from './queue.mjs';
import { stravaConnectRoutes } from './strava-connect.mjs';
import { oauthConnectRoutes } from './oauth-connect.mjs';
import { AuthStore } from './auth-store.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '../..');
const USERS = [
  { id: 'alice', name: 'Alice', role: 'owner', mode: 'hosted', logins: ['alice@exemple.fr'] },
  { id: 'bob', name: 'Bob', role: 'member', mode: 'hosted', logins: ['Bob@Exemple.fr'] },
  { id: 'carol', name: 'Carol', role: 'member', mode: 'local', logins: ['carol@exemple.fr'] },
];
const silent = { log() {}, warn() {}, error() {} };
const ATHLETE = { hrMax: 190, hrRest: 50, sex: 'M', weightKg: 70, heightCm: 175, birthday: '1990-01-01' };

// ---------- liste des comptes ----------

test('comptes : validation (propriétaire unique, identifiants, logins uniques sans casse)', () => {
  const ok = validateUsers(USERS);
  assert.deepEqual(ok[1].logins, ['bob@exemple.fr']);
  const bad = (list, re) => assert.throws(() => validateUsers(list), (e) => e instanceof InvalidEntry && re.test(e.message), re.source);
  bad([{ ...USERS[0] }, { ...USERS[1], role: 'owner' }], /un et un seul propriétaire/);
  bad([USERS[1]], /un et un seul propriétaire/);
  bad([USERS[0], { ...USERS[1], id: 'alice' }], /en double/);
  bad([USERS[0], { ...USERS[1], id: 'auth' }], /identifiant/);
  bad([USERS[0], { ...USERS[1], id: '../x' }], /identifiant/);
  bad([USERS[0], { ...USERS[1], logins: ['ALICE@exemple.fr'] }], /déjà pris/);
  bad([USERS[0], { ...USERS[1], logins: ['pas un login'] }], /login Tailscale invalide/);
  bad([USERS[0], { ...USERS[1], admin: true }], /champ inconnu/);
  bad([{ ...USERS[0], mode: 'local' }], /propriétaire est en mode hébergé/);
  bad('x', /liste/);
});

test('identité : la zone fait foi, jamais un en-tête du réseau local', () => {
  const acc = { multi: true, dir: '/x', users: validateUsers(USERS) };
  const spoof = { 'tailscale-user-login': 'bob@exemple.fr' };
  assert.equal(resolveUser(acc, 'lan', spoof).user.id, 'alice');
  assert.equal(resolveUser(acc, 'lan', spoof).admin, false);
  assert.equal(resolveUser(acc, 'tailnet', { 'tailscale-user-login': 'BOB@exemple.fr ' }).user.id, 'bob');
  assert.equal(resolveUser(acc, 'tailnet', { 'tailscale-user-login': 'alice@exemple.fr' }).admin, true);
  assert.equal(resolveUser(acc, 'tailnet', {}).status, 403);
  assert.equal(resolveUser(acc, 'tailnet', { 'tailscale-user-login': 'eve@exemple.fr' }).status, 403);
  assert.equal(resolveUser(acc, 'tailnet', { 'tailscale-user-login': 'carol@exemple.fr' }).status, 403);
  assert.equal(resolveUser(acc, 'public', spoof).status, 403);
  // Mono-utilisateur : le seul compte, quelle que soit la zone
  const single = accountsLoader('/nulle/part', { raw: 'r', snapshot: 's', secrets: 'k' })();
  assert.equal(single.multi, false);
  assert.deepEqual(userPaths(single, resolveUser(single, 'tailnet', spoof).user), { raw: 'r', snapshot: 's', secrets: 'k' });
});

test('environnement des runs : liste blanche et dossiers du compte', () => {
  const env = runEnv({ raw: '/u/bob/data-raw', snapshot: '/u/bob/snapshot', secrets: '/u/bob/secrets' }, '/u', {
    PATH: '/bin', TZ: 'Europe/Paris', SYNC_FIT_PER_RUN: '5', RUNSTAT_SECRETS: '/secrets', RUNSTAT_RAW: '/autre', GITHUB_TOKEN: 'x',
  });
  assert.deepEqual(env, {
    PATH: '/bin', TZ: 'Europe/Paris', SYNC_FIT_PER_RUN: '5',
    RUNSTAT_USERS: '/u', RUNSTAT_RAW: '/u/bob/data-raw', RUNSTAT_SNAPSHOT: '/u/bob/snapshot', RUNSTAT_SECRETS: '/u/bob/secrets',
  });
});

test('instance à comptes : un run sans dossiers explicites échoue au lieu de prendre les données du propriétaire', () => {
  const dir = mkdtempSync(join(tmpdir(), 'runstat-users-'));
  try {
    writeFileSync(join(dir, 'users.json'), JSON.stringify(USERS));
    const env = { PATH: process.env.PATH, RUNSTAT_USERS: dir };
    for (const script of ['scripts/build-data.mjs', 'scripts/fetch-weather.mjs', 'scripts/sync/run.mjs']) {
      const r = spawnSync(process.execPath, [join(repo, script), '--rebuild'], { env, encoding: 'utf8', cwd: repo });
      assert.notEqual(r.status, 0, script);
      assert.match(r.stderr, /RUNSTAT_(RAW|SNAPSHOT) absent/, script);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- file des runs ----------

test('file : un seul run à la fois, ordre d’arrivée, une tâche de chaque sorte par compte', async () => {
  const started = [];
  let running = 0;
  let max = 0;
  const release = [];
  const q = new RunQueue({
    start: (user, job) => {
      started.push(`${user}:${job.kind}`);
      max = Math.max(max, ++running);
      return new Promise((r) => release.push(() => (running--, r(0))));
    },
  });
  assert.equal(q.enqueue('a', jobs.full('x')), 'started');
  assert.equal(q.enqueue('b', jobs.rebuild()), 'queued');
  assert.equal(q.enqueue('a', jobs.rebuild()), 'queued');
  assert.equal(q.enqueue('a', jobs.rebuild()), 'duplicate');
  // La synchro complète remplace la reconstruction en attente
  assert.equal(q.enqueue('a', jobs.full('y')), 'queued');
  assert.equal(q.enqueue('a', jobs.rebuild()), 'duplicate');
  assert.equal(q.enqueue('a', jobs.fit('1')), 'queued');
  assert.equal(q.enqueue('a', jobs.fit('1')), 'duplicate');
  assert.equal(q.enqueue('a', jobs.fit('2')), 'busy');
  assert.deepEqual(q.status('a'), { ...q.status('a'), running: true, queued: true, kind: 'full' });
  assert.equal(q.status('b').running, false);
  while (release.length || q.current) {
    await new Promise((r) => setTimeout(r, 5));
    release.shift()?.();
  }
  await q.idle();
  assert.equal(max, 1);
  assert.deepEqual(started, ['a:full', 'b:rebuild', 'a:full', 'a:fit']);
});

// ---------- API : cloisonnement des comptes ----------

let usersDir;
let calls;
let servers;
const base = {};

function startApp(zone, accounts, queue, extra = {}) {
  const origins = ['https://nas.tailxxxx.ts.net'];
  const strava = stravaConnectRoutes({ origins, log: silent });
  const oauth = oauthConnectRoutes({ origins, log: silent });
  const server = createServer(createApp({ zone, accounts, queue, strava, oauth, log: silent, quotaBytes: 50_000, ...extra }));
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

before(async () => {
  usersDir = mkdtempSync(join(tmpdir(), 'runstat-users-'));
  writeFileSync(join(usersDir, 'users.json'), JSON.stringify(USERS));
  const accounts = accountsLoader(usersDir, null);
  for (const id of ['alice', 'bob']) {
    const p = userPaths(accounts(), { id });
    mkdirSync(p.raw, { recursive: true });
    mkdirSync(p.snapshot, { recursive: true });
    writeFileSync(join(p.snapshot, 'coros.json'), JSON.stringify({ owner: id }));
  }
  const queue = new RunQueue({ start: (user, job) => (calls.push({ user, kind: job.kind, args: job.args }), 0) });
  servers = { lan: await startApp('lan', accounts, queue), tailnet: await startApp('tailnet', accounts, queue) };
  for (const [zone, s] of Object.entries(servers)) base[zone] = `http://127.0.0.1:${s.address().port}`;
});

after(() => {
  for (const s of Object.values(servers ?? {})) s.close();
  rmSync(usersDir, { recursive: true, force: true });
});

beforeEach(() => {
  calls = [];
});

/** Requête sur une zone, pour un login Tailscale (zone tailnet) */
function api(zone, path, { login, method = 'GET', body, headers = {} } = {}) {
  const h = { ...headers };
  if (login) h['Tailscale-User-Login'] = login;
  if (method !== 'GET') h['X-RunStat'] = h['X-RunStat'] ?? 'sync';
  if (body !== undefined) h['Content-Type'] = 'application/json';
  return fetch(`${base[zone]}${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
}
const raw = (id, file) => join(usersDir, id, 'data-raw', file);
const json = async (res) => ({ status: res.status, body: await res.json() });
const idle = () => new Promise((r) => setTimeout(r, 30));

test('API : chacun lit son instantané, jamais celui d’un autre', async () => {
  assert.deepEqual((await json(await api('tailnet', '/api/data/coros.json', { login: 'bob@exemple.fr' }))).body, { owner: 'bob' });
  assert.deepEqual((await json(await api('tailnet', '/api/data/coros.json', { login: 'alice@exemple.fr' }))).body, { owner: 'alice' });
  // Réseau local : le propriétaire, même avec un en-tête d'identité forgé
  assert.deepEqual((await json(await api('lan', '/api/data/coros.json', { login: 'bob@exemple.fr' }))).body, { owner: 'alice' });
  assert.equal((await api('tailnet', '/api/data/coros.json')).status, 403);
  assert.equal((await api('tailnet', '/api/data/coros.json', { login: 'eve@exemple.fr' })).status, 403);
  assert.equal((await api('tailnet', '/api/data/../users.json', { login: 'bob@exemple.fr' })).status, 404);
  assert.equal((await api('tailnet', '/api/data/routes.json', { login: 'bob@exemple.fr' })).status, 404);
  // Requête conditionnelle
  const first = await api('tailnet', '/api/data/coros.json', { login: 'bob@exemple.fr' });
  assert.equal(first.headers.get('cache-control'), 'private, no-cache');
  const etag = first.headers.get('etag');
  assert.equal((await api('tailnet', '/api/data/coros.json', { login: 'bob@exemple.fr', headers: { 'If-None-Match': etag } })).status, 304);
});

test('API : cycles sans course de B, validés et cloisonnés', async () => {
  const cycles = [{ id: 'cycle-speed-2026-11-16', name: 'Cycle Vitesse', focus: 'speed', start: '2026-11-16', weeks: 8 }];
  const put = await json(await api('tailnet', '/api/cycles', { login: 'bob@exemple.fr', method: 'PUT', body: cycles }));
  assert.equal(put.status, 200);
  assert.equal(JSON.parse(readFileSync(raw('bob', 'cycles.json'), 'utf8'))[0].focus, 'speed');
  assert.equal(existsSync(raw('alice', 'cycles.json')), false);
  assert.deepEqual((await json(await api('tailnet', '/api/cycles', { login: 'alice@exemple.fr' }))).body, []);
  assert.equal((await api('tailnet', '/api/cycles', { login: 'bob@exemple.fr', method: 'PUT', body: [{ ...cycles[0], weeks: 30 }] })).status, 400);
});

test('API : liens manuels du plan de B (sans reconstruction, validés, cloisonnés)', async () => {
  const file = { v: 1, links: [{ session: '2026-12-09|6 × 1000 m', activities: ['482913'], at: '2026-12-12T08:10:00Z' }, { activity: '482777', unplanned: true, at: '2026-12-12T08:11:00Z' }] };
  assert.deepEqual((await json(await api('tailnet', '/api/plan-links', { login: 'bob@exemple.fr' }))).body, { v: 1, links: [] });
  const put = await json(await api('tailnet', '/api/plan-links', { login: 'bob@exemple.fr', method: 'PUT', body: file }));
  assert.equal(put.status, 200);
  assert.deepEqual(put.body.saved, file);
  assert.deepEqual(JSON.parse(readFileSync(raw('bob', 'plan-links.json'), 'utf8')), file);
  assert.equal(existsSync(raw('alice', 'plan-links.json')), false);
  assert.deepEqual((await json(await api('tailnet', '/api/plan-links', { login: 'alice@exemple.fr' }))).body, { v: 1, links: [] });
  // Pas de reconstruction mise en file par cette saisie
  assert.equal(put.body.running, false);
  for (const body of [{ v: 1, links: [{ ...file.links[0], extra: 1 }] }, { v: 1, links: [file.links[0], { ...file.links[0], activities: ['1'] }] }, { v: 1, links: [{ ...file.links[0], reason: 'x'.repeat(121) }] }])
    assert.equal((await api('tailnet', '/api/plan-links', { login: 'bob@exemple.fr', method: 'PUT', body })).status, 400);
});

test('API : cartes de coureur de B (validées, cloisonnées)', async () => {
  const card = {
    year: 2025, partial: false, type: 'trail', level: 3, hp: 120, km: 1200.5, runs: 130, dplus: 20000, rest: 3.2, attacks: [{ id: '10000', value: 2700, pct: 60, pr: true }],
    strength: { id: 'climb', value: 1.1, score: 1.2 }, weakness: null, ffa: 'D5', stars: 2, season: 'autumn', moment: 'day', sky: 'clear', form: 'up', gear: 'poles', stamp: null,
  };
  const file = { v: 1, cards: [card] };
  const put = await json(await api('tailnet', '/api/runner-cards', { login: 'bob@exemple.fr', method: 'PUT', body: file }));
  assert.equal(put.status, 200);
  assert.deepEqual(put.body.saved, file);
  assert.deepEqual(JSON.parse(readFileSync(raw('bob', 'runner-cards.json'), 'utf8')), file);
  assert.deepEqual((await json(await api('tailnet', '/api/runner-cards', { login: 'alice@exemple.fr' }))).body, { v: 1, cards: [] });
  for (const bad of [{ name: 'Sortie du matin' }, { type: 'licorne' }, { year: 2025.5 }, { attacks: [{ id: 'x', value: 1 }] }, { ffa: '<b>' }, { weakness: { id: 'heat' } }])
    assert.equal((await api('tailnet', '/api/runner-cards', { login: 'bob@exemple.fr', method: 'PUT', body: { v: 1, cards: [{ ...card, ...bad }] } })).status, 400);
  assert.equal((await api('tailnet', '/api/runner-cards', { login: 'bob@exemple.fr', method: 'PUT', body: { v: 1, cards: [card, card] } })).status, 400);
});

test('API : note de sortie et chaussures de B (validées, cloisonnées, note vide effacée)', async () => {
  const put = (path, body) => api('tailnet', path, { login: 'bob@exemple.fr', method: 'PUT', body });
  const note = { rpe: 7, legs: 'normal', pain: 'calf', note: 'Vent de face', type: 'tempo' };
  assert.deepEqual((await json(await put('/api/run-notes/482913', note))).body.saved, note);
  assert.deepEqual(JSON.parse(readFileSync(raw('bob', 'run-notes/482913.json'), 'utf8')), note);
  assert.deepEqual((await json(await api('tailnet', '/api/run-notes/482913', { login: 'alice@exemple.fr' }))).body, {});
  for (const bad of [{ rpe: 11 }, { rpe: 6.5 }, { legs: 'molles' }, { pain: 'coude' }, { type: 'sieste' }, { note: 'x'.repeat(501) }, { autre: 1 }]) assert.equal((await put('/api/run-notes/482913', bad)).status, 400);
  assert.equal((await put('/api/run-notes/..%2Fathlete', note)).status, 400);
  // « Aucune paire » choisi à la main
  assert.deepEqual((await json(await put('/api/run-notes/482913', { shoe: '-' }))).body.saved, { shoe: '-' });
  assert.equal((await put('/api/run-notes/482913', { shoe: '--' })).status, 400);
  assert.equal((await put('/api/run-notes/482913', {})).status, 200);
  assert.equal(existsSync(raw('bob', 'run-notes/482913.json')), false);
  const file = { v: 1, shoes: [{ id: 'tous-les-jours', name: 'Tous les jours', uses: ['daily', 'long'], startKm: 120, limitKm: 700, gear: 'Paire A', since: '2026-03-01', retired: true, until: '2026-09-01' }] };
  assert.deepEqual((await json(await put('/api/shoes', file))).body.saved, file);
  assert.deepEqual((await json(await api('tailnet', '/api/shoes', { login: 'alice@exemple.fr' }))).body, { v: 1, shoes: [] });
  const pause = { v: 1, pauses: [{ kind: 'break', since: '2026-10-01', until: '2026-10-20' }, { kind: 'injury', since: '2026-11-11', zone: 'calf' }] };
  assert.deepEqual((await json(await put('/api/pause', pause))).body.saved, pause);
  assert.deepEqual((await json(await api('tailnet', '/api/pause', { login: 'alice@exemple.fr' }))).body, { v: 1, pauses: [] });
  const [cut, hurt] = pause.pauses;
  for (const pauses of [[hurt, cut], [cut, cut], [{ ...cut, until: '2026-09-01' }], [{ ...hurt, zone: 'coude' }], [{ ...hurt, since: '2026-02-30' }], [{ since: '2026-11-11' }]]) assert.equal((await put('/api/pause', { v: 1, pauses })).status, 400);
  // Ancien format, un seul usage : réécrit
  const { uses, ...old } = file.shoes[0];
  assert.deepEqual((await json(await put('/api/shoes', { v: 1, shoes: [{ ...old, use: 'speed' }] }))).body.saved.shoes[0].uses, ['speed']);
  for (const shoes of [[file.shoes[0], file.shoes[0]], [{ ...file.shoes[0], uses: ['plage'] }], [{ ...file.shoes[0], uses: [] }], [{ ...file.shoes[0], limitKm: 0 }], [{ ...file.shoes[0], since: 'hier' }]]) assert.equal((await put('/api/shoes', { v: 1, shoes })).status, 400);
  const names = { v: 1, names: { 'strava:1': 'Tour du Lac' } };
  assert.deepEqual((await json(await put('/api/course-names', names))).body.saved, names);
  assert.deepEqual((await json(await api('tailnet', '/api/course-names', { login: 'alice@exemple.fr' }))).body, { v: 1, names: {} });
  for (const bad of [{ a: 'x'.repeat(61) }, { a: '<b>' }, { a: ' ' }, { 'a b': 'x' }]) assert.equal((await put('/api/course-names', { v: 1, names: bad })).status, 400);
});

test('API : plan importé de B (écriture cloisonnée, suppression, envoi COROS en file)', async () => {
  const plan = { importedAt: '2026-11-11T08:00:00.000Z', sessions: [{ date: '2026-11-17', kind: 'easy', name: 'Footing', durationMin: 45 }] };
  const put = await json(await api('tailnet', '/api/plans/semi-b', { login: 'bob@exemple.fr', method: 'PUT', body: plan }));
  assert.equal(put.status, 200);
  assert.equal(put.body.saved.goalId, 'semi-b');
  assert.equal(JSON.parse(readFileSync(raw('bob', 'plans/semi-b.json'), 'utf8')).sessions[0].name, 'Footing');
  assert.equal(existsSync(raw('alice', 'plans/semi-b.json')), false);
  assert.equal((await json(await api('tailnet', '/api/plans/semi-b', { login: 'alice@exemple.fr' }))).body, null);
  assert.equal((await api('tailnet', '/api/plans/Semi B', { login: 'bob@exemple.fr', method: 'PUT', body: plan })).status, 400);
  assert.equal((await api('tailnet', '/api/plans/semi-b', { login: 'bob@exemple.fr', method: 'PUT', body: { ...plan, extra: 1 } })).status, 400);
  // Envoi COROS : seulement s'il y a un plan, en file pour le compte de la requête
  assert.equal((await api('tailnet', '/api/plans/autre/coros', { login: 'bob@exemple.fr', method: 'POST' })).status, 404);
  await idle();
  calls = [];
  assert.equal((await api('tailnet', '/api/plans/semi-b/coros', { login: 'bob@exemple.fr', method: 'POST' })).status, 202);
  await idle();
  assert.ok(calls.some((c) => c.user === 'bob' && c.kind === 'coros-plan' && c.args.join(' ') === '--coros-plan semi-b'));
  assert.equal((await api('tailnet', '/api/plans/semi-b', { login: 'bob@exemple.fr', method: 'DELETE' })).status, 200);
  assert.equal(existsSync(raw('bob', 'plans/semi-b.json')), false);
  assert.equal((await api('tailnet', '/api/plans/semi-b', { login: 'bob@exemple.fr', method: 'DELETE' })).status, 404);
});

test('API : la saisie de B n’écrit que chez B, et sa reconstruction est la sienne', async () => {
  const goals = [{ id: 'semi-b', name: 'Semi', date: '2027-04-04', distanceKm: 21.0975, kind: 'road' }];
  const put = await api('tailnet', '/api/goals', { login: 'bob@exemple.fr', method: 'PUT', body: goals });
  assert.equal(put.status, 200);
  assert.deepEqual(JSON.parse(readFileSync(raw('bob', 'goals.json'), 'utf8'))[0].id, 'semi-b');
  assert.equal(existsSync(raw('alice', 'goals.json')), false);
  assert.deepEqual((await json(await api('tailnet', '/api/goals', { login: 'alice@exemple.fr' }))).body, []);
  assert.equal((await json(await api('lan', '/api/goals', { login: 'bob@exemple.fr' }))).body.length, 0);
  await idle();
  assert.deepEqual(calls, [{ user: 'bob', kind: 'rebuild', args: ['--rebuild'] }]);

  // Réseau local avec en-tête forgé : lecture seule, rien n'est écrit, ni chez le propriétaire ni chez Bob
  assert.equal((await api('lan', '/api/athlete', { login: 'bob@exemple.fr', method: 'PUT', body: ATHLETE })).status, 403);
  assert.equal(existsSync(raw('alice', 'athlete.json')), false);
  assert.equal(existsSync(raw('bob', 'athlete.json')), false);
  assert.equal((await api('tailnet', '/api/athlete', { login: 'alice@exemple.fr', method: 'PUT', body: ATHLETE })).status, 200);
  assert.ok(existsSync(raw('alice', 'athlete.json')));

  // Classement
  const result = { event: '10 km', source: 'https://example.org', rank: 3, finishers: 10 };
  assert.equal((await api('tailnet', '/api/results/123', { login: 'bob@exemple.fr', method: 'PUT', body: result })).status, 200);
  assert.ok(existsSync(join(usersDir, 'bob', 'data-raw', 'results', '123.json')));
  assert.equal((await api('tailnet', '/api/results/123', { login: 'alice@exemple.fr', method: 'DELETE' })).status, 404);
  assert.ok(existsSync(join(usersDir, 'bob', 'data-raw', 'results', '123.json')));
});

test('API : synchro, tracé et appli Strava rangés chez le compte de la requête', async () => {
  assert.equal((await api('tailnet', '/api/sync', { login: 'bob@exemple.fr', method: 'POST' })).status, 202);
  assert.equal((await api('tailnet', '/api/fit?id=42', { login: 'bob@exemple.fr', method: 'POST' })).status, 202);
  await idle();
  assert.deepEqual(calls.map((c) => `${c.user}:${c.kind}`), ['bob:full', 'bob:fit']);
  const st = (await json(await api('tailnet', '/api/sync', { login: 'bob@exemple.fr' }))).body;
  assert.equal(st.stravaClient, false);
  assert.ok(Array.isArray(st.log));

  const client = { client_id: '12345', client_secret: 'a'.repeat(40) };
  assert.equal((await api('tailnet', '/api/strava/client', { login: 'bob@exemple.fr', method: 'PUT', body: client })).status, 200);
  assert.ok(existsSync(join(usersDir, 'bob', 'secrets', 'strava-client.json')));
  assert.equal(existsSync(join(usersDir, 'alice', 'secrets', 'strava-client.json')), false);
  assert.equal((statSync(join(usersDir, 'bob', 'secrets', 'strava-client.json')).mode & 0o777).toString(8), '600');
  assert.equal((await json(await api('tailnet', '/api/sync', { login: 'bob@exemple.fr' }))).body.stravaClient, true);
  assert.equal((await json(await api('tailnet', '/api/sync', { login: 'alice@exemple.fr' }))).body.stravaClient, false);
});

test('API : gardes (en-tête du site, compte local-first, route inconnue, quota)', async () => {
  assert.equal((await api('tailnet', '/api/goals', { login: 'bob@exemple.fr', method: 'PUT', body: [], headers: { 'X-RunStat': '' } })).status, 403);
  assert.equal((await api('tailnet', '/api/goals', { login: 'carol@exemple.fr' })).status, 403);
  assert.equal((await api('tailnet', '/api/autre', { login: 'bob@exemple.fr' })).status, 404);
  assert.equal((await api('tailnet', '/pas-api', { login: 'bob@exemple.fr' })).status, 404);
  // Connexions : compte obligatoire, navigations GET seulement
  assert.equal((await api('tailnet', '/api/coros/connect')).status, 403);
  assert.equal((await api('tailnet', '/api/google/connect', { login: 'bob@exemple.fr', method: 'POST' })).status, 405);
  const nav = await fetch(`${base.tailnet}/api/coros/connect`, { redirect: 'manual', headers: { 'Tailscale-User-Login': 'bob@exemple.fr', Host: 'evil.example' } });
  assert.equal(nav.status, 302);
  assert.equal(nav.headers.get('location'), '/aujourdhui?coros=refus&raison=origine');
  // Compte plein (quota de 50 ko dans ce test) : nouvelle instance, taille mesurée après l'ajout du gros fichier
  writeFileSync(raw('bob', 'gros.bin'), Buffer.alloc(60_000));
  const accounts = accountsLoader(usersDir, null);
  const fresh = await startApp('tailnet', accounts, new RunQueue({ start: () => 0 }));
  try {
    const res = await fetch(`http://127.0.0.1:${fresh.address().port}/api/athlete`, {
      method: 'PUT',
      headers: { 'Tailscale-User-Login': 'bob@exemple.fr', 'X-RunStat': 'sync', 'Content-Type': 'application/json' },
      body: JSON.stringify(ATHLETE),
    });
    assert.equal(res.status, 507);
    assert.equal(existsSync(raw('bob', 'athlete.json')), false);
  } finally {
    fresh.close();
    rmSync(raw('bob', 'gros.bin'));
  }
});

test('API : une adresse invalide (URI brute transmise par nginx) donne 400 sans faire tomber le service', async () => {
  const port = servers.lan.address().port;
  const status = await new Promise((resolve, reject) =>
    request({ host: '127.0.0.1', port, path: '//[/../api/me' }, (res) => (res.resume(), resolve(res.statusCode))).on('error', reject).end(),
  );
  assert.equal(status, 400);
  assert.equal((await api('lan', '/api/me')).status, 200);
});

test('API : sur le réseau local, un nom de domaine public est refusé (DNS rebinding)', async () => {
  const port = servers.lan.address().port;
  const get = (host) =>
    new Promise((resolve, reject) =>
      request({ host: '127.0.0.1', port, path: '/api/data/coros.json', headers: { Host: host } }, (res) => (res.resume(), resolve(res.statusCode))).on('error', reject).end(),
    );
  assert.equal(await get('attaquant.example'), 421);
  assert.equal(await get('192.168.1.10.nip.io:8080'), 421);
  assert.equal(await get('192.168.1.10:8080'), 200);
  assert.equal(await get('diskstation.local'), 200);
});

test('API : /api/me et administration réservée au propriétaire par le tailnet', async () => {
  assert.deepEqual((await json(await api('tailnet', '/api/me', { login: 'bob@exemple.fr' }))).body,
    { id: 'bob', name: 'Bob', role: 'member', mode: 'hosted', multi: true, admin: false, zone: 'tailnet', consent: null });
  assert.equal((await json(await api('lan', '/api/me'))).body.admin, false);
  assert.equal((await json(await api('lan', '/api/me'))).body.zone, 'lan');
  assert.equal((await api('lan', '/api/admin/users')).status, 403);
  assert.equal((await api('tailnet', '/api/admin/users', { login: 'bob@exemple.fr' })).status, 403);
  assert.equal((await api('tailnet', '/api/admin/users', { login: 'bob@exemple.fr', method: 'PUT', body: USERS })).status, 403);
  const list = (await json(await api('tailnet', '/api/admin/users', { login: 'alice@exemple.fr' }))).body;
  assert.equal(list.length, 3);

  // Chaque PUT porte la version de la liste lue (If-Match), sinon 412
  const tag = async () => (await api('tailnet', '/api/admin/users', { login: 'alice@exemple.fr' })).headers.get('etag');
  assert.equal((await api('tailnet', '/api/admin/users', { login: 'alice@exemple.fr', method: 'PUT', body: USERS })).status, 412);
  const put = async (body) => api('tailnet', '/api/admin/users', { login: 'alice@exemple.fr', method: 'PUT', body, headers: { 'If-Match': await tag() } });
  // Le propriétaire ne peut ni se retirer, ni perdre le login de sa requête, ni céder son rôle par erreur
  assert.equal((await put(USERS.slice(1) )).status, 400);
  assert.equal((await put([{ ...USERS[0], logins: ['autre@exemple.fr'] }, ...USERS.slice(1)] )).status, 400);
  assert.equal((await put([{ ...USERS[0], role: 'member' }, { ...USERS[1], role: 'owner' }] )).status, 400);

  const dave = { id: 'dave', name: 'Dave', role: 'member', mode: 'hosted', logins: ['dave@exemple.fr'] };
  const saved = await put([...USERS, dave] );
  assert.equal(saved.status, 200);
  assert.ok(existsSync(join(usersDir, 'dave', 'data-raw')));
  assert.equal((statSync(join(usersDir, 'dave', 'secrets')).mode & 0o777).toString(8), '700');
  // Droits explicites (ACL de DSM) : dossiers 755, users.json 644
  assert.equal((statSync(join(usersDir, 'dave')).mode & 0o777).toString(8), '755');
  assert.equal((statSync(join(usersDir, 'dave', 'data-raw')).mode & 0o777).toString(8), '755');
  assert.equal((statSync(join(usersDir, 'users.json')).mode & 0o777).toString(8), '644');
  assert.equal((await json(await api('tailnet', '/api/me', { login: 'dave@exemple.fr' }))).body.id, 'dave');
  // Liste périmée : lue avant un changement fait ailleurs (ici, Dave renommé), refusée au lieu d'annuler ce changement
  const stale = await tag();
  assert.equal((await api('tailnet', '/api/me', { login: 'dave@exemple.fr', method: 'PUT', body: { name: 'David' } })).status, 200);
  assert.equal((await api('tailnet', '/api/admin/users', { login: 'alice@exemple.fr', method: 'PUT', body: [...USERS, dave], headers: { 'If-Match': stale } })).status, 412);
  assert.equal(JSON.parse(readFileSync(join(usersDir, 'users.json'), 'utf8')).find((u) => u.id === 'dave').name, 'David');
  // Retiré : plus d'accès (ses données restent sur le disque)
  assert.equal((await put(USERS)).status, 200);
  assert.equal((await api('tailnet', '/api/me', { login: 'dave@exemple.fr' })).status, 403);
});

test('API : accord d’un proche hébergé, daté et gardé dans son dossier ; rien pour le propriétaire', async () => {
  const bob = { login: 'bob@exemple.fr' };
  assert.equal((await api('tailnet', '/api/me/consent', { ...bob, method: 'POST' })).status, 204);
  const { body } = await json(await api('tailnet', '/api/me', bob));
  assert.match(body.consent, /^\d{4}-\d{2}-\d{2}T/);
  assert.ok(existsSync(join(usersDir, 'bob', 'consent.json')));
  assert.equal((await api('tailnet', '/api/me/consent', { login: 'alice@exemple.fr', method: 'POST' })).status, 404);
  assert.equal((await json(await api('tailnet', '/api/me', { login: 'alice@exemple.fr' }))).body.consent, undefined);
});

test('API : chacun renomme son propre compte (PUT /api/me), rien d’autre', async () => {
  const bob = { login: 'bob@exemple.fr', method: 'PUT' };
  const ok = await json(await api('tailnet', '/api/me', { ...bob, body: { name: ' Bobby ' } }));
  assert.equal(ok.status, 200);
  assert.equal(ok.body.name, 'Bobby');
  assert.equal(ok.body.role, 'member');
  const users = JSON.parse(readFileSync(join(usersDir, 'users.json'), 'utf8'));
  assert.equal(users.find((u) => u.id === 'bob').name, 'Bobby');
  assert.equal(users.find((u) => u.id === 'alice').name, 'Alice');
  assert.equal((await api('tailnet', '/api/me', { ...bob, body: { name: 'Bob', role: 'owner' } })).status, 400);
  assert.equal((await api('tailnet', '/api/me', { ...bob, body: { name: '' } })).status, 400);
  assert.equal((await api('tailnet', '/api/me', { ...bob, body: { name: 'Bob' }, headers: { 'X-RunStat': '' } })).status, 403);
  // Réseau local : lecture seule
  assert.equal((await api('lan', '/api/me', { method: 'PUT', body: { name: 'Alice' } })).status, 403);
  assert.equal((await api('tailnet', '/api/me', { ...bob, body: { name: 'Bob' } })).status, 200);
});

test('API : invitation d’un proche local-first et réinitialisation, propriétaire par le tailnet seulement', async () => {
  const owner = { login: 'alice@exemple.fr', method: 'POST' };
  // Sans accès public configuré
  assert.equal((await api('tailnet', '/api/admin/invitations', { ...owner, body: { id: 'erin', name: 'Erin' } })).status, 503);
  const fresh = await startApp('tailnet', accountsLoader(usersDir, null), new RunQueue({ start: () => 0 }), {
    appUrl: 'https://app.example/runstat/', publicUrl: 'https://nas.tailxxxx.ts.net:8443',
  });
  const at = (path, opts) => fetch(`http://127.0.0.1:${fresh.address().port}${path}`, {
    method: opts.method ?? 'GET',
    headers: { 'Tailscale-User-Login': opts.login, 'X-RunStat': 'sync', 'Content-Type': 'application/json', ...(opts.etag && { 'If-Match': opts.etag }) },
    body: opts.body && JSON.stringify(opts.body),
  });
  try {
    assert.equal((await at('/api/admin/invitations', { login: 'bob@exemple.fr', method: 'POST', body: { id: 'erin', name: 'Erin' } })).status, 403);
    assert.equal((await api('lan', '/api/admin/invitations', { method: 'POST', body: { id: 'erin', name: 'Erin' } })).status, 403);
    const r = await at('/api/admin/invitations', { ...owner, body: { id: 'erin', name: 'Erin' } });
    assert.equal(r.status, 201);
    const { link } = await r.json();
    const u = new URL(link);
    assert.equal(`${u.origin}${u.pathname}`, 'https://app.example/runstat/rejoindre');
    const frag = new URLSearchParams(u.hash.slice(1));
    assert.equal(frag.get('nas'), 'https://nas.tailxxxx.ts.net:8443');
    const auth = new AuthStore(usersDir);
    assert.equal(auth.findCode(frag.get('code'), 'invite').userId, 'erin');
    const erin = JSON.parse(readFileSync(join(usersDir, 'users.json'), 'utf8')).find((x) => x.id === 'erin');
    assert.deepEqual(erin, { id: 'erin', name: 'Erin', role: 'member', mode: 'local', logins: [] });
    // Compte hébergé : pas d'invitation local-first
    assert.equal((await at('/api/admin/invitations', { ...owner, body: { id: 'bob' } })).status, 400);
    // Réinitialisation : ancien lien caduc, nouveau lien
    const reset = await at('/api/admin/users/erin/reset', owner);
    assert.equal(reset.status, 200);
    assert.equal(auth.findCode(frag.get('code'), 'invite'), null);
    const code2 = new URLSearchParams(new URL((await reset.json()).link).hash.slice(1)).get('code');
    assert.equal(auth.findCode(code2, 'invite').userId, 'erin');
    assert.equal((await at('/api/admin/users/bob/reset', owner)).status, 404);
    // Compte retiré de la liste : plus rien ne vaut
    const list = JSON.parse(readFileSync(join(usersDir, 'users.json'), 'utf8')).filter((x) => x.id !== 'erin');
    const etag = (await at('/api/admin/users', { login: 'alice@exemple.fr' })).headers.get('etag');
    assert.equal((await at('/api/admin/users', { login: 'alice@exemple.fr', method: 'PUT', body: list, etag })).status, 200);
    assert.equal(auth.findCode(code2, 'invite'), null);
  } finally {
    fresh.close();
  }
});

// ---------- migration ----------

test('migration : à blanc sans rien toucher, puis déplacement sans perte, idempotente', () => {
  const dest = mkdtempSync(join(tmpdir(), 'runstat-nas-'));
  const script = join(repo, 'scripts/migrate-users.sh');
  try {
    mkdirSync(join(dest, 'data-raw/details'), { recursive: true });
    writeFileSync(join(dest, 'data-raw/records.txt'), 'activités');
    writeFileSync(join(dest, 'data-raw/details/part-1.jsonl'), '{}\n');
    mkdirSync(join(dest, 'html/data'), { recursive: true });
    writeFileSync(join(dest, 'html/data/coros.json'), '{}');
    writeFileSync(join(dest, 'html/index.html'), '<html>');
    mkdirSync(join(dest, 'secrets'));
    writeFileSync(join(dest, 'secrets/coros-tokens.json'), '{"refresh_token":"x"}');
    const run = (...args) => spawnSync('sh', [script, dest, ...args], { encoding: 'utf8' });

    assert.notEqual(run('--owner', 'Alice', '--login', 'a@b.fr').status, 0);
    assert.notEqual(run('--owner', 'alice', '--login', 'pas-un-login').status, 0);
    assert.notEqual(run('--owner', 'alice', '--login', 'a@b.fr', '--name', 'A"B').status, 0);

    const dry = run('--owner', 'alice', '--login', 'Alice@Exemple.fr', '--name', 'Alice');
    assert.equal(dry.status, 0, dry.stderr);
    assert.match(dry.stdout, /À blanc/);
    assert.ok(existsSync(join(dest, 'data-raw/records.txt')) && !existsSync(join(dest, 'users')));

    const done = run('--owner', 'alice', '--login', 'Alice@Exemple.fr', '--name', 'Alice', '--apply');
    assert.equal(done.status, 0, done.stderr);
    assert.equal(readFileSync(join(dest, 'users/alice/data-raw/records.txt'), 'utf8'), 'activités');
    assert.ok(existsSync(join(dest, 'users/alice/data-raw/details/part-1.jsonl')));
    assert.equal(readFileSync(join(dest, 'users/alice/snapshot/coros.json'), 'utf8'), '{}');
    assert.ok(existsSync(join(dest, 'html/index.html')));
    assert.equal(existsSync(join(dest, 'data-raw')), false);
    assert.equal((statSync(join(dest, 'users/alice/secrets')).mode & 0o777).toString(8), '700');
    assert.equal((statSync(join(dest, 'users')).mode & 0o777).toString(8), '755');
    assert.equal((statSync(join(dest, 'users/alice')).mode & 0o777).toString(8), '755');
    assert.equal((statSync(join(dest, 'users/users.json')).mode & 0o777).toString(8), '644');
    assert.equal((statSync(join(dest, 'users/alice/secrets/coros-tokens.json')).mode & 0o777).toString(8), '600');
    // users.json valide pour le service, login en minuscules
    const users = validateUsers(JSON.parse(readFileSync(join(dest, 'users/users.json'), 'utf8')));
    assert.deepEqual(users, [{ id: 'alice', name: 'Alice', role: 'owner', mode: 'hosted', logins: ['alice@exemple.fr'] }]);
    // Sauvegarde complète hors des volumes
    const backup = done.stdout.match(/Sauvegarde : .*\/(migration-[\d-]+)/)[1];
    assert.equal((statSync(join(dest, backup)).mode & 0o777).toString(8), '700');
    assert.equal(readFileSync(join(dest, backup, 'data-raw/records.txt'), 'utf8'), 'activités');
    assert.ok(existsSync(join(dest, backup, 'secrets/coros-tokens.json')));

    const again = run('--owner', 'alice', '--login', 'a@b.fr', '--apply');
    assert.equal(again.status, 0);
    assert.match(again.stdout, /Déjà migré/);
  } finally {
    rmSync(dest, { recursive: true, force: true });
  }
});

// ---------- export et suppression (RGPD) ----------

test('export : zip des données du compte de la requête, sans secrets ni données d’un autre', async () => {
  const { openZip, blobSource } = await import('#engine/archive/zip.ts');
  mkdirSync(join(usersDir, 'bob', 'data-raw', 'fit'), { recursive: true });
  writeFileSync(join(usersDir, 'bob', 'data-raw', 'fit', '7.fit'), 'FIT de Bob');
  mkdirSync(join(usersDir, 'bob', 'secrets'), { recursive: true });
  writeFileSync(join(usersDir, 'bob', 'secrets', 'coros-tokens.json'), '{"refresh_token":"SECRET-BOB"}');
  const res = await api('tailnet', '/api/export', { login: 'bob@exemple.fr' });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-disposition'), /runstat-bob-\d{4}-\d{2}-\d{2}\.zip/);
  const blob = new Blob([await res.arrayBuffer()]);
  const zip = await openZip(blobSource(blob));
  const names = zip.entries.map((e) => e.name);
  assert.ok(names.includes('data-raw/fit/7.fit') && names.includes('snapshot/coros.json') && names.includes('LISEZMOI.txt'));
  assert.ok(!names.some((n) => n.includes('secrets') || n.includes('coros-tokens')));
  assert.equal(new TextDecoder().decode(await zip.read(zip.entries.find((e) => e.name === 'snapshot/coros.json'))), '{"owner":"bob"}');
  assert.ok(!new TextDecoder().decode(new Uint8Array(await blob.arrayBuffer())).includes('SECRET-BOB'));
  // Le propriétaire n'exporte que ses propres données
  const mine = await openZip(blobSource(new Blob([await (await api('tailnet', '/api/export', { login: 'alice@exemple.fr' })).arrayBuffer()])));
  assert.ok(!mine.entries.some((e) => e.name.includes('7.fit')));
});

test('zone lan en lecture seule : écritures, export, connexions et Club refusés ; le tailnet les accepte', async () => {
  const locked = [
    ['GET', '/api/export'],
    ['PUT', '/api/strava/client'],
    ['PUT', '/api/garmin/key'],
    ['DELETE', '/api/garmin/key'],
    ['GET', '/api/strava/connect'],
    ['GET', '/api/coros/connect'],
    ['GET', '/api/google/connect'],
    ['POST', '/api/strava/archive'],
    ['GET', '/api/social'],
    ['GET', '/api/social/export'],
    ['DELETE', '/api/plans/g1'],
    ['DELETE', '/api/results/123'],
    ['PUT', '/api/sources'],
    ['POST', '/api/plans/g1/coros'],
    ['POST', '/api/fit?days=60'],
  ];
  const call = (zone, method, path) =>
    fetch(`${base[zone]}${path}`, {
      method,
      redirect: 'manual',
      headers: { 'Tailscale-User-Login': 'alice@exemple.fr', 'X-RunStat': 'sync', 'Content-Type': 'application/json' },
      body: method === 'PUT' ? '{}' : undefined,
    });
  for (const [method, path] of locked) {
    const res = await call('lan', method, path);
    assert.equal(res.status, 403, `${method} ${path} en lan`);
    assert.match((await res.json()).error, /Tailscale/);
  }
  // Tailnet : jamais le refus de zone (COROS et l'archive feraient des appels réseau : exclus)
  for (const [method, path] of locked.filter(([, p]) => p !== '/api/coros/connect' && p !== '/api/strava/archive')) {
    const res = await call('tailnet', method, path);
    const text = await res.text();
    assert.ok(!/réseau local non protégé/.test(text), `${method} ${path} en tailnet`);
  }
  // Lecture seule en lan : la lecture reste ouverte, toute écriture est refusée (saisie, synchro, tracé d'une sortie)
  assert.equal((await api('lan', '/api/goals')).status, 200);
  for (const [method, path] of [['PUT', '/api/goals'], ['PUT', '/api/athlete'], ['POST', '/api/sync'], ['POST', '/api/fit?id=123'], ['PUT', '/api/me'], ['PUT', '/api/push']]) {
    assert.equal((await call('lan', method, path)).status, 403, `${method} ${path} en lan`);
  }
  assert.equal((await api('lan', '/api/sync')).status, 200);
  // Les callbacks n'écrivent rien sans state valide, quelle que soit la zone
  for (const path of ['/api/strava/callback', '/api/coros/callback', '/api/google/callback']) {
    const res = await fetch(`${base.lan}${path}?code=x&state=inventé`, { redirect: 'manual' });
    assert.ok(res.status === 302 && /refus/.test(res.headers.get('location') ?? ''), path);
  }
});

test('suppression : un proche hébergé efface son compte, jamais celui d’un autre ni celui du propriétaire', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'runstat-suppr-'));
  writeFileSync(join(dir, 'users.json'), JSON.stringify(USERS));
  const accounts = accountsLoader(dir, null);
  for (const id of ['alice', 'bob']) mkdirSync(userPaths(accounts(), { id }).raw, { recursive: true });
  writeFileSync(join(dir, 'bob', 'data-raw', 'goals.json'), '[]');
  const queue = new RunQueue({ start: () => 0 });
  const zones = { lan: await startApp('lan', accounts, queue), tailnet: await startApp('tailnet', accounts, queue) };
  const del = (zone, login, confirm) =>
    fetch(`http://127.0.0.1:${zones[zone].address().port}/api/account`, {
      method: 'DELETE',
      headers: { 'Tailscale-User-Login': login, 'X-RunStat': 'sync', 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm }),
    });
  try {
    assert.equal((await del('tailnet', 'alice@exemple.fr', 'alice')).status, 403);
    assert.equal((await del('lan', 'bob@exemple.fr', 'bob')).status, 403);
    // Alice ne peut viser Bob : la confirmation doit être son propre identifiant
    assert.equal((await del('tailnet', 'alice@exemple.fr', 'bob')).status, 403);
    assert.equal((await del('tailnet', 'bob@exemple.fr', 'alice')).status, 400);
    assert.ok(existsSync(join(dir, 'bob', 'data-raw', 'goals.json')));
    const ok = await del('tailnet', 'bob@exemple.fr', 'bob');
    assert.equal(ok.status, 200);
    assert.equal(existsSync(join(dir, 'bob')), false);
    assert.ok(existsSync(join(dir, 'alice', 'data-raw')));
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'users.json'), 'utf8')).map((u) => u.id), ['alice', 'carol']);
    // Plus de compte : plus d'accès
    assert.equal((await fetch(`http://127.0.0.1:${zones.tailnet.address().port}/api/me`, { headers: { 'Tailscale-User-Login': 'bob@exemple.fr' } })).status, 403);
  } finally {
    for (const s of Object.values(zones)) s.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Proches : retirer un proche local-first révoque son accès et met sa sauvegarde en suppression douce', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'runstat-retrait-'));
  writeFileSync(join(dir, 'users.json'), JSON.stringify(USERS));
  mkdirSync(join(dir, 'carol', 'backup', 'manifests'), { recursive: true });
  const accounts = accountsLoader(dir, null);
  const server = await startApp('tailnet', accounts, new RunQueue({ start: () => 0 }));
  try {
    const url = `http://127.0.0.1:${server.address().port}/api/admin/users`;
    const etag = (await fetch(url, { headers: { 'Tailscale-User-Login': 'alice@exemple.fr' } })).headers.get('etag');
    const res = await fetch(url, {
      method: 'PUT',
      headers: { 'Tailscale-User-Login': 'alice@exemple.fr', 'X-RunStat': 'sync', 'Content-Type': 'application/json', 'If-Match': etag },
      body: JSON.stringify(USERS.filter((u) => u.id !== 'carol')),
    });
    assert.equal(res.status, 200);
    assert.equal(existsSync(join(dir, 'carol', 'backup')), false);
    assert.ok(readdirSync(join(dir, 'carol')).some((f) => f.startsWith('backup-supprimee-')));
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

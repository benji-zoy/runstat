// Chronologies des sorties (comparaison de tracés) : GET /api/data/timelines/<clé>.json.gz (app.mjs) sert le fichier de la
// zone snapshot du compte de la requête, jamais celui d'un autre ; noms hors du format refusés. Vrai serveur HTTP.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { gzipSync, gunzipSync } from 'node:zlib';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { accountsLoader, userPaths } from './accounts.mjs';
import { createApp } from './app.mjs';
import { RunQueue } from './queue.mjs';
import { stravaConnectRoutes } from './strava-connect.mjs';
import { oauthConnectRoutes } from './oauth-connect.mjs';

const USERS = [
  { id: 'alice', name: 'Alice', role: 'owner', mode: 'hosted', logins: ['alice@exemple.fr'] },
  { id: 'bob', name: 'Bob', role: 'member', mode: 'hosted', logins: ['bob@exemple.fr'] },
];
const silent = { log() {}, warn() {}, error() {} };
let dir, server, base;
const points = (owner) => [[0, 0, 45, 5, 100, 140], [10, 3, 45.0001, 5, 100, owner === 'bob' ? 150 : 141]];

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'runstat-timeline-'));
  writeFileSync(join(dir, 'users.json'), JSON.stringify(USERS));
  const accounts = accountsLoader(dir, null);
  for (const id of ['alice', 'bob']) {
    const p = userPaths(accounts(), { id });
    mkdirSync(join(p.snapshot, 'timelines'), { recursive: true });
    writeFileSync(join(p.snapshot, 'coros.json'), '{}');
  }
  const snap = (id) => userPaths(accounts(), { id }).snapshot;
  writeFileSync(join(snap('bob'), 'timelines', '100003.json.gz'), gzipSync(JSON.stringify(points('bob'))));
  writeFileSync(join(snap('bob'), 'timelines', 'strava-42.json.gz'), gzipSync(JSON.stringify(points('bob'))));
  writeFileSync(join(snap('bob'), 'timelines', 'index.json'), '{}');
  writeFileSync(join(snap('alice'), 'timelines', '100004.json.gz'), gzipSync(JSON.stringify(points('alice'))));
  const origins = ['https://nas.tailxxxx.ts.net'];
  const app = createApp({
    zone: 'tailnet', accounts, queue: new RunQueue({ start: () => 0 }), strava: stravaConnectRoutes({ origins, log: silent }),
    oauth: oauthConnectRoutes({ origins, log: silent }), log: silent,
  });
  server = createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server?.close();
  rmSync(dir, { recursive: true, force: true });
});

const get = (path, login, headers = {}) => fetch(base + path, { headers: { 'Tailscale-User-Login': login, ...headers } });

test('chronologie : celle du compte de la requête, en gzip, avec ETag', async () => {
  const res = await get('/api/data/timelines/100003.json.gz', 'bob@exemple.fr');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/gzip');
  assert.equal(res.headers.get('content-encoding'), null);
  assert.deepEqual(JSON.parse(gunzipSync(Buffer.from(await res.arrayBuffer()))), points('bob'));
  assert.equal((await get('/api/data/timelines/strava-42.json.gz', 'bob@exemple.fr')).status, 200);
  const etag = res.headers.get('etag');
  assert.equal((await get('/api/data/timelines/100003.json.gz', 'bob@exemple.fr', { 'If-None-Match': etag })).status, 304);
});

test('chronologie : cloisonnée par compte, noms hors format refusés', async () => {
  // Alice ne lit pas la chronologie de Bob (absente de sa zone), ni l'inverse
  assert.equal((await get('/api/data/timelines/100003.json.gz', 'alice@exemple.fr')).status, 404);
  assert.equal((await get('/api/data/timelines/100004.json.gz', 'bob@exemple.fr')).status, 404);
  assert.equal((await get('/api/data/timelines/100004.json.gz', 'alice@exemple.fr')).status, 200);
  assert.equal((await get('/api/data/timelines/100003.json.gz', 'eve@exemple.fr')).status, 403);
  for (const name of ['index.json', 'strava:42.json.gz', '..%2F..%2Fbob%2Fsnapshot%2Fcoros.json', '100003.json', 'abc.json.gz']) {
    assert.equal((await get(`/api/data/timelines/${name}`, 'bob@exemple.fr')).status, 404, name);
  }
  assert.equal((await fetch(`${base}/api/data/timelines/100003.json.gz`, { method: 'DELETE', headers: { 'Tailscale-User-Login': 'bob@exemple.fr', 'X-RunStat': 'sync' } })).status, 405);
});

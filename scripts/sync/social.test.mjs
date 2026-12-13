// Amis (social.mjs, social-store.mjs) : codes, demande puis acceptation, demande croisée, cloisonnement (un non-ami ne lit
// rien), carte gardée sans les parties décochées, retrait, suppression de compte, ménage ; mêmes routes par le site du NAS
// (/api/social, compte de la zone) et par l'API publique (/social, session d'un compte local-first). Données fictives.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { accountsLoader } from './accounts.mjs';
import { createApp } from './app.mjs';
import { createPublicApi } from './public-api.mjs';
import { RunQueue } from './queue.mjs';
import { stravaConnectRoutes } from './strava-connect.mjs';
import { oauthConnectRoutes } from './oauth-connect.mjs';
import { AuthStore } from './auth-store.mjs';
import { SocialStore } from './social-store.mjs';
import { normalizeFriendCode, validateCard } from '#engine/social/card.ts';

const USERS = [
  { id: 'alice', name: 'Alice', role: 'owner', mode: 'hosted', logins: ['alice@exemple.fr'] },
  { id: 'bob', name: 'Bob', role: 'member', mode: 'hosted', logins: ['bob@exemple.fr'] },
  { id: 'dan', name: 'Dan', role: 'member', mode: 'hosted', logins: ['dan@exemple.fr'] },
  { id: 'carol', name: 'Carol', role: 'member', mode: 'local', logins: [] },
];
const APP = 'https://app.example';
const silent = { log() {}, warn() {}, error() {} };

const CARD = {
  v: 1,
  updatedAt: '2026-12-01T10:00:00.000Z',
  records: {
    sex: 'M',
    level: 'R2',
    races: [{ distM: 10000, sec: 2400, date: '2026-05-01', level: 'R2', world: 66.1 }],
    efforts: [{ distM: 5000, sec: 1150, date: '2026-06-01', world: 66.4 }],
    predicted: [{ key: '10k', sec: 2380 }],
  },
  volume: { days: [{ d: '2026-11-30', km: 10.2, min: 55, dplus: 80, runs: 1 }], weeks: [{ w: '2026-11-24', km: 40, min: 220, dplus: 300, runs: 4 }], streakWeeks: 12 },
  matrix: { branches: [{ id: 'endurance', score: 70, scoreThen: 60, abs: 55 }] },
};

let usersDir, servers, token;
const base = {};

before(async () => {
  usersDir = mkdtempSync(join(tmpdir(), 'runstat-social-'));
  writeFileSync(join(usersDir, 'users.json'), JSON.stringify(USERS));
  const accounts = accountsLoader(usersDir, null);
  const queue = new RunQueue({ start: () => 0 });
  const listen = (handler) => new Promise((r) => { const s = createServer(handler); s.listen(0, '127.0.0.1', () => r(s)); });
  const app = (zone) => createApp({ zone, accounts, queue, strava: stravaConnectRoutes({ origins: [], log: silent }), oauth: oauthConnectRoutes({ origins: [], log: silent }), log: silent });
  servers = {
    tailnet: await listen(app('tailnet')),
    lan: await listen(app('lan')),
    public: await listen(createPublicApi({ accounts, usersDir, appOrigins: [APP], log: silent })),
  };
  for (const [k, s] of Object.entries(servers)) base[k] = `http://127.0.0.1:${s.address().port}`;
  token = new AuthStore(usersDir).createSession('carol', 'test');
});

after(() => {
  for (const s of Object.values(servers)) s.close();
  rmSync(usersDir, { recursive: true, force: true });
});

/** Requête d'un compte hébergé (login Tailscale) ou de Carol (local-first, session de l'API publique) */
async function as(who, method, path, body) {
  const pub = who === 'carol';
  const headers = pub ? { Authorization: `Bearer ${token}`, Origin: APP } : { 'Tailscale-User-Login': `${who}@exemple.fr`, 'X-RunStat': 'sync' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const url = pub ? `${base.public}/social${path || '/'}` : `${base.tailnet}/api/social${path}`;
  const res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, body: res.status === 204 ? null : await res.json() };
}

test('code d’ami : forme canonique, saisie tolérante', () => {
  assert.equal(normalizeFriendCode('abcd-efgh'), 'ABCDEFGH');
  assert.equal(normalizeFriendCode(' a1b2 c3d4 '), 'A1B2C3D4');
  assert.equal(normalizeFriendCode('ILOO-1234'), '11001234');
  assert.equal(normalizeFriendCode('ABCD-EFG'), null);
  assert.equal(normalizeFriendCode('ABCD-EFGU'), null);
  assert.equal(normalizeFriendCode(42), null);
});

test('carte : champs inconnus retirés, valeurs bornées', () => {
  const c = validateCard({ ...CARD, name: 'x', records: { ...CARD.records, gps: [1, 2], races: [{ ...CARD.records.races[0], lat: 45.1 }] } });
  assert.equal('name' in c, false);
  assert.equal('gps' in c.records, false);
  assert.equal('lat' in c.records.races[0], false);
  assert.throws(() => validateCard({ ...CARD, v: 2 }));
  assert.throws(() => validateCard({ ...CARD, volume: { ...CARD.volume, days: [{ d: '30/11/2026', km: 1, min: 1, dplus: 0, runs: 1 }] } }));
  assert.throws(() => validateCard({ ...CARD, records: { ...CARD.records, level: '<b>' } }));
});

test('amis : demande, acceptation, cartes visibles des seuls amis, entre hébergé et local-first', async () => {
  const a = await as('alice', 'GET', '');
  assert.equal(a.status, 200);
  assert.match(a.body.me.code, /^[0-9A-HJKMNP-TV-Z]{8}$/);
  assert.deepEqual(a.body.share, { records: false, volume: false, matrix: false });
  const c = await as('carol', 'GET', '');
  assert.equal(c.status, 200);

  // Code inconnu, propre code
  assert.equal((await as('bob', 'POST', '/requests', { code: 'ZZZZ-ZZZZ' })).status, 404);
  assert.equal((await as('alice', 'POST', '/requests', { code: a.body.me.code })).status, 400);

  // Bob demande Alice (code saisi en minuscules, avec un tiret)
  const code = a.body.me.code.toLowerCase().replace(/^(.{4})/, '$1-');
  const req = await as('bob', 'POST', '/requests', { code });
  assert.equal(req.body.status, 'pending');
  assert.deepEqual((await as('alice', 'GET', '')).body.incoming.map((x) => x.id), ['bob']);
  assert.deepEqual((await as('bob', 'GET', '')).body.outgoing.map((x) => x.name), ['Alice']);
  // Pas encore amis : rien à lire
  assert.equal((await as('bob', 'GET', '/friends/alice/card')).status, 404);
  assert.equal((await as('alice', 'POST', '/requests/bob/accept')).status, 200);
  assert.deepEqual((await as('bob', 'GET', '')).body.friends.map((x) => x.id), ['alice']);

  // Carol (local-first) demande Alice ; Alice demande Carol aussi : amitié tout de suite
  assert.equal((await as('carol', 'POST', '/requests', { code: a.body.me.code })).body.status, 'pending');
  assert.equal((await as('alice', 'POST', '/requests', { code: c.body.me.code })).body.status, 'friends');

  // Carte : rien de partagé → refusée ; partage des records seulement → le reste n'est pas gardé
  assert.equal((await as('alice', 'PUT', '/card', CARD)).status, 409);
  assert.equal((await as('alice', 'PUT', '/share', { records: true, volume: false, matrix: false })).status, 200);
  assert.equal((await as('alice', 'PUT', '/share', { records: true, gps: true })).status, 400);
  assert.equal((await as('alice', 'PUT', '/card', CARD)).status, 200);
  const stored = JSON.parse(readFileSync(join(usersDir, 'social', 'cards', 'alice.json'), 'utf8'));
  assert.deepEqual(Object.keys(stored).sort(), ['records', 'updatedAt', 'v']);
  assert.equal(statSync(join(usersDir, 'social')).mode & 0o777, 0o700);
  assert.equal(statSync(join(usersDir, 'social', 'cards', 'alice.json')).mode & 0o777, 0o600);

  // Bob et Carol lisent la carte d'Alice ; Dan (pas ami) ne lit rien
  assert.equal((await as('bob', 'GET', '/friends/alice/card')).body.card.records.level, 'R2');
  const cards = await as('carol', 'GET', '/cards');
  assert.deepEqual(cards.body.map((x) => [x.id, x.name, !!x.card]), [['alice', 'Alice', true]]);
  assert.equal((await as('dan', 'GET', '/friends/alice/card')).status, 404);
  assert.deepEqual((await as('dan', 'GET', '/cards')).body, []);
  assert.equal((await as('dan', 'GET', '/friends/nobody/card')).status, 404);

  // Nouveau code : l'ancien ne marche plus
  const fresh = await as('alice', 'POST', '/code');
  assert.notEqual(fresh.body.me.code, a.body.me.code);
  assert.equal((await as('dan', 'POST', '/requests', { code: a.body.me.code })).status, 404);

  // Une partie décochée : retirée aussitôt de la carte gardée
  await as('alice', 'PUT', '/share', { records: true, volume: true, matrix: false });
  await as('alice', 'PUT', '/card', CARD);
  await as('alice', 'PUT', '/share', { records: true, volume: false, matrix: false });
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(usersDir, 'social', 'cards', 'alice.json'), 'utf8'))).sort(), ['records', 'updatedAt', 'v']);

  // Tout décoché : carte effacée
  await as('alice', 'PUT', '/share', { records: false, volume: false, matrix: false });
  assert.equal(existsSync(join(usersDir, 'social', 'cards', 'alice.json')), false);
  assert.equal((await as('bob', 'GET', '/friends/alice/card')).body.card, null);

  // Retrait : fini pour les deux
  assert.equal((await as('bob', 'DELETE', '/friends/alice')).status, 200);
  assert.deepEqual((await as('alice', 'GET', '')).body.friends.map((x) => x.id), ['carol']);
  assert.equal((await as('bob', 'DELETE', '/friends/alice')).status, 404);

  // Demande refusée
  await as('dan', 'POST', '/requests', { code: fresh.body.me.code });
  assert.equal((await as('alice', 'DELETE', '/requests/dan')).status, 200);
  assert.deepEqual((await as('dan', 'GET', '')).body.outgoing, []);
});

test('amis : réseau local = compte du propriétaire ; sans session publique, 401 ; carte trop grosse refusée', async () => {
  const lan = await fetch(`${base.lan}/api/social`);
  assert.equal(lan.status, 200);
  assert.equal((await lan.json()).me.id, 'alice');
  assert.equal((await fetch(`${base.public}/social/`, { headers: { Origin: APP } })).status, 401);
  const big = { ...CARD, volume: { ...CARD.volume, days: Array(2000).fill(CARD.volume.days[0]) } };
  await as('bob', 'PUT', '/share', { records: true, volume: true, matrix: true });
  assert.equal((await as('bob', 'PUT', '/card', big)).status, 400);
  // Au-delà de 256 Kio : connexion coupée en cours d'envoi (readBody), ou refus
  const huge = await fetch(`${base.tailnet}/api/social/card`, {
    method: 'PUT',
    headers: { 'Tailscale-User-Login': 'bob@exemple.fr', 'X-RunStat': 'sync', 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...CARD, pad: 'x'.repeat(300_000) }),
  }).then((r) => r.status, () => 'coupé');
  assert.ok(huge === 'coupé' || huge >= 400);
  assert.equal(existsSync(join(usersDir, 'social', 'cards', 'bob.json')), false);
});

test('compte supprimé ou retiré : code, liens, choix et carte effacés', async () => {
  const store = new SocialStore(usersDir);
  await as('dan', 'GET', '');
  await as('dan', 'PUT', '/share', { records: true, volume: false, matrix: false });
  await as('dan', 'PUT', '/card', CARD);
  await as('dan', 'POST', '/requests', { code: store.code('bob') });
  assert.equal(existsSync(join(usersDir, 'social', 'cards', 'dan.json')), true);
  store.prune(USERS.filter((u) => u.id !== 'dan').map((u) => u.id));
  assert.equal(existsSync(join(usersDir, 'social', 'cards', 'dan.json')), false);
  assert.equal(store.links('bob').some((l) => l.a === 'dan' || l.b === 'dan'), false);
  assert.equal('dan' in JSON.parse(readFileSync(join(usersDir, 'social', 'codes.json'), 'utf8')), false);
  assert.equal('dan' in JSON.parse(readFileSync(join(usersDir, 'social', 'share.json'), 'utf8')), false);
});

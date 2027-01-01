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
import { validateTrace } from '#engine/social/trace.ts';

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
  assert.deepEqual(a.body.share, { records: false, volume: false, matrix: false, career: false });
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

test('amis : réseau local refusé (adresse Tailscale seulement) ; sans session publique, 401 ; carte trop grosse refusée', async () => {
  for (const [method, path] of [['GET', ''], ['GET', '/export'], ['PUT', '/share'], ['POST', '/code'], ['PUT', '/traces/x']]) {
    const lan = await fetch(`${base.lan}/api/social${path}`, { method, headers: { 'X-RunStat': 'sync', 'Content-Type': 'application/json' }, body: method === 'GET' ? undefined : '{}' });
    assert.equal(lan.status, 403, `${method} ${path} en lan`);
  }
  assert.equal((await fetch(`${base.public}/social/`, { headers: { Origin: APP } })).status, 401);
  const big = { ...CARD, volume: { ...CARD.volume, days: Array(2000).fill(CARD.volume.days[0]) } };
  await as('bob', 'PUT', '/share', { records: true, volume: true, matrix: true });
  assert.equal((await as('bob', 'PUT', '/card', big)).status, 400);
  // Au-delà de 256 Kio : connexion coupée en cours d'envoi (readBody), ou refus
  const huge = await fetch(`${base.tailnet}/api/social/card`, {
    method: 'PUT',
    headers: { 'Tailscale-User-Login': 'bob@exemple.fr', 'X-RunStat': 'sync', 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...CARD, pad: 'x'.repeat(400_000) }),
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

// ---------- tracés de course partagés ----------

/** Chronologie fictive d'une boucle de 3 km au format du moteur (avec FC en sixième valeur) */
const timeline = (n = 300) => Array.from({ length: n }, (_, i) => [i * 10, i * 3, 45.1 + i * 0.00009, 5.7 + i * 0.00005, 200 + (i % 7), 150 + (i % 5)]);
const TRACE = { v: 1, event: 'Boucle du Test', date: '2026-10-04', distanceKm: 3, officialSec: 900, race: true, timeline: timeline() };

test('tracé : seule une course déclarée, FC retirée, champs inconnus écartés', () => {
  const t = validateTrace({ ...TRACE, name: 'x', lat: 1 });
  assert.equal(t.race, true);
  assert.equal('name' in t, false);
  assert.ok(t.timeline.every((p) => p.length === 5));
  assert.throws(() => validateTrace({ ...TRACE, race: false }), /course déclarée/);
  assert.throws(() => validateTrace({ ...TRACE, race: undefined }));
  assert.throws(() => validateTrace({ ...TRACE, race: 'true' }));
  assert.throws(() => validateTrace({ ...TRACE, timeline: [...timeline(30), [0, 0, null, null, null]] }));
  assert.throws(() => validateTrace({ ...TRACE, timeline: timeline(30).reverse() }));
});

test('tracés : refus sans drapeau race, FC absente une fois stocké, non-ami → 404, retrait d’un ami', async () => {
  // Une sortie d'entraînement n'est pas partageable
  assert.equal((await as('alice', 'PUT', '/traces/aaa111', { ...TRACE, race: false })).status, 400);
  const { race, ...noFlag } = TRACE;
  assert.equal((await as('alice', 'PUT', '/traces/aaa111', noFlag)).status, 400);
  assert.equal((await as('alice', 'PUT', '/traces/bad..id', TRACE)).status, 404);
  assert.deepEqual((await as('alice', 'GET', '/traces')).body, []);

  const put = await as('alice', 'PUT', '/traces/aaa111', TRACE);
  assert.equal(put.status, 200);
  assert.deepEqual(put.body.map((t) => [t.id, t.event, t.distanceKm, t.officialSec]), [['aaa111', 'Boucle du Test', 3, 900]]);
  const file = join(usersDir, 'social', 'traces', 'alice', 'aaa111.json');
  const stored = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(stored.timeline.length, 300);
  assert.ok(stored.timeline.every((p) => p.length === 5), 'la FC n’est jamais gardée');
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(statSync(join(usersDir, 'social', 'traces', 'alice')).mode & 0o777, 0o700);

  // Carol (amie d'Alice, local-first) lit l'index et le tracé ; Bob et Dan (pas amis) : 404 comme un compte inconnu
  const idx = await as('carol', 'GET', '/friends/alice/traces');
  assert.deepEqual(idx.body.traces.map((t) => t.id), ['aaa111']);
  assert.deepEqual(idx.body.traces[0].start, [45.1, 5.7]);
  const one = await as('carol', 'GET', '/friends/alice/traces/aaa111');
  assert.equal(one.status, 200);
  assert.equal(one.body.timeline.length, 300);
  assert.equal(JSON.stringify(one.body).includes('hr'), false);
  assert.equal((await as('bob', 'GET', '/friends/alice/traces')).status, 404);
  assert.equal((await as('bob', 'GET', '/friends/alice/traces/aaa111')).status, 404);
  assert.equal((await as('carol', 'GET', '/friends/alice/traces/inconnu')).status, 404);
  assert.equal((await as('carol', 'GET', '/friends/alice/traces/index')).status, 404);

  // Carol partage aussi, par l'API publique ; Alice lit
  assert.equal((await as('carol', 'PUT', '/traces/ccc333', TRACE)).status, 200);
  assert.equal((await as('alice', 'GET', '/friends/carol/traces/ccc333')).status, 200);

  // Retrait de l'amitié : plus de lecture
  assert.equal((await as('alice', 'DELETE', '/friends/carol')).status, 200);
  assert.equal((await as('carol', 'GET', '/friends/alice/traces/aaa111')).status, 404);
  assert.equal((await as('alice', 'GET', '/friends/carol/traces')).status, 404);
  // Mes tracés restent à moi
  assert.equal((await as('carol', 'GET', '/traces')).body.length, 1);

  // Ne plus partager
  assert.equal((await as('alice', 'DELETE', '/traces/aaa111')).status, 200);
  assert.equal(existsSync(file), false);
  assert.equal((await as('alice', 'DELETE', '/traces/aaa111')).status, 404);
});

test('tracés : 50 au plus par compte, 300 Kio au plus par tracé', async () => {
  for (let i = 0; i < 50; i++) assert.equal((await as('bob', 'PUT', `/traces/t${i}`, TRACE)).status, 200, `tracé ${i}`);
  assert.equal((await as('bob', 'PUT', '/traces/t50', TRACE)).status, 409);
  // Remplacer un tracé existant reste possible
  assert.equal((await as('bob', 'PUT', '/traces/t0', TRACE)).status, 200);
  assert.equal((await as('bob', 'GET', '/traces')).body.length, 50);
  assert.equal((await as('bob', 'DELETE', '/traces/t49')).status, 200);
  assert.equal((await as('bob', 'PUT', '/traces/t50', TRACE)).status, 200);
  // Trop gros : refusé par la validation (8 000 points ≈ 320 Ko) ou coupé en cours d'envoi (corps au-delà de la limite)
  const gros = await as('dan', 'PUT', '/traces/gros', { ...TRACE, timeline: timeline(8000) }).then((r) => r.status, () => 'coupé');
  assert.ok(gros === 'coupé' || gros === 400, String(gros));
  assert.equal(existsSync(join(usersDir, 'social', 'traces', 'dan', 'gros.json')), false);
});

test('compte supprimé ou retiré : ses tracés aussi', async () => {
  const store = new SocialStore(usersDir);
  assert.equal(existsSync(join(usersDir, 'social', 'traces', 'bob')), true);
  store.prune(USERS.filter((u) => u.id !== 'bob').map((u) => u.id));
  assert.equal(existsSync(join(usersDir, 'social', 'traces', 'bob')), false);
  assert.equal(store.traces('bob').length, 0);
  assert.equal(existsSync(join(usersDir, 'social', 'traces', 'carol')), true);
  store.forget('carol');
  assert.equal(existsSync(join(usersDir, 'social', 'traces', 'carol')), false);
});

// ---------- défis et encouragements ----------

async function befriend(x, y) {
  const code = (await as(y, 'GET', '')).body.me.code;
  const r = await as(x, 'POST', '/requests', { code });
  if (r.body.status === 'pending') await as(y, 'POST', `/requests/${x}/accept`);
}
const inDays = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const CH = { title: 'Défi de décembre', metric: 'km', start: inDays(-1), end: inDays(29), target: 100 };

test('défi : validation, visible des amis du créateur seulement, rejoindre, quitter, supprimer', async () => {
  await befriend('alice', 'bob');
  await befriend('alice', 'carol');
  assert.equal((await as('alice', 'POST', '/challenges', { ...CH, metric: 'vitesse' })).status, 400);
  assert.equal((await as('alice', 'POST', '/challenges', { ...CH, end: inDays(200) })).status, 400, '90 jours au plus');
  assert.equal((await as('alice', 'POST', '/challenges', { ...CH, end: inDays(-5) })).status, 400);
  assert.equal((await as('alice', 'POST', '/challenges', { ...CH, title: '<b>' + 'x'.repeat(70) })).status, 400);
  assert.equal((await as('alice', 'POST', '/challenges', { ...CH, metric: 'best:10000', target: 5 })).status, 400);
  const made = await as('alice', 'POST', '/challenges', { ...CH, evil: 1 });
  assert.equal(made.status, 200);
  const c = made.body[0];
  assert.deepEqual([c.title, c.metric, c.ownerName, c.members.map((m) => m.id)], ['Défi de décembre', 'km', 'Alice', ['alice']]);
  assert.equal('evil' in c, false);
  // Bob (ami) le voit et le rejoint ; Dan (pas ami) ne le voit pas et ne peut pas le rejoindre
  assert.equal((await as('bob', 'GET', '/challenges')).body.length, 1);
  assert.equal((await as('dan', 'GET', '/challenges')).body.length, 0);
  assert.equal((await as('dan', 'POST', `/challenges/${c.id}/join`)).status, 404);
  assert.deepEqual((await as('bob', 'POST', `/challenges/${c.id}/join`)).body[0].members.map((m) => m.id), ['alice', 'bob']);
  // Seul le créateur le supprime
  assert.equal((await as('bob', 'DELETE', `/challenges/${c.id}`)).status, 404);
  assert.deepEqual((await as('bob', 'DELETE', `/challenges/${c.id}/join`)).body[0].members.map((m) => m.id), ['alice']);
  // Plus amis : le défi n'est plus visible, la participation tombe
  await as('bob', 'POST', `/challenges/${c.id}/join`);
  await as('alice', 'DELETE', '/friends/bob');
  assert.equal((await as('bob', 'GET', '/challenges')).body.length, 0);
  assert.deepEqual((await as('alice', 'GET', '/challenges')).body[0].members.map((m) => m.id), ['alice']);
  assert.equal((await as('alice', 'DELETE', `/challenges/${c.id}`)).status, 200);
  assert.equal((await as('alice', 'GET', '/challenges')).body.length, 0);
  // 10 défis au plus par créateur
  for (let i = 0; i < 10; i++) assert.equal((await as('alice', 'POST', '/challenges', CH)).status, 200);
  assert.equal((await as('alice', 'POST', '/challenges', CH)).status, 409);
});

test('encouragements : amis seulement, une réaction par élément, retirée avec l’amitié', async () => {
  const item = 'race:10000:2026-05-01';
  assert.equal((await as('dan', 'PUT', '/reactions', { to: 'alice', item, kind: 'heart' })).status, 404, 'pas ami');
  assert.equal((await as('carol', 'PUT', '/reactions', { to: 'alice', item, kind: 'poop' })).status, 400);
  assert.equal((await as('carol', 'PUT', '/reactions', { to: 'alice', item: '../x', kind: 'heart' })).status, 400);
  assert.equal((await as('carol', 'PUT', '/reactions', { to: 'alice', item, kind: 'heart' })).status, 204);
  assert.equal((await as('carol', 'PUT', '/reactions', { to: 'alice', item, kind: 'flame' })).status, 204);
  const mine = (await as('alice', 'GET', '/reactions')).body;
  assert.deepEqual(mine.received.map((r) => [r.from, r.name, r.item, r.kind]), [['carol', 'Carol', item, 'flame']]);
  assert.deepEqual((await as('carol', 'GET', '/reactions')).body.given.map((r) => [r.to, r.kind]), [['alice', 'flame']]);
  // Retirer
  assert.equal((await as('carol', 'PUT', '/reactions', { to: 'alice', item, kind: null })).status, 204);
  assert.equal((await as('alice', 'GET', '/reactions')).body.received.length, 0);
  // Fin d'amitié : réactions effacées
  await as('carol', 'PUT', '/reactions', { to: 'alice', item, kind: 'bolt' });
  await as('alice', 'DELETE', '/friends/carol');
  assert.equal((await as('alice', 'GET', '/reactions')).body.received.length, 0);
});

test('réactions : le plafond ne bloque pas pour toujours, les plus vieilles sont oubliées', () => {
  const dir = mkdtempSync(join(tmpdir(), 'runstat-reactions-'));
  let t = Date.UTC(2026, 0, 1);
  const store = new SocialStore(dir, () => t);
  try {
    for (let i = 0; i < 600; i++) store.react('carol', 'alice', `week:${i}`, 'heart');
    assert.throws(() => store.react('carol', 'alice', 'week:600', 'heart'), /trop de réactions/);
    t += 181 * 86_400_000;
    store.react('carol', 'alice', 'week:600', 'heart');
    assert.deepEqual(store.reactions().map((r) => r.item), ['week:600']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('compte retiré : ses défis et réactions aussi', async () => {
  const store = new SocialStore(usersDir);
  assert.ok(store.challenges().some((c) => c.owner === 'alice'));
  store.forget('alice');
  assert.equal(store.challenges().some((c) => c.owner === 'alice'), false);
  assert.equal(store.reactions().some((r) => r.from === 'alice' || r.to === 'alice'), false);
});

test('export du Club : tout ce que le serveur garde du compte, rien des autres, aussi dans le zip du site', async () => {
  await befriend('dan', 'alice');
  assert.equal((await as('dan', 'PUT', '/traces/ddd444', TRACE)).status, 200);
  const made = await as('dan', 'POST', '/challenges', { ...CH, title: 'Défi de Dan' });
  await as('alice', 'POST', `/challenges/${made.body[0].id}/join`);
  await as('dan', 'PUT', '/share', { records: true, volume: false, matrix: false });
  await as('dan', 'PUT', '/card', { ...CARD, volume: undefined, matrix: undefined });
  assert.equal((await as('dan', 'PUT', '/reactions', { to: 'alice', item: 'week:2026-11-23', kind: 'flame' })).status, 204);
  assert.equal((await as('alice', 'PUT', '/reactions', { to: 'dan', item: 'trace:ddd444', kind: 'heart' })).status, 204);

  const r = await as('dan', 'GET', '/export');
  assert.equal(r.status, 200);
  const x = r.body;
  assert.equal(x.format, 'runstat-club-v1');
  assert.equal(x.me.id, 'dan');
  assert.deepEqual(x.friends.map((f) => f.id), ['alice']);
  assert.deepEqual(x.traces.map((t) => [t.id, t.event, t.timeline.length]), [['ddd444', 'Boucle du Test', 300]]);
  assert.deepEqual(x.challenges.map((c) => [c.title, c.members.map((m) => m.id)]), [['Défi de Dan', ['dan', 'alice']]]);
  assert.deepEqual(x.reactionsGiven.map((g) => [g.to, g.kind]), [['alice', 'flame']]);
  assert.deepEqual(x.reactionsReceived.map((g) => [g.from, g.fromName, g.kind]), [['alice', 'Alice', 'heart']]);
  assert.ok(x.card.records, 'sa carte telle que les amis la lisent');
  // Rien d'un autre compte : ni sa carte, ni ses tracés, ni ses autres défis
  const text = JSON.stringify(x);
  assert.ok(!text.includes('aaa111') && !text.includes('"owner":"alice"'));
  // Un compte non ami ne reçoit que ses propres données
  assert.deepEqual((await as('bob', 'GET', '/export')).body.friends, []);
  // L'export du site (zip) l'embarque
  const { openZip, blobSource } = await import('#engine/archive/zip.ts');
  const res = await fetch(`${base.tailnet}/api/export`, { headers: { 'Tailscale-User-Login': 'dan@exemple.fr' } });
  const zip = await openZip(blobSource(new Blob([await res.arrayBuffer()])));
  const club = zip.entries.find((e) => e.name === 'club/club.json');
  assert.ok(club);
  assert.equal(JSON.parse(new TextDecoder().decode(await zip.read(club))).traces[0].id, 'ddd444');
});

test('défi pour soi seul : jamais montré aux amis, personne ne peut le rejoindre', async () => {
  await befriend('bob', 'dan');
  assert.equal((await as('bob', 'POST', '/challenges', { ...CH, solo: 'oui' })).status, 400);
  const made = await as('bob', 'POST', '/challenges', { ...CH, title: 'Pour moi', solo: true });
  assert.equal(made.status, 200);
  const c = made.body.find((x) => x.title === 'Pour moi');
  assert.equal(c.solo, true);
  assert.deepEqual(c.members.map((m) => m.id), ['bob']);
  // Dan (ami de Bob) ne le voit pas et ne peut ni le rejoindre ni le supprimer
  assert.equal((await as('dan', 'GET', '/challenges')).body.some((x) => x.title === 'Pour moi'), false);
  assert.equal((await as('dan', 'POST', `/challenges/${c.id}/join`)).status, 404);
  assert.equal((await as('dan', 'DELETE', `/challenges/${c.id}`)).status, 404);
  // Bob le garde, l'exporte, le supprime
  assert.equal((await as('bob', 'GET', '/challenges')).body.some((x) => x.id === c.id), true);
  assert.equal((await as('bob', 'GET', '/export')).body.challenges.some((x) => x.id === c.id), true);
  assert.equal((await as('bob', 'DELETE', `/challenges/${c.id}`)).status, 200);
});

test('ancienneté : partie de la carte gardée seulement si cochée, bornée et sans date', async () => {
  const career = { years: [{ n: 1, km: 900, min: 5400, dplus: 6000, runs: 140, efforts: [{ distM: 5000, sec: 1300 }], races: [], date: '2020-01-01' }, { n: 2, partial: true, km: 100, min: 600, dplus: 500, runs: 20, efforts: [], races: [] }] };
  await as('alice', 'PUT', '/share', { records: true, volume: false, matrix: false, career: true });
  assert.equal((await as('alice', 'PUT', '/card', { ...CARD, career })).status, 200);
  const stored = JSON.parse(readFileSync(join(usersDir, 'social', 'cards', 'alice.json'), 'utf8'));
  assert.deepEqual(stored.career.years.map((y) => [y.n, y.km, y.partial ?? false]), [[1, 900, false], [2, 100, true]]);
  assert.equal(JSON.stringify(stored).includes('2020-01-01'), false, 'champ inconnu écarté');
  assert.equal((await as('alice', 'PUT', '/card', { ...CARD, career: { years: [{ ...career.years[0], km: -1 }] } })).status, 400);
  // Décochée : retirée aussitôt
  await as('alice', 'PUT', '/share', { records: true, volume: false, matrix: false, career: false });
  assert.equal('career' in JSON.parse(readFileSync(join(usersDir, 'social', 'cards', 'alice.json'), 'utf8')), false);
});

const COACH = {
  v: 1,
  updatedAt: '2026-12-01T10:00:00.000Z',
  weeks: [{ w: '2026-11-30', km: 30, min: 180, runs: 3, planned: 3, done: 2, missed: 1 }],
  recent: [{ date: '2026-11-30', type: 'easy', min: 60, km: 10, state: 'done', effort: 6, pain: 'calf' }],
  upcoming: [{ date: '2026-12-03', type: 'long', min: 90 }],
  race: { name: '10 km du Lac', date: '2027-03-01', confidence: 55 },
};

test('accès coach : ami accordé seulement, ressenti retiré, retrait, amitié finie, compte retiré', async () => {
  const store = new SocialStore(usersDir);
  const file = join(usersDir, 'social', 'coach', 'carol.json');
  const friends = async (a, b) => {
    const code = (await as(b, 'GET', '')).body.me.code;
    await as(a, 'POST', '/requests', { code });
    await as(b, 'POST', `/requests/${a}/accept`);
  };
  await friends('alice', 'carol');
  await friends('bob', 'carol');

  // Éteint par défaut : rien à envoyer, rien à lire, pas de 403 révélateur
  assert.equal((await as('carol', 'PUT', '/coach-data', COACH)).status, 409);
  assert.equal((await as('alice', 'GET', '/friends/carol/coach')).status, 404);
  assert.deepEqual((await as('alice', 'GET', '/athletes')).body, []);
  assert.equal((await as('carol', 'PUT', '/coach/dan', { health: true })).status, 404);

  assert.equal((await as('carol', 'PUT', '/coach/alice', { health: true })).status, 200);
  assert.equal((await as('carol', 'PUT', '/coach/bob', {})).status, 200);
  assert.equal((await as('carol', 'PUT', '/coach-data', { ...COACH, weight: 60, recent: [{ ...COACH.recent[0], hr: 150 }] })).status, 200);
  assert.deepEqual(store.coachCard('carol'), COACH);
  assert.equal(statSync(file).mode & 0o777, 0o600);

  const seen = await as('alice', 'GET', '/friends/carol/coach');
  assert.deepEqual(seen.body.card, COACH);
  assert.equal((await as('alice', 'GET', '/athletes')).body.length, 1);
  assert.deepEqual((await as('alice', 'GET', '')).body.coach.athletes, ['carol']);
  // Bob : accès sans santé ; Dan (non ami) et un compte inconnu : 404
  const bob = (await as('bob', 'GET', '/friends/carol/coach')).body.card.recent[0];
  assert.equal('pain' in bob || 'effort' in bob, false);
  assert.equal((await as('dan', 'GET', '/friends/carol/coach')).status, 404);
  assert.equal((await as('alice', 'GET', '/friends/personne/coach')).status, 404);
  // La carte d'ami reste à part
  assert.equal((await as('alice', 'GET', '/friends/carol/card')).body.card, null);
  assert.deepEqual((await as('carol', 'GET', '/export')).body.coach.data, COACH);

  // Ressenti décoché : retiré aussitôt du fichier
  await as('carol', 'PUT', '/coach/alice', { health: false });
  assert.doesNotMatch(readFileSync(file, 'utf8'), /calf|effort/);

  await as('carol', 'DELETE', '/coach/alice');
  assert.equal((await as('alice', 'GET', '/friends/carol/coach')).status, 404);
  assert.ok(existsSync(file));
  // Amitié finie : accord retiré, plus aucun accord, fichier effacé
  await as('bob', 'DELETE', '/friends/carol');
  assert.equal((await as('bob', 'GET', '/friends/carol/coach')).status, 404);
  assert.equal(existsSync(file), false);
  await friends('bob', 'carol');
  assert.equal((await as('bob', 'GET', '/friends/carol/coach')).status, 404);

  // Compte oublié : comme athlète et comme coach
  await as('carol', 'PUT', '/coach/alice', {});
  await as('carol', 'PUT', '/coach-data', COACH);
  store.forget('alice');
  assert.deepEqual(store.coachGrants('carol'), {});
  assert.equal(existsSync(file), false);
  await friends('alice', 'carol');
  await as('carol', 'PUT', '/coach/alice', {});
  await as('carol', 'PUT', '/coach-data', COACH);
  store.prune(['alice', 'bob', 'dan']);
  assert.equal(existsSync(file), false);
  assert.deepEqual(store.coachAthletes('alice'), []);
});

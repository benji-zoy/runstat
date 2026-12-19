// Zone publique (public-api.mjs, webauthn.mjs, auth-store.mjs, backup-store.mjs) : CORS et origines, invitations, passkeys
// (clés ES256 et RS256 générées par node:crypto, attestation « none »), sessions et ré-authentification, sauvegarde opaque
// cloisonnée et versionnée, relais Google et Garmin, limites de débit. Vrai serveur HTTP sur un port libre, dossiers temporaires.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { accountsLoader } from './accounts.mjs';
import { AuthStore } from './auth-store.mjs';
import { BackupStore, gcAllBackups } from './backup-store.mjs';
import { createPublicApi, envUrl, ipKey } from './public-api.mjs';
import { decodeCbor, verifyRegistration, WebAuthnError } from './webauthn.mjs';

const APP = 'https://app.example';
const RP = 'app.example';
const USERS = [
  { id: 'alice', name: 'Alice', role: 'owner', mode: 'hosted', logins: ['alice@exemple.fr'] },
  { id: 'carol', name: 'Carol', role: 'member', mode: 'local', logins: [] },
  { id: 'dave', name: 'Dave', role: 'member', mode: 'local', logins: [] },
  { id: 'erin', name: 'Erin', role: 'member', mode: 'local', logins: [] },
  { id: 'frank', name: 'Frank', role: 'member', mode: 'local', logins: [] },
];
const b64 = (b) => Buffer.from(b).toString('base64url');
const sha = (d) => createHash('sha256').update(d).digest();

// ---------- CBOR et authentificateur factices ----------

function cbor(v) {
  const head = (major, n) => {
    if (n < 24) return Buffer.from([(major << 5) | n]);
    if (n < 256) return Buffer.from([(major << 5) | 24, n]);
    if (n < 65536) return Buffer.from([(major << 5) | 25, n >> 8, n & 255]);
    const b = Buffer.alloc(5);
    b[0] = (major << 5) | 26;
    b.writeUInt32BE(n, 1);
    return b;
  };
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  if (typeof v === 'string') return Buffer.concat([head(3, Buffer.byteLength(v)), Buffer.from(v)]);
  if (Array.isArray(v)) return Buffer.concat([head(4, v.length), ...v.map(cbor)]);
  if (v instanceof Map) return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
  throw new Error('type');
}

/** Authentificateur : une clé (ES256 ou RS256), un identifiant, un compteur */
function authenticator(alg = -7, { counter = 0 } = {}) {
  const { publicKey, privateKey } = alg === -7 ? generateKeyPairSync('ec', { namedCurve: 'P-256' }) : generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = publicKey.export({ format: 'jwk' });
  const cose =
    alg === -7
      ? new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]])
      : new Map([[1, 3], [3, -257], [-1, Buffer.from(jwk.n, 'base64url')], [-2, Buffer.from(jwk.e, 'base64url')]]);
  const id = randomBytes(32);
  const a = { id: b64(id), counter, cose, privateKey };
  const authData = ({ rpId = RP, flags = 0x05, attested = false, coseKey = cose } = {}) => {
    const c = Buffer.alloc(4);
    c.writeUInt32BE(a.counter);
    const parts = [sha(rpId), Buffer.from([attested ? flags | 0x40 : flags]), c];
    if (attested) {
      const len = Buffer.alloc(2);
      len.writeUInt16BE(id.length);
      parts.push(Buffer.alloc(16), len, id, cbor(coseKey));
    }
    return Buffer.concat(parts);
  };
  const clientData = (type, challenge, { origin = APP, crossOrigin = false } = {}) =>
    Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin }));
  a.create = (challenge, opts = {}) => ({
    id: a.id,
    response: {
      clientDataJSON: b64(clientData('webauthn.create', challenge, opts)),
      attestationObject: b64(cbor(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData({ ...opts, attested: true })]]))),
    },
  });
  a.get = (challenge, opts = {}) => {
    const ad = authData(opts);
    const cd = clientData('webauthn.get', challenge, opts);
    return {
      id: a.id,
      response: { clientDataJSON: b64(cd), authenticatorData: b64(ad), signature: b64(sign('sha256', Buffer.concat([ad, sha(cd)]), privateKey)), userHandle: '' },
    };
  };
  return a;
}

// ---------- serveur ----------

let dir;
let server;
let base;
let now = Date.UTC(2026, 9, 24, 12);
let logs = [];
let googleCalls = [];
let garminCalls = [];
const GARMIN_KEY = 'cle-personnelle-garmin-0123456789';
const GARMIN_JWT = `${b64('{"alg":"none"}')}.${b64(JSON.stringify({ exp: 2_000_000_000 }))}.sig`;
const GARMIN_FIT = new Uint8Array(3000).fill(7);
GARMIN_FIT.set([...'.FIT'].map((c) => c.charCodeAt(0)), 8);
const garminGate = { open: null, wait: null };
garminGate.wait = new Promise((r) => (garminGate.open = r));
/** Garmin simulé : jeton contre la clé, liste d'activités, fichier d'origine (octets quelconques), profil hors liste */
const fakeGarmin = async (url, init) => {
  const u = new URL(url);
  const auth = new Headers(init?.headers).get('authorization');
  garminCalls.push({ path: u.pathname + u.search, auth, method: init?.method ?? 'GET' });
  if (u.pathname.endsWith('/personal-api-key/token')) return auth === `ApiKey ${GARMIN_KEY}` ? new Response(GARMIN_JWT) : new Response('', { status: 401 });
  if (auth !== `Bearer ${GARMIN_JWT}`) return new Response('', { status: 401 });
  if (u.pathname === '/activitylist-service/activities/search/activities')
    return new Response(JSON.stringify([{ activityId: 42, activityName: 'Sortie', startTimeLocal: '2026-10-20 08:00:00', activityType: { typeKey: 'running' }, distance: 10000, movingDuration: 3000 }]), { headers: { 'content-type': 'application/json;charset=UTF-8' } });
  if (u.pathname === '/download-service/files/activity/42') return new Response(GARMIN_FIT, { headers: { 'content-type': 'application/x-zip-compressed' } });
  if (u.pathname === '/download-service/files/activity/43') return new Response('<html>', { headers: { 'content-type': 'text/html' } });
  // Téléchargement lent : retenu jusqu'à `garminGate.open()`
  if (u.pathname === '/download-service/files/activity/44') return garminGate.wait.then(() => new Response(GARMIN_FIT, { headers: { 'content-type': 'application/x-zip-compressed' } }));
  return new Response('', { status: 404 });
};
const fakeFetch = async (url, init) => {
  if (String(url).startsWith('https://personal.connectapi.garmin.com')) return fakeGarmin(String(url), init);
  googleCalls.push({ url, body: Object.fromEntries(new URLSearchParams(String(init.body))) });
  return new Response(JSON.stringify({ access_token: 'G-ACCESS', expires_in: 3599, refresh_token: 'G-REFRESH', scope: 's', token_type: 'Bearer', id_token: 'à filtrer' }), { status: 200 });
};

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'runstat-public-'));
  writeFileSync(join(dir, 'users.json'), JSON.stringify(USERS));
  mkdirSync(join(dir, 'alice', 'secrets'), { recursive: true });
  writeFileSync(join(dir, 'alice', 'secrets', 'google-client.json'), JSON.stringify({ web: { client_id: 'gid', client_secret: 'GSECRET' } }));
  const api = createPublicApi({
    accounts: accountsLoader(dir, null),
    usersDir: dir,
    appOrigins: [APP],
    googleRedirects: [`${APP}/runstat/connexion/google`],
    quotaBytes: 200_000,
    log: { log: (m) => logs.push(m), error: (m) => logs.push(m) },
    now: () => now,
    fetch: fakeFetch,
  });
  server = createServer(api);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server?.close();
  rmSync(dir, { recursive: true, force: true });
});

let ipCounter = 0;
/** Requête depuis l'appli (Origin), IP différente à chaque fois sauf `ip` */
async function call(method, path, { body, token, headers = {}, origin = APP, ip, raw } = {}) {
  const h = { 'X-Real-IP': ip ?? `198.51.100.${++ipCounter % 250}`, ...headers };
  if (origin) h.Origin = origin;
  if (token) h.Authorization = `Bearer ${token}`;
  if (body !== undefined && !raw) h['Content-Type'] = 'application/json';
  const res = await fetch(`${base}${path}`, { method, headers: h, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, body: json, headers: res.headers };
}
const auth = () => new AuthStore(dir, () => now);

/** Invitation complète : passkey enregistrée, jeton de session */
async function join_(userId, a = authenticator()) {
  const { code } = auth().createCode(userId, 'invite');
  const opts = await call('POST', '/auth/invitation/options', { body: { code } });
  assert.equal(opts.status, 200, JSON.stringify(opts.body));
  const reg = await call('POST', '/auth/invitation/register', { body: { code, credential: a.create(opts.body.challenge), label: 'Test' } });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  return { token: reg.body.token, a, opts: opts.body };
}

// ---------- CORS et périmètre ----------

test('CORS : origine de l’appli seulement, pré-vérification, rien d’autre que /auth, /backup, /relay', async () => {
  const pre = await call('OPTIONS', '/backup/manifest', { headers: { 'Access-Control-Request-Method': 'PUT' } });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-origin'), APP);
  assert.match(pre.headers.get('access-control-allow-headers'), /authorization/);
  assert.match(pre.headers.get('vary'), /Origin/);
  assert.equal((await call('OPTIONS', '/backup/manifest', { origin: 'https://evil.example' })).status, 403);
  assert.equal((await call('OPTIONS', '/backup/manifest', { origin: null })).status, 400);
  const evil = await call('POST', '/auth/login/options', { origin: 'https://evil.example' });
  assert.equal(evil.status, 403);
  assert.equal(evil.headers.get('access-control-allow-origin'), null);
  // Aucune route du tableau de bord sur ce port
  for (const p of ['/api/sync', '/api/data/coros.json', '/data/coros.json', '/api/admin/users', '/']) assert.equal((await call('GET', p)).status, 404, p);
  // Client hors navigateur (pas d'Origin) : accepté, mais sans en-têtes CORS
  const cli = await call('POST', '/auth/login/options', { origin: null });
  assert.equal(cli.status, 200);
  assert.equal(cli.headers.get('access-control-allow-origin'), null);
});

// ---------- invitations et passkeys ----------

test('invitation : passkey créée, code à usage unique, identifiant WebAuthn aléatoire', async () => {
  const { code } = auth().createCode('carol', 'invite');
  const opts = await call('POST', '/auth/invitation/options', { body: { code } });
  assert.equal(opts.body.rp.id, RP);
  assert.notEqual(opts.body.user.id, 'carol');
  assert.deepEqual(opts.body.pubKeyCredParams.map((p) => p.alg), [-7, -257]);
  assert.equal(opts.body.authenticatorSelection.userVerification, 'required');
  assert.equal(opts.body.authenticatorSelection.residentKey, 'required');
  const a = authenticator();
  const reg = await call('POST', '/auth/invitation/register', { body: { code, credential: a.create(opts.body.challenge) } });
  assert.equal(reg.status, 201);
  assert.deepEqual(reg.body.user, { id: 'carol', name: 'Carol' });
  assert.match(reg.body.token, /^[\w-]{43}$/);
  // Code consommé
  assert.equal((await call('POST', '/auth/invitation/options', { body: { code } })).status, 400);
  // Rien en clair sur le disque
  const stored = readdirSync(join(dir, 'auth')).map((f) => readFileSyncSafe(join(dir, 'auth', f))).join('');
  assert.ok(!stored.includes(code) && !stored.includes(reg.body.token));
  assert.ok(!logs.join('\n').includes(reg.body.token) && !logs.join('\n').includes(code));
});

const readFileSyncSafe = (f) => (existsSync(f) ? readFileSync(f, 'utf8') : '');

test('invitation : expirée, compte hébergé, ou passkey non conforme → refusée', async () => {
  // Expirée (7 jours)
  const old = auth().createCode('dave', 'invite');
  now += 8 * 86_400_000;
  assert.equal((await call('POST', '/auth/invitation/options', { body: { code: old.code } })).status, 400);
  // Compte hébergé : pas d'accès public, même avec un code
  const hosted = auth().createCode('alice', 'invite');
  assert.equal((await call('POST', '/auth/invitation/options', { body: { code: hosted.code } })).status, 400);

  const tries = [
    ['origine', (a, c) => a.create(c, { origin: 'https://evil.example' }), /origine/],
    ['rpId', (a, c) => a.create(c, { rpId: 'evil.example' }), /rpId/],
    ['page tierce', (a, c) => a.create(c, { crossOrigin: true }), /tierce/],
    ['sans vérification', (a, c) => a.create(c, { flags: 0x01 }), /vérification/],
  ];
  for (const [name, make, re] of tries) {
    const { code } = auth().createCode('dave', 'invite');
    const opts = await call('POST', '/auth/invitation/options', { body: { code } });
    const reg = await call('POST', '/auth/invitation/register', { body: { code, credential: make(authenticator(), opts.body.challenge) } });
    assert.equal(reg.status, 400, name);
    assert.match(reg.body.error, re, name);
    // Le code reste valable après un échec
    assert.equal((await call('POST', '/auth/invitation/options', { body: { code } })).status, 200, name);
  }
  // Algorithme non annoncé (Ed25519, -8)
  const a = authenticator();
  const ed = new Map([[1, 1], [3, -8], [-1, 6], [-2, randomBytes(32)]]);
  const { code } = auth().createCode('dave', 'invite');
  const opts = await call('POST', '/auth/invitation/options', { body: { code } });
  const cred = a.create(opts.body.challenge, { coseKey: ed });
  assert.throws(() => verifyRegistration(cred.response, { challenge: opts.body.challenge, origins: [APP] }), WebAuthnError);
  // Challenge rejoué : la demande est consommée au premier essai
  const ok = await call('POST', '/auth/invitation/register', { body: { code, credential: a.create(opts.body.challenge) } });
  assert.equal(ok.status, 201);
  const replay = await call('POST', '/auth/invitation/register', { body: { code, credential: a.create(opts.body.challenge) } });
  assert.equal(replay.status, 400);
});

test('connexion : ES256 et RS256, challenge à usage unique, compteur en recul refusé, compteur nul accepté', async () => {
  const es = authenticator(-7, { counter: 5 });
  await join_('carol', es);
  const rs = authenticator(-257);
  await join_('dave', rs);
  const login = async (a, opts) => {
    const o = await call('POST', '/auth/login/options');
    return { o, r: await call('POST', '/auth/login', { body: { credential: a.get(o.body.challenge, opts) } }) };
  };
  es.counter = 6;
  let { o, r } = await login(es);
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.user, { id: 'carol', name: 'Carol' });
  // Même challenge une seconde fois
  es.counter = 7;
  assert.equal((await call('POST', '/auth/login', { body: { credential: es.get(o.body.challenge) } })).status, 400);
  // Compteur en recul (clé clonée)
  es.counter = 3;
  ({ r } = await login(es));
  assert.equal(r.status, 400);
  assert.match(r.body.error, /compteur/);
  // RS256, compteur toujours nul (iCloud, Google)
  ({ r } = await login(rs));
  assert.equal(r.status, 200);
  ({ r } = await login(rs));
  assert.equal(r.status, 200);
  // Signature d'une autre clé
  const other = authenticator();
  const o2 = await call('POST', '/auth/login/options');
  const forged = { ...other.get(o2.body.challenge), id: rs.id };
  assert.equal((await call('POST', '/auth/login', { body: { credential: forged } })).status, 400);
});

test('session : déconnexion révoquée côté serveur ; lien de connexion sans ré-authentification n’ouvre rien de sensible', async () => {
  const { token, a } = await join_('carol');
  const me = await call('GET', '/auth/session', { token });
  assert.equal(me.status, 200);
  assert.equal(me.body.user.id, 'carol');
  assert.equal(me.body.stepUp, true);
  assert.equal((await call('GET', '/auth/session', { token: 'x'.repeat(43) })).status, 401);

  // Lien de connexion pour un second appareil (session neuve par passkey : ré-authentification valable)
  const link = await call('POST', '/auth/links', { token });
  assert.equal(link.status, 201);
  const second = await call('POST', '/auth/link', { body: { code: link.body.code } });
  assert.equal(second.status, 200);
  assert.equal((await call('POST', '/auth/link', { body: { code: link.body.code } })).status, 400);
  // Session ouverte par un lien (ou volée) : ni nouveau lien, ni suppression de la sauvegarde sans passkey
  const t2 = second.body.token;
  const denied = await call('POST', '/auth/links', { token: t2 });
  assert.equal(denied.status, 403);
  assert.equal(denied.body.stepUp, true);
  assert.equal((await call('DELETE', '/backup', { token: t2 })).status, 403);
  assert.equal((await call('POST', '/auth/credentials/options', { token: t2 })).status, 403);
  // Ré-authentification par la passkey du compte
  const so = await call('POST', '/auth/stepup/options', { token: t2 });
  assert.ok(so.body.allowCredentials.map((c) => c.id).includes(a.id));
  assert.equal((await call('POST', '/auth/stepup', { token: t2, body: { credential: a.get(so.body.challenge) } })).status, 204);
  assert.equal((await call('POST', '/auth/links', { token: t2 })).status, 201);
  // La ré-authentification expire au bout de 5 minutes
  now += 6 * 60_000;
  assert.equal((await call('POST', '/auth/links', { token: t2 })).status, 403);

  assert.equal((await call('DELETE', '/auth/session', { token })).status, 204);
  assert.equal((await call('GET', '/auth/session', { token })).status, 401);
  // Session d'un autre compte : jamais visible
  const dave = await join_('dave');
  const list = await call('GET', '/auth/session', { token: dave.token });
  assert.ok(list.body.sessions.every((s) => !me.body.sessions.some((x) => x.id === s.id)));
  // Réinitialisation par le propriétaire : tout est révoqué
  auth().revokeAll('dave');
  assert.equal((await call('GET', '/auth/session', { token: dave.token })).status, 401);
});

test('profil : nom du compte de la session changé dans users.json, rien d’autre', async () => {
  const { token } = await join_('erin');
  const ok = await call('PUT', '/auth/profile', { token, body: { name: '  Erin   la  rapide ' } });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.deepEqual(ok.body.user, { id: 'erin', name: 'Erin la rapide' });
  const users = JSON.parse(readFileSync(join(dir, 'users.json'), 'utf8'));
  assert.equal(users.find((u) => u.id === 'erin').name, 'Erin la rapide');
  assert.equal(users.find((u) => u.id === 'alice').name, 'Alice');
  assert.equal((await call('GET', '/auth/session', { token })).body.user.name, 'Erin la rapide');
  // Rôle, autre compte ou nom vide / balisé : refusés
  assert.equal((await call('PUT', '/auth/profile', { token, body: { name: 'X', role: 'owner' } })).status, 400);
  assert.equal((await call('PUT', '/auth/profile', { token, body: { name: 'X', id: 'alice' } })).status, 400);
  assert.equal((await call('PUT', '/auth/profile', { token, body: { name: '   ' } })).status, 400);
  assert.equal((await call('PUT', '/auth/profile', { token, body: { name: '<b>Erin</b>' } })).status, 400);
  assert.equal((await call('PUT', '/auth/profile', { token, body: { name: 'x'.repeat(61) } })).status, 400);
  assert.equal((await call('PUT', '/auth/profile', { body: { name: 'Pirate' } })).status, 401);
  assert.equal((await call('PUT', '/auth/profile', { token, body: { name: 'Erin' } })).status, 200);
  // Nom d'un autre compte (propriétaire, ami), même à la casse, aux accents ou à la ponctuation près : refusé (usurpation)
  for (const name of ['Alice', 'alice', 'ÄLICE', 'A.lice', 'Dave ', 'D a v e']) {
    const r = await call('PUT', '/auth/profile', { token, body: { name } });
    assert.equal(r.status, 400, name);
  }
  assert.equal(JSON.parse(readFileSync(join(dir, 'users.json'), 'utf8')).find((u) => u.id === 'erin').name, 'Erin');
});

test('liens de connexion : 3 valides au plus par compte, un nouveau retire le plus ancien', () => {
  const a = auth();
  const links = [];
  for (let i = 0; i < 5; i++) {
    now += 1000;
    links.push(a.createCode('frank', 'link').code);
  }
  assert.equal(a.findCode(links[0], 'link'), null);
  assert.equal(a.findCode(links[1], 'link'), null);
  for (const c of links.slice(2)) assert.ok(a.findCode(c, 'link'));
  // Les liens des autres comptes ne sont pas touchés
  const other = a.createCode('dave', 'link').code;
  now += 1000;
  a.createCode('frank', 'link');
  assert.ok(a.findCode(other, 'link'));
});

test('corps JSON null ou non objet : 400, jamais 500', async () => {
  const { token } = await join_('frank');
  for (const [method, path, auth] of [
    ['POST', '/auth/login/options', false], ['POST', '/auth/login', false], ['POST', '/auth/invitation/options', false],
    ['POST', '/auth/invitation', false], ['POST', '/auth/link', false], ['PUT', '/auth/profile', true], ['POST', '/auth/stepup', true],
  ]) {
    for (const raw of ['null', '1', '"x"', '[]']) {
      const r = await call(method, path, { token: auth ? token : undefined, raw, headers: { 'Content-Type': 'application/json' } });
      assert.ok(r.status < 500, `${method} ${path} ${raw} → ${r.status}`);
    }
  }
});

// ---------- sauvegarde ----------

const objectId = (data) => createHash('sha256').update(data).digest('hex');

test('sauvegarde : objets opaques, versions contrôlées, cloisonnée par compte', async () => {
  const carol = await join_('carol');
  const dave = await join_('dave');
  const data = randomBytes(1000);
  const id = objectId(data);
  const manifest = (version, objects = [id]) => ({ version, header: { kdf: { name: 'PBKDF2-SHA256', iterations: 600000 } }, blob: b64(randomBytes(64)), objects });

  assert.equal((await call('GET', '/backup/manifest', { token: carol.token })).status, 404);
  assert.equal((await call('PUT', '/backup/manifest', { token: carol.token, body: manifest(1) })).status, 428);
  const missing = await call('PUT', '/backup/manifest', { token: carol.token, body: manifest(1), headers: { 'If-None-Match': '*' } });
  assert.equal(missing.status, 409);
  assert.deepEqual(missing.body.missing, [id]);
  assert.deepEqual((await call('POST', '/backup/objects/missing', { token: carol.token, body: { ids: [id] } })).body.missing, [id]);

  const put = await call('PUT', `/backup/objects/${id}`, { token: carol.token, raw: data, headers: { 'Content-Type': 'application/octet-stream' } });
  assert.equal(put.status, 201);
  assert.equal((await call('PUT', `/backup/objects/${id}`, { token: carol.token, raw: data, headers: { 'Content-Type': 'application/octet-stream' } })).status, 200);
  const v1 = await call('PUT', '/backup/manifest', { token: carol.token, body: manifest(1), headers: { 'If-None-Match': '*' } });
  assert.equal(v1.status, 201);
  assert.equal(v1.headers.get('etag'), '"v1"');

  // Écriture concurrente : version périmée → 412 avec la version actuelle
  const stale = await call('PUT', '/backup/manifest', { token: carol.token, body: manifest(1), headers: { 'If-None-Match': '*' } });
  assert.equal(stale.status, 412);
  assert.equal(stale.body.current, 1);
  assert.equal((await call('PUT', '/backup/manifest', { token: carol.token, body: manifest(3), headers: { 'If-Match': '"v1"' } })).status, 400);
  assert.equal((await call('PUT', '/backup/manifest', { token: carol.token, body: manifest(2), headers: { 'If-Match': '"v1"' } })).status, 201);
  const latest = await call('GET', '/backup/manifest', { token: carol.token });
  assert.equal(latest.body.version, 2);
  assert.deepEqual((await call('GET', '/backup/manifests', { token: carol.token })).body.map((m) => m.version), [1, 2]);
  const back = await fetch(`${base}/backup/objects/${id}`, { headers: { Authorization: `Bearer ${carol.token}`, Origin: APP } });
  assert.deepEqual(Buffer.from(await back.arrayBuffer()), data);

  // Dave ne voit rien de Carol
  assert.equal((await call('GET', '/backup/manifest', { token: dave.token })).status, 404);
  assert.equal((await call('GET', `/backup/objects/${id}`, { token: dave.token })).status, 404);
  assert.equal((await call('GET', '/backup/manifests/1', { token: dave.token })).status, 404);
  assert.equal((await call('GET', '/backup/manifest')).status, 401);

  // Objet tronqué, identifiant invalide, quota
  const short = await fetch(`${base}/backup/objects/${objectId('x')}`, { method: 'PUT', headers: { Authorization: `Bearer ${carol.token}`, 'Content-Length': '10' }, body: 'x' }).catch(() => null);
  assert.ok(!short || short.status >= 400);
  assert.equal((await call('PUT', '/backup/objects/abc', { token: carol.token, raw: 'x' })).status, 404);
  const big = randomBytes(250_000);
  assert.equal((await call('PUT', `/backup/objects/${objectId(big)}`, { token: carol.token, raw: big })).status, 507);
});

test('sauvegarde : dix envois vides ne suffisent pas à tout effacer (30 jours), puis ménage', () => {
  const base_ = join(dir, 'erin');
  const store = new BackupStore(base_, () => now);
  const data = Buffer.from('chiffré');
  const id = objectId(data);
  const tmp = store.tmpFile(id);
  writeFileSync(tmp, data);
  store.commitObject(id, tmp);
  // Le ménage compare la date du fichier à l'horloge simulée : l'aligner, sinon le test dépend de la date réelle
  utimesSync(join(store.dir, 'objects', id), new Date(now), new Date(now));
  store.putManifest({ version: 1, header: {}, blob: 'abc', objects: [id] }, null);
  for (let v = 2; v <= 11; v++) store.putManifest({ version: v, header: {}, blob: 'abc', objects: [] }, v - 1);
  store.gc();
  assert.ok(store.hasObject(id), 'objet du manifeste 1 gardé');
  assert.equal(store.list().length, 11);
  now += 31 * 86_400_000;
  store.gc();
  assert.equal(store.hasObject(id), false);
  assert.deepEqual(store.list().map((m) => m.version), [11]);
  // Suppression douce : récupérable 30 jours, et toujours comptée dans le quota jusque-là
  const before = store.usage();
  assert.ok(before > 0);
  assert.equal(store.softDelete(), true);
  assert.equal(store.latest(), null);
  assert.ok(readdirSync(base_).some((f) => f.startsWith('backup-supprimee-')));
  assert.equal(store.usage(), before);
  assert.equal(store.usage(), new BackupStore(base_, () => now).usage(), 'taille gardée entre deux instances');
  now += 31 * 86_400_000;
  new BackupStore(base_, () => now).gc();
  assert.ok(!readdirSync(base_).some((f) => f.startsWith('backup-supprimee-')));
  assert.equal(store.usage(), 0);
});

test('sauvegarde : liste par les résumés, ménage plus court quand le quota est atteint', () => {
  const base_ = join(dir, 'dave-quota');
  const store = new BackupStore(base_, () => now);
  for (let v = 1; v <= 3; v++) store.putManifest({ version: v, header: {}, blob: 'abc'.repeat(v), objects: [] }, v === 1 ? null : v - 1);
  assert.deepEqual(store.list().map((m) => [m.version, m.size]), [[1, 3], [2, 6], [3, 9]]);
  // Ancien manifeste sans résumé : lu une fois, résumé écrit
  rmSync(join(store.dir, 'manifests', '000000000001.meta.json'));
  assert.equal(store.list()[0].size, 3);
  assert.ok(existsSync(join(store.dir, 'manifests', '000000000001.meta.json')));
  const used = store.usage();
  store.putManifest({ version: 4, header: {}, blob: 'abcd', objects: [] }, 3);
  assert.ok(store.usage() > used, 'taille mise à jour sans tout reparcourir');
  now += 2 * 86_400_000;
  store.gc();
  assert.equal(store.list().length, 4, '30 jours par défaut');
  store.gc({ retention: 86_400_000 });
  assert.deepEqual(store.list().map((m) => m.version), [4]);
});

test('sauvegarde : suppression avec ré-authentification', async () => {
  const { token } = await join_('dave');
  const data = randomBytes(10);
  assert.equal((await call('PUT', `/backup/objects/${objectId(data)}`, { token, raw: data })).status, 201);
  const put = await call('PUT', '/backup/manifest', { token, body: { version: 1, header: {}, blob: 'abc', objects: [objectId(data)] }, headers: { 'If-None-Match': '*' } });
  assert.equal(put.status, 201);
  assert.equal((await call('DELETE', '/backup', { token })).status, 204);
  assert.equal((await call('GET', '/backup/manifest', { token })).status, 404);
});

test('client du moteur contre ce serveur : sauvegarde chiffrée, deux appareils, rien de lisible côté NAS', async () => {
  const { publicClient } = await import('#engine/backup/api.ts');
  const { syncBackup } = await import('#engine/backup/sync.ts');
  const { newDataKey, wrapKey, workKeys, unwrapKey } = await import('#engine/backup/crypto.ts');
  const { MemoryStore } = await import('#engine/storage/memory.ts');
  const { token } = await join_('dave');
  // Navigateur simulé : origine de l'appli, une IP
  const browserFetch = (url, init = {}) => fetch(url, { ...init, headers: { ...init.headers, Origin: APP, 'X-Real-IP': '198.51.100.200' } });
  const client = publicClient(base, () => token, browserFetch);
  const dataKey = newDataKey();
  const header = { v: 1, wraps: [await wrapKey(dataKey, 'phrase de Dave', 'passphrase')] };
  const keys = await workKeys(dataKey);
  const phone = new MemoryStore({ 'athlete.json': '{"hrMax":188,"note":"secret de Dave"}', 'fit/9.fit': randomBytes(120_000) });
  const r1 = await syncBackup({ raw: phone, api: client.backup, keys, account: 'dave', device: { id: 'tel', name: 'Téléphone' }, header });
  assert.equal(r1.version, 1);
  // Côté NAS : des tailles et des identifiants, rien de lisible
  const stored = join(dir, 'dave', 'backup');
  const all = readdirSync(join(stored, 'objects')).map((f) => readFileSync(join(stored, 'objects', f)).toString('latin1')).join('');
  const manifest = readdirSync(join(stored, 'manifests')).map((f) => readFileSync(join(stored, 'manifests', f), 'utf8')).join('');
  for (const secret of ['secret de Dave', 'hrMax', 'athlete.json', 'fit/9.fit']) assert.ok(!all.includes(secret) && !manifest.includes(secret), secret);

  // Second appareil : passkey existante → session, phrase de passe → clé, restauration
  const remote = await client.backup.getManifest();
  const keys2 = await workKeys(await unwrapKey(remote.header.wraps, 'phrase de Dave'));
  const laptop = new MemoryStore();
  const r2 = await syncBackup({ raw: laptop, api: client.backup, keys: keys2, account: 'dave', device: { id: 'pc', name: 'Portable' } });
  assert.equal(r2.downloaded, 2);
  assert.equal(new TextDecoder().decode(await laptop.read('athlete.json')), '{"hrMax":188,"note":"secret de Dave"}');
  await assert.rejects(() => unwrapKey(remote.header.wraps, 'mauvaise phrase'), /incorrecte/);
});

// ---------- relais ----------

test('relais Google : secret ajouté côté serveur, échanges prévus seulement, réponse filtrée', async () => {
  const { token } = await join_('carol');
  googleCalls = [];
  const redirect = `${APP}/runstat/connexion/google`;
  const verifier = 'v'.repeat(43);
  const bad = [
    [{ grant_type: 'client_credentials' }, /grant_type/],
    [{ grant_type: 'authorization_code', code: 'c', code_verifier: verifier, redirect_uri: 'https://evil.example/cb' }, /retour/],
    [{ grant_type: 'authorization_code', code: 'c', redirect_uri: redirect }, /PKCE/],
  ];
  for (const [body, re] of bad) {
    const r = await call('POST', '/relay/google/token', { token, body });
    assert.equal(r.status, 400);
    assert.match(r.body.error, re);
  }
  assert.equal(googleCalls.length, 0);
  assert.equal((await call('POST', '/relay/google/token', { body: { grant_type: 'refresh_token', refresh_token: 'r' } })).status, 401);
  // Identifiant du client (public) pour l'adresse de consentement : session exigée, jamais le secret
  assert.equal((await call('GET', '/relay/google/client')).status, 401);
  const client = await call('GET', '/relay/google/client', { token });
  assert.equal(client.status, 200);
  assert.ok(client.body.client_id && !JSON.stringify(client.body).includes('GSECRET'));
  assert.deepEqual(client.body.redirects, [redirect]);

  const ok = await call('POST', '/relay/google/token', { token, body: { grant_type: 'authorization_code', code: '4/0Ab', code_verifier: verifier, redirect_uri: redirect } });
  assert.equal(ok.status, 200);
  assert.deepEqual(Object.keys(ok.body).sort(), ['access_token', 'expires_in', 'refresh_token', 'scope', 'token_type']);
  assert.equal(googleCalls[0].url, 'https://oauth2.googleapis.com/token');
  assert.equal(googleCalls[0].body.client_secret, 'GSECRET');
  assert.equal(googleCalls[0].body.code_verifier, verifier);
  assert.ok(!logs.join('\n').includes('G-REFRESH') && !logs.join('\n').includes('4/0Ab'));
  // Limite par compte : 30 par heure
  let last;
  for (let i = 0; i < 30; i++) last = await call('POST', '/relay/google/token', { token, body: { grant_type: 'refresh_token', refresh_token: 'r' } });
  assert.equal(last.status, 429);
});

test('relais Garmin : clé et jeton de la personne transmis, liste blanche, session RunStat jamais envoyée à Garmin', async () => {
  const { token } = await join_('dave');
  garminCalls = [];
  const g = (method, path, garminAuth, opts = {}) => call(method, path, { token, headers: { 'X-Garmin-Authorization': garminAuth }, ...opts });
  // Sans session : rien n'est relayé
  assert.equal((await call('POST', '/relay/garmin/token', { headers: { 'X-Garmin-Authorization': `ApiKey ${GARMIN_KEY}` } })).status, 401);
  // Clé refusée par Garmin : 401 marqué « garmin » (la source se met en pause), à distinguer d'une session expirée
  const refused = await g('POST', '/relay/garmin/token', 'ApiKey cle-inconnue-de-garmin-000000');
  assert.equal(refused.status, 401);
  assert.equal(refused.body.garmin, true);
  const tok = await g('POST', '/relay/garmin/token', `ApiKey ${GARMIN_KEY}`);
  assert.equal(tok.status, 200);
  assert.equal(tok.body, GARMIN_JWT);
  // Hors liste blanche (chemin ou paramètre), ou mauvais en-tête : 400 sans appel à Garmin
  const before = garminCalls.length;
  for (const [path, a] of [
    ['/relay/garmin/api/userprofile-service/userprofile/settings', `Bearer ${GARMIN_JWT}`],
    ['/relay/garmin/api/activitylist-service/activities/search/activities?search=x', `Bearer ${GARMIN_JWT}`],
    ['/relay/garmin/api/activitylist-service/activities/search/activities', `ApiKey ${GARMIN_KEY}`],
  ])
    assert.equal((await g('GET', path, a)).status, 400, path);
  assert.equal((await g('POST', '/relay/garmin/api/activitylist-service/activities/search/activities', `Bearer ${GARMIN_JWT}`)).status, 404);
  assert.equal(garminCalls.length, before);
  // Type de réponse inattendu : 502, rien de relayé
  assert.equal((await g('GET', '/relay/garmin/api/download-service/files/activity/43', `Bearer ${GARMIN_JWT}`)).status, 502);
  // Téléchargements simultanés bornés par compte (réponses gardées en mémoire) : le 5e attend son tour (429)
  const slow = Array.from({ length: 4 }, () => g('GET', '/relay/garmin/api/download-service/files/activity/44', `Bearer ${GARMIN_JWT}`));
  while (garminCalls.filter((c) => c.path.endsWith('/44')).length < 4) await new Promise((r) => setTimeout(r, 5));
  assert.equal((await g('GET', '/relay/garmin/api/download-service/files/activity/42', `Bearer ${GARMIN_JWT}`)).status, 429);
  garminGate.open();
  assert.deepEqual((await Promise.all(slow)).map((r) => r.status), [200, 200, 200, 200]);
  assert.equal((await g('GET', '/relay/garmin/api/download-service/files/activity/42', `Bearer ${GARMIN_JWT}`)).status, 200);
  // Le vrai client du moteur, par le relais
  const { garminClient, garminRelayFetch } = await import('#engine/sync/garmin.ts');
  const { fileTokenStore } = await import('#engine/sync/http.ts');
  const { MemoryStore } = await import('#engine/storage/memory.ts');
  const tokens = fileTokenStore(new MemoryStore());
  await tokens.write('garmin-key.json', { apiKey: GARMIN_KEY, days: 365, savedOn: '2026-10-24' });
  const viaRelay = (session) => (input, init = {}) => garminRelayFetch(base, () => session, (u, i) => fetch(u, { ...i, headers: { ...i.headers, Origin: APP } }))(input, init);
  const client = garminClient({ tokens, fetch: viaRelay(token) });
  garminCalls = [];
  assert.deepEqual((await client.activities('2026-10-01', '2026-10-24')).map((a) => a.activityId), [42]);
  assert.deepEqual(await client.fit('42'), GARMIN_FIT);
  assert.ok(garminCalls.every((c) => c.auth === `ApiKey ${GARMIN_KEY}` || c.auth === `Bearer ${GARMIN_JWT}`));
  assert.ok(garminCalls.some((c) => c.path.startsWith('/activitylist-service/activities/search/activities?startDate=2026-10-01')));
  // Session expirée : erreur ordinaire, pas une clé à remplacer
  const expired = garminClient({ tokens, fetch: viaRelay('session-inconnue-0000000000000') });
  await assert.rejects(expired.activities('2026-10-01', '2026-10-24'), (e) => /session RunStat expirée/.test(e.message) && e.constructor.name === 'Error');
  // Journal : ni clé, ni jeton, ni chemin relayé
  const journal = logs.join('\n');
  assert.ok(!journal.includes(GARMIN_KEY) && !journal.includes(GARMIN_JWT) && !journal.includes('activitylist') && !journal.includes('/42'));
  assert.match(journal, /public GET \/relay\/garmin\/api\/:route 200 dave/);
});

test('limites : /auth par adresse (la plus à droite de X-Forwarded-For, posée par nginx)', async () => {
  let last;
  for (let i = 0; i < 31; i++) last = await call('POST', '/auth/login/options', { ip: '203.0.113.9' });
  assert.equal(last.status, 429);
  assert.equal((await call('POST', '/auth/login/options', { ip: '203.0.113.10' })).status, 200);
});

test('limites : /auth par /64 en IPv6, adresse entière en IPv4', async () => {
  assert.equal(ipKey('203.0.113.9'), '203.0.113.9');
  assert.equal(ipKey('::ffff:203.0.113.9'), '203.0.113.9');
  assert.equal(ipKey('2001:db8:1:2::1'), '2001:db8:1:2::/64');
  assert.equal(ipKey('2001:0db8:0001:0002:aaaa:bbbb:cccc:dddd'), '2001:db8:1:2::/64');
  assert.equal(ipKey('[2001:db8:1:2:ffff::5]'), '2001:db8:1:2::/64');
  now += 61_000;
  // Changer d'adresse dans le même /64 ne donne pas un nouveau budget ; un autre /64 si
  let last;
  for (let i = 0; i < 31; i++) last = await call('POST', '/auth/login/options', { ip: `2001:db8:7:7::${(i + 1).toString(16)}` });
  assert.equal(last.status, 429);
  assert.equal((await call('POST', '/auth/login/options', { ip: '2001:db8:7:7:ffff:1:2:3' })).status, 429);
  assert.equal((await call('POST', '/auth/login/options', { ip: '2001:db8:7:8::1' })).status, 200);
});

test('limites : saturer les demandes de challenge anonymes ne bloque pas les vérifications', async () => {
  now += 61_000;
  // 11 adresses × 30 demandes d'options : le plafond global des options (300/min) est atteint
  let last;
  for (let n = 0; n < 11; n++) for (let i = 0; i < 30; i++) last = await call('POST', '/auth/login/options', { ip: `192.0.2.${n + 1}` });
  assert.equal(last.status, 429);
  assert.equal((await call('POST', '/auth/login/options', { ip: '192.0.2.200' })).status, 429);
  // Vérification d'une passkey (ici invalide : 400) et session : pas de 429
  assert.equal((await call('POST', '/auth/login', { ip: '192.0.2.201', body: { credential: {} } })).status, 400);
  assert.notEqual((await call('GET', '/auth/session', { ip: '192.0.2.202' })).status, 429);
  // Ré-authentification d'une session ouverte : hors du plafond global, et ses challenges ne sont pas évincés
  const token = new AuthStore(dir, () => now).createSession('frank', 'test');
  const stepup = await call('POST', '/auth/stepup/options', { ip: '192.0.2.203', token });
  assert.equal(stepup.status, 200);
  now += 61_000;
  for (let n = 0; n < 20; n++) for (let i = 0; i < 29; i++) await call('POST', '/auth/login/options', { ip: `192.0.3.${n + 1}` });
  now += 61_000;
  for (let n = 0; n < 20; n++) for (let i = 0; i < 29; i++) await call('POST', '/auth/login/options', { ip: `192.0.4.${n + 1}` });
  // 1 160 challenges anonymes depuis (au-delà des 500 gardés) : celui de la ré-authentification attend toujours
  const verify = await call('POST', '/auth/stepup', {
    ip: '192.0.2.204',
    token,
    body: { credential: { id: 'x', response: { clientDataJSON: b64(JSON.stringify({ type: 'webauthn.get', challenge: stepup.body.challenge, origin: APP })) } } },
  });
  assert.notEqual(verify.body?.error, 'demande expirée : recommence');
  now += 61_000;
  assert.equal((await call('POST', '/auth/login/options', { ip: '192.0.2.200' })).status, 200);
});

test('CBOR : refuse les entrées tronquées, trop imbriquées ou avec des octets en trop', () => {
  assert.throws(() => decodeCbor(Buffer.from([0x5a, 0, 0, 0, 10])), WebAuthnError);
  assert.throws(() => decodeCbor(Buffer.from([0x01, 0x02])), WebAuthnError);
  assert.throws(() => decodeCbor(Buffer.alloc(20, 0x81)), WebAuthnError);
  assert.deepEqual(decodeCbor(cbor(new Map([['a', [1, -2, Buffer.from('x')]]]))).value, new Map([['a', [1, -2, Buffer.from('x')]]]));
});

test('suppression du compte local-first : ré-authentification, puis sauvegarde, passkeys et sessions effacées', async () => {
  const { token, a } = await join_('erin');
  const data = randomBytes(10);
  assert.equal((await call('PUT', `/backup/objects/${objectId(data)}`, { token, raw: data })).status, 201);
  // La session de l'invitation vaut ré-authentification 5 min : au-delà, la passkey est redemandée
  now += 6 * 60_000;
  assert.equal((await call('DELETE', '/auth/account', { token })).status, 403);
  const so = await call('POST', '/auth/stepup/options', { token });
  assert.equal((await call('POST', '/auth/stepup', { token, body: { credential: a.get(so.body.challenge) } })).status, 204);
  assert.equal((await call('DELETE', '/auth/account', { token })).status, 204);
  assert.equal((await call('GET', '/auth/session', { token })).status, 401);
  assert.deepEqual(auth().credentials('erin'), []);
  assert.ok(readdirSync(join(dir, 'erin')).some((f) => f.startsWith('backup-supprimee-')));
});

test('ménage : sauvegarde d’un compte retiré mise en suppression douce puis purgée, données d’un hébergé retiré gardées', () => {
  const root = mkdtempSync(join(tmpdir(), 'runstat-menage-'));
  let t = Date.parse('2026-10-24T12:00:00Z');
  const clock = () => t;
  try {
    for (const id of ['frank', 'parti', 'heberge']) mkdirSync(join(root, id), { recursive: true });
    mkdirSync(join(root, 'auth'));
    for (const id of ['frank', 'parti']) mkdirSync(join(root, id, 'backup', 'manifests'), { recursive: true });
    mkdirSync(join(root, 'heberge', 'data-raw'));
    writeFileSync(join(root, 'heberge', 'data-raw', 'goals.json'), '[]');
    const users = [{ id: 'frank', mode: 'local' }];
    gcAllBackups(root, users, clock);
    assert.ok(existsSync(join(root, 'frank', 'backup')));
    assert.ok(readdirSync(join(root, 'parti')).some((f) => f.startsWith('backup-supprimee-')));
    assert.ok(existsSync(join(root, 'heberge', 'data-raw', 'goals.json')));
    assert.ok(existsSync(join(root, 'auth')));
    // 31 jours plus tard : sauvegarde purgée, dossier vide effacé ; rien d'autre ne bouge
    t += 31 * 86_400_000;
    gcAllBackups(root, users, clock);
    assert.equal(existsSync(join(root, 'parti')), false);
    assert.ok(existsSync(join(root, 'frank', 'backup')));
    assert.ok(existsSync(join(root, 'heberge', 'data-raw', 'goals.json')));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('révocation complète : passkeys, sessions, codes et identifiant WebAuthn du compte', async () => {
  await join_('frank');
  const store = auth();
  assert.ok(store.credentials('frank').length && store.handle('frank'));
  const before = store.handle('frank');
  store.revokeAll('frank');
  assert.deepEqual(store.credentials('frank'), []);
  assert.equal(store.userOfHandle(before), null);
});

test('adresses de l’environnement : espaces retirés, « / » final selon l’usage', () => {
  const app = envUrl('https://benji-zoy.github.io/runstat/ ', { dir: true });
  assert.equal(app, 'https://benji-zoy.github.io/runstat/');
  assert.equal(`${app}rejoindre`, 'https://benji-zoy.github.io/runstat/rejoindre');
  assert.equal(envUrl(' https://benji-zoy.github.io/runstat', { dir: true }), 'https://benji-zoy.github.io/runstat/');
  assert.equal(envUrl('https://nas.example.ts.net:8443/ '), 'https://nas.example.ts.net:8443');
  assert.equal(envUrl('  '), null);
  assert.equal(envUrl(undefined), null);
  assert.throws(() => envUrl('benji-zoy.github.io/runstat/'), /adresse invalide/);
  assert.throws(() => envUrl('ftp://exemple.fr/'), /http\(s\) attendue/);
});

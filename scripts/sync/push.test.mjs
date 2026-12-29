import assert from 'node:assert/strict';
import { createPublicKey, verify } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { encrypt, handlePush, notify, vapidHeader } from './push.mjs';

// Vecteur de la RFC 8291, § 5 et annexe A
const KEYS = { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' };
const device = (n = 1) => ({ endpoint: `https://web.push.apple.com/${n}`, keys: KEYS });
const PREFS = { run: true, week: true, stale: true };
let base, paths, sent;
const reply = (status) => async (url, init) => (sent.push({ url, init }), { ok: status < 300, status });
const run = (date, distanceKm = 10, durationSec = 3130) => ({ id: `strava:${date}`, date, name: 'Nom secret', distanceKm, durationSec, start: +new Date(`${date}T08:00`) / 1000 });
let built = 1_700_000_000;
function snapshot(...activities) {
  const file = join(paths.snapshot, 'coros.json');
  writeFileSync(file, JSON.stringify({ activities }));
  utimesSync(file, ++built, built);
}
const state = (o) => writeFileSync(join(paths.raw, 'sync-state.json'), JSON.stringify(o));
const at = (s) => notify(paths, { now: new Date(s), fetchImpl: reply(201), log: { warn() {} } });
const stored = () => JSON.parse(readFileSync(join(paths.secrets, 'push.json'), 'utf8'));

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'runstat-push-'));
  paths = Object.fromEntries(['raw', 'snapshot', 'secrets'].map((d) => [d, join(base, d)]));
  Object.values(paths).forEach((d) => mkdirSync(d));
  sent = [];
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

test('chiffrement : vecteur de la RFC 8291', () => {
  const out = encrypt('When I grow up, I want to be a watermelon', KEYS, {
    salt: Buffer.from('DGv6ra1nlYgDCS1FRnbzlw', 'base64url'), priv: Buffer.from('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', 'base64url'),
  });
  assert.equal(out.toString('base64url'), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('signature VAPID vérifiable avec la clé donnée au navigateur', () => {
  const { key } = handlePush('GET', paths);
  const [, jwt, k] = vapidHeader('https://web.push.apple.com/x', stored().keys).match(/^vapid t=(.+), k=(.+)$/);
  assert.equal(k, key);
  const [h, p, s] = jwt.split('.');
  const { x, y } = stored().keys;
  const pub = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x, y }, format: 'jwk' });
  assert.ok(verify('sha256', Buffer.from(`${h}.${p}`), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url')));
  assert.equal(JSON.parse(Buffer.from(p, 'base64url')).aud, 'https://web.push.apple.com');
});

test('seuls les services de notification connus, dix appareils au plus, clés jamais rendues', () => {
  for (const endpoint of ['http://web.push.apple.com/1', 'https://192.168.1.10/x', 'https://push.apple.com.exemple.fr/x', 'https://web.push.apple.com:8443/x', 'nul']) {
    assert.throws(() => handlePush('PUT', paths, { device: { endpoint, keys: KEYS } }), /inconnu/);
  }
  const off = Buffer.alloc(65, 1);
  off[0] = 4;
  assert.throws(() => handlePush('PUT', paths, { device: { ...device(), keys: { ...KEYS, p256dh: off.toString('base64url') } } }), /clés/);
  assert.throws(() => handlePush('PUT', paths, { prefs: { run: true } }), /choix/);
  let out;
  for (let i = 0; i < 12; i++) out = handlePush('PUT', paths, { device: device(i) });
  assert.deepEqual(Object.keys(out).sort(), ['devices', 'key', 'prefs']);
  assert.equal(out.devices, 10);
  assert.equal(handlePush('DELETE', paths, { endpoint: device(11).endpoint }).devices, 9);
});

test('sortie analysée : les nouvelles seulement, une fois, jamais la nuit', async () => {
  snapshot(run('2026-03-02'));
  handlePush('PUT', paths, { device: device() });
  await at('2026-03-02T12:00');
  assert.equal(sent.length, 0);
  snapshot(run('2026-03-02'), run('2026-03-03'));
  await at('2026-03-03T23:30');
  assert.equal(sent.length, 0);
  await at('2026-03-04T08:10');
  await at('2026-03-04T08:20');
  assert.equal(sent.length, 1);
  assert.equal(sent[0].init.redirect, 'error');
});

test('bilan du dimanche dès 19 h, une fois, seulement si on a couru', async () => {
  handlePush('PUT', paths, { device: device(), prefs: { ...PREFS, run: false } });
  snapshot(run('2026-03-01'));
  await at('2026-03-08T19:05');
  assert.equal(sent.length, 0);
  snapshot(run('2026-03-10'), run('2026-03-15'));
  await at('2026-03-15T18:55');
  assert.equal(sent.length, 0);
  await at('2026-03-15T19:05');
  await at('2026-03-15T19:15');
  assert.equal(sent.length, 1);
});

test('panne : une fois après trois jours ; jamais pour une archive importée', async () => {
  handlePush('PUT', paths, { device: device() });
  writeFileSync(join(paths.raw, 'sources.json'), JSON.stringify({ activities: 'strava', health: 'none' }));
  state({ stravaArchive: { importedAt: '2026-01-01T10:00:00Z' } });
  await at('2026-03-10T12:00');
  assert.equal(sent.length, 0);
  state({ strava: { lastSuccess: '2026-03-06T10:00:00Z' } });
  await at('2026-03-10T12:00');
  await at('2026-03-10T12:10');
  assert.equal(sent.length, 1);
});

test('appareil désabonné : oublié', async () => {
  handlePush('PUT', paths, { device: device() });
  state({ coros: { lastSuccess: '2026-03-01T10:00:00Z' } });
  await notify(paths, { now: new Date('2026-03-10T12:00'), fetchImpl: reply(410), log: { warn() {} } });
  assert.equal(stored().devices.length, 0);
});

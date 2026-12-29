// Notifications Web Push d'un compte hébergé (Moi › Notifications), sans dépendance : chiffrement aes128gcm (RFC 8291) et
// signature VAPID (RFC 8292) par node:crypto. Tout tient dans secrets/push.json du compte : clés, appareils, choix et derniers
// envois ; jamais exporté, effacé avec le compte. Aucun texte ne porte un nom de sortie, un lieu ni la santé.
import { createCipheriv, createECDH, createHmac, createPrivateKey, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { InvalidEntry, readJsonFile } from './entries.mjs';
import { readSecret, writeSecret } from './secrets.mjs';
import { readSources } from './sources.mjs';

export const PUSH_FILE = 'push.json';
export const PUSH_KINDS = ['run', 'week', 'stale'];
const MAX_DEVICES = 10;
const DAY_MS = 86_400_000;
const STALE_MS = 3 * DAY_MS;
const LABELS = { coros: 'COROS', strava: 'Strava', garmin: 'Garmin' };
/** Services de notification des navigateurs : aucune autre adresse n'est appelée (l'adresse vient du client) */
const HOSTS = [/(^|\.)push\.apple\.com$/, /^fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/];

const b64 = (s) => Buffer.from(s, 'base64url');
const hmac = (key, ...parts) => createHmac('sha256', key).update(Buffer.concat(parts)).digest();

/** Corps chiffré d'une notification (`salt` et `priv` fixés par le test seulement) */
export function encrypt(text, { p256dh, auth }, { salt = randomBytes(16), priv = null } = {}) {
  const ecdh = createECDH('prime256v1');
  if (priv) ecdh.setPrivateKey(priv);
  else ecdh.generateKeys();
  const [ua, as] = [b64(p256dh), ecdh.getPublicKey()];
  const ikm = hmac(hmac(b64(auth), ecdh.computeSecret(ua)), Buffer.from('WebPush: info\0'), ua, as, Buffer.from([1]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
  const c = createCipheriv('aes-128-gcm', cek, nonce);
  const size = Buffer.alloc(4);
  size.writeUInt32BE(4096);
  return Buffer.concat([salt, size, Buffer.from([as.length]), as, c.update(text), c.update(Buffer.from([2])), c.final(), c.getAuthTag()]);
}

function newKeys() {
  const { d, x, y } = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' });
  return { d, x, y };
}
const publicKey = ({ x, y }) => Buffer.concat([Buffer.from([4]), b64(x), b64(y)]).toString('base64url');

export function vapidHeader(endpoint, keys, now = Date.now()) {
  const part = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const body = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: 'https://github.com/benji-zoy/runstat' })}`;
  const key = createPrivateKey({ key: { kty: 'EC', crv: 'P-256', ...keys }, format: 'jwk' });
  return `vapid t=${body}.${sign('sha256', Buffer.from(body), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}, k=${publicKey(keys)}`;
}

const load = (secrets) => readSecret(PUSH_FILE, secrets) ?? { keys: null, prefs: { run: true, week: true, stale: true }, devices: [], sent: {} };

function validDevice(s) {
  let url = null;
  try {
    url = new URL(s?.endpoint);
  } catch {}
  const ok = url?.protocol === 'https:' && !url.port && !url.username && s.endpoint.length <= 1024 && HOSTS.some((h) => h.test(url.hostname));
  if (!ok) throw new InvalidEntry(['service de notification inconnu']);
  const { p256dh, auth } = s.keys ?? {};
  const key = typeof p256dh === 'string' ? b64(p256dh) : Buffer.alloc(0);
  if (key.length !== 65 || key[0] !== 4 || typeof auth !== 'string' || b64(auth).length !== 16) throw new InvalidEntry(['clés de notification invalides']);
  try {
    encrypt('', { p256dh, auth }); // point hors de la courbe : refusé ici, pas au moment d'envoyer
  } catch {
    throw new InvalidEntry(['clés de notification invalides']);
  }
  return { endpoint: url.href, keys: { p256dh, auth } };
}

/** GET : clé publique et choix ; PUT { prefs?, device? } ; DELETE { endpoint } (cet appareil) */
export function handlePush(method, paths, body) {
  const f = load(paths.secrets);
  if (method === 'PUT') {
    if (!body || typeof body !== 'object' || Object.keys(body).some((k) => k !== 'prefs' && k !== 'device')) throw new InvalidEntry(['champs prefs et device seulement']);
    if (body.prefs !== undefined) {
      const p = body.prefs;
      if (!p || typeof p !== 'object' || Object.keys(p).length !== PUSH_KINDS.length || PUSH_KINDS.some((k) => typeof p[k] !== 'boolean')) throw new InvalidEntry(['choix de notifications invalides']);
      f.prefs = Object.fromEntries(PUSH_KINDS.map((k) => [k, p[k]]));
    }
    if (body.device !== undefined) {
      const device = validDevice(body.device);
      // Premier appareil : seules les sorties à venir seront annoncées
      if (!f.devices.length) f.sent.run = lastRun(paths)?.start ?? 0;
      f.devices = [...f.devices.filter((d) => d.endpoint !== device.endpoint), device].slice(-MAX_DEVICES);
    }
  } else if (method === 'DELETE') f.devices = f.devices.filter((d) => d.endpoint !== body?.endpoint);
  const fresh = !f.keys;
  f.keys ??= newKeys();
  if (fresh || method !== 'GET') writeSecret(PUSH_FILE, f, paths.secrets);
  return { key: publicKey(f.keys), prefs: f.prefs, devices: f.devices.length };
}

const activities = (paths) => readJsonFile(join(paths.snapshot, 'coros.json'), null)?.activities ?? [];
const lastRun = (paths) => activities(paths).reduce((a, b) => (a && a.start >= b.start ? a : b), null);
const km = (v) => `${v.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} km`;
const clock = (sec) => {
  const [h, m, s] = [Math.floor(sec / 3600), Math.floor((sec % 3600) / 60), Math.round(sec % 60)];
  return h ? `${h} h ${String(m).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
};
const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Ce qu'il y a à dire maintenant (heure locale du serveur) ; note dans `f.sent` ce qui l'est, rien de 22 h à 8 h */
export function due(f, paths, now = new Date()) {
  if (now.getHours() < 8 || now.getHours() >= 22) return [];
  const out = [];
  const file = join(paths.snapshot, 'coros.json');
  const built = existsSync(file) ? statSync(file).mtimeMs : 0;
  if (built && built !== f.sent.built) {
    f.sent.built = built;
    const a = lastRun(paths);
    if (a && a.start > (f.sent.run ?? 0)) {
      f.sent.run = a.start;
      if (f.prefs.run && now - a.start * 1000 < STALE_MS) {
        out.push({ title: 'Ta sortie est analysée', body: `${km(a.distanceKm)} en ${clock(a.durationSec)}.`, url: `sortie/${encodeURIComponent(a.id)}` });
      }
    }
  }
  const today = isoDay(now);
  if (f.prefs.week && now.getDay() === 0 && now.getHours() >= 19 && f.sent.week !== today) {
    f.sent.week = today;
    const monday = isoDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6));
    const week = activities(paths).filter((a) => a.date.slice(0, 10) >= monday);
    if (week.length) out.push({ title: 'Ta semaine', body: `${week.length} sortie${week.length > 1 ? 's' : ''}, ${km(week.reduce((s, a) => s + a.distanceKm, 0))}. Le bilan est prêt.`, url: 'aujourdhui' });
  }
  // Une panne = une notification ; jamais de réussite connue (archive importée, source pas encore connectée) : rien à dire
  const source = readSources(paths.raw).activities;
  const last = readJsonFile(join(paths.raw, 'sync-state.json'), {})[source]?.lastSuccess;
  if (f.prefs.stale && last && now - new Date(last) > STALE_MS && f.sent.stale !== last) {
    f.sent.stale = last;
    out.push({ title: 'Synchro en panne', body: `${LABELS[source]} ne répond plus depuis trois jours. Ouvre RunStat pour voir quoi faire.`, url: 'aujourdhui' });
  }
  return out;
}

/** Envoie ce qui est dû à tous les appareils du compte ; un appareil désabonné (404, 410) est oublié */
export async function notify(paths, { now = new Date(), fetchImpl = fetch, log = console } = {}) {
  const f = readSecret(PUSH_FILE, paths.secrets);
  if (!f?.devices.length) return;
  const before = JSON.stringify(f.sent);
  const messages = due(f, paths, now);
  // Noté avant l'envoi : plutôt une notification perdue que la même deux fois
  if (JSON.stringify(f.sent) !== before) writeSecret(PUSH_FILE, f, paths.secrets);
  const gone = new Set();
  for (const { title, body, url } of messages) {
    const payload = JSON.stringify({ notification: { title, body, icon: 'icons/icon-192-piste.png', data: { onActionClick: { default: { operation: 'navigateLastFocusedOrOpen', url } } } } });
    await Promise.all(f.devices.map(async (d) => {
      try {
        const res = await fetchImpl(d.endpoint, {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000), body: encrypt(payload, d.keys),
          headers: { TTL: '86400', 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', Authorization: vapidHeader(d.endpoint, f.keys, +now) },
        });
        if (res.status === 404 || res.status === 410) gone.add(d.endpoint);
        else if (!res.ok) log.warn?.(`Notification refusée (${res.status}) par ${new URL(d.endpoint).hostname}`);
      } catch (e) {
        log.warn?.(`Notification non envoyée : ${e.message}`);
      }
    }));
  }
  // Relu : un appareil a pu s'abonner, ou le compte disparaître, pendant l'envoi
  const latest = gone.size ? readSecret(PUSH_FILE, paths.secrets) : null;
  if (latest) writeSecret(PUSH_FILE, { ...latest, devices: latest.devices.filter((d) => !gone.has(d.endpoint)) }, paths.secrets);
}

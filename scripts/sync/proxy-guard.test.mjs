// Garde du relais (S6 de l'audit du 17 déc. 2026) : runstat-sync n'accepte que les requêtes relayées par nginx, qui y pose
// le secret partagé RUNSTAT_PROXY_SECRET (deploy/nginx/proxy.inc).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PROXY_HEADER, proxyGuard } from './http-safe.mjs';

const SECRET = 'a'.repeat(64);
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

function serve(handler) {
  return new Promise((resolve) => {
    const server = createServer(handler).listen(0, '127.0.0.1', () => resolve(server));
  });
}
function get(port, headers) {
  return new Promise((resolve, reject) => {
    request({ port, host: '127.0.0.1', path: '/api/me', headers }, (res) => {
      let body = '';
      res.on('data', (c) => (body += c)).on('end', () => resolve({ status: res.statusCode, body }));
    }).on('error', reject).end();
  });
}

test('sans le secret de nginx, même avec un login Tailscale forgé : 403, le gestionnaire n’est pas appelé', async () => {
  let seen = null;
  const server = await serve(proxyGuard((req, res) => { seen = { ...req.headers }; res.end('ok'); }, SECRET));
  const { port } = server.address();
  try {
    assert.equal((await get(port, { 'Tailscale-User-Login': 'owner@example.com' })).status, 403);
    assert.equal((await get(port, { 'Tailscale-User-Login': 'owner@example.com', [PROXY_HEADER]: 'b'.repeat(64) })).status, 403);
    assert.equal((await get(port, { [PROXY_HEADER]: SECRET.slice(1) })).status, 403);
    assert.equal(seen, null);
    const ok = await get(port, { 'Tailscale-User-Login': 'owner@example.com', [PROXY_HEADER]: SECRET });
    assert.equal(ok.status, 200);
    assert.equal(seen['tailscale-user-login'], 'owner@example.com');
    assert.equal(seen[PROXY_HEADER], undefined, 'secret retiré avant le gestionnaire');
  } finally {
    server.close();
  }
});

test('sans secret configuré (poste, ancien YAML) : aucune garde', async () => {
  const handle = () => {};
  assert.equal(proxyGuard(handle, ''), handle);
});

test('nginx pose le secret sur chaque requête relayée, dans les trois zones', () => {
  const conf = readFileSync(join(root, 'deploy/nginx/default.conf'), 'utf8');
  const proxy = readFileSync(join(root, 'deploy/nginx/proxy.inc'), 'utf8');
  const tpl = readFileSync(join(root, 'deploy/nginx/templates/proxy-secret.inc.template'), 'utf8');
  assert.match(proxy, /proxy_set_header X-RunStat-Proxy \$runstat_proxy;/);
  assert.match(tpl, /set \$runstat_proxy "\$\{RUNSTAT_PROXY_SECRET\}";/);
  const servers = conf.split(/\nserver \{/).slice(1);
  assert.equal(servers.length, 3);
  for (const s of servers) assert.match(s, /set \$runstat_proxy "";\n\s*include \/etc\/nginx\/proxy-secret\*\.inc;/);
  // Chaque proxy_pass est suivi de proxy.inc (site.inc pour lan et tailnet, locations de la zone public)
  for (const f of ['default.conf', 'site.inc']) {
    const text = readFileSync(join(root, 'deploy/nginx', f), 'utf8');
    const passes = text.match(/proxy_pass /g)?.length ?? 0;
    const includes = text.match(/include \/etc\/nginx\/conf\.d\/proxy\.inc;/g)?.length ?? 0;
    assert.equal(includes, passes, `${f} : proxy.inc dans chaque location relayée`);
  }
  for (const f of ['docker-compose.yml', 'compose.selfhost.yml']) {
    const yml = readFileSync(join(root, 'deploy', f), 'utf8');
    assert.equal(yml.match(/RUNSTAT_PROXY_SECRET:/g)?.length, 2, `${f} : secret dans les deux services`);
  }
});

test('CSP du site du NAS : empreinte du script de thème à jour, pas de styles critiques en ligne', async () => {
  const { createHash } = await import('node:crypto');
  const html = readFileSync(join(root, 'src/index.html'), 'utf8');
  const sec = readFileSync(join(root, 'deploy/nginx/security.inc'), 'utf8');
  const inline = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`);
  assert.ok(inline.length >= 1);
  const csp = sec.match(/Content-Security-Policy "([^"]+)"/)[1];
  const scriptSrc = csp.split(';').map((s) => s.trim()).find((s) => s.startsWith('script-src '));
  for (const h of inline) assert.ok(scriptSrc.includes(h), `empreinte ${h} absente de security.inc`);
  assert.doesNotMatch(scriptSrc, /unsafe-inline|unsafe-eval/);
  const prod = JSON.parse(readFileSync(join(root, 'angular.json'), 'utf8')).projects.runstat.architect.build.configurations.production;
  assert.equal(prod.optimization.styles.inlineCritical, false);
});

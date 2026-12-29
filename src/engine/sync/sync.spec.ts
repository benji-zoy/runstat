// Synchro des sources par le moteur (NAS et appareil), fetch bouchonné : COROS (activités, détails, forme, charge, FIT),
// listes blanches, rotation du jeton, renouvellement sérialisé ou refusé (appareil secondaire), pause « ré-autorisation »,
// Strava (activités, streams, limite de débit), Google Health par un point de jeton injecté (relais), Garmin (clé
// personnelle, FIT dans un zip, santé, clé refusée puis remplacée, limite de débit).
import { MemoryStore } from '../storage/memory.ts';
import { gzip } from '../archive/zip.ts';
import { gunzip } from '../fit/fit-magic.ts';
import { decodeText, encodeText } from '../storage/types.ts';
import { zipStream } from '../archive/zip-writer.ts';
import { corosClient } from './coros.ts';
import { parseEvoLab, rawText } from '../snapshot/coros-text.ts';
import { stravaClient } from './strava.ts';
import { googleClient } from './google.ts';
import { GARMIN_KEY_FILE, GARMIN_TOKEN_PATH, garminClient, validateGarminKey } from './garmin.ts';
import { fileTokenStore, type Fetch, type TokenStore } from './http.ts';
import { addDays, sourceSync, windowStart } from './run-sources.ts';

const MCP = 'https://mcpeu.coros.com/mcp';
const TOKEN = 'https://mcpeu.coros.com/oauth/token';
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

// Calendrier fictif au format de queryTrainingSchedule (une séance passée, une isolée, une d'un plan)
const SCHEDULE = [
  'Training Schedule',
  '========================',
  '',
  '2026-03-08\nFooting de la veille\nStandalone workout (scheduled from the workout library)\nidInPlan: 1\nDistance: 6.00 km\nEstimated Time: 36:00\nLoad: 50 TL',
  '',
  '2026-03-12\nFooting 45 min\nStandalone workout (scheduled from the workout library)\nidInPlan: 2\nDistance: 7.50 km\nEstimated Time: 45:00\nLoad: 60 TL\nTo view or modify this workout, use queryScheduledWorkoutDetails.',
  '',
  '2026-03-14\nSortie longue de nuit\nTraining plan workout (Plan ID: 99)\nidInPlan: 3\nDistance: 20.00 km\nEstimated Time: 2:10:00\nLoad: 160 TL',
].join('\n');

const RECORDS = [
  'Sport Records — 2026-03-01 to 2026-03-10 (2 records)',
  '========================',
  '',
  '1. Outdoor Run — 2026-03-09',
  '   Time Window: startTimestamp=1773046800 | endTimestamp=1773050400',
  '   Duration: 1:00:00 | Distance: 12.00 km',
  '   LabelId: 200001 | SportType: 100',
  '',
  '2. Outdoor Run — 2026-03-07',
  '   Time Window: startTimestamp=1772874000 | endTimestamp=1772877600',
  '   Duration: 50:00 | Distance: 10.00 km',
  '   LabelId: 200002 | SportType: 100',
].join('\n');
const FIT = (() => {
  const b = new Uint8Array(32);
  b.set([...'.FIT'].map((c) => c.charCodeAt(0)), 8);
  return b;
})();

/** Serveur COROS simulé : métadonnées OAuth, jeton (rotation du refresh token), MCP JSON-RPC, hôte des FIT */
function fakeCoros({
  quota = false,
  fitUrl = (id: string) => `https://s3eu.coros.com/fit/${id}.fit`,
  records = (_args: Record<string, unknown>) => RECORDS,
  /** Outils retirés du serveur : erreur JSON-RPC -32602, comme le MCP COROS le 17 déc. 2026 */
  removed = [] as string[],
  /** Réponse de queryActivityDetail par sortie */
  gear = (_id: string): string => 'Gear: not available',
} = {}) {
  const calls: string[] = [];
  const evolabCalls: string[] = [];
  const gearCalls: string[] = [];
  const compactDay = (t: number) => new Date(t).toISOString().slice(0, 10).replaceAll('-', '');
  let refreshes = 0;
  /** Tout jeton d'accès refusé (accès révoqué chez COROS) */
  const state = { refuseAll: false };
  const fetch: Fetch = async (input, init) => {
    const url = String(input);
    if (url.endsWith('/.well-known/oauth-authorization-server'))
      return json({ authorization_endpoint: 'https://mcpeu.coros.com/oauth/authorize', token_endpoint: TOKEN, registration_endpoint: 'https://mcpeu.coros.com/oauth/register' });
    if (url === TOKEN) {
      const p = new URLSearchParams(String(init?.body));
      calls.push(`token:${p.get('grant_type')}:${p.get('refresh_token')}`);
      refreshes++;
      return json({ access_token: `acc-${refreshes}`, refresh_token: `ref-${refreshes}`, expires_in: 3600 });
    }
    if (url.startsWith('https://s3eu.coros.com/')) return calls.push(`fit:${url}`), new Response(FIT);
    if (url === MCP) {
      const auth = new Headers(init?.headers).get('authorization');
      const msg = JSON.parse(String(init?.body));
      if (!msg.id) return new Response(null, { status: 202 });
      calls.push(msg.method === 'tools/call' ? msg.params.name : msg.method);
      if (auth === 'Bearer revoked' || state.refuseAll) return new Response('', { status: 401 });
      const text = (t: string) => json({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: JSON.stringify(t) }] } });
      if (msg.method === 'initialize') return json({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2025-06-18' } });
      if (removed.includes(msg.params.name)) return json({ jsonrpc: '2.0', id: msg.id, error: { code: -32602, message: 'Unknown tool: invalid_tool_name' } });
      const args = msg.params.arguments ?? {};
      switch (msg.params.name) {
        case 'querySportRecords':
          return text(records(msg.params.arguments));
        case 'queryActivitySummary':
          return text('🏃 Outdoor Run Activity Details\n====\n\nTraining Load: 80\nAverage Cadence: 172 spm\nElevation Gain / Loss: 40 m / 38 m');
        case 'queryActivityDetail':
          gearCalls.push(args.labelId);
          return text(gear(args.labelId));
        case 'queryEvoLab':
          if (args.section === 'trainingLoad' && !args.startDate)
            return text('Training Load Assessment\n\n2026-03-09\nShort-Term Load: 60\nLong-Term Load: 55\nLoad Ratio: 1.09');
          if ((args.section ?? 'overview') === 'overview' && args.startDate) {
            evolabCalls.push(`${args.startDate}-${args.endDate}`);
            // Historique : une évaluation tous les 3 jours depuis le 2025-06-01, la charge les autres jours
            const lines: string[] = [];
            for (let d = String(args.endDate); d >= String(args.startDate) && d >= '20250601'; d = compactDay(Date.parse(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`) - 86_400_000)) {
              const iso = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`;
              lines.push(Number(d.slice(6)) % 3 ? `${iso}: load 6-week 80, load 7-day 70, ratio 0.88` : `${iso}: VO2max ${d < '20260101' ? 50 : 52}, running level 85.5, threshold pace 4:25 /km, threshold HR 176 bpm, load 6-week 80, load 7-day 70, ratio 0.88`);
            }
            return text(`EvoLab — ${args.startDate} to ${args.endDate}\n${lines.join('\n')}`);
          }
          if ((args.section ?? 'overview') === 'overview' && !args.days)
            return text('Fitness Assessment Overview\n\nVO2max: 54\nThreshold HR: 175 bpm');
          return text('?');
        case 'queryTrainingSchedule':
          return text(SCHEDULE);
        case 'queryDailyHealthData':
          return text('Daily Health Data — Last 2 days | Resting HR (current): 50 bpm\n\n--- 20260310 ---\nHeart Rate: Avg 70 bpm | Min 45 bpm | Max 160 bpm\nTest RHR: 47 bpm\n\n--- 20260309 ---\nHeart Rate: No data\nTest RHR: No data\nSleep Summary: (Score: 80)\n  Total: 7h 0min | Awake: 10 min\n  Deep: 1h 0min | Light: 4h 30min | REM: 1h 30min');
        case 'querySleepHrv':
          return text('HRV Assessment\n\n2026-03-09:\n  HRV Avg: 61 ms — Normal');
        case 'queryActivityFitFileDownloadUrls':
          return text(quota ? 'You have reached the daily limit of 50 FIT downloads' : fitUrl(msg.params.arguments.labelId));
      }
      return text('?');
    }
    throw new Error(`requête inattendue ${url}`);
  };
  return { fetch, calls, state, evolabCalls, gearCalls };
}

async function tokenStore(store: MemoryStore, { expired = false, access = 'acc-0' } = {}) {
  const tokens = fileTokenStore(store);
  await tokens.write('coros-client.json', { issuer: 'https://mcpeu.coros.com', client_id: 'cid', redirect: 'x', registeredAt: '' });
  await tokens.write('coros-tokens.json', { access_token: access, refresh_token: 'ref-0', expires_at: expired ? 0 : Date.now() + 3_600_000 });
  return tokens;
}

const quiet = { log: () => {}, sleep: async () => {}, today: () => '2026-03-10' };

const GARMIN_KEY = 'cle-personnelle-garmin-0123456789';
const b64url = (s: string) => btoa(s).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
const jwt = (n: number) => `${b64url('{"alg":"none"}')}.${b64url(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 86_400, n }))}.sig`;

async function zipped(name: string, data: Uint8Array): Promise<Uint8Array<ArrayBuffer>> {
  const parts: Uint8Array[] = [];
  for await (const p of zipStream([{ path: name, data }])) parts.push(p);
  return new Uint8Array(await new Blob(parts as Uint8Array<ArrayBuffer>[]).arrayBuffer());
}

/** Serveur Garmin simulé : jeton contre la clé, liste des sorties, fichiers d'origine (zip), santé */
function fakeGarmin({ limitFitAfter = Infinity, expireFirstBearer = false, refuseZones = false } = {}) {
  const calls: string[] = [];
  let issued = 0;
  let fits = 0;
  let expired = !expireFirstBearer;
  const activity = (id: number, day: string, typeKey = 'running', eventKey = 'uncategorized') => ({
    activityId: id, activityName: `Sortie ${id}`, startTimeLocal: `${day} 07:30:00`, beginTimestamp: Date.parse(`${day}T06:30:00Z`),
    activityType: { typeKey }, eventType: { typeKey: eventKey }, distance: 10000, duration: 3000, movingDuration: 2990, averageHR: 150,
  });
  const has = (a: string, b: string) => a <= '2026-03-09' && '2026-03-09' <= b;
  const fetch: Fetch = async (input, init) => {
    const url = new URL(String(input));
    const auth = new Headers(init?.headers).get('authorization') ?? '';
    if (url.pathname === GARMIN_TOKEN_PATH) {
      calls.push('token');
      if (init?.method !== 'POST' || auth !== `ApiKey ${GARMIN_KEY}`) return new Response('', { status: 401 });
      return new Response(jwt(++issued));
    }
    calls.push(url.pathname);
    if (!auth.startsWith('Bearer ')) return new Response('', { status: 401 });
    // Premier jeton refusé une fois (révoqué entre-temps) : le client doit en redemander un
    if (!expired) return (expired = true), new Response('', { status: 401 });
    const q = url.searchParams;
    const range = url.pathname.match(/(\d{4}-\d{2}-\d{2})\/(\d{4}-\d{2}-\d{2})$/);
    const [a, b] = range ? [range[1], range[2]] : [q.get('startDate') ?? '', q.get('endDate') ?? ''];
    switch (true) {
      case url.pathname === '/activitylist-service/activities/search/activities':
        return json([activity(1, '2026-03-09'), activity(2, '2026-03-08', 'trail_running', 'race'), activity(3, '2026-03-07', 'running')]);
      case url.pathname.startsWith('/download-service/files/activity/'):
        if (++fits > limitFitAfter) return new Response('', { status: 429 });
        return url.pathname.endsWith('/3') ? new Response('', { status: 404 }) : new Response(await zipped(`${url.pathname.split('/').at(-1)}_ACTIVITY.fit`, FIT), { headers: { 'content-type': 'application/x-zip-compressed' } });
      case url.pathname === '/sleep-service/sleep/dailySleepSummariesByDate':
        return json(has(a, b) ? [{ calendarDate: '2026-03-09', sleepTimeSeconds: 27000, deepSleepSeconds: 5400 }] : []);
      case url.pathname.startsWith('/hrv-service/hrv/daily/'):
        return has(a, b) ? json({ hrvSummaries: [{ calendarDate: '2026-03-09', lastNightAvg: 62 }] }) : new Response(null, { status: 204 });
      case url.pathname === '/usersummary-service/v2/dailysummaries':
        return json({ data: has(a, b) ? [{ calendarDate: '2026-03-09', heartRate: { restingValue: 47 } }] : [] });
      case url.pathname.startsWith('/weight-service/weight/range/'):
        return json({ dailyWeightSummaries: has(a, b) ? [{ summaryDate: '2026-03-09', latestWeight: { weight: 70.4 } }] : [] });
      case url.pathname === '/biometric-service/heartRateZones/v2':
        expect(q.get('generateDefaults')).toBe('false');
        if (refuseZones) return new Response('', { status: 403 });
        return json([{ sport: 'DEFAULT', maxHeartRateUsed: 185 }, { sport: 'RUNNING', maxHeartRateUsed: 191, restingHeartRateUsed: 47, lactateThresholdHeartRateUsed: 172 }]);
    }
    throw new Error(`requête inattendue ${url}`);
  };
  return { fetch, calls };
}

async function garminStore(sources = '{"activities":"garmin","health":"garmin"}', key = GARMIN_KEY) {
  const raw = new MemoryStore({ 'sources.json': sources });
  const tokens = fileTokenStore(raw);
  await tokens.write(GARMIN_KEY_FILE, { apiKey: key, days: 365, savedOn: '2026-03-01' });
  return { raw, tokens };
}

describe('synchro des sources', () => {
  it('COROS : activités, détails, forme, charge et FIT dans la zone raw, état enregistré', async () => {
    const raw = new MemoryStore({ 'sources.json': '{"activities":"coros","health":"none"}' });
    const tokens = await tokenStore(raw);
    const server = fakeCoros();
    const coros = corosClient({ tokens, fetch: server.fetch });
    const { state } = await sourceSync(raw, { coros, tokens }, { ...quiet, stage: false }).syncAll();
    expect(await raw.readText('records.txt')).toContain('LabelId: 200001');
    const details = (await raw.readText('details/part-20260310.jsonl'))!.trim().split('\n').map((l) => JSON.parse(l));
    expect(details.map((d) => d.id).sort()).toEqual(['200001', '200002']);
    expect(await raw.readText('fitness.txt')).toContain('VO2max: 54');
    expect(await raw.readText('load.txt')).toContain('Load Ratio: 1.09');
    expect((await raw.list('fit')).sort()).toEqual(['200001.fit', '200002.fit']);
    expect(state.coros?.lastSummary).toMatch(/2 activités du .* 2 détails, \d+ jours EvoLab, 2 séances prévues, 2 FIT/);
    expect(await raw.readText('evolab.txt')).toMatch(/^EvoLab history\n=+\n\n2026-03-10: load/);
    // Calendrier : séances à partir d'aujourd'hui, la séance passée est écartée
    const planned = JSON.parse((await raw.readText('planned.json'))!);
    expect(planned).toMatchObject({ source: 'coros', from: '2026-03-10', to: '2026-07-08' });
    expect(planned.sessions).toEqual([
      { date: '2026-03-12', name: 'Footing 45 min', distanceKm: 7.5, durationSec: 2700, load: 60 },
      { date: '2026-03-14', name: 'Sortie longue de nuit', distanceKm: 20, durationSec: 7800, load: 160, fromPlan: true },
    ]);
    expect(server.calls).toContain('queryTrainingSchedule');
    expect(JSON.parse((await raw.readText('sync-state.json'))!).coros.lastSuccessDate).toBe('2026-03-10');
    // stage: false (appareil) : pas de réponses brutes
    expect((await raw.keys()).some((k) => k.startsWith('raw/'))).toBe(false);
  });

  it('COROS : les séances prévues passées passent dans planned-history.json avant que planned.json soit remplacé', async () => {
    const old = (date: string, name: string, distanceKm: number) => ({ date, name, distanceKm, durationSec: 3000, load: 50 });
    const raw = new MemoryStore({
      'sources.json': '{"activities":"coros","health":"none"}',
      // calendrier de la synchro précédente : deux séances passées, une d'aujourd'hui, une à venir
      'planned.json': JSON.stringify({
        source: 'coros', fetchedAt: '2026-03-08T08:00:00Z', from: '2026-03-06', to: '2026-07-04',
        sessions: [old('2026-03-07', 'Footing  A', 8), old('2026-03-09', 'Fractionné', 10), old('2026-03-10', 'Footing du jour', 6), old('2026-03-12', 'Footing 45 min', 7.5)],
      }),
      // historique existant : même séance que « Footing A » (remplacée), une vieille de plus d'un an (écartée), une récente (gardée)
      'planned-history.json': JSON.stringify({
        source: 'coros', fetchedAt: '2026-03-01T08:00:00Z',
        sessions: [old('2025-03-01', 'Trop vieille', 5), old('2026-03-07', 'footing a', 5), old('2026-02-20', 'Sortie longue', 18)],
      }),
    });
    const tokens = await tokenStore(raw);
    const coros = corosClient({ tokens, fetch: fakeCoros().fetch });
    await sourceSync(raw, { coros, tokens }, { ...quiet, stage: false }).syncAll();
    const hist = JSON.parse((await raw.readText('planned-history.json'))!);
    expect(hist).not.toHaveProperty('from');
    expect(hist).not.toHaveProperty('to');
    expect(hist.sessions.map((x: { date: string; name: string; distanceKm: number }) => [x.date, x.name, x.distanceKm])).toEqual([
      ['2026-02-20', 'Sortie longue', 18],
      ['2026-03-07', 'Footing  A', 8],
      ['2026-03-09', 'Fractionné', 10],
    ]);
    // Une seconde synchro ne change rien (idempotent) ; la séance d'aujourd'hui attend le lendemain
    await sourceSync(raw, { coros, tokens }, { ...quiet, stage: false }).syncAll();
    expect(JSON.parse((await raw.readText('planned-history.json'))!).sessions).toHaveLength(3);
  });

  it('COROS : premier passage au-delà de la limite de 1 000 sorties, tout l’historique est repris', async () => {
    // 2 500 sorties, une tous les deux jours ; le serveur ne renvoie que les `limit` plus récentes de la fenêtre
    const all = Array.from({ length: 2500 }, (_, i) => {
      const date = addDays('2026-03-09', -2 * i);
      const ts = Date.parse(`${date}T07:00:00Z`) / 1000;
      return { date, block: (n: number) => [`${n}. Outdoor Run — ${date}`, `   Time Window: startTimestamp=${ts} | endTimestamp=${ts + 3600}`, '   Duration: 1:00:00 | Distance: 10.00 km', `   LabelId: ${300000 + i} | SportType: 100`].join('\n') };
    });
    const dash = (c: unknown) => String(c).replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
    const records = (args: Record<string, unknown>) => {
      const inside = all.filter((a) => a.date >= dash(args['startDate']) && a.date <= dash(args['endDate'])).slice(0, Number(args['limit']));
      return [`Sport Records — x (${inside.length} records)`, '========================', '', ...inside.map((a, i) => a.block(i + 1))].join('\n\n');
    };
    const raw = new MemoryStore();
    const tokens = await tokenStore(raw);
    const server = fakeCoros({ records });
    const coros = corosClient({ tokens, fetch: server.fetch });
    const { state } = await sourceSync(raw, { coros, tokens }, { ...quiet, stage: false, detailsPerRun: 0, fitPerRun: 0 }).syncAll();
    expect(state.coros?.lastError ?? null).toBeNull();
    const text = (await raw.readText('records.txt'))!;
    expect((text.match(/LabelId: /g) ?? []).length).toBe(2500);
    expect(server.calls.filter((c) => c === 'querySportRecords').length).toBeLessThan(20);
  });

  it('COROS : outils retirés par COROS (détails, forme, charge), le calendrier et les FIT arrivent quand même', async () => {
    const raw = new MemoryStore({ 'sources.json': '{"activities":"coros","health":"none"}', 'load.txt': 'Training Load Assessment\n\n2026-03-01\nLoad Ratio: 0.9\n' });
    const tokens = await tokenStore(raw);
    const server = fakeCoros({ removed: ['queryActivitySummary', 'queryEvoLab'] });
    const coros = corosClient({ tokens, fetch: server.fetch });
    const { state } = await sourceSync(raw, { coros, tokens }, { ...quiet, stage: false }).syncAll();
    expect(await raw.readText('records.txt')).toContain('LabelId: 200001');
    expect((await raw.list('fit')).sort()).toEqual(['200001.fit', '200002.fit']);
    expect(await raw.readText('planned.json')).toContain('Footing 45 min');
    // Un seul essai de détail : l'outil manque, inutile de le redemander pour chaque sortie
    expect(server.calls.filter((c) => c === 'queryActivitySummary')).toHaveLength(1);
    expect(await raw.list('details')).toEqual([]);
    expect(await raw.readText('fitness.txt')).toBeNull();
    expect(await raw.readText('load.txt')).toContain('2026-03-01');
    expect(state.coros?.lastError).toBeUndefined();
    expect(state.coros?.lastSummary).toMatch(/0 détails, 2 séances prévues, 2 FIT, .*détails indisponible .*-32602.*, forme indisponible .*, charge indisponible .*, historique EvoLab indisponible/);
  });

  it('COROS : paire de chaussures par sortie, récentes d’abord, par lots ; sans paire relue 14 jours ; échec redemandé', async () => {
    const block = (id: number, date: string) => `\n\n9. Outdoor Run — ${date}\n   Time Window: startTimestamp=${Date.parse(`${date}T07:00:00Z`) / 1000} | endTimestamp=1\n   LabelId: ${id} | SportType: 100`;
    const records = RECORDS + block(100001, '2025-12-01') + block(100002, '2025-11-01') + block(100003, '2025-10-01');
    const replies: Record<string, string> = {
      '200001': 'Activity Detail\n\nGear: Paire A, shoes, Paire A',
      '200002': 'Activity Detail\n\nGear: not available',
      '100001': 'réponse illisible',
      '100002': 'Activity Detail\n\nGear: not available',
      '100003': 'Activity Detail\n\nGear: Paire B, shoes, Paire B',
    };
    const raw = new MemoryStore({ 'sources.json': '{"activities":"coros","health":"none"}' });
    const tokens = await tokenStore(raw);
    const server = fakeCoros({ records: () => records, gear: (id) => replies[id] });
    const coros = corosClient({ tokens, fetch: server.fetch });
    const run = () => sourceSync(raw, { coros, tokens }, { ...quiet, stage: false, gearPerRun: 3 }).syncAll();
    const gear = async () => JSON.parse((await raw.readText('gear.json'))!);

    expect((await run()).state.coros?.lastSummary).toContain('chaussures de 2 sorties (reste 3)');
    expect(server.gearCalls).toEqual(['200001', '200002', '100001']);
    expect(await gear()).toEqual({ '200001': 'Paire A', '200002': null });

    // Paire choisie après coup, puis la suite de l'historique ; l'échec passe après les autres
    server.gearCalls.length = 0;
    replies['200002'] = 'Gear: Paire A, shoes, Paire A';
    await run();
    expect(server.gearCalls).toEqual(['200002', '100002', '100003']);
    server.gearCalls.length = 0;
    replies['100001'] = 'Gear: not available';
    await run();
    expect(server.gearCalls).toEqual(['100001']);
    expect(await gear()).toEqual({ '200001': 'Paire A', '200002': 'Paire A', '100001': null, '100002': null, '100003': 'Paire B' });
    // Tout est lu : une vieille sortie sans paire n'est plus redemandée
    server.gearCalls.length = 0;
    await run();
    expect(server.gearCalls).toEqual([]);
  });

  it('COROS : limite de débit ou outil retiré pendant la lecture des paires, la synchro réussit et garde ce qui est lu', async () => {
    const raw = new MemoryStore({ 'sources.json': '{"activities":"coros","health":"none"}' });
    const tokens = await tokenStore(raw);
    const limited = fakeCoros({ gear: (id) => (id === '200001' ? 'Gear: Paire A, shoes, Paire A' : 'Rate limit exceeded') });
    const first = await sourceSync(raw, { coros: corosClient({ tokens, fetch: limited.fetch }), tokens }, { ...quiet, stage: false }).syncAll();
    expect(first.state.coros).toMatchObject({ lastSuccessDate: '2026-03-10', gearFailures: {} });
    expect(JSON.parse((await raw.readText('gear.json'))!)).toEqual({ '200001': 'Paire A' });
    const gone = fakeCoros({ removed: ['queryActivityDetail'] });
    const second = await sourceSync(raw, { coros: corosClient({ tokens, fetch: gone.fetch }), tokens }, { ...quiet, stage: false }).syncAll();
    expect(second.state.coros?.lastError).toBeUndefined();
    expect(second.state.coros?.lastSummary).toMatch(/chaussures indisponible/);
    expect(JSON.parse((await raw.readText('gear.json'))!)).toEqual({ '200001': 'Paire A' });
  });

  it('santé COROS : sommeil, VFC et FC de repos du jour (« Test RHR ») sans queryRestingHeartRate', async () => {
    const raw = new MemoryStore({ 'sources.json': '{"activities":"coros","health":"coros"}' });
    const tokens = await tokenStore(raw);
    const server = fakeCoros();
    const coros = corosClient({ tokens, fetch: server.fetch });
    const { state } = await sourceSync(raw, { coros, tokens }, { ...quiet, stage: false, only: 'corosHealth' }).syncAll();
    expect(state.corosHealth?.lastError).toBeUndefined();
    const health = JSON.parse((await raw.readText('health-coros.json'))!);
    expect(health.days['2026-03-10']).toMatchObject({ rhr: 47 });
    expect(health.days['2026-03-09']).toMatchObject({ sleepMain: 420, hrv: 61 });
    expect(server.calls).not.toContain('queryRestingHeartRate');
  });

  it('COROS : historique EvoLab repris par tranches de 366 jours jusqu’à la première sortie, puis les derniers jours seulement', async () => {
    const old = '\n\n3. Outdoor Run — 2023-05-01\n   Time Window: startTimestamp=1682920800 | endTimestamp=1682924400\n   Duration: 50:00 | Distance: 10.00 km\n   LabelId: 100001 | SportType: 100';
    const raw = new MemoryStore({ 'sources.json': '{"activities":"coros","health":"none"}' });
    const tokens = await tokenStore(raw);
    const server = fakeCoros({ records: () => RECORDS + old });
    const coros = corosClient({ tokens, fetch: server.fetch });
    const sync = sourceSync(raw, { coros, tokens }, { ...quiet, stage: false });
    const first = await sync.syncAll();
    // Dernière année, puis deux tranches plus anciennes, la dernière arrêtée à la première sortie
    expect(server.evolabCalls).toEqual(['20250310-20260310', '20240309-20250309', '20230501-20240308']);
    expect(first.state.coros?.evolabDone).toBe(true);
    const text = (await raw.readText('evolab.txt'))!;
    expect(text.split('\n').filter((l) => /^\d{4}/.test(l))).toHaveLength(283);
    const days = parseEvoLab(rawText(text));
    expect(days[0]).toEqual({ date: '2025-06-03', vo2max: 50, runningLevel: 85.5, thresholdPace: '4:25', thresholdHr: 176 });
    expect(days.at(-1)!.vo2max).toBe(52);
    // Synchro suivante : depuis la dernière ligne moins le recouvrement, sans refaire l'historique
    server.evolabCalls.length = 0;
    await sync.syncAll();
    expect(server.evolabCalls).toEqual(['20260307-20260310']);
    expect(await raw.readText('evolab.txt')).toBe(text);
  });

  it('COROS : quota FIT atteint, la synchro réussit quand même', async () => {
    const raw = new MemoryStore();
    const tokens = await tokenStore(raw);
    const coros = corosClient({ tokens, fetch: fakeCoros({ quota: true }).fetch });
    const { state } = await sourceSync(raw, { coros, tokens }, quiet).syncAll();
    expect(state.coros?.lastSummary).toContain('quota de 50/jour atteint');
    expect(state.coros?.fitQuotaHitAt).toBeTruthy();
    // stage par défaut (NAS) : réponses brutes conservées
    expect(await raw.readText('raw/coros/querySportRecords/2026-03-10.json')).toContain('200001');
  });

  it('COROS : FIT seulement depuis l’hôte des FIT COROS, taille bornée', async () => {
    // Adresse hors de coros.com renvoyée par le MCP : jamais demandée (le serveur simulé lèverait « requête inattendue »)
    let raw = new MemoryStore({ 'records.txt': RECORDS });
    let tokens = await tokenStore(raw);
    let server = fakeCoros({ fitUrl: (id) => `https://evil.example/fit/${id}.fit` });
    let sync = sourceSync(raw, { coros: corosClient({ tokens, fetch: server.fetch }), tokens }, quiet);
    expect((await sync.syncOne('200002')).ok).toBe(false);
    expect(await raw.read('fit/200002.fit')).toBeNull();
    expect(server.calls.some((c) => c.startsWith('fit:'))).toBe(false);
    // Hôte COROS, mais réponse plus grande que la borne : rien d'écrit
    raw = new MemoryStore({ 'records.txt': RECORDS });
    tokens = await tokenStore(raw);
    server = fakeCoros();
    sync = sourceSync(raw, { coros: corosClient({ tokens, fetch: server.fetch }), tokens }, { ...quiet, maxFitBytes: FIT.length - 1 });
    expect((await sync.syncOne('200002')).ok).toBe(false);
    expect(server.calls.some((c) => c.startsWith('fit:https://s3eu.coros.com/'))).toBe(true);
    expect(await raw.read('fit/200002.fit')).toBeNull();
  });

  it('listes blanches : outil COROS d’écriture et chemin Strava hors liste refusés avant tout envoi', async () => {
    const raw = new MemoryStore();
    const tokens = await tokenStore(raw);
    let sent = 0;
    const fetch: Fetch = async () => (sent++, json({}));
    await expect(corosClient({ tokens, fetch }).callTool('createSingleWorkout', {})).rejects.toThrow(/non autorisé/);
    await expect(stravaClient({ tokens, fetch }).get('/athlete')).rejects.toThrow(/non autorisé/);
    expect(sent).toBe(0);
  });

  it('jeton expiré : renouvelé une seule fois pour deux appels simultanés, nouveau refresh token gardé', async () => {
    const raw = new MemoryStore();
    const base = await tokenStore(raw, { expired: true });
    let chain = Promise.resolve();
    let guarded = 0;
    // Verrou comme navigator.locks : un renouvellement à la fois, relecture des jetons une fois le verrou pris
    const tokens: TokenStore = {
      ...base,
      refresh: <T>(_: string, fn: () => Promise<T>) => {
        guarded++;
        const run = chain.then(fn);
        chain = run.then(() => undefined, () => undefined);
        return run;
      },
    };
    const server = fakeCoros();
    const coros = corosClient({ tokens, fetch: server.fetch });
    await Promise.all([coros.callTool('queryEvoLab', { section: 'overview' }), coros.callTool('queryEvoLab', { section: 'trainingLoad', days: 7 })]);
    expect(server.calls.filter((c) => c.startsWith('token:'))).toEqual(['token:refresh_token:ref-0']);
    expect(guarded).toBe(2);
    const saved = await base.read('coros-tokens.json');
    expect(saved).toMatchObject({ access_token: 'acc-1', refresh_token: 'ref-1' });
  });

  it('appareil secondaire : renouvellement refusé, aucun appel au serveur de jetons, jetons intacts', async () => {
    const raw = new MemoryStore({ 'sources.json': '{"activities":"coros","health":"none"}' });
    const base = await tokenStore(raw, { expired: true });
    const tokens: TokenStore = {
      ...base,
      refresh: async () => {
        throw new Error('synchro réservée à l’appareil principal');
      },
    };
    const server = fakeCoros();
    const coros = corosClient({ tokens, fetch: server.fetch });
    const { state } = await sourceSync(raw, { coros, tokens }, quiet).syncAll();
    expect(state.coros?.lastError).toMatch(/appareil principal/);
    expect(state.coros?.reauthSince).toBeUndefined();
    expect(server.calls.some((c) => c.startsWith('token:'))).toBe(false);
    expect(await base.read('coros-tokens.json')).toMatchObject({ refresh_token: 'ref-0' });
  });

  it('jeton refusé avant son expiration : renouvelé une fois, la synchro continue', async () => {
    const raw = new MemoryStore({ 'sources.json': '{"activities":"coros","health":"none"}' });
    const tokens = await tokenStore(raw, { access: 'revoked' });
    const server = fakeCoros();
    const coros = corosClient({ tokens, fetch: server.fetch });
    const { state } = await sourceSync(raw, { coros, tokens }, quiet).syncAll();
    expect(state.coros?.reauthSince).toBeUndefined();
    expect(state.coros?.lastSuccess).toBeTruthy();
    expect(server.calls.filter((c) => c.startsWith('token:'))).toEqual(['token:refresh_token:ref-0']);
  });

  it('jeton refusé même renouvelé : pause jusqu’à la reconnexion, puis reprise', async () => {
    const raw = new MemoryStore({ 'sources.json': '{"activities":"coros","health":"none"}' });
    const tokens = await tokenStore(raw, { access: 'revoked' });
    const server = fakeCoros();
    server.state.refuseAll = true;
    const coros = corosClient({ tokens, fetch: server.fetch });
    const first = await sourceSync(raw, { coros, tokens }, quiet).syncAll();
    expect(first.state.coros?.reauthSince).toBeTruthy();
    const before = server.calls.length;
    const paused = await sourceSync(raw, { coros, tokens }, quiet).syncAll();
    expect(server.calls.length).toBe(before);
    expect(paused.state.coros?.reauthSince).toBeTruthy();
    // Reconnexion : nouveaux jetons écrits après la mise en pause
    await new Promise((r) => setTimeout(r, 5));
    await tokens.write('coros-tokens.json', { access_token: 'acc-new', refresh_token: 'ref-new', expires_at: Date.now() + 3_600_000 });
    server.state.refuseAll = false;
    const resumed = await sourceSync(raw, { coros, tokens }, quiet).syncAll();
    expect(resumed.state.coros?.reauthSince).toBeUndefined();
    expect(resumed.state.coros?.lastSuccess).toBeTruthy();
  });

  it('Strava : activités fusionnées, streams compressés, arrêt propre à la limite de débit', async () => {
    const raw = new MemoryStore({ 'sources.json': '{"activities":"strava","health":"none"}' });
    const tokens = fileTokenStore(raw);
    await tokens.write('strava-client.json', { client_id: '123', client_secret: 's'.repeat(40) });
    await tokens.write('strava-tokens.json', { access_token: 'a', refresh_token: 'r', expires_at: Date.now() + 3_600_000, scope: 'read,activity:read_all' });
    const run = (id: number, day: string) => ({ id, type: 'Run', sport_type: 'Run', start_date: `${day}T07:00:00Z`, start_date_local: `${day}T08:00:00Z`, distance: 10000, moving_time: 3000, name: 'Sortie' });
    let streamCalls = 0;
    const fetch: Fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname === '/api/v3/athlete/activities') return json([run(11, '2026-03-09'), run(12, '2026-03-08'), { ...run(13, '2026-03-07'), type: 'Ride', sport_type: 'Ride' }]);
      if (url.pathname.endsWith('/streams')) {
        streamCalls++;
        if (streamCalls >= 2) return json({}, 429);
        return json({ time: { data: [0, 1, 2] }, distance: { data: [0, 3, 6] } });
      }
      throw new Error(`inattendu ${url}`);
    };
    const strava = stravaClient({ tokens, fetch });
    const { state } = await sourceSync(raw, { strava, tokens }, quiet).syncAll();
    const list = JSON.parse((await raw.readText('strava/activities.json'))!);
    expect(list.map((a: { id: string }) => a.id).sort()).toEqual(['strava:11', 'strava:12']);
    expect(await raw.list('tracks')).toEqual(['strava-11.json.gz']);
    expect(state.strava?.lastSummary).toMatch(/2 sorties .* 1 tracés \(reste 1\) \(limite de débit atteinte\)/);
  });

  it('Strava : paire de chaussures par gear_id, une requête par paire, jamais bloquante', async () => {
    const raw = new MemoryStore({ 'sources.json': '{"activities":"strava","health":"none"}', 'gear.json': '{"strava:9":"Ancienne"}' });
    const tokens = fileTokenStore(raw);
    await tokens.write('strava-client.json', { client_id: '123', client_secret: 's'.repeat(40) });
    await tokens.write('strava-tokens.json', { access_token: 'a', refresh_token: 'r', expires_at: Date.now() + 3_600_000, scope: 'read,activity:read_all' });
    const run = (id: number, gear_id?: string | null, type = 'Run') => ({ id, type, sport_type: type, start_date: '2026-03-08T07:00:00Z', start_date_local: '2026-03-08T08:00:00Z', distance: 10000, moving_time: 3000, name: 'Sortie', gear_id });
    const list = [run(11, 'g1'), run(12, 'g1'), run(13, 'g2'), run(14, 'g2'), run(15, null), run(16), run(17, 'b1', 'Ride')];
    const details: string[] = [];
    const fetch: Fetch = async (input) => {
      const { pathname } = new URL(String(input));
      if (pathname.endsWith('/athlete/activities')) return json(list);
      const id = pathname.match(/\/activities\/(\d+)$/)?.[1];
      if (!id) return json({}, 404);
      details.push(id);
      return id === '13' ? json({}, 404) : json({ id: Number(id), gear: { id: 'g', name: ` Paire ${id} ` } });
    };
    const sync = () => sourceSync(raw, { strava: stravaClient({ tokens, fetch }), tokens }, quiet).syncAll();
    const { state } = await sync();
    expect(JSON.parse((await raw.readText('gear.json'))!)).toEqual({ 'strava:9': 'Ancienne', 'strava:11': 'Paire 11', 'strava:12': 'Paire 11', 'strava:15': null });
    expect(state.strava?.lastSummary).toMatch(/chaussures de 2 sorties/);
    expect(state.strava?.lastSuccess).toBeTruthy();
    // La paire nommée n'est plus redemandée ; celle en échec l'est, trois fois au plus
    for (let i = 0; i < 4; i++) await sync();
    expect(details).toEqual(['11', '13', '13', '13']);
  });

  it('Strava : tours de la montre gardés avec les streams, ajoutés aux tracés déjà là, réessayés après un échec', async () => {
    const raw = new MemoryStore({ 'sources.json': '{"activities":"strava","health":"none"}' });
    const tokens = fileTokenStore(raw);
    await tokens.write('strava-client.json', { client_id: '123', client_secret: 's'.repeat(40) });
    await tokens.write('strava-tokens.json', { access_token: 'a', refresh_token: 'r', expires_at: Date.now() + 3_600_000, scope: 'read,activity:read_all' });
    const run = (id: number, day: string) => ({ id, type: 'Run', sport_type: 'Run', start_date: `${day}T07:00:00Z`, start_date_local: `${day}T08:00:00Z`, distance: 10000, moving_time: 3000, name: 'Sortie' });
    const old = { start: 1, time: { data: [0, 1, 2] }, distance: { data: [0, 3, 6] } };
    await raw.write('tracks/strava-12.json.gz', await gzip(encodeText(JSON.stringify(old))));
    await raw.write('fit-derived/strava-12.json', encodeText('{"v":1}'));
    const laps = [{ id: 7, name: 'Lap 1', start_index: 0, end_index: 1 }, { id: 8, name: 'Lap 2', start_index: 1, end_index: 2 }];
    const kept = laps.map(({ start_index, end_index }) => ({ start_index, end_index }));
    const calls: string[] = [];
    let down = true;
    const fetch: Fetch = async (input) => {
      const { pathname } = new URL(String(input));
      calls.push(pathname.replace('/api/v3', ''));
      if (pathname.endsWith('/athlete/activities')) return json([run(11, '2026-03-09'), run(12, '2026-03-08')]);
      if (pathname.endsWith('/streams')) return json({ time: old.time, distance: old.distance });
      if (pathname.endsWith('/11/laps') && down) return json({}, 404);
      if (pathname.endsWith('/laps')) return json(laps);
      throw new Error(`inattendu ${pathname}`);
    };
    const track = async (id: number) => JSON.parse(decodeText(await gunzip((await raw.read(`tracks/strava-${id}.json.gz`))!)));
    const sync = () => sourceSync(raw, { strava: stravaClient({ tokens, fetch }), tokens }, quiet).syncAll();
    // Tours de la sortie 11 refusés : ses streams sont gardés ; la 12, déjà téléchargée, reçoit les siens et sera réanalysée
    const { state } = await sync();
    expect((await track(11)).time.data).toEqual([0, 1, 2]);
    expect((await track(11)).laps).toBeUndefined();
    expect(await track(12)).toEqual({ ...old, laps: kept });
    expect(await raw.read('fit-derived/strava-12.json')).toBeNull();
    expect(state.strava?.lastSummary).toMatch(/tours ajoutés à 1 tracés \(reste 1\)/);
    down = false;
    await sync();
    expect((await track(11)).laps).toEqual(kept);
    // Tout est là : plus aucune requête de tours
    calls.length = 0;
    await sync();
    expect(calls).toEqual(['/athlete/activities']);
  });

  it('Google Health : jeton renouvelé par le point injecté (relais), sans secret côté appareil', async () => {
    const raw = new MemoryStore({ 'sources.json': '{"activities":"strava","health":"google"}' });
    const tokens = fileTokenStore(raw);
    await tokens.write('google-tokens.json', { access_token: 'old', refresh_token: 'g-ref', expires_at: 0 });
    const relayed: Record<string, string>[] = [];
    const google = googleClient({
      tokens,
      token: async (params) => (relayed.push(params), { status: 200, body: { access_token: 'g-acc', expires_in: 3600 } }),
      fetch: async (input, init) => {
        expect(new Headers(init?.headers).get('authorization')).toBe('Bearer g-acc');
        const type = String(input).match(/dataTypes\/([^/]+)\//)![1];
        return json(type === 'daily-resting-heart-rate' ? { dataPoints: [{ dailyRestingHeartRate: { date: { year: 2026, month: 3, day: 9 }, beatsPerMinute: 48 } }] } : { dataPoints: [] });
      },
    });
    const { state } = await sourceSync(raw, { google, tokens }, { ...quiet, only: 'google' }).syncAll();
    expect(relayed).toEqual([{ grant_type: 'refresh_token', refresh_token: 'g-ref' }]);
    expect(state.google?.lastError).toBeUndefined();
    expect(await tokens.read('google-tokens.json')).toMatchObject({ access_token: 'g-acc', refresh_token: 'g-ref' });
    expect(await raw.readText('health-api.json')).toBeTruthy();
  });

  it('« Affiner avec le tracé » : FIT d’une sortie COROS connue, erreur notée pour une inconnue', async () => {
    const raw = new MemoryStore({ 'records.txt': RECORDS });
    const tokens = await tokenStore(raw);
    const coros = corosClient({ tokens, fetch: fakeCoros().fetch });
    const sync = sourceSync(raw, { coros, tokens }, quiet);
    expect((await sync.syncOne('200002')).ok).toBe(true);
    expect(await raw.read('fit/200002.fit')).toEqual(FIT);
    expect((await sync.syncOne('999')).ok).toBe(false);
    expect((await sync.loadState())['lastFitError']).toMatch(/999 : activité 999 inconnue/);
  });
  it('« Relancer les FIT » : écrase le FIT des sorties récentes, rafraîchit le détail, supprime l’analyse en cache', async () => {
    const stale = new Uint8Array([1, 2, 3]);
    const raw = new MemoryStore({
      'records.txt': RECORDS,
      'fit/200001.fit': stale,
      'fit/200002.fit': stale,
      'fit-derived/200001.json': '{"v":1}',
      'fit-derived/200002.json': '{"v":1}',
    });
    const tokens = await tokenStore(raw);
    const coros = corosClient({ tokens, fetch: fakeCoros().fetch });
    const sync = sourceSync(raw, { coros, tokens }, quiet);
    // 2026-03-10 − 2 jours : seule la sortie du 9 est concernée
    expect((await sync.refetchRecent(2)).ok).toBe(true);
    expect(await raw.read('fit/200001.fit')).toEqual(FIT);
    expect(await raw.read('fit/200002.fit')).toEqual(stale);
    expect(await raw.read('fit-derived/200001.json')).toBeNull();
    expect(await raw.read('fit-derived/200002.json')).not.toBeNull();
    expect(await raw.readText('details/part-20260310.jsonl')).toContain('"200001"');
  });
  it('Garmin : zones de FC refusées, la synchro va au bout sans demander une nouvelle clé', async () => {
    const { raw, tokens } = await garminStore();
    const garmin = garminClient({ tokens, fetch: fakeGarmin({ refuseZones: true }).fetch });
    const { state } = await sourceSync(raw, { garmin, tokens }, quiet).syncAll();
    expect(state.garmin?.lastSummary).toMatch(/3 sorties/);
    expect(state.garminHealth?.lastSummary).toMatch(/1 FC de repos/);
    expect(state.garmin?.reauthSince ?? state.garminHealth?.reauthSince).toBeUndefined();
    expect(await raw.readText('garmin/heart-rate.json')).toBeNull();
  });
  it('Garmin : sorties, FIT extraits des zips, santé ; un seul jeton pour toute la synchro', async () => {
    const { raw, tokens } = await garminStore();
    const server = fakeGarmin();
    const garmin = garminClient({ tokens, fetch: server.fetch });
    const { state } = await sourceSync(raw, { garmin, tokens }, { ...quiet, stage: false }).syncAll();
    const list = JSON.parse((await raw.readText('garmin/activities.json'))!);
    expect(list.map((a: { id: string }) => a.id)).toEqual(['garmin:3', 'garmin:2', 'garmin:1']);
    expect(list.find((a: { id: string }) => a.id === 'garmin:2')).toMatchObject({ sportType: 102, race: true, file: 'fit' });
    expect((await raw.list('fit')).sort()).toEqual(['garmin-1.fit', 'garmin-2.fit']);
    expect(await raw.read('fit/garmin-1.fit')).toEqual(FIT);
    const health = JSON.parse((await raw.readText('health-garmin.json'))!);
    expect(health.days['2026-03-09']).toMatchObject({ sleepMain: 450, deepMin: 90, hrv: 62, rhr: 47 });
    expect(health.weight).toEqual([{ date: '2026-03-09', kg: 70.4 }]);
    expect(JSON.parse((await raw.readText('garmin/heart-rate.json'))!)).toEqual({ max: 191, rest: 47, threshold: 172 });
    expect(server.calls.filter((c) => c.includes('heartRateZones'))).toHaveLength(1);
    expect(state.garmin?.lastSummary).toMatch(/^3 sorties du 2000-01-01 au 2026-03-10, 3 nouvelles, 2 FIT$/);
    expect(state.garminHealth?.lastSummary).toMatch(/1 nuits, 1 VFC, 1 FC de repos, 1 pesées/);
    expect(server.calls.filter((c) => c === 'token')).toHaveLength(1);
    // Une sortie sans fichier (404) n'est plus redemandée
    expect(state.garmin?.fitFailures).toEqual({ 'garmin:3': 3 });
    expect(await raw.list('raw')).toEqual([]);
  });

  it('Garmin : clé refusée → pause sans appel, reprise avec une nouvelle clé', async () => {
    const { raw, tokens } = await garminStore('{"activities":"garmin","health":"none"}', 'cle-expiree-garmin-000000000000');
    const server = fakeGarmin();
    const garmin = garminClient({ tokens, fetch: server.fetch });
    const first = await sourceSync(raw, { garmin, tokens }, quiet).syncAll();
    expect(first.state.garmin?.reauthSince).toBeTruthy();
    expect(first.state.garmin?.lastError).toMatch(/garmin \(clé refusée ou expirée\)/);
    server.calls.length = 0;
    await sourceSync(raw, { garmin, tokens }, quiet).syncAll();
    expect(server.calls).toEqual([]);
    await new Promise((r) => setTimeout(r, 5));
    await tokens.write(GARMIN_KEY_FILE, { apiKey: GARMIN_KEY, days: 90, savedOn: '2026-03-10' });
    const third = await sourceSync(raw, { garmin, tokens }, quiet).syncAll();
    expect(third.state.garmin?.reauthSince).toBeUndefined();
    expect(third.state.garmin?.lastSummary).toMatch(/3 sorties/);
  });

  it('Garmin : jeton refusé par l’API → un seul nouveau jeton ; arrêt propre à la limite de débit', async () => {
    const { raw, tokens } = await garminStore('{"activities":"garmin","health":"none"}');
    const server = fakeGarmin({ limitFitAfter: 1, expireFirstBearer: true });
    const garmin = garminClient({ tokens, fetch: server.fetch });
    const { state } = await sourceSync(raw, { garmin, tokens }, quiet).syncAll();
    expect(server.calls.filter((c) => c === 'token')).toHaveLength(2);
    expect(state.garmin?.lastSummary).toMatch(/1 FIT \(reste 2\) \(limite de débit atteinte\)/);
  });

  it('Garmin : rien hors de la liste blanche, « Affiner » télécharge le FIT d’une sortie', async () => {
    const { raw, tokens } = await garminStore();
    const server = fakeGarmin();
    const garmin = garminClient({ tokens, fetch: server.fetch });
    await expect(garmin.json('/userprofile-service/userprofile/settings')).rejects.toThrow(/non autorisée/);
    await expect(garmin.json('/sleep-service/sleep/dailySleepSummariesByDate', { startDate: '2026-03-01', endDate: '2026-03-02', foo: 'bar' })).rejects.toThrow(/non autorisée/);
    expect(server.calls).toEqual([]);
    await raw.write('garmin/activities.json', JSON.stringify([{ id: 'garmin:2', sportType: 102, name: 'x', date: '2026-03-08', start: 1, durationSec: 1, distanceKm: 1 }]));
    const sync = sourceSync(raw, { garmin, tokens }, quiet);
    expect(await sync.syncOne('garmin:2')).toEqual({ ok: true, message: 'FIT de garmin:2 (2026-03-08) téléchargé' });
    expect(await raw.read('fit/garmin-2.fit')).toEqual(FIT);
    expect((await sync.syncOne('garmin:9')).ok).toBe(false);
    expect((await sync.loadState()).coros).toBeUndefined();
  });

  it('Garmin : validation de la clé saisie', () => {
    expect(validateGarminKey({ apiKey: `  ${GARMIN_KEY} `, days: '365' }, '2026-03-10')).toEqual({ apiKey: GARMIN_KEY, days: 365, savedOn: '2026-03-10' });
    expect(() => validateGarminKey({ apiKey: 'court', days: 365 })).toThrow(/Clé/);
    expect(() => validateGarminKey({ apiKey: GARMIN_KEY, days: 7 })).toThrow(/Durée/);
    expect(() => validateGarminKey({ apiKey: GARMIN_KEY, days: 30, extra: 1 })).toThrow(/champ inconnu/);
  });
});

describe('fenêtre de synchro', () => {
  it('jamais plus de 30 jours avant la dernière donnée, même si la dernière réussite est ancienne', () => {
    expect(windowStart('2026-01-01', '2026-03-09')).toBe('2026-02-07');
    expect(windowStart('2026-03-01', '2026-03-09')).toBe('2026-03-01');
    expect(windowStart(undefined, '2026-03-09')).toBe('2026-03-09');
    expect(windowStart('2026-03-01', undefined)).toBe('2026-03-01');
  });
});

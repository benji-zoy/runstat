// Reconstruction complète du snapshot dans l'environnement de test du navigateur, depuis des données brutes
// fictives : le résultat doit être celui de l'ancien pipeline Node (build-fit.mjs + build-data.mjs), octet pour
// octet hors generatedAt. Même chose avec le stockage IndexedDB (fake-indexeddb).
import { IDBFactory } from 'fake-indexeddb';
import { buildFit } from '../pipeline/build-fit.ts';
import { gunzip } from '../fit/parse-fit.ts';
import { indexedDbStorage } from '../storage/indexeddb.ts';
import { memoryStorage } from '../storage/memory.ts';
import type { FileData, Storage } from '../storage/types.ts';
import { corosRaw, expected, stravaRaw } from '../testing/fixtures.ts';
import { buildSnapshot, snapshotSummary, writeSnapshot } from './build.ts';

const now = new Date('2026-03-11T06:00:00Z');

async function load(storage: Storage, files: Record<string, FileData>) {
  for (const [path, data] of Object.entries(files)) await storage.raw.write(path, data);
  return storage;
}

/** Pipeline complet (build-fit puis build-data), comme `npm run data` */
async function rebuild(storage: Storage) {
  const fit = await buildFit(storage.raw);
  const result = await buildSnapshot(storage.raw, { now });
  await writeSnapshot(storage, result);
  const read = async (path: string) => JSON.parse((await storage.snapshot.readText(path))!);
  return { fit, result, coros: await read('coros.json'), routes: await read('routes.json') };
}

const withoutDate = ({ generatedAt, ...rest }: { generatedAt: string }) => rest;

describe('snapshot COROS + Google Health', () => {
  it('identique à la sortie du pipeline Node', async () => {
    const storage = await load(memoryStorage(), corosRaw());
    const { fit, result, coros, routes } = await rebuild(storage);
    expect(fit).toMatchObject({ done: 1, skipped: 0, failed: 0, total: 1 });
    expect(coros.generatedAt).toBe(now.toISOString());
    expect(withoutDate(coros)).toEqual(expected.coros);
    expect(JSON.stringify(withoutDate(result.snapshot))).toBe(JSON.stringify(expected.coros));
    expect(routes).toEqual(expected.routes);
    expect(await storage.raw.readText('missing-details.txt')).toBe(expected.missing);
    expect(result.warnings).toEqual([
      'Ligne ignorée dans part-00.jsonl: pas du json',
      'Classement sans sortie correspondante : date-2025-01-01-10.json',
    ]);
    expect(snapshotSummary(result)).toContain('6 activités COROS, 77.0 km, 5 enrichies, 1 sans détail');
  });

  it('historique du calendrier et liens manuels : recopiés quand ils existent, absents sinon', async () => {
    const planned = { source: 'coros', fetchedAt: '2026-11-10T06:00:00Z', from: '2026-11-10', to: '2027-03-10', sessions: [{ date: '2026-11-12', name: 'Footing', distanceKm: 8, durationSec: 2700, load: 40 }] };
    const history = { source: 'coros', fetchedAt: '2026-11-09T06:00:00Z', sessions: [{ date: '2026-11-05', name: 'Fractionné', distanceKm: 10, durationSec: 3600, load: 80 }] };
    const links = { v: 1, links: [{ activity: '100003', unplanned: true, at: '2026-11-11T08:00:00Z' }] };
    const base = await rebuild(await load(memoryStorage(), corosRaw()));
    expect(base.coros).not.toHaveProperty('planLinks');
    expect(base.coros).not.toHaveProperty('runnerCards');
    expect(base.coros.planned).toBeUndefined();
    const storage = await load(memoryStorage(), corosRaw());
    await storage.raw.write('planned.json', JSON.stringify(planned));
    await storage.raw.write('planned-history.json', JSON.stringify(history));
    await storage.raw.write('plan-links.json', JSON.stringify(links));
    await storage.raw.write('runner-cards.json', JSON.stringify({ v: 1, cards: [{ year: 2025 }] }));
    const { coros } = await rebuild(storage);
    expect(coros.planned).toEqual({ ...planned, history: history.sessions });
    expect(coros.planLinks).toEqual(links);
    expect(coros.runnerCards).toEqual([{ year: 2025 }]);
  });

  it('notes des sorties, paire de la montre, chaussures et prévision : recopiées quand elles existent, absentes sinon', async () => {
    const storage = await load(memoryStorage(), corosRaw());
    const bare = (await rebuild(storage)).coros;
    const id = bare.activities[0].id;
    expect(bare.shoes ?? bare.weekForecast ?? bare.activities[0].journal ?? bare.activities[0].gear).toBeUndefined();
    await storage.raw.write(`run-notes/${id}.json`, JSON.stringify({ rpe: 7, type: 'tempo' }));
    await storage.raw.write('gear.json', JSON.stringify({ [id]: 'Paire A', autre: null }));
    await storage.raw.write('course-names.json', JSON.stringify({ v: 1, names: { x: 'Tour du Lac' } }));
    await storage.raw.write('shoes.json', JSON.stringify({ v: 1, shoes: [{ id: 'a', name: 'A', use: 'daily', limitKm: 700, gear: 'Paire A' }] }));
    await storage.raw.write('pause.json', JSON.stringify({ v: 1, pauses: [{ kind: 'injury', since: '2026-12-01', zone: 'calf' }] }));
    await storage.raw.write('weather/week.json', JSON.stringify({ fetchedAt: '2026-12-29T06:00:00Z', hours: [['2026-12-29T18', 7, 25, 0]] }));
    const { coros: snapshot } = await rebuild(storage);
    expect(snapshot.activities[0]).toMatchObject({ journal: { rpe: 7, type: 'tempo' }, gear: 'Paire A' });
    expect(snapshot.shoes).toHaveLength(1);
    expect(snapshot.courseNames).toEqual({ x: 'Tour du Lac' });
    expect(snapshot.pauses).toEqual([{ kind: 'injury', since: '2026-12-01', zone: 'calf' }]);
    expect(snapshot.weekForecast?.hours).toHaveLength(1);
  });

  it('cache des analyses : un second passage ne relit pas le FIT, sauf avec force', async () => {
    const storage = await load(memoryStorage(), corosRaw());
    await buildFit(storage.raw);
    expect(await buildFit(storage.raw)).toMatchObject({ done: 0, skipped: 1 });
    expect(await buildFit(storage.raw, { force: true })).toMatchObject({ done: 1, skipped: 0 });
  });

  it('enrichissements attendus', async () => {
    const { result } = await rebuild(await load(memoryStorage(), corosRaw()));
    const byId = Object.fromEntries(result.snapshot.activities.map((a) => [a.id, a]));
    expect(byId['100003'].fit?.trimp).toBe(expected.sortie.trimp);
    expect(byId['100002'].result?.['category']).toBe('SEM');
    expect(byId['100002'].splits).toEqual([300, 298, 299, 301, 300]);
    expect(byId['100004'].km?.length).toBe(3);
    expect(byId['100006'].weather).toBeUndefined();
    expect(result.snapshot.goals[0].forecast?.temp).toBeGreaterThan(0);
    expect(result.snapshot.health?.syncedAt).toBe('2026-03-11T05:00:00Z');
  });
});

describe('chronologies (comparaison de tracés)', () => {
  it('copiées dans la zone snapshot, seulement si elles changent, effacées avec leur sortie', async () => {
    const storage = await load(memoryStorage(), corosRaw());
    const { result } = await rebuild(storage);
    expect(Object.keys(result.timelines)).toEqual(['100003']);
    expect(result.timelines['100003']).toMatch(/^12-841-\d+$/);
    const gz = await storage.snapshot.read('timelines/100003.json.gz');
    const points = JSON.parse(new TextDecoder().decode(await gunzip(gz!)));
    expect(points.length).toBe(841);
    expect(JSON.parse((await storage.snapshot.readText('timelines/index.json'))!)).toEqual({ '100003': result.timelines['100003'] });
    // Même empreinte : pas de nouvelle copie
    await storage.snapshot.write('timelines/100003.json.gz', 'inchangé');
    await writeSnapshot(storage, result);
    expect(await storage.snapshot.readText('timelines/100003.json.gz')).toBe('inchangé');
    // Sortie disparue : chronologie effacée
    await writeSnapshot(storage, { ...result, timelines: {} });
    expect(await storage.snapshot.read('timelines/100003.json.gz')).toBeNull();
    expect(await storage.snapshot.readText('timelines/index.json')).toBe('{}');
  });
});

describe('snapshot Strava + santé COROS', () => {
  it('identique à la sortie du pipeline Node', async () => {
    const { fit, result, coros, routes } = await rebuild(await load(memoryStorage(), stravaRaw()));
    expect(fit).toMatchObject({ done: 3, failed: 0 });
    expect(withoutDate(coros)).toEqual(expected.strava);
    expect(routes).toEqual(expected.stravaRoutes);
    expect(result.missing).toBeNull();
  });
});

describe('snapshot Garmin + santé Garmin', () => {
  it('celui de Strava pour les mêmes sorties, identifiants et sources près', async () => {
    const rename = (v: string) => v.replaceAll('strava:', 'garmin:').replaceAll('strava-', 'garmin-');
    const files = Object.fromEntries(
      Object.entries(stravaRaw()).map(([path, data]) => [
        rename(path).replace(/^strava\//, 'garmin/').replace('health-coros', 'health-garmin'),
        path.endsWith('.json') ? rename(String(data)).replace('"health":"coros"', '"health":"garmin"').replace('"activities":"strava"', '"activities":"garmin"') : data,
      ]),
    );
    const { coros, routes, result } = await rebuild(await load(memoryStorage(), files));
    const want = JSON.parse(rename(JSON.stringify(expected.strava)).replaceAll('"source":"strava"', '"source":"garmin"'));
    want.sources = { activities: 'garmin', health: 'garmin' };
    expect(withoutDate(coros)).toEqual(want);
    expect(routes).toEqual(JSON.parse(rename(JSON.stringify(expected.stravaRoutes))));
    expect(result.missing).toBeNull();
  });
});

describe('stockage IndexedDB', () => {
  it('même snapshot qu’en mémoire, fichiers relus à l’identique', async () => {
    const storage = await load(await indexedDbStorage('runstat-test', new IDBFactory()), corosRaw());
    const { coros, routes } = await rebuild(storage);
    expect(withoutDate(coros)).toEqual(expected.coros);
    expect(routes).toEqual(expected.routes);
    expect((await storage.raw.list('results')).sort()).toEqual([
      '100005.json',
      'date-2025-01-01-10.json',
      'date-2026-02-22-21.json',
    ]);
    expect(await storage.raw.list('fit-derived')).toEqual(['100003.json', '100003.timeline.json.gz']);
    expect(await storage.raw.read('fit/100003.fit')).toEqual(corosRaw()['fit/100003.fit']);
    await storage.raw.remove('fit/100003.fit');
    expect(await storage.raw.read('fit/100003.fit')).toBeNull();
    await expect(storage.raw.write('../evil', 'x')).rejects.toThrow(/invalide/);
  });
});

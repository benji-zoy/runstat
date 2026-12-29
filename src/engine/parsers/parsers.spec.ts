// Parseurs des sources, sources et file FIT : le même code que la synchro Node (scripts/sync/*.test.mjs couvre
// le détail), vérifié ici dans l'environnement du navigateur.
import { fitQueue, fitQueueText } from '../fit-queue.ts';
import { fileKey, idFromFileKey, normalizeSources } from '../sources.ts';
import { corosDaily, corosHrv, corosRhr, corosSchedule, csvFr } from '../testing/fixtures.ts';
import { healthFromCoros } from './coros-health.ts';
import { mergeEvoLab, parseDetail, parseGear, parseSchedule, unwrap } from './coros.ts';
import { parseEvoLab } from '../snapshot/coros-text.ts';
import { activityFromApi, parseActivitiesCsv } from './strava.ts';

describe('parseurs', () => {
  it('paire de la montre COROS : nom, aucune paire (null), réponse sans la ligne (undefined)', () => {
    expect(parseGear(JSON.stringify('Activity Detail\n====\nDevice: montre\nGear: Paire A, 2e version, shoes, Paire A\nWeather: 7 °C'))).toBe('Paire A, 2e version');
    expect(parseGear('Gear: not available')).toBeNull();
    expect(parseGear('Gear: Vélo A, bike, Vélo A')).toBeNull();
    // Activité combinée : une ligne par partie
    expect(parseGear('Gear: not available\n\n  Gear: Paire B, shoes, Paire B')).toBe('Paire B');
    expect(parseGear('Activity Detail\nDevice: montre')).toBeUndefined();
  });

  it('calendrier COROS : une séance par bloc, plusieurs le même jour, champs absents à null', () => {
    const text = JSON.stringify([
      'Training Schedule', '========================', '',
      '2026-11-14\n🆕 Plan B · Nocturne 2h30\nStandalone workout (scheduled from the workout library)\nidInPlan: 473\nDistance: 26.50 km\nEstimated Time: 2:45:00\nLoad: 211 TL',
      '',
      'Renforcement\nStandalone workout (scheduled from the workout library)\nidInPlan: 474\nEstimated Time: 20:00',
      '',
      '2026-11-15\nPiste 400 m\nPlan name: Prépa\nPlan ID: 12\nDistance: 800 m\nLoad: 30 TL',
    ].join('\n'));
    expect(parseSchedule(text)).toEqual([
      { date: '2026-11-14', name: '🆕 Plan B · Nocturne 2h30', distanceKm: 26.5, durationSec: 9900, load: 211 },
      { date: '2026-11-14', name: 'Renforcement', distanceKm: null, durationSec: 1200, load: null },
      { date: '2026-11-15', name: 'Piste 400 m', distanceKm: 0.8, durationSec: null, load: 30, fromPlan: true },
    ]);
    expect(parseSchedule('Training Schedule\n====\n\nNo workouts scheduled.')).toEqual([]);
  });

  it('calendrier COROS : les notes et consignes de la réponse ne sont pas des séances', () => {
    expect(parseSchedule(corosSchedule)).toEqual([
      { date: '2026-11-24', name: 'Footing 50 min', distanceKm: 9, durationSec: 3000, load: 62 },
      { date: '2026-11-26', name: 'Seuil 3 × 10 min', distanceKm: 12, durationSec: 3600, load: 95, fromPlan: true },
      { date: '2027-03-07', name: '10 km de Test', distanceKm: 10, durationSec: 2700, load: 88, fromPlan: true },
    ]);
    // Consigne collée en tête d'une vraie séance : le nom reste celui de la séance
    const text = '2027-03-10\nUse Plan ID with queryTrainingPlanDetails before updateTrainingPlan.\nRécup 30 min\nStandalone workout (scheduled from the workout library)\nEstimated Time: 30:00';
    expect(parseSchedule(text)).toEqual([{ date: '2027-03-10', name: 'Récup 30 min', distanceKm: null, durationSec: 1800, load: null }]);
  });

  it('historique EvoLab : fusion par date (la réponse récente gagne), jours sans VO2max gardés mais pas dans le snapshot', () => {
    const a = JSON.stringify('EvoLab — 2026-01-01 to 2026-01-02\n2026-01-02: load 6-week 80, load 7-day 70, ratio 0.88\n2026-01-01: VO2max 50, running level 85.9, threshold pace 4:26 /km, threshold HR 177 bpm, load 6-week 80, load 7-day 70, ratio 0.88');
    const b = 'EvoLab — 2026-01-02 to 2026-01-03\n2026-01-03: VO2max 51, running level 86, threshold pace 4:25 /km, load 6-week 81, load 7-day 72, ratio 0.89\n2026-01-02: VO2max 51, running level 86, threshold pace 4:25 /km, threshold HR 178 bpm, load 6-week 80, load 7-day 70, ratio 0.88';
    const first = mergeEvoLab(null, a);
    expect(first.added).toBe(2);
    const merged = mergeEvoLab(first.text, b);
    expect(merged.added).toBe(1);
    expect(merged.text.split('\n').slice(3, 6).map((l) => l.slice(0, 10))).toEqual(['2026-01-03', '2026-01-02', '2026-01-01']);
    expect(parseEvoLab(merged.text)).toEqual([
      { date: '2026-01-01', vo2max: 50, runningLevel: 85.9, thresholdPace: '4:26', thresholdHr: 177 },
      { date: '2026-01-02', vo2max: 51, runningLevel: 86, thresholdPace: '4:25', thresholdHr: 178 },
      { date: '2026-01-03', vo2max: 51, runningLevel: 86, thresholdPace: '4:25', thresholdHr: null },
    ]);
  });

  it('santé COROS : sommeil, VFC et FC de repos fusionnés par jour', () => {
    const h = healthFromCoros({ daily: [corosDaily], hrv: [corosHrv], rhr: [corosRhr] });
    const days = Object.values(h.days);
    expect(days.length).toBeGreaterThan(0);
    expect(days.some((d) => d.hrv != null)).toBe(true);
    expect(days.some((d) => d.rhr != null)).toBe(true);
    expect(h.weight).toEqual([]);
  });

  it('archive Strava en français : course à pied seulement, dates en heure de Paris', () => {
    const runs = parseActivitiesCsv(csvFr);
    expect(runs.length).toBeGreaterThan(0);
    for (const r of runs) {
      expect(r.id).toMatch(/^strava:\d+$/);
      expect([100, 101, 102]).toContain(r.sportType);
    }
  });

  it('API Strava : course marquée, autres sports ignorés', () => {
    const base = { id: 7, distance: 10000, moving_time: 2700, start_date: '2026-03-01T08:00:00Z', start_date_local: '2026-03-01T09:00:00Z' };
    expect(activityFromApi({ ...base, sport_type: 'Run', workout_type: 1 })).toMatchObject({ id: 'strava:7', sportType: 100, race: true });
    expect(activityFromApi({ ...base, sport_type: 'Ride' })).toBeNull();
  });

  it('détail COROS dans une chaîne JSON encodée', () => {
    const text = JSON.stringify('Elevation Gain / Loss: 120 m / 118 m\nTraining Load: 95\nBest Kilometer: 4:41 /km');
    expect(unwrap(text)).toContain('Training Load');
    expect(parseDetail(1, text)).toMatchObject({ id: '1', elevGain: 120, elevLoss: 118, trainingLoad: 95, bestKm: '4:41' });
  });
});

describe('sources et file FIT', () => {
  it('sources normalisées, clés de fichier', () => {
    expect(normalizeSources(null)).toEqual({ activities: 'coros', health: 'google' });
    expect(normalizeSources({ activities: 'strava', health: 'x' })).toEqual({ activities: 'strava', health: 'google' });
    expect(idFromFileKey(fileKey('strava:12'))).toBe('strava:12');
  });

  it('courses, puis sorties longues, puis qualité, puis le reste, du plus récent au plus ancien', () => {
    const a = (id: string, name: string, distanceKm = 8, durationSec = 2400, extra = {}) => ({ id, sportType: 100, date: '2026-01-01', name, distanceKm, durationSec, ...extra });
    const q = fitQueue(
      [a('1', 'Footing'), a('2', 'Semi de Testville 2026', 21.1), a('3', 'Sortie longue', 20, 6000), a('4', '10x400'), a('5', 'Footing'), a('6', 'Seuil', 10, 2700, { focus: 'Threshold' })],
      new Set(['5']),
    );
    expect(fitQueueText(q).split('\n').map((l) => l.split(' ')[0])).toEqual(['2', '3', '6', '4', '1', '']);
    // Type corrigé à la main : il l'emporte sur le nom et la durée
    const fixed = fitQueue([a('1', 'Footing', 8, 2400, { journal: { type: 'race' } }), a('2', 'Semi de Testville 2026', 10, 2700, { journal: { type: 'easy' } }), a('3', '10x400')], new Set());
    expect(fitQueueText(fixed).split('\n').map((l) => l.split(' ')[0])).toEqual(['1', '3', '2', '']);
  });
});

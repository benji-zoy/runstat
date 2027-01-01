import { afterEach, describe, expect, it } from 'vitest';
import { evaluateGoal, goalContext } from './goals';
import { Activity, Athlete, Goal } from './models';
import { RaceDayPlan, RaceRun, correctStart, delayText, doubtfulPass, loadRace, paceBand, raceDayPlan, raceRunning, raceSplits, raceState, saveRace, takeaway } from './race-day';
import { classifyAll } from './science';

const athlete: Athlete = { hrMax: 190, hrRest: 50, sex: 'F', weightKg: 60, heightCm: 168, birthday: '1990-01-01' };
const acts: Activity[] = Array.from({ length: 30 }, (_, i) => {
  const date = new Date(Date.UTC(2026, 7, 1 + 2 * i)).toISOString().slice(0, 10);
  return { id: date, sportType: 100, kind: 'road', date, name: '', start: null, durationSec: 3300, distanceKm: 10, avgHr: 145, calories: null, lat: null, lon: null };
});
acts.push(
  { ...acts[0], id: 'route', date: '2026-10-01', name: 'Semi du Lac 2026', race: true, distanceKm: 21.1, durationSec: 6400, avgHr: 165 },
  { ...acts[0], id: 'trail', date: '2026-10-03', name: 'Trail du Lac 2026', race: true, sportType: 102, kind: 'trail', distanceKm: 25, elevGain: 900, durationSec: 11_000, avgHr: 160 },
);
const evaluate = (g: Partial<Goal>) => {
  const today = new Date(2026, 9, 8);
  const goal: Goal = { id: 'lac', name: 'Semi du Lac', date: '2026-10-18', distanceKm: 21.0975, kind: 'road', ...g };
  return evaluateGoal(goal, goalContext(goal, acts, classifyAll(acts, athlete), athlete, today, {}, null), today, acts)!;
};

const plan: RaceDayPlan = {
  name: '10 km du Lac',
  points: [{ km: 5, label: 'Croisière', sec: 1500 }, { km: 8, label: 'Final', sec: 2400 }, { km: 10, label: 'Arrivée', sec: 3000 }],
  gels: [{ km: 5, label: 'Gel', sec: 1500 }, { km: 7, label: 'Gel', sec: 2100 }],
  gelEverySec: null,
  cutoffSec: 3600,
};
const T0 = new Date(2026, 9, 18, 9, 30).getTime();
const run = (passed: Record<number, number> = {}, p = plan): RaceRun => ({ start: T0, plan: p, passed: Object.fromEntries(Object.entries(passed).map(([i, s]) => [i, T0 + s * 1000])) });
const at = (r: RaceRun, sec: number) => raceState(r, T0 + sec * 1000);

describe('pendant la course', () => {
  it('avant le premier point : rien de recalé', () => {
    const s = at(run(), 600);
    expect(s).toMatchObject({ elapsed: 600, delay: null, finished: false, next: { km: 5, probable: 1500 }, gel: { km: 5, sec: 1500 }, cutoff: { left: 3000, margin: 600 } });
  });

  it('un passage reporte son écart sur les suivants', () => {
    const s = at(run({ 0: 1560 }), 1700);
    expect(s).toMatchObject({ delay: 60, next: { km: 8, sec: 2400, probable: 2460 }, gel: { km: 5, sec: 1560 }, cutoff: { margin: 540 } });
    expect(at(run({ 0: 1440 }), 1700).next?.probable).toBe(2340);
  });

  it('point oublié : le dernier noté fait foi, l’oublié n’est plus le prochain', () => {
    const s = at(run({ 1: 2430 }), 2500);
    expect(s).toMatchObject({ delay: 30, next: { km: 10, probable: 3030 } });
    expect(s.rows[0]).toMatchObject({ passed: null, ahead: false });
  });

  it('arrivée : le chrono s’arrête', () => {
    expect(at(run({ 2: 2990 }), 9000)).toMatchObject({ finished: true, elapsed: 2990, delay: -10, next: null, gel: null });
  });

  it('un gel reste dû jusqu’à « pris », ou jusqu’au suivant', () => {
    expect(at(run(), 1900).gel?.km).toBe(5);
    expect(at({ ...run(), gelDone: 5 }, 1900).gel?.km).toBe(7);
    expect(at(run(), 2300).gel?.km).toBe(7);
    expect(at({ ...run(), gelDone: 7 }, 2300).gel).toBeNull();
  });

  it('course longue : un gel toutes les 30 min, plus dans le dernier quart d’heure', () => {
    const long = { ...plan, gels: [], gelEverySec: 1800, points: [{ km: 42.2, label: 'Arrivée', sec: 11_000 }] };
    expect(at(run({}, long), 0).gel?.sec).toBe(1800);
    expect(at(run({}, long), 3000).gel?.sec).toBe(1800);
    expect(at({ ...run({}, long), gelDone: 1800 }, 1900).gel?.sec).toBe(3600);
    expect(at(run({}, long), 3700).gel?.sec).toBe(3600);
    expect(at(run({}, long), 10_900).gel).toBeNull();
  });

  it('un point attendu et pas validé compte en retard, la marge baisse', () => {
    expect(at(run(), 3898)).toMatchObject({ delay: 2398, overdue: 2398, next: { km: 5, probable: 3898 }, cutoff: { margin: -1798 } });
  });

  it('barrière intermédiaire : la prochaine, puis celle de l’arrivée', () => {
    const p = { ...plan, points: [{ ...plan.points[0], cutoffSec: 1800 }, ...plan.points.slice(1)] };
    expect(at(run({}, p), 600).cutoff).toMatchObject({ km: 5, final: false, left: 1200, margin: 300 });
    expect(at(run({ 0: 1500 }, p), 1600).cutoff).toMatchObject({ km: 10, final: true, margin: 600 });
  });

  it('passage improbable et arrivée à confirmer', () => {
    expect(doubtfulPass(run(), 0, T0 + 10_000)).toBe('early');
    expect(doubtfulPass(run(), 0, T0 + 1_400_000)).toBeNull();
    expect(doubtfulPass(run({ 0: 1500 }), 1, T0 + 1_505_000)).toBe('early');
    expect(doubtfulPass(run({ 0: 1500 }), 2, T0 + 2_990_000)).toBe('finish');
  });

  it('arrêtée : le chrono se fige et les passages restent', () => {
    const r = { ...run({ 0: 1560 }), stopped: T0 + 1_700_000 };
    expect(at(r, 9000)).toMatchObject({ finished: true, abandoned: true, elapsed: 1700, next: null, gel: null });
    expect(raceSplits(r)).toEqual([{ from: 0, km: 5, label: 'Croisière', total: 1560, split: 1560, planned: 1500, gap: 60 }]);
  });

  it('sans point de passage ni barrière : le temps seul', () => {
    expect(at(run({}, { ...plan, points: [], gels: [], cutoffSec: null }), 60)).toMatchObject({ elapsed: 60, next: null, gel: null, cutoff: null, finished: false });
  });

  it('corrige l’heure de départ, même de part et d’autre de minuit', () => {
    const now = T0 + 3_600_000;
    expect(correctStart(run({ 0: 1500 }), '09:28:30', now)).toMatchObject({ start: T0 - 90_000, passed: { 0: T0 + 1_500_000 } });
    expect(correctStart(run({ 0: 1500 }), '10:00', now)?.passed).toEqual({});
    expect(correctStart(run(), '11:00', now)).toBeNull();
    expect(correctStart(run(), '', now)).toBeNull();
    const night = { ...run(), start: new Date(2026, 9, 18, 0, 1).getTime() };
    expect(correctStart(night, '23:59', now)?.start).toBe(new Date(2026, 9, 17, 23, 59).getTime());
  });

  it('dit l’avance et le retard', () => {
    expect([delayText(130), delayText(-40), delayText(3)]).toEqual(['2:10 de retard', '0:40 d’avance', 'Pile dans les temps']);
  });
});

describe('stockage', () => {
  afterEach(() => localStorage.clear());
  it('survit à un rechargement, s’annule, ignore l’illisible', () => {
    expect(saveRace('lac', run({ 0: 1500 }))).toBe(true);
    expect(loadRace('lac')).toEqual(run({ 0: 1500 }));
    expect(raceRunning('lac', T0 + 1000)).toBe(true);
    expect(raceRunning('lac', T0 + 80 * 3_600_000)).toBe(false);
    saveRace('lac', null);
    expect(loadRace('lac')).toBeNull();
    localStorage.setItem('runstat-jour-j-lac', '{"start":1}');
    expect(loadRace('lac')).toBeNull();
  });
});

describe('plan et bracelet', () => {
  it('route : temps visés de la stratégie, gels entre les points', () => {
    const e = evaluate({ targetSec: 6300 });
    const p = raceDayPlan(e);
    expect(p.points.at(-1)).toMatchObject({ label: 'Arrivée' });
    expect(p.points.at(-1)!.sec).toBeCloseTo(6300, 3);
    expect(p.points.map((x) => x.sec)).toEqual(e.plan.checkpoints.map((c) => c.target));
    const b = paceBand(e);
    expect(b.facts).toMatch(/^1:45:00 · \d:\d\d \/km · gels au 7, 15$/);
    expect(b.rows.map((r) => r.km)).toEqual(['1', '5', '7', '10', '15', '20', '21,1']);
    expect(b.rows[4].label).toContain('gel');
    expect(b.rows.at(-1)!.time).toBe('1:45:00');
  });

  it('« finir » sans chrono ni heure de départ : temps probables, cumulés, barrière dite', () => {
    const e = evaluate({ kind: 'trail', distanceKm: 40, elevGain: 1500, cutoffSec: 36_000 });
    expect(raceDayPlan(e).points.at(-1)!.sec).toBeCloseTo(e.predicted, 0);
    const b = paceBand(e);
    expect(b.facts).toContain('barrière 10:00:00');
    expect(b.facts).toContain('gel toutes les 30 min');
    expect(b.rows.at(-1)!.time).toMatch(/^\d:\d\d:\d\d$/);
  });

  it('chrono visé et barrières : point du GPX gardé sur route, points proches fusionnés, résumé', () => {
    const waypoints = [{ name: 'Entrée', km: 12 }, { name: 'Sortie', km: 12.1, cutoffSec: 4200 }];
    const e = evaluate({ targetSec: 6300, cutoffSec: 9000, course: { stepKm: 0.703, ele: Array.from({ length: 31 }, () => 100), waypoints } });
    const p = raceDayPlan(e);
    expect(p.points.filter((x) => x.cutoffSec).map((x) => [x.label, x.cutoffSec])).toEqual([['Entrée · Sortie', 4200], ['Arrivée', 9000]]);
    expect(e.plan.segments.length).toBeGreaterThan(0);
    expect(takeaway(e).find((t) => t.title === 'Barrières')?.text).toBe('km 12 : 1:10:00 · arrivée : 2:30:00');
  });

  it('10 km : un point par kilomètre, « Km 3 » faute de nom', () => {
    const p = raceDayPlan(evaluate({ distanceKm: 10, targetSec: 2700 }));
    expect(p.points.map((x) => x.km)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(p.points[2].label).toBe('Km 3');
  });

  it('trail avec heure de départ : heures de passage', () => {
    const b = paceBand(evaluate({ kind: 'trail', distanceKm: 40, elevGain: 1500, startTime: '23:00', targetSec: 7200 * 3 }));
    expect(b.rows.at(-1)!.time).toBe('5 h 00');
  });

  it('trop de points de passage : 16 lignes, arrivée gardée', () => {
    const e = evaluate({ targetSec: 6300 });
    const checkpoints = Array.from({ length: 40 }, (_, i) => ({ km: i + 1, name: `Ravito ${i + 1}`, target: (i + 1) * 300, realistic: (i + 1) * 300 }));
    const b = paceBand({ ...e, plan: { ...e.plan, checkpoints, gels: [] } });
    expect(b.rows).toHaveLength(16);
    expect(b.hidden).toBe(24);
    expect(b.rows.at(-1)!.label).toBe('Arrivée');
  });
});

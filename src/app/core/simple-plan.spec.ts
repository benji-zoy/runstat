import { parseSteps } from '../../engine/plan/plan';
import { validatePlan } from '../../engine/entries';
import { Activity, Goal } from './models';
import { toPlanned } from './plan';
import { loadChecks } from './plan-checks';
import { SimplePlanInput, simpleCovers, simplePlan } from './simple-plan';
import { addDays, isoDay, parseDay } from './stats';

const today = '2026-11-08'; // dimanche
const start = '2026-11-09';
const rates = { easy: 1, quality: 1.6, race: 2, easyPace: 420 };
const day = (n: number) => isoDay(addDays(parseDay(start), n));
const run = (date: string, distanceKm: number): Activity =>
  ({ id: date, sportType: 100, kind: 'road', date, name: 'Sortie', start: null, durationSec: distanceKm * 420, distanceKm, avgHr: null, calories: null, lat: null, lon: null });
/** 6 semaines régulières : 1 à 3 sorties par semaine selon le volume */
const history = (km: number) => {
  const per = km === 0 ? [] : km <= 5 ? [5] : km <= 10 ? [2, 5] : [1, 3, 6];
  return Array.from({ length: 6 }, (_, w) => per.map((d) => run(day(-42 + 7 * w + d), km / per.length))).flat();
};
const input = (km: number, x: Partial<SimplePlanInput> = {}): SimplePlanInput => ({
  today, start, end: day(55), race: null, restart: false, acts: history(km), days: [], easyPace: 420, sore: false, stopDays: null, ...x,
});
const weeksOf = (sessions: { date: string; kind: string; durationMin?: number }[]) => {
  const out: number[] = [];
  for (const s of sessions) if (s.kind !== 'race') {
    const w = Math.floor((parseDay(s.date).getTime() - parseDay(start).getTime() + 43_200_000) / 604_800_000);
    out[w] = (out[w] ?? 0) + s.durationMin!;
  }
  return out;
};

describe('plan simple fait par RunStat', () => {
  for (const km of [0, 5, 10, 20]) for (const weeks of [4, 8, 12]) for (const d of [5, 10]) for (const sore of [false, true])
    it(`${km} km/sem, ${weeks} semaines, ${d} km${sore ? ', gêne' : ''} : sans alerte`, () => {
      const end = day(weeks * 7 - 1);
      const i = input(km, { end, race: { name: '10 km du Lac', km: d, timed: true }, sore });
      const p = simplePlan(i);
      const race: Goal = { id: 'g', name: '10 km du Lac', date: end, distanceKm: d, kind: 'road' };
      expect(loadChecks({ sessions: p.sessions.map((s) => toPlanned(s, rates)), today, acts: i.acts, types: new Map(), race, goals: [], thresholdSpeed: 3 })).toEqual([]);
      expect(() => validatePlan('g', { goalId: 'g', importedAt: '2026-11-08T10:00:00.000Z', sessions: p.sessions })).not.toThrow();
      expect(p.sessions.at(-1)).toMatchObject({ date: end, kind: 'race', distanceKm: d });
      const train = p.sessions.filter((s) => s.kind !== 'race');
      expect(train.every((s) => parseSteps(s.steps!) && s.durationMin! >= 9)).toBe(true);
      // Jamais deux jours de suite, course comprise ; deux ou trois séances par semaine
      const dates = p.sessions.map((s) => parseDay(s.date).getTime());
      dates.slice(1).forEach((t, x) => expect(t - dates[x]).toBeGreaterThan(1.5 * 86_400_000));
      // +10 % par semaine au plus face à la plus grosse d'avant (au pas de 5 min près) ; la quatrième est allégée
      const w = weeksOf(train);
      w.forEach((m, x) => x && expect(m).toBeLessThanOrEqual(Math.max(...w.slice(0, x)) * 1.1 + 10));
      expect(w[0]).toBeLessThanOrEqual(Math.max(45, km * 7));
      if (weeks > 4) expect(w[3]).toBeLessThan(w[2]);
      expect(w.at(-1)!).toBeLessThan(w.at(-2)!);
      const long = train.filter((s) => s.kind === 'long').map((s) => s.durationMin!);
      long.slice(1).forEach((m, x) => expect(m - Math.max(...long.slice(0, x + 1))).toBeLessThanOrEqual(10));
      expect(p.notes.some((n) => n.includes('fait mal'))).toBe(sore);
      if (sore) expect(train.some((s) => s.steps!.includes('Z5'))).toBe(false);
    });

  it('sans sortie connue : deux séances de course et marche, et le dit si la course est trop proche', () => {
    const p = simplePlan(input(0, { end: day(27), race: { name: '10 km du Lac', km: 10, timed: false } }));
    expect(p.sessions[0]).toMatchObject({ date: '2026-11-11', name: 'Course et marche', durationMin: 21, steps: "7×(1' Z2 / 2' Z1)" });
    expect(p.notes[0]).toMatch(/^C'est court pour courir 10 km .* plus tard\.$/);
    expect(simplePlan(input(0, { end: start, race: { name: '10 km du Lac', km: 10, timed: false } })).sessions).toEqual([]);
  });

  it('reprise : course et marche même pour qui courait, plus bas après une blessure ; jamais de lignes droites', () => {
    const restart = simplePlan(input(20, { restart: true, end: day(41) }));
    expect(restart.sessions[0].steps).toContain("5' Z2 / 1' Z1");
    const hurt = simplePlan(input(20, { restart: true, sore: true, stopDays: 40, end: day(41) }));
    expect(hurt.sessions[0].steps).toContain("1' Z2 / 2' Z1");
    expect([...restart.sessions, ...hurt.sessions].some((s) => s.steps!.includes('Z5'))).toBe(false);
  });

  it('lignes droites avec un chrono seulement, et après quatre semaines régulières', () => {
    const race = { name: '10 km du Lac', km: 10, timed: true };
    const at = (i: SimplePlanInput) => simplePlan(i).sessions.find((s) => s.steps?.includes('Z5'))?.date ?? null;
    expect(at(input(20, { race }))).toBe('2026-11-10');
    expect(at(input(20, { race: { ...race, timed: false } }))).toBeNull();
    const oneLong = { race, acts: [run(day(-3), 6)], end: day(83) };
    expect(at(input(0, oneLong))! >= day(28)).toBe(true);
  });

  it('suit les jours choisis, sans les coller si possible, et compte les sorties déjà faites de la semaine', () => {
    expect(simplePlan(input(20, { days: [0, 1, 2] })).sessions.slice(0, 2).map((s) => s.date)).toEqual(['2026-11-09', '2026-11-11']);
    expect(simplePlan(input(20, { days: [5, 6] })).notes.join()).toContain('se suivent');
    const mid = simplePlan(input(20, { today: '2026-11-12', start: '2026-11-12', acts: [...history(20), run('2026-11-10', 7), run('2026-11-12', 7)] }));
    expect(mid.sessions.filter((s) => s.date <= '2026-11-15').map((s) => s.date)).toEqual(['2026-11-15']);
  });

  it('ne couvre que la reprise, l’endurance et les 5 et 10 km sur route, sous 25 km par semaine', () => {
    const goal: Goal = { id: 'g', name: '10 km du Lac', date: day(55), distanceKm: 10, kind: 'road' };
    const ok = (g: Partial<Goal>, km = 10) => simpleCovers({ goal: { ...goal, ...g }, goals: [] }, history(km), today);
    expect([ok({}), ok({ distanceKm: 5 }), ok({ distanceKm: 21.1 }), ok({ kind: 'trail' }), ok({ parent: 'x' }), ok({}, 30)]).toEqual([true, true, false, false, false, false]);
    expect((['restart', 'endurance', 'speed'] as const).map((focus) => simpleCovers({ cycle: { focus } }, history(30), today))).toEqual([true, false, false]);
  });
});

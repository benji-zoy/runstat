import { Activity, Goal, PlanSession, PlannedCalendar, PlannedSession } from './models';
import { GoalEvaluation } from './goals';
import { ambitiousAdvised, bandOf, goalPlanned, painSummary, mergeCalendars, planCalendar, recommendedSessions, recommendedVolume, toPlanned, upcomingPlanned, volumeBands } from './plan';
import { LoadCheckInput, loadChecks, recoveryDays, secondaryChecks } from './plan-checks';
import { SessionType } from './science';
import { addDays, isoDay, parseDay } from './stats';

const ref = parseDay('2026-11-11');
const rates = { easy: 1, quality: 1.6, race: 2, easyPace: 360 };
const s = (date: string, kind: PlanSession['kind'] = 'easy', extra: Partial<PlanSession> = {}): PlanSession => ({ date, kind, name: `${kind} ${date}`, durationMin: 50, ...extra });
const coros = (dates: string[], fetchedAt = '2026-11-10T06:00:00Z'): PlannedCalendar => ({
  source: 'coros',
  fetchedAt,
  from: '2026-11-10',
  to: '2027-03-10',
  sessions: dates.map((date) => ({ date, name: `COROS ${date}`, distanceKm: 10, durationSec: 3600, load: 60, fromPlan: true })),
});

const run = (date: string, distanceKm: number, extra: Partial<Activity> = {}): Activity =>
  ({ id: date, sportType: 100, kind: 'road', date, name: 'Sortie', start: null, durationSec: distanceKm * 360, distanceKm, avgHr: null, calories: null, lat: null, lon: null, ...extra });

describe('plan importé et calendrier COROS', () => {
  it('estime la charge et la distance d’une séance du plan', () => {
    expect(toPlanned(s('2026-11-12', 'quality'), rates)).toMatchObject({ durationSec: 3000, load: 80, distanceKm: 8.3, imported: true, kind: 'quality' });
    expect(toPlanned(s('2026-11-12', 'long', { durationMin: undefined, distanceKm: 20 }), rates)).toMatchObject({ durationSec: 7200, load: 120, distanceKm: 20 });
    expect(toPlanned(s('2026-11-12', 'strength'), rates).load).toBe(0);
  });

  it('donne la priorité au plan importé semaine par semaine', () => {
    // Semaine du 9 novembre : le plan ; semaine du 16 : renfo seul dans le plan, COROS la remplit
    const plan = [s('2026-11-12'), s('2026-11-14'), s('2026-11-19', 'strength')];
    const m = mergeCalendars(coros(['2026-11-13', '2026-11-17']), plan, rates, ref)!;
    expect(m.sessions.map((x) => x.name)).toEqual(['easy 2026-11-12', 'easy 2026-11-14', 'COROS 2026-11-17']);
    expect(m.fetchedAt).toBe(ref.toISOString());
    // Le renfo n'est gardé que pour l'affichage, et ne fait pas d'une semaine une semaine du plan
    const shown = mergeCalendars(coros(['2026-11-17']), plan, rates, ref, { strength: true })!;
    expect(shown.sessions.map((x) => x.name)).toEqual(['easy 2026-11-12', 'easy 2026-11-14', 'COROS 2026-11-17', 'strength 2026-11-19']);
    // Calendrier périmé : le plan seul
    expect(mergeCalendars(coros(['2026-11-17'], '2026-10-01T00:00:00Z'), plan, rates, ref)!.sessions).toHaveLength(2);
    // Sans plan : COROS tel quel
    expect(mergeCalendars(coros(['2026-11-13']), [], rates, ref)!.fetchedAt).toBe('2026-11-10T06:00:00Z');
    expect(mergeCalendars(null, [], rates, ref)).toBeNull();
  });

  it('garde le plan (nom, étapes) même si COROS a une version renommée ou modifiée', () => {
    const steps = "20' Z2 + 8×(300 m Z5 / 3' Z1) + 15' Z2";
    const plan = [s('2026-11-13', 'quality', { name: 'Côte 8 × 300 m', steps })];
    const cal = coros(['2026-11-13']);
    cal.sessions[0].name = 'Côte 8 × 250 m';
    const m = mergeCalendars(cal, plan, rates, ref)!;
    expect(m.sessions).toHaveLength(1);
    expect(m.sessions[0]).toMatchObject({ name: 'Côte 8 × 300 m', steps, imported: true });
  });

  it('un objectif secondaire suit le plan de son objectif principal', () => {
    const main: Goal = { id: 'main', name: 'Marathon', date: '2027-03-01', distanceKm: 42.195, kind: 'road', plan: { goalId: 'main', importedAt: '2026-11-11T00:00:00.000Z', sessions: [s('2026-11-20')] } };
    const prep: Goal = { id: 'prep', name: 'Semi', date: '2027-01-15', distanceKm: 21.1, kind: 'road', parent: 'main' };
    expect(goalPlanned(prep, [main, prep], null, rates, ref)!.sessions[0].date).toBe('2026-11-20');
    expect(upcomingPlanned([main, prep], null, rates, ref).map((x) => x.date)).toEqual(['2026-11-20']);
  });

  it('planCalendar : passé et avenir, le plan d\u2019abord, COROS pour les semaines sans plan', () => {
    const past: Goal = { id: 'past', name: 'Semi', date: '2026-10-25', distanceKm: 21.1, kind: 'road', plan: { goalId: 'past', importedAt: '2026-09-01T00:00:00.000Z', sessions: [s('2026-10-12'), s('2026-10-19'), s('2026-10-21', 'strength')] } };
    const next: Goal = { id: 'next', name: 'Marathon', date: '2027-03-01', distanceKm: 42.195, kind: 'road', plan: { goalId: 'next', importedAt: '2026-11-01T00:00:00.000Z', sessions: [s('2026-11-12'), s('2026-11-17')] } };
    const cal = coros(['2026-11-13', '2026-11-25']);
    // Historique COROS : la semaine du 19 octobre est couverte par le plan, celle du 5 octobre non
    cal.history = [{ date: '2026-10-20', name: 'COROS passée', distanceKm: 8, durationSec: 2700, load: 40 }, { date: '2026-10-06', name: 'COROS avant', distanceKm: 8, durationSec: 2700, load: 40 }];
    const all = planCalendar({ goals: [past, next], planned: cal, cycles: [] }, rates, ref);
    expect(all.map((x) => x.date)).toEqual(['2026-10-06', '2026-10-12', '2026-10-19', '2026-10-21', '2026-11-12', '2026-11-17', '2026-11-25']);
    // Calendrier périmé : l'avenir COROS n'est plus fiable, le passé reste
    const stale = coros(['2026-11-25'], '2026-10-01T00:00:00Z');
    stale.history = cal.history;
    expect(planCalendar({ goals: [next], planned: stale, cycles: [] }, rates, ref).map((x) => x.date)).toEqual(['2026-10-06', '2026-10-20', '2026-11-12', '2026-11-17']);
    expect(planCalendar(null, rates, ref)).toEqual([]);
    // upcomingPlanned : ni l'historique ni les objectifs passés
    expect(upcomingPlanned([past, next], cal, rates, ref).map((x) => x.date)).toEqual(['2026-11-12', '2026-11-17', '2026-11-25']);
  });

  it('conseille un volume, des séances et des tranches', () => {
    const marathon: Goal = { id: 'm', name: 'M', date: '2027-03-07', distanceKm: 42.195, kind: 'road' };
    expect(recommendedVolume(marathon, 40, ref)).toBeCloseTo(71.7, 0);
    // Peu de temps : borné par +10 % par semaine
    const soon: Goal = { ...marathon, date: '2026-12-06' };
    expect(recommendedVolume(soon, 30, ref)).toBeCloseTo(33, 0);
    const bands = volumeBands(72, 40);
    expect(bands.at(-1)).toEqual({ min: 100, max: null });
    expect(bandOf(bands, 72)).toBe(3);
    expect([recommendedSessions(15, 6), recommendedSessions(35, 6), recommendedSessions(60, 6), recommendedSessions(90, 6)]).toEqual([3, 4, 5, 6]);
  });

  it('part de ce que tu fais : petit volume, peu de séances, gêne récente', () => {
    const ten: Goal = { id: 't', name: '10 km du Lac', date: '2027-02-07', distanceKm: 10, kind: 'road' };
    // 7 km par semaine : le double au plus, pas les 25 km du repère
    expect(recommendedVolume(ten, 7, ref)).toBeCloseTo(14, 0);
    expect(recommendedVolume(ten, 0, ref)).toBeCloseTo(10, 0);
    expect(volumeBands(14, 7)[1]).toEqual({ min: 10, max: 20 });
    expect([recommendedSessions(15, 2), recommendedSessions(35, 2), recommendedSessions(8, 1), recommendedSessions(8, 0)]).toEqual([3, 3, 2, 2]);
    expect([ambitiousAdvised(true, 45, false), ambitiousAdvised(true, 45, true), ambitiousAdvised(true, 12, false), ambitiousAdvised(false, 45, false)]).toEqual([true, false, false, false]);
    const sore = [run('2026-08-01', 8, { journal: { pain: 'calf' } }), run('2026-11-02', 8, { journal: { pain: 'knee' } }), run('2026-11-05', 8)];
    expect(painSummary(sore, ref)).toBe('Gêne notée au genou (le 2 nov.)');
    expect(painSummary([], ref)).toBe('');
  });
});

describe('charge du plan', () => {
  const at = (n: number) => isoDay(addDays(ref, n)); // ref : un mercredi
  // 10 semaines à ≈ 41 km : 8, 8, 10 et 15 km
  const acts = Array.from({ length: 70 }, (_, i) => 70 - i).flatMap((n) => {
    const km = [15, 0, 8, 0, 8, 0, 10][(parseDay(at(-n)).getDay() + 7) % 7];
    return km ? [run(at(-n), km)] : [];
  });
  const race: Goal = { id: 'm', name: 'Marathon du Lac', date: '2027-01-24', distanceKm: 42.195, kind: 'road' };
  const p = (date: string, kind: PlannedSession['kind'], km: number, steps?: string): PlannedSession => ({ date, name: `${kind} ${date}`, kind, distanceKm: km, durationSec: km * 360, load: null, ...(steps ? { steps } : {}) });
  /** Plan sur `weeks` semaines à partir du lundi 16 novembre : [jour, nature, km] */
  const plan = (weeks: number, week: (w: number) => [number, PlannedSession['kind'], number][]) =>
    Array.from({ length: weeks }, (_, w) => week(w).map(([d, k, km]) => p(at(5 + 7 * w + d), k, km))).flat();
  const check = (sessions: PlannedSession[], extra: Partial<LoadCheckInput> = {}) =>
    loadChecks({ sessions, today: isoDay(ref), acts, types: new Map<string, SessionType>(), race, goals: [], thresholdSpeed: null, ...extra });

  it('ne dit rien d’un plan raisonnable, affûtage compris', () => {
    const km = [42, 45, 48, 36, 50, 54, 58, 42, 40, 20];
    const good = plan(10, (w) => [[1, 'easy', km[w] * 0.2], [3, 'quality', km[w] * 0.2], [4, 'easy', km[w] * 0.25], [6, w === 9 ? 'easy' : 'long', w === 9 ? 0 : km[w] * 0.35]]);
    expect(check(good)).toEqual([]);
  });

  it('arrête un plan à 149 km par semaine, quatre séances dures, 35 puis 40 km, sans affûtage', () => {
    const wild = plan(10, () => [[0, 'easy', 20], [1, 'quality', 18], [3, 'quality', 18], [4, 'easy', 18], [5, 'long', 35], [6, 'long', 40]]);
    const out = check(wild);
    expect(out.map((c) => [c.level, c.title])).toEqual([
      ['serious', 'Le volume monte trop vite'], ['serious', 'Trop de jours durs rapprochés'],
      ['serious', 'Une sortie bien plus longue que d’habitude'], ['serious', 'Pas d’affûtage avant la course'],
    ]);
    expect(out[0].text).toContain('149 km, contre ≈ 41 km');
    expect(out.every((c) => c.ask)).toBe(true);
    // Le passé ne s'alerte plus
    expect(check(wild.map((s) => ({ ...s, date: isoDay(addDays(parseDay(s.date), -120)) })))).toEqual([]);
  });

  it('récupération d’une course : même date que son bilan, grave au début, simple rappel sans séance dure', () => {
    const ultra = run(at(-14), 100, { name: 'Trail du Lac', kind: 'trail', elevGain: 0 });
    const types = new Map<string, SessionType>([[ultra.id, 'race']]);
    const end = isoDay(addDays(parseDay(ultra.date), recoveryDays(100)));
    const at16 = check([p(at(2), 'quality', 10)], { acts: [...acts, ultra], types }).find((c) => c.title.startsWith('Encore'))!;
    expect(at16.level).toBe('serious');
    expect(at16.ask).toContain(parseDay(end).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' }));
    const easy = check([p(at(2), 'easy', 8)], { acts: [...acts, ultra], types });
    expect(easy.map((c) => c.level)).toEqual(['info']);
    // Course finie de digérer : rien
    expect(check([p(at(40), 'quality', 10)], { acts: [...acts, run(at(-12), 10, { name: '10 km du Lac' })], types: new Map([[at(-12), 'race']]) }).some((c) => c.title.startsWith('Encore'))).toBe(false);
  });

  it('compare les allures des étapes au niveau actuel, selon la durée', () => {
    const thr = 1000 / 300; // 5:00 /km
    const with_ = (steps: string) => check([p(at(5), 'quality', 10, steps)], { thresholdSpeed: thr }).filter((c) => c.title.startsWith('Des allures'));
    expect(with_("15' Z1 + 6×(400 m @ 4:25-4:30 / 2' Z1) + 10' Z1")).toEqual([]);
    expect(with_("15' Z1 + 2×(20' @ 4:10-4:15 / 3' Z1)")[0].level).toBe('serious');
  });
});

describe('objectifs secondaires', () => {
  const ev = (goal: Goal, probability: number | null = 0.6): GoalEvaluation => ({ goal, ke: goal.distanceKm, probability } as unknown as GoalEvaluation);
  const main = ev({ id: 'main', name: 'Marathon', date: '2027-04-11', distanceKm: 42.195, kind: 'road' });

  it('signale ce qui est trop proche, trop rapproché, trop long ou trop ambitieux', () => {
    const texts = (list: GoalEvaluation[]) => secondaryChecks(main, list).map((c) => c.text);
    expect(recoveryDays(10)).toBe(7);
    expect(recoveryDays(21.1)).toBe(10);
    // Semi trois semaines avant : récupération qui mord sur l'affûtage
    expect(texts([ev({ id: 's', name: 'Semi', date: '2027-03-21', distanceKm: 21.1, kind: 'road' })])[0]).toContain('proche de Marathon');
    // 10 km pendant l'affûtage : simple remarque
    const taper = secondaryChecks(main, [ev({ id: 't', name: '10 km', date: '2027-04-04', distanceKm: 10, kind: 'road' })]);
    expect(taper).toEqual([jasmineLike('info', 'pendant l\'affûtage')]);
    // Deux semis à une semaine d'écart, loin de l'objectif
    const two = texts([
      ev({ id: 'a', name: 'Semi A', date: '2027-01-10', distanceKm: 21.1, kind: 'road' }),
      ev({ id: 'b', name: 'Semi B', date: '2027-01-17', distanceKm: 21.1, kind: 'road' }),
    ]);
    expect(two.some((t) => t.includes('7 jours d\'écart'))).toBe(true);
    // Aussi long que l'objectif, et chrono très ambitieux
    const hard = texts([ev({ id: 'c', name: 'Marathon B', date: '2027-01-10', distanceKm: 42.195, kind: 'road', targetSec: 9000 }, 0.1)]);
    expect(hard.some((t) => t.includes('aussi long'))).toBe(true);
    expect(hard.some((t) => t.includes('très ambitieux'))).toBe(true);
    // Rien à redire
    expect(texts([ev({ id: 'd', name: '10 km', date: '2027-02-07', distanceKm: 10, kind: 'road' })])).toEqual([]);
  });
});

function jasmineLike(level: 'info' | 'warning', text: string) {
  return expect.objectContaining({ level, text: expect.stringContaining(text) });
}

import { entrainementAnswer, formeAnswer, progresAnswer, progressOf, situerAnswer, viserAnswer } from './answers';
import { readinessFor } from './health';
import { Activity, Athlete, Health, RaceResult } from './models';
import { SessionType } from './science';
import { addDays, isoDay } from './stats';

const today = new Date(2026, 5, 15);
const before = (n: number) => isoDay(addDays(today, -n));
const athlete: Athlete = { hrMax: 190, hrRest: 50, sex: 'M', weightKg: 70, heightCm: 175, birthday: '1990-01-01' };
const easy = (ids: Activity[], type: SessionType = 'easy') => new Map(ids.map((a) => [a.id, type]));

function run(daysAgo: number, extra: Partial<Activity> = {}): Activity {
  return {
    id: `r${daysAgo}`, sportType: 100, kind: 'road', date: before(daysAgo), name: 'Footing', start: null, durationSec: 3000, distanceKm: 10,
    avgHr: 140, calories: null, lat: null, lon: null, trainingLoad: 60, ...extra,
  };
}
/** Du plus ancien au plus récent */
const every = (step: number, from: number, f: (d: number) => Partial<Activity> = () => ({})) =>
  Array.from({ length: Math.floor(from / step) }, (_, i) => run(from - i * step, f(from - i * step)));

describe('Suis-je en forme ?', () => {
  const health = (last: number): Health => ({
    importedAt: before(0), weight: [],
    days: Object.fromEntries(Array.from({ length: 41 }, (_, i) => [before(40 - i), { hrv: 40 - i < 7 ? last + (i % 2) : 50 + (i % 5), rhr: 50 + (i % 2) }])),
  });
  const ask = (i: Partial<Parameters<typeof formeAnswer>[0]>) =>
    formeAnswer({ acts: every(2, 90), health: null, generatedAt: today.toISOString(), today, ...i });

  it('sans aucune donnée, le dit', () => {
    expect(ask({ acts: [] })).toMatchObject({ known: false, facts: [] });
  });
  it('données trop anciennes : pas de verdict du jour', () => {
    const a = ask({ generatedAt: addDays(today, -10).toISOString() });
    expect(a.known).toBe(false);
    expect(a.reason).toContain('synchronise');
  });
  it('sans santé, la charge et la fraîcheur répondent', () => {
    const a = ask({});
    expect(a.known).toBe(true);
    expect(a.facts.map((f) => f.label)).toEqual(['Charge des 7 derniers jours', 'Fraîcheur']);
  });
  it('VFC effondrée : fatigué, et la raison est la VFC', () => {
    const a = ask({ health: health(30) });
    expect(a).toMatchObject({ known: true, warning: true });
    expect(a.reason).toMatch(/^VFC /);
    expect(a.facts[0]).toMatchObject({ label: 'Variabilité cardiaque' });
    expect(a.facts).toHaveLength(3);
  });
  it('une note estimée basse ne dit pas « fatigué » quand VFC et cœur au repos sont normaux', () => {
    const h = health(52);
    const last = h.days[isoDay(today)]!;
    Object.assign(last, { hrv: 42, rhr: 54, sleepMin: 240 });
    expect(readinessFor(h, today)).toMatchObject({ estimated: true });
    expect(readinessFor(h, today)!.score).toBeLessThan(50);
    expect(ask({ health: h }).title).not.toContain('Fatigué');
  });
});

describe('Est-ce que je progresse ?', () => {
  // Même FC, allure qui change avec l'ancienneté de la sortie
  const ask = (secPerDay: number) => {
    const acts = every(6, 360, (d) => ({ durationSec: 3300 + d * secPerDay }));
    return progresAnswer({ acts, types: easy(acts), athlete, today });
  };
  it('plus vite, moins vite ou pareil à cardio égal', () => {
    expect(ask(1).title).toBe('Oui, nettement');
    expect(ask(1).reason).toContain('plus vite');
    expect(ask(-1)).toMatchObject({ title: 'Un peu plus lent', warning: true });
    expect(ask(0).title).toBe('Tu te maintiens');
  });
  it('sans recul, le dit', () => {
    expect(progresAnswer({ acts: [run(3)], types: new Map(), athlete, today }).known).toBe(false);
  });
  it('l\'efficacité prime sur l\'indice de forme', () => {
    expect(progressOf(2, -1)).toBe('up');
    expect(progressOf(null, -1)).toBe('down');
    expect(progressOf(null, null)).toBeNull();
  });
});

describe('Est-ce que je m\'entraîne bien ?', () => {
  const ask = (above: number | null, hard: number) => {
    const fit = above === null ? undefined : ({ zones3: [3000 * (1 - above), 3000 * above, 0] } as Activity['fit']);
    const acts = every(3, 54, () => ({ fit }));
    const types = easy(acts);
    acts.slice(0, hard).forEach((a) => types.set(a.id, 'interval'));
    return entrainementAnswer({ acts, types, today, lt1: 145, qualities: null });
  };
  it('footings au-dessus du premier seuil', () => {
    expect(ask(0.32, 3)).toMatchObject({ title: 'Footings trop rapides', warning: true, reason: '32 % de leur temps au-dessus de ton premier seuil.' });
  });
  it('dosage des séances intenses', () => {
    expect(ask(0.05, 3).title).toBe('Oui, bon dosage');
    expect(ask(0.05, 8).title).toBe('Beaucoup d\'intensité');
    expect(ask(0.05, 0).title).toBe('Surtout de l\'endurance');
  });
  it('« Pour le plaisir » : les faits, sans verdict ni manque', () => {
    const acts = every(3, 54);
    const a = entrainementAnswer({ acts, types: easy(acts), today, lt1: 145, qualities: { overall: 0.3, goal: null }, pleasure: true });
    expect(a).toMatchObject({ title: '18 sorties en 8 semaines', reason: '0 intense, 18 en endurance.' });
    expect(a.warning).toBeUndefined();
    expect(a.facts.map((f) => f.label)).toEqual(['Séances intenses']);
  });
  it('sans zones de FC, répond quand même sur le dosage', () => {
    expect(ask(null, 3)).toMatchObject({ known: true, title: 'Oui, bon dosage' });
  });
  it('trop peu de sorties, le dit', () => {
    expect(entrainementAnswer({ acts: [run(3)], types: new Map(), today, lt1: 145, qualities: null }).known).toBe(false);
  });
});

describe('Que puis-je viser ?', () => {
  it('chronos du jour et écart sur six mois', () => {
    const a = viserAnswer({ '10k': 2700, semi: 6000 }, [{ date: addDays(today, -182), times: { '10k': 2790 } }, { date: today, times: { '10k': 2700 } }] as never);
    expect(a.title).toBe('45:00 sur 10 km');
    expect(a.reason).toContain('1:40:00 au semi');
    expect(a.facts[0].note).toBe('1:30 de mieux qu\'il y a six mois');
  });
  it('sans estimation, le dit', () => {
    expect(viserAnswer({}, null)).toMatchObject({ known: false, facts: [] });
  });
});

describe('Où je me situe ?', () => {
  const result = { event: '10 km du Lac', distanceKm: 10, officialSec: 2400, rank: 58, finishers: 200 } as RaceResult;
  const ask = (acts: Activity[]) => situerAnswer({ acts, types: easy(acts, 'race'), sex: 'M', chip: new Map(), today });
  it('niveau acquis, et la place dans la dernière course classée', () => {
    const a = ask([run(60, { durationSec: 2400 }), run(20, { durationSec: 2400, result })]);
    expect(a.title).toMatch(/^Niveau /);
    expect(a.reason).toBe('Devant 71 % des arrivants de ta dernière course classée.');
  });
  it('une seule course : le niveau reste à acquérir', () => {
    expect(ask([run(20, { durationSec: 2400 })]).reason).toContain('il en faut deux');
  });
  it('trail classé, hors barème', () => {
    expect(ask([run(20, { kind: 'trail', distanceKm: 32, result: { ...result, distanceKm: 32 } })]).title).toBe('Devant 71 % des arrivants');
  });
  it('sans course, le dit', () => {
    expect(ask([]).known).toBe(false);
  });
});

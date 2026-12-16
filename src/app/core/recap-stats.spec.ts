import { Activity } from './models';
import { dayLevel, defaultRecapYear, rhythm, weekdayCounts, yearDots } from './recap-stats';

const at = (date: string, h: number | null, km = 10): Activity =>
  ({ id: date + h, date, name: 'Sortie', kind: 'road', distanceKm: km, durationSec: 3600, lat: null, lon: null,
    start: h === null ? null : new Date(`${date}T${String(h).padStart(2, '0')}:00:00`).getTime() / 1000 }) as unknown as Activity;

describe('rhythm', () => {
  it('vide : rien', () => {
    expect(rhythm([])).toEqual({ favDay: null, slot: null, dayStreak: 0, bestWeek: null, bestDay: null });
  });

  it('jour, créneau, série, semaine et jour les plus chargés', () => {
    const acts = [
      at('2026-03-02', 6, 8), // lundi
      at('2026-03-03', 6, 12), // mardi
      at('2026-03-04', 18, 30), // mercredi
      at('2026-03-09', 6, 10), // lundi suivant
      at('2026-03-11', null, 5),
    ];
    const r = rhythm(acts);
    expect(r.favDay).toEqual({ name: 'Lundi', count: 2 });
    expect(r.slot).toEqual({ label: 'tôt le matin', count: 3 });
    expect(r.dayStreak).toBe(3);
    expect(r.bestWeek).toEqual({ start: '2026-03-02', km: 50 });
    expect(r.bestDay).toEqual({ date: '2026-03-04', km: 30 });
  });

  it('sans heure de départ : pas de créneau', () => {
    expect(rhythm([at('2026-03-02', null)]).slot).toBeNull();
  });
});

describe('defaultRecapYear', () => {
  const years = [2026, 2025, 2024];
  it('en décembre : l\'année en cours', () => {
    expect(defaultRecapYear(years, new Date(2026, 11, 1))).toBe(2026);
    expect(defaultRecapYear(years, new Date(2026, 11, 31))).toBe(2026);
  });
  it('le reste de l\'année : la dernière année complète', () => {
    expect(defaultRecapYear(years, new Date(2026, 10, 30))).toBe(2025);
    expect(defaultRecapYear(years, new Date(2027, 0, 2))).toBe(2026);
  });
  it('en décembre sans sortie cette année : la dernière année complète', () => {
    expect(defaultRecapYear([2025, 2024], new Date(2026, 11, 16))).toBe(2025);
  });
  it('première année : la seule disponible', () => {
    expect(defaultRecapYear([2026], new Date(2026, 5, 1))).toBe(2026);
    expect(defaultRecapYear([], new Date(2026, 5, 1))).toBeUndefined();
  });
});

describe('yearDots', () => {
  it('un point par jour, niveau selon les km, jours à venir marqués', () => {
    const dots = yearDots([at('2026-02-03', 7, 6), at('2026-02-03', 18, 6), at('2026-12-01', 8, 30), at('2025-02-03', 8, 30)], 2026, new Date(2026, 11, 16));
    expect(dots.length).toBe(12);
    expect(dots[1].length).toBe(28);
    expect(dots[0].length).toBe(31);
    expect(dots[1][2]).toEqual({ date: '2026-02-03', km: 12, level: 2, future: false });
    expect(dots[11][0].level).toBe(4);
    expect(dots[11][15].future).toBe(false);
    expect(dots[11][16].future).toBe(true);
    expect(dots.flat().filter((d) => d.level).length).toBe(2);
  });
  it('niveaux', () => {
    expect([0, 3, 8, 15, 25].map(dayLevel)).toEqual([0, 1, 2, 3, 4]);
  });
});

describe('weekdayCounts', () => {
  it('du lundi au dimanche', () => {
    expect(weekdayCounts([at('2026-03-02', 6), at('2026-03-09', 6), at('2026-03-08', 6)])).toEqual([2, 0, 0, 0, 0, 0, 1]);
  });
});

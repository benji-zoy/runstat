import { Activity } from './models';
import { dayLevel, defaultRecapYear, rhythm, weekdayCounts, highlightBadges, summaryRecords, yearBadges, yearDots, yearRecords } from './recap-stats';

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

const withEfforts = (date: string, efforts: Record<string, number>, km = 12): Activity =>
  ({ ...at(date, 8, km), id: 'e' + date, fit: { efforts } }) as unknown as Activity;

describe('yearRecords', () => {
  it('meilleur temps de l\'année par distance, PR seulement s\'il bat les années d\'avant', () => {
    const all = [
      withEfforts('2025-05-01', { '5000': 1200, '10000': 2500 }),
      withEfforts('2026-03-01', { '5000': 1180, '10000': 2550 }),
      withEfforts('2026-09-01', { '5000': 1190, '1000': 220 }),
    ];
    const r = yearRecords(all, 2026);
    expect(r.map((x) => x.key)).toEqual(['1000', '5000', '10000']);
    expect(r[0]).toEqual({ key: '1000', label: '1 km', time: 220, date: '2026-09-01', pr: true, previous: null });
    expect(r[1]).toMatchObject({ time: 1180, date: '2026-03-01', pr: true, previous: 1200 });
    expect(r[2]).toMatchObject({ time: 2550, pr: false, previous: 2500 });
  });
  it('au plus `max` distances, les plus parlantes d\'abord', () => {
    const all = [withEfforts('2026-03-01', { '400': 80, '800': 170, '1000': 220, '3000': 700, '5000': 1200, '10000': 2500 })];
    expect(yearRecords(all, 2026).map((x) => x.key)).not.toContain('3000'); // pas de 3 km dans le récap
    expect(yearRecords(all, 2026, 3).map((x) => x.key)).toEqual(['1000', '5000', '10000']);
  });
  it('un passage lent dans un ultra reste sur la carte, sans PR', () => {
    const all = [withEfforts('2025-03-01', { '42195': 14500 }), withEfforts('2026-11-29', { '42195': 23842, '5000': 1300 })];
    expect(yearRecords(all, 2026).find((x) => x.key === '42195')).toMatchObject({ time: 23842, pr: false, previous: 14500 });
  });
  it('année sans effort : rien', () => {
    expect(yearRecords([withEfforts('2025-03-01', { '5000': 1200 })], 2026)).toEqual([]);
  });
});

describe('yearBadges', () => {
  it('badges remportés dans l\'année, nouveaux d\'abord, avec le nombre de fois', () => {
    const all = [
      at('2025-06-01', 8, 12), // 10 km déjà obtenu en 2025
      at('2026-02-01', 8, 11),
      at('2026-03-01', 8, 22), // premier semi
    ];
    const b = yearBadges(all, 2026);
    const d10 = b.find((x) => x.badge.id === 'd10')!;
    const d21 = b.find((x) => x.badge.id === 'd21')!;
    expect(d10).toMatchObject({ times: 2, isNew: false });
    expect(d21).toMatchObject({ times: 1, isNew: true });
    expect(b.findIndex((x) => x.badge.id === 'd21')).toBeLessThan(b.findIndex((x) => x.badge.id === 'd10'));
    expect(b.some((x) => x.badge.id === 'd42')).toBe(false);
  });
});

describe('highlightBadges', () => {
  it('le plus dur de chaque famille, les premières fois d\'abord, n au plus', () => {
    const all = [
      at('2025-06-01', 8, 52), // Ultra déjà obtenu en 2025
      at('2026-02-01', 8, 55),
      { ...at('2026-03-01', 8, 12), elevGain: 900 } as Activity, // Burj Khalifa : nouveau
    ];
    const h = highlightBadges(yearBadges(all, 2026));
    const ids = h.map((x) => x.badge.id);
    expect(ids[0]).toBe('e828'); // nouveau d'abord
    expect(ids).toContain('d50'); // Ultra, pas 5 km, 10 km… de la même famille
    expect(ids).not.toContain('d5');
    expect(ids).not.toContain('e330');
    expect(new Set(h.map((x) => x.badge.family)).size).toBe(h.length);
    expect(highlightBadges(yearBadges(all, 2026), 2).length).toBe(2);
  });
  it('dans une famille, une première fois passe devant un badge plus dur déjà obtenu', () => {
    const all = [at('2025-06-01', 8, 52), at('2026-02-01', 8, 55), { ...at('2026-02-02', 8, 5), elevGain: 0 } as Activity];
    // 2026 : Ultra (déjà obtenu) ; aucune première fois en Distance → Ultra
    expect(highlightBadges(yearBadges(all, 2026)).find((x) => x.badge.family === 'Distance')!.badge.id).toBe('d50');
    const first = [at('2025-06-01', 8, 52), at('2026-07-01', 8, 52), at('2026-07-02', 8, 43)];
    const yb = yearBadges(first, 2026).map((x) => (x.badge.id === 'd42' ? { ...x, isNew: true } : x));
    expect(highlightBadges(yb).find((x) => x.badge.family === 'Distance')!.badge.id).toBe('d42');
  });
});

describe('summaryRecords', () => {
  it('1 km, 5 km, 10 km, semi, marathon seulement ; les 4 plus longues, rangées par distance', () => {
    const all = [withEfforts('2026-03-01', { '1000': 230, '1609': 380, '5000': 1290, '10000': 2600, '15000': 4100, '21097': 5780, '42195': 13000 }, 43)];
    expect(summaryRecords(yearRecords(all, 2026)).map((x) => x.key)).toEqual(['5000', '10000', '21097', '42195']);
  });
  it('les PR seulement', () => {
    const all = [withEfforts('2025-03-01', { '42195': 14500 }), withEfforts('2026-11-29', { '42195': 23842, '5000': 1300, '1000': 230 })];
    expect(summaryRecords(yearRecords(all, 2026)).map((x) => x.key)).toEqual(['1000', '5000']);
  });
  it('moins de 4 distances : toutes', () => {
    const all = [withEfforts('2026-03-01', { '1000': 230, '1609': 380, '5000': 1290 })];
    expect(summaryRecords(yearRecords(all, 2026)).map((x) => x.key)).toEqual(['1000', '5000']);
  });
});

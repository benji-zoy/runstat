import { describe, expect, it } from 'vitest';
import type { FriendCard } from './card';
import { InvalidChallenge, ITEM, monthWindow, progressOf, rank, validateChallenge } from './challenge';

const day = (d: string, km: number, min = 60, dplus = 100, runs = 1) => ({ d, km, min, dplus, runs });
const card = (overrides: Partial<FriendCard> = {}): FriendCard => ({
  v: 1,
  updatedAt: '2026-12-10T10:00:00.000Z',
  volume: { days: [day('2026-12-01', 10), day('2026-12-03', 21.1, 120, 300), day('2026-11-30', 50)], weeks: [], streakWeeks: 3 },
  records: { sex: 'M', level: null, races: [{ distM: 10000, sec: 2400, date: '2026-12-05', level: null, world: 66 }, { distM: 10000, sec: 2500, date: '2026-12-09', level: null, world: 63 }], efforts: [], predicted: [] },
  ...overrides,
});

describe('défis', () => {
  const base = { title: 'Défi', metric: 'km', start: '2026-12-01', end: '2026-12-31' };
  it('valide et refait une copie', () => {
    expect(validateChallenge({ ...base, evil: 1, target: 100.04 })).toEqual({ ...base, target: 100 });
    expect(validateChallenge({ ...base, metric: 'best:21097' }).metric).toBe('best:21097');
  });
  it('refuse mesure inconnue, 90 jours dépassés, fin avant le début, titre vide, objectif sur un chrono', () => {
    for (const bad of [{ metric: 'vitesse' }, { metric: 'best:7777' }, { end: '2027-03-31' }, { end: '2026-11-30' }, { title: ' <> ' }, { title: 'x'.repeat(61) }, { target: -1 }, { start: '1/12/2026' }])
      expect(() => validateChallenge({ ...base, ...bad }), JSON.stringify(bad)).toThrow(InvalidChallenge);
    expect(() => validateChallenge({ ...base, metric: 'best:10000', target: 40 })).toThrow(InvalidChallenge);
    expect(validateChallenge({ ...base, start: '2026-12-01', end: '2027-02-27' }).end).toBe('2027-02-27');
  });
  it('progression dans la fenêtre, depuis la carte', () => {
    const c = card();
    expect(progressOf(c, 'km', '2026-12-01', '2026-12-31')).toBeCloseTo(31.1);
    expect(progressOf(c, 'dplus', '2026-12-01', '2026-12-31')).toBe(400);
    expect(progressOf(c, 'hours', '2026-12-01', '2026-12-31')).toBe(3);
    expect(progressOf(c, 'days', '2026-12-01', '2026-12-31')).toBe(2);
    expect(progressOf(c, 'best:10000', '2026-12-01', '2026-12-31')).toBe(2400);
    expect(progressOf(c, 'best:5000', '2026-12-01', '2026-12-31')).toBe(0);
    expect(progressOf(c, 'best:10000', '2026-12-06', '2026-12-31')).toBe(2500);
  });
  it('sans la partie partagée : pas de valeur', () => {
    expect(progressOf(card({ volume: undefined }), 'km', '2026-12-01', '2026-12-31')).toBeNull();
    expect(progressOf(card({ records: undefined }), 'best:10000', '2026-12-01', '2026-12-31')).toBeNull();
    expect(progressOf(null, 'km', '2026-12-01', '2026-12-31')).toBeNull();
  });
  it('classement : le plus grand devant, le plus petit chrono, égalité, sans valeur en dernier', () => {
    const r = rank([{ id: 'a', value: 10 }, { id: 'b', value: null }, { id: 'c', value: 30 }, { id: 'd', value: 30 }], 'km');
    expect(r.map((x) => [x.id, x.rank])).toEqual([['c', 1], ['d', 1], ['a', 3], ['b', null]]);
    const t = rank([{ id: 'a', value: 2500 }, { id: 'b', value: 0 }, { id: 'c', value: 2400 }], 'best:10000');
    expect(t.map((x) => [x.id, x.rank])).toEqual([['c', 1], ['a', 2], ['b', null]]);
  });
  it('mois et éléments encouragés', () => {
    expect(monthWindow(new Date(2026, 1, 10))).toEqual({ start: '2026-02-01', end: '2026-02-28' });
    expect(monthWindow(new Date(2028, 1, 10)).end).toBe('2028-02-29');
    expect(ITEM.test('race:10000:2026-05-01')).toBe(true);
    for (const bad of ['../x', 'race:', 'foo:1', 'race:a b', 'race:' + 'x'.repeat(60)]) expect(ITEM.test(bad)).toBe(false);
  });

  it('défi pour soi seul : booléen seulement, gardé seulement s\u2019il est vrai', () => {
    const base = { title: 'Solo', metric: 'km', start: '2026-12-01', end: '2026-12-31' };
    expect(validateChallenge({ ...base, solo: true }).solo).toBe(true);
    expect('solo' in validateChallenge({ ...base, solo: false })).toBe(false);
    expect(() => validateChallenge({ ...base, solo: 'oui' })).toThrow(InvalidChallenge);
  });
  it('tous ensemble : un total est nécessaire, ni pour soi seul ni sur un chrono ; absent des anciens défis', () => {
    const team = { ...base, metric: 'km', target: 315, together: true };
    expect(validateChallenge(team).together).toBe(true);
    expect('together' in validateChallenge({ ...team, together: false })).toBe(false);
    for (const bad of [{ target: undefined }, { solo: true }, { metric: 'best:10000', target: undefined }, { together: 'oui' }])
      expect(() => validateChallenge({ ...team, ...bad })).toThrow(InvalidChallenge);
  });
});

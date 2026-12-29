import { Activity } from '../core/models';
import { byMonth } from './activities';

const act = (date: string, distanceKm: number) => ({ id: date, date, distanceKm }) as Activity;

describe('journal par mois', () => {
  it('un groupe par mois, dans l’ordre reçu, avec son total', () => {
    const g = byMonth([act('2027-01-24', 13.4), act('2027-01-03', 8.4), act('2026-12-31', 5)]);
    expect(g.map((x) => [x.key, x.label, x.total, x.acts.length])).toEqual([
      ['2027-01', 'Janvier 2027', '22 km · 2 sorties', 2],
      ['2026-12', 'Décembre 2026', '5 km · 1 sortie', 1],
    ]);
    expect(byMonth([])).toEqual([]);
  });
});

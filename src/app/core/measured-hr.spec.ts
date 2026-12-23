import { measuredHr, type HrSettings } from './measured-hr';
import type { CorosData } from './models';

const today = new Date(2026, 2, 31);
const runs = (...peaks: [string, number][]) => peaks.map(([date, maxHr]) => ({ date, fit: { maxHr } })) as unknown as CorosData['activities'];
const nights = (n: number, rhr: number, month = '03') =>
  ({ days: Object.fromEntries(Array.from({ length: n }, (_, k) => [`2026-${month}-${String(k + 1).padStart(2, '0')}`, { rhr }])) }) as unknown as CorosData['health'];
const set: HrSettings = { hrMax: 190, hrRest: 50, lt2Hr: 170 };
const values = (data: Partial<CorosData>, current = set) =>
  measuredHr({ activities: [], health: null, ...data } as CorosData, current, today).map((s) => [s.field, s.value]);

describe('FC mesurées proposées dans Réglages', () => {
  it('FC max : troisième sortie la plus haute, un pic isolé, aberrant ou trop ancien ne compte pas', () => {
    expect(values({ activities: runs(['2026-01-10', 205], ['2026-02-10', 194], ['2026-02-20', 193]) })).toEqual([['hrMax', 193]]);
    expect(values({ activities: runs(['2026-01-10', 205], ['2026-02-10', 194], ['2026-02-20', 189]) })).toEqual([]);
    expect(values({ activities: runs(['2026-01-10', 235], ['2023-02-10', 199], ['2026-02-10', 194], ['2026-02-20', 193]) })).toEqual([]);
  });

  it('FC de repos : moyenne des mesures récentes, sept au moins, écart de 3 bpm au moins', () => {
    expect(values({ health: nights(20, 56) })).toEqual([['hrRest', 56]]);
    expect(values({ health: nights(20, 52) })).toEqual([]);
    expect(values({ health: nights(6, 56) })).toEqual([]);
    expect(values({ health: nights(20, 56, '01') })).toEqual([]);
  });

  it('Garmin : valeurs de la montre, sauf si les sorties ou les nuits en disent plus', () => {
    const watchHr = { max: 186, rest: 45, threshold: 165 };
    expect(values({ watchHr })).toEqual([['hrMax', 186], ['hrRest', 45], ['lt2Hr', 165]]);
    expect(values({ watchHr, health: nights(20, 56), activities: runs(['2026-01-10', 193], ['2026-02-10', 193], ['2026-02-20', 193]) })).toEqual([
      ['hrMax', 193], ['hrRest', 56], ['lt2Hr', 165],
    ]);
    // Sorties au niveau du réglage : une FC max plus basse dans la montre n'est pas proposée
    expect(values({ watchHr, activities: runs(['2026-01-10', 190], ['2026-02-10', 190], ['2026-02-20', 190]) }).map(([f]) => f)).not.toContain('hrMax');
  });

  it('seuil COROS récent, comparé à 89 % de la FC max sans seuil saisi ; rien une fois la valeur reprise', () => {
    const evolab = [{ date: '2026-03-01', vo2max: 50, runningLevel: null, thresholdPace: null, thresholdHr: 174 }];
    expect(values({ evolab }, { ...set, lt2Hr: null })).toEqual([['lt2Hr', 174]]);
    expect(values({ evolab }, { ...set, lt2Hr: 174 })).toEqual([]);
    expect(values({ evolab: [{ ...evolab[0], date: '2025-03-01' }] })).toEqual([]);
  });
});

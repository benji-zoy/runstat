import { describe, expect, it } from 'vitest';
import type { CardCareerYear } from '../../engine/social/card';
import { commonYears, compareYear } from './career';

const year = (n: number, over: Partial<CardCareerYear> = {}): CardCareerYear => ({ n, km: 1000, min: 6000, dplus: 8000, runs: 150, efforts: [], races: [], ...over });

describe('ancienneté égale', () => {
  it('années communes : celles que les deux ont', () => {
    expect(commonYears([year(1), year(2), year(3)], [year(1), year(2)])).toEqual([1, 2]);
    expect(commonYears([year(1)], undefined)).toEqual([]);
    expect(commonYears([], [year(1)])).toEqual([]);
  });

  it('volume : plus = devant ; chronos : moins = devant, distances des deux réunies', () => {
    const mine = [year(1), year(2, { km: 1500, runs: 200, efforts: [{ distM: 5000, sec: 1200 }, { distM: 10000, sec: 2500 }], races: [{ distM: 10000, sec: 2600 }] })];
    const theirs = [year(1), year(2, { km: 1200, runs: 220, efforts: [{ distM: 5000, sec: 1150 }], races: [] })];
    const blocks = compareYear(mine, theirs, 2);
    const vol = blocks[0].rows;
    expect(vol.find((r) => r.label === 'Kilomètres')!.lead).toBe(-1);
    expect(vol.find((r) => r.label === 'Sorties')!.lead).toBe(1);
    const eff = blocks.find((b) => b.title.startsWith('Meilleurs efforts'))!.rows;
    expect(eff.map((r) => r.label)).toEqual(['5 km', '10 km']);
    expect(eff[0].lead).toBe(1);
    // Chrono manquant d'un côté : personne n'est devant
    expect(eff[1]).toMatchObject({ theirs: '–', lead: 0 });
    // Pas de course d'un côté ni de l'autre pour une distance commune à personne : le bloc ne contient que celle de Moi
    expect(blocks.find((b) => b.title.startsWith('Meilleures courses'))!.rows).toHaveLength(1);
    expect(compareYear(mine, theirs, 9)).toEqual([]);
  });
});

import { describe, expect, it } from 'vitest';
import { dayIdea, freeWeek, weekTitleFree } from './free-week';
import type { Activity } from './models';
import type { SessionType } from './science';

const run = (id: string, date: string, distanceKm = 8) => ({ id, date, distanceKm, durationSec: distanceKm * 360 }) as Activity;
const today = new Date(2026, 2, 18); // mercredi

describe('semaine sans plan', () => {
  it('compare aux quatre semaines précédentes, sans compter la semaine en cours', () => {
    const w = freeWeek([run('0', '2026-02-10', 50), run('1', '2026-02-20', 20), run('2', '2026-03-13', 20), run('3', '2026-03-16', 9)], today);
    expect(w).toMatchObject({ km: 9, avgKm: 10 });
    expect(weekTitleFree(w)).toBe('Une semaine comme d’habitude');
    expect(weekTitleFree({ ...w, km: 20 })).toBe('Plus que d’habitude');
    expect(weekTitleFree({ ...w, km: 4 })).toBe('Semaine plus légère');
  });
  it('sans sortie avant cette semaine, pas de moyenne', () => {
    const w = freeWeek([run('1', '2026-03-16')], today);
    expect(w.avgKm).toBeNull();
    expect(weekTitleFree(w)).toBe('1 sortie cette semaine');
  });
});

describe('idée du jour', () => {
  const runs = Array.from({ length: 6 }, (_, i) => run(String(i), `2026-03-${10 + i}`, 7 + (i % 2)));
  it('propose l’habitude, ou de souffler après une séance dure ou un feu défavorable', () => {
    expect(dayIdea(runs, new Map(), today, false)).toContain('comme d’habitude');
    expect(dayIdea([...runs, run('x', '2026-03-17')], new Map<string, SessionType>([['x', 'interval']]), today, false)).toContain('après ta séance d’hier');
    expect(dayIdea(runs, new Map(), today, true)).toContain('repos');
  });
  it('peu de sorties : aucune supposition', () => {
    expect(dayIdea([], new Map(), today, false)).toContain('à l’envie');
    expect(dayIdea(runs.slice(0, 2), new Map(), today, false)).toContain('à l’envie');
  });
});

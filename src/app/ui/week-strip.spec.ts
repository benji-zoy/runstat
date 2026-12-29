import type { PlanMatch, SessionState } from '../../engine/plan/match';
import { weekDays } from './week-strip';

const match = (list: [string, SessionState, string?][]) =>
  ({ sessions: list.map(([date, state, kind = 'easy']) => ({ date, state, kind })) }) as unknown as PlanMatch;
const states = (d: ReturnType<typeof weekDays>) => d.map((x) => x.state).join(' ');

describe('weekDays', () => {
  it('semaine normale : couru, à faire, sans séance ; le renfo ne compte pas', () => {
    const d = weekDays(match([['2026-11-09', 'done'], ['2026-11-10', 'late'], ['2026-11-12', 'upcoming'], ['2026-11-13', 'upcoming', 'strength']]), new Set(['2026-11-09']), '2026-11-11');
    expect(states(d)).toBe('done late rest todo rest rest rest');
    expect(d.findIndex((x) => x.today)).toBe(2);
  });
  it('sans plan : les jours courus', () => {
    expect(states(weekDays(null, new Set(['2026-11-10']), '2026-11-11'))).toBe('rest done rest rest rest rest rest');
  });
  it('synchro en panne : les jours passés depuis sont inconnus, repos compris', () => {
    const d = weekDays(match([['2026-11-09', 'done'], ['2026-11-12', 'unsynced'], ['2026-11-15', 'upcoming']]), new Set(['2026-11-09']), '2026-11-14', '2026-11-10');
    expect(states(d)).toBe('done rest unknown unknown unknown rest todo');
  });
});

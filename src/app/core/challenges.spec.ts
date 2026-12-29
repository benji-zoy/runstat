import { describe, expect, it } from 'vitest';
import type { FriendCard } from '../../engine/social/card';
import { describeItem, formatProgress, standings, succeeded, teamProgress } from './challenges';

const card = (km: number): FriendCard => ({ v: 1, updatedAt: '2026-12-10T10:00:00.000Z', volume: { days: [{ d: '2026-12-02', km, min: 60, dplus: 0, runs: 1 }], weeks: [], streakWeeks: 0 } });

describe('défis côté client', () => {
  it('classement du mois : moi et mes amis, celui qui ne partage pas son volume sans rang', () => {
    const st = standings([{ id: 'me', name: 'Toi', card: card(30) }, { id: 'a', name: 'Alice', card: card(42) }, { id: 'b', name: 'Bob', card: { v: 1, updatedAt: 'x' } }], 'km', '2026-12-01', '2026-12-31');
    expect(st.map((s) => [s.name, s.rank])).toEqual([['Alice', 1], ['Toi', 2], ['Bob', null]]);
  });
  it('défi réussi : objectif atteint, jamais sans objectif ni pour un chrono', () => {
    const c = { metric: 'km' as const, start: '2026-12-01', end: '2026-12-31' };
    expect(succeeded({ ...c, target: 40 }, card(42))).toBe(true);
    expect(succeeded({ ...c, target: 50 }, card(42))).toBe(false);
    expect(succeeded(c, card(420))).toBe(false);
    expect(succeeded({ ...c, metric: 'best:10000' as const, target: 1 }, card(42))).toBe(false);
  });
  it('tous ensemble : total des volumes lisibles, celui qui ne partage pas est nommé et jamais compté zéro', () => {
    const c = { metric: 'km' as const, start: '2026-12-01', end: '2026-12-31', target: 100 };
    const people = [{ id: 'me', name: 'Toi', card: card(30) }, { id: 'a', name: 'Alice', card: card(42) }, { id: 'b', name: 'Bob', card: { v: 1 as const, updatedAt: 'x' } }, { id: 'c', name: 'Cléo', card: undefined }];
    const p = teamProgress(c, people, new Date(2026, 11, 20));
    expect(p).toMatchObject({ total: 72, pct: 72, left: 28, truncated: false });
    expect(p.parts.map((x) => x.name)).toEqual(['Alice', 'Toi']);
    expect(p.hidden.map((x) => x.name)).toEqual(['Bob', 'Cléo']);
    expect(teamProgress({ ...c, target: 60 }, people, new Date(2026, 11, 20))).toMatchObject({ pct: 100, left: 0 });
    // Fenêtre des cartes : 90 jours, le 1er décembre compte encore le 28 février
    expect(teamProgress(c, people, new Date(2027, 1, 28)).truncated).toBe(false);
    expect(teamProgress(c, people, new Date(2027, 2, 1)).truncated).toBe(true);
  });
  it('tous ensemble : jamais « réussi » par une seule personne', () => {
    expect(succeeded({ metric: 'km', start: '2026-12-01', end: '2026-12-31', target: 40, together: true }, card(42))).toBe(false);
  });
  it('lisible', () => {
    expect(formatProgress('best:10000', 2400)).toBe('40:00');
    expect(formatProgress('days', null)).toBe('–');
    expect(describeItem('race:10000:2026-05-01')).toContain('ta course');
    expect(describeItem('trace:abc')).toBe('ta course partagée');
  });
});

import { describe, expect, it } from 'vitest';
import type { TimelinePoint } from '../fit/timeline';
import { InvalidTrace, MAX_TRACE_BYTES, shareableTimeline, traceInfo, validateTrace } from './trace';

const line = (n: number, hr: number | null = 150): TimelinePoint[] =>
  Array.from({ length: n }, (_, i) => [i * 10, i * 3, 45.1 + i * 0.00009, 5.7 + i * 0.00005, 200 + (i % 7), hr]);
const base = (timeline: unknown) => ({ v: 1, event: 'Boucle du Test', date: '2026-10-11', distanceKm: 3, officialSec: 900, race: true, timeline });

describe('tracé partagé', () => {
  it('retire la FC et les champs inconnus', () => {
    const t = validateTrace({ ...base(line(100)), name: 'x', hr: [1] });
    expect(t.timeline.every((p) => p.length === 5)).toBe(true);
    expect(Object.keys(t).sort()).toEqual(['date', 'distanceKm', 'event', 'officialSec', 'race', 'timeline', 'v']);
  });

  it('exige race === true : jamais une sortie d’entraînement', () => {
    for (const race of [false, undefined, 'true', 1]) expect(() => validateTrace({ ...base(line(100)), race })).toThrow(InvalidTrace);
  });

  it('refuse une chronologie sans position, désordonnée ou trop courte', () => {
    expect(() => validateTrace(base([...line(30), [400, 100, null, null, null, null]]))).toThrow(InvalidTrace);
    expect(() => validateTrace(base(line(30).reverse()))).toThrow(InvalidTrace);
    expect(() => validateTrace(base(line(5)))).toThrow(InvalidTrace);
  });

  it('nettoie le nom de l’épreuve', () => {
    expect(validateTrace({ ...base(line(30)), event: '  <b>Trail\n des   Cimes</b> ' }).event).toBe('b Trail des Cimes /b');
    expect(() => validateTrace({ ...base(line(30)), event: '' })).toThrow(InvalidTrace);
  });

  it('shareableTimeline : sans FC, allégée sous la limite, dernier point gardé', () => {
    const short = shareableTimeline(line(400))!;
    expect(short).toHaveLength(400);
    expect(short.every((p) => p.length === 5)).toBe(true);
    const ultra = shareableTimeline(line(12000))!;
    expect(ultra.length).toBeLessThan(12000);
    expect(JSON.stringify(ultra).length).toBeLessThan(MAX_TRACE_BYTES);
    expect(ultra.at(-1)![0]).toBe(119990);
    expect(() => validateTrace(base(ultra))).not.toThrow();
    expect(shareableTimeline(line(10, null))).toBeNull();
  });

  it('index : départ et distance', () => {
    const t = validateTrace(base(line(100)));
    expect(traceInfo('abc', t)).toMatchObject({ id: 'abc', event: 'Boucle du Test', officialSec: 900, start: [45.1, 5.7] });
  });
});

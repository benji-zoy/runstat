import { describe, expect, it } from 'vitest';
import type { TimelinePoint } from '../fit/timeline';
import { InvalidTrace, MAX_TRACE_BYTES, maskTimeline, sharedDistanceKm, shareableTimeline, traceInfo, validateTrace } from './trace';

const line = (n: number, hr: number | null = 150): TimelinePoint[] =>
  Array.from({ length: n }, (_, i) => [i * 10, i * 3, 45.1 + i * 0.00009, 5.7 + i * 0.00005, 200 + (i % 7), hr]);
const base = (timeline: unknown) => ({ v: 1, event: 'Boucle du Test', date: '2026-10-04', distanceKm: 3, officialSec: 900, race: true, timeline });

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

  it('maskTimeline : rogne le début et la fin, recale la distance et le temps', () => {
    const tl = line(400);
    expect(maskTimeline(tl, { kind: 'none' })).toBe(tl);
    const m = maskTimeline(tl, { kind: 'ends', startM: 200, endM: 300 })!;
    expect(m[0][0]).toBe(0);
    expect(m[0][1]).toBe(0);
    // Premier point gardé = le 21e (200 m), dernier = 300 m avant la fin (3 990 m)
    expect(m.length).toBe(400 - 20 - 30);
    expect(m[m.length - 1][0]).toBe(3990 - 300 - 200);
    expect(m[0][2]).toBe(tl[20][2]);
    // Plafonné à 2 000 m : sur 1 km de tracé, rien ne reste, donc rien n'est partagé
    expect(maskTimeline(line(100), { kind: 'ends', startM: 9999, endM: 0 })).toBeNull();
  });

  it('distance publiée : la partie visible seulement quand un masque est appliqué', () => {
    const mask = { kind: 'ends', startM: 200, endM: 300 } as const;
    const m = maskTimeline(line(200), mask)!;
    expect(sharedDistanceKm(9.9, mask, m)).toBe(m.at(-1)![0] / 1000);
    expect(sharedDistanceKm(9.9, { kind: 'none' }, m)).toBe(9.9);
  });

  it('maskTimeline : zone autour d’un point, au début et à la fin seulement', () => {
    // Aller-retour : départ et arrivée au même endroit, un passage au milieu qui n'est pas retiré
    const out = line(200);
    const back = [...out, ...out.slice().reverse().map((p, i): TimelinePoint => [2000 + i * 10, 600 + i * 3, p[2], p[3], p[4], p[5]])];
    const home = { kind: 'zone' as const, lat: 45.1, lon: 5.7, radiusM: 100 };
    const m = maskTimeline(back, home)!;
    expect(m.length).toBeLessThan(back.length - 15);
    expect(m.length).toBeGreaterThan(back.length - 40);
    // Plus aucun point à moins de 100 m du point caché au début ni à la fin
    const near = (p: TimelinePoint) => Math.hypot((p[2]! - 45.1) * 111_000, (p[3]! - 5.7) * 78_500) <= 100;
    expect(near(m[0])).toBe(false);
    expect(near(m[m.length - 1])).toBe(false);
    // Zone qui ne touche ni le début ni la fin : rien n'est retiré
    expect(maskTimeline(back, { kind: 'zone', lat: 46, lon: 6, radiusM: 500 })!.length).toBe(back.length);
  });
});

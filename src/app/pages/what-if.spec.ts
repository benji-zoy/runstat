import { rangeAround } from './what-if';

describe('rangeAround', () => {
  it('garde la valeur actuelle sur un cran du curseur', () => {
    const r = rangeAround(2699, 2480, 2930, 5);
    expect((r.value - r.min) % r.step).toBe(0);
    expect(r.min).toBeLessThanOrEqual(2480);
    expect(r.max).toBeGreaterThanOrEqual(2930);
  });
});

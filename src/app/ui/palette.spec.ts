import { resolveColor } from './palette';

describe('resolveColor', () => {
  afterEach(() => document.documentElement.style.removeProperty('--t'));

  it('résout alpha() d’une variable rendue en rgb() avec virgules (@property)', () => {
    document.documentElement.style.setProperty('--t', 'rgb(198, 244, 50)');
    expect(resolveColor('alpha(var(--t),0.78)')).toBe('rgba(198, 244, 50,0.78)');
  });

  it('résout alpha() d’une variable hexadécimale', () => {
    document.documentElement.style.setProperty('--t', '#c6f432');
    expect(resolveColor('alpha(var(--t),0.6)')).toBe('rgba(198,244,50,0.6)');
  });
});

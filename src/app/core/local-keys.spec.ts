import { describe, expect, it } from 'vitest';
import { clearLocalKeys } from './local-keys';

class MemStorage implements Storage {
  private m = new Map<string, string>();
  get length() { return this.m.size; }
  clear() { this.m.clear(); }
  getItem(k: string) { return this.m.get(k) ?? null; }
  key(i: number) { return [...this.m.keys()][i] ?? null; }
  removeItem(k: string) { this.m.delete(k); }
  setItem(k: string, v: string) { this.m.set(k, v); }
}

describe('clearLocalKeys', () => {
  it('efface les clés de RunStat (tracé masqué, plan…) sauf le thème, et rien d’autre', () => {
    const s = new MemStorage();
    for (const k of ['runstat-masque-trace', 'runstat-plan-abc', 'runstat-plan-terrain', 'runstat-ai-sante', 'runstat-vu-x', 'runstat-theme', 'autre-appli']) s.setItem(k, '1');
    expect(clearLocalKeys(s)).toBe(5);
    expect(s.getItem('runstat-theme')).toBe('1');
    expect(s.getItem('autre-appli')).toBe('1');
    expect(s.length).toBe(2);
  });
});

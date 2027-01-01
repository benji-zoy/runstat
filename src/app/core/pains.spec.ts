import type { Pain } from '../../engine/journal';
import { Activity } from './models';
import { painLog } from './pains';
import { addDays, isoDay } from './stats';

const today = new Date(2026, 10, 11);
const run = (ago: number, pain?: Pain, trainingLoad = 50): Activity =>
  ({ id: `r${ago}`, date: isoDay(addDays(today, -ago)), name: 'Sortie', trainingLoad, ...(pain && { journal: { pain } }) }) as unknown as Activity;
/** Une sortie par jour depuis `since` jours ; gênes et charges données par jour */
const daily = (since: number, pains: Record<number, Pain>, load: (ago: number) => number = () => 50) =>
  Array.from({ length: since + 1 }, (_, k) => since - k).map((ago) => run(ago, pains[ago], load(ago)));
const log = (acts: Activity[], days = 100) => painLog(acts, addDays(today, -days), today);

describe('gênes notées', () => {
  it('rien sans gêne, ni hors de la période', () => {
    expect(log(daily(60, {}))).toEqual({ runs: [], zones: [], text: null });
    expect(log(daily(60, { 50: 'calf' }), 30).text).toBeNull();
    expect(log([]).text).toBeNull();
  });

  it('trop peu de cas : aucune conclusion, même si la zone est la même', () => {
    expect(log(daily(60, { 3: 'calf', 1: 'calf' })).text).toBe('Gêne notée sur 2 sorties : au mollet. Trop peu pour en conclure quoi que ce soit.');
  });

  it('compte par zone, dit celle qui revient et compare la charge d\'avant à l\'habitude', () => {
    // Semaine doublée avant la gêne d'il y a 10 jours seulement
    const l = log(daily(90, { 40: 'calf', 30: 'knee', 10: 'calf', 4: 'calf' }, (ago) => (ago > 10 && ago <= 17 ? 100 : 50)));
    expect(l.zones.map((z) => [z.pain, z.runs.length, z.back])).toEqual([['calf', 3, true], ['knee', 1, false]]);
    expect(l.runs.map((a) => a.id)).toEqual(['r4', 'r10', 'r30', 'r40']);
    expect(l.text).toBe('Gêne notée sur 4 sorties : au mollet (3), au genou (1). Elle revient au mollet : notée au moins deux fois en 10 jours. '
      + 'Charge des 7 jours d\'avant au-dessus de ton habitude (+30 % ou plus face aux 4 semaines précédentes) : 1 fois sur 4.');
  });

  it('gênes espacées et charge habituelle', () => {
    const t = log(daily(90, { 40: 'back', 25: 'back', 5: 'back' })).text!;
    expect(t).toContain('Aucune zone notée deux fois en 10 jours.');
    expect(t).toContain('(+30 % ou plus face aux 4 semaines précédentes) : jamais.');
  });

  it('deux sorties le même jour ne sont pas un retour ; sans cinq semaines d\'historique, rien sur la charge', () => {
    const t = log([...daily(20, { 15: 'shin' }), run(0, 'shin'), run(0, 'shin')]).text!;
    expect(t).toContain('sur 3 sorties');
    expect(t).toContain('Aucune zone');
    expect(t).not.toContain('Charge');
  });
});

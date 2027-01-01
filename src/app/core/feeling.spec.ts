import { feelingText, hasFeeling, rpeWord } from './feeling';

describe('ressenti', () => {
  it('en mots, sans la note libre ; le type corrigé et la paire n’en sont pas un', () => {
    expect([rpeWord(1), rpeWord(7), rpeWord(10)]).toEqual(['Très facile', 'Dur', 'Maximal']);
    expect(feelingText({ rpe: 7, legs: 'normal', pain: 'knee', note: 'x' })).toBe('dur · jambes normales · gêne au genou');
    expect(feelingText({ pain: 'achilles' })).toBe('gêne au tendon d’Achille');
    expect(feelingText({ note: 'x' })).toBeNull();
    expect(hasFeeling({ note: 'x' })).toBe(true);
    expect(hasFeeling({ type: 'long', shoe: 'a' })).toBe(false);
    expect(hasFeeling(undefined)).toBe(false);
  });
});

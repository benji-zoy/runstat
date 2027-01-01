import { parseSteps } from '../../engine/plan/plan';
import { freshnessState } from './insights';
import { freshWords, nameInWords, stepsInWords, withWork } from './plain-words';

describe('stepsInWords', () => {
  it.each([
    ["8×(2' Z2 / 1' Z1)", '8 fois 2 min facile, 1 min de marche'],
    ["5×(600 m Z5 / 4' Z1)", '5 fois 600 m vite, 4 min de récupération'],
    ["20' Z2 + 6×(1000 m @ 4:15-4:25 / 2' Z1) + 10' Z1", '6 fois 1000 m entre 4:15 et 4:25 /km, 2 min de récupération'],
    ["15' Z2 + 3×(8' @ 4:20/km / 1'30 Z1) + 15' Z2", '3 fois 8 min à 4:20 /km, 1 min 30 de récupération'],
    ["20' Z2 + 8×(120 m @ FC 171-190 / 2') + 15' Z2", '8 fois 120 m avec le cœur entre 171 et 190 bpm, 2 min de récupération'],
    ["3×(400 m Z5 / 30\" Z1 / 200 m Z6 / 3' Z1)", '3 fois (400 m vite, 30 s de récupération, 200 m très vite, 3 min de récupération)'],
    ["4×(5' Z4 / 3' Z3)", '4 fois 5 min assez vite, 3 min à allure soutenue'],
    ["1h10 Z2 + 20' @ 4:50-5:00 + 10' Z1", '20 min entre 4:50 et 5:00 /km'],
    ["3×(1000 m Z4 / 2' Z1) + 5' Z2 + 6×(100 m Z5 / 1' Z1)", '3 fois 1000 m assez vite, 2 min de récupération, puis 6 fois 100 m vite, 1 min de récupération'],
    ["45' Z2", '45 min facile'],
    ['1h40 @ FC 135-145', '1 h 40 avec le cœur entre 135 et 145 bpm'],
    ['12 km', '12 km'],
  ])('%s', (steps, words) => {
    expect(parseSteps(steps)).not.toBeNull();
    expect(stepsInWords(steps)).toBe(words);
  });
  it.each(["2×(3×(500 m Z5 / 1' Z1) / 3' Z1)", 'fartlek au feeling', "20' Z2 + côtes", ''])('forme inconnue, texte inchangé : %s', (steps) => {
    expect(stepsInWords(steps)).toBe(steps);
  });
});

it('nom de séance : seules les répétitions notées sont réécrites', () => {
  expect(nameInWords("VMA 5×(600 m Z5 / 4' Z1)")).toBe('VMA 5 fois 600 m vite, 4 min de récupération');
  for (const n of ['6 × 1000 m', '10 km du Lac', 'Côtes 8×(au feeling)', "2×(3×(500 m Z5 / 1' Z1) / 3' Z1)"]) expect(nameInWords(n)).toBe(n);
});

it('ligne d’une séance : le travail, sans répéter le nom ni dire un footing deux fois', () => {
  const steps = "20' Z2 + 5×(600 m Z5 / 4' Z1)";
  expect(withWork('58 min', { name: 'VMA', kind: 'quality', steps })).toBe('58 min, dont 5 fois 600 m vite, 4 min de récupération');
  expect(withWork('', { name: 'VMA', kind: 'quality', steps })).toBe('5 fois 600 m vite, 4 min de récupération');
  expect(withWork('58 min', { name: "5×(600 m Z5 / 4' Z1)", kind: 'quality', steps })).toBe('58 min');
  expect(withWork('45 min', { name: 'Footing', kind: 'easy', steps: "45' Z2" })).toBe('45 min');
  expect(withWork('45 min', { name: 'Fartlek', kind: 'quality', steps: 'au feeling' })).toBe('45 min');
});

it('chaque état de fraîcheur a ses mots', () => {
  for (const tsb of [30, 10, 0, -20, -40]) expect(freshWords(freshnessState(tsb))).not.toBe(freshnessState(tsb).text);
});

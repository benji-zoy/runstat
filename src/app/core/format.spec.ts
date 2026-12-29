import { clock, duration, parseDuration, parseKmList, raceDuration, roundPaceTicks } from './format';

describe('parseDuration', () => {
  it('lit les formats usuels', () => {
    expect(parseDuration('1:35:00')).toBe(5700);
    expect(parseDuration('35:20')).toBe(2120);
    expect(parseDuration('1h35')).toBe(5700);
    expect(parseDuration('10 h 30')).toBe(37800);
    expect(parseDuration("1h35'20")).toBe(5720);
    expect(parseDuration('2h')).toBe(7200);
    expect(parseDuration("95'")).toBe(5700);
    expect(parseDuration('95 min')).toBe(5700);
    expect(parseDuration('95')).toBe(5700);
    expect(parseDuration("42'30")).toBe(2550);
  });

  it('refuse le reste', () => {
    expect(parseDuration('')).toBeNull();
    expect(parseDuration('abc')).toBeNull();
    expect(parseDuration('1:75')).toBeNull();
    expect(parseDuration('1h75')).toBeNull();
  });

  it('relit ce que clock affiche', () => {
    for (const sec of [59, 2120, 5790, 37800]) expect(parseDuration(clock(sec))).toBe(sec);
  });
});

describe('parseKmList', () => {
  it('sépare les kilomètres, garde la virgule décimale', () => {
    expect(parseKmList('7, 14, 21,5')).toEqual([7, 14, 21.5]);
    expect(parseKmList('14 ; 7')).toEqual([7, 14]);
    expect(parseKmList('7,')).toEqual([7]);
    expect(parseKmList('7, x')).toBeNull();
  });
});

describe('clock et duration avec des secondes non entières', () => {
  it('jamais « 60 » secondes ni minutes', () => {
    expect(clock(5399.7)).toBe('1:30:00');
    expect(clock(59.6)).toBe('1:00');
    expect(clock(4290)).toBe('1:11:30');
    expect(duration(7170)).toBe('2 h 00');
    expect(duration(3590)).toBe('1 h 00');
    expect(duration(3725)).toBe('1 h 02');
    expect(duration(1500)).toBe('25 min');
  });
});

describe('roundPaceTicks', () => {
  it('allures rondes toutes les 30 s entre la plus lente et la plus rapide', () => {
    const paces = roundPaceTicks(1000 / 380, 1000 / 249).map((t) => Math.round(1000 / t.value));
    expect(paces).toEqual([270, 300, 330, 360]);
  });
  it('à la minute au-delà de 2 min 30 d’écart', () => {
    expect(roundPaceTicks(1000 / 600, 1000 / 240).map((t) => Math.round(1000 / t.value))).toEqual([240, 300, 360, 420, 480, 540, 600]);
  });
});

describe('raceDuration', () => {
  it('lit « 4:30 » en heures quand les minutes donneraient une allure impossible', () => {
    expect(raceDuration('4:30', 24)).toBe(16200);
    expect(raceDuration('42:30', 10)).toBe(2550);
    expect(raceDuration('1:45', 21.1)).toBe(6300);
    expect(raceDuration('1:45:00', 21.1)).toBe(6300);
    expect(raceDuration('19:30', 5)).toBe(1170);
    expect(raceDuration('n/a', 10)).toBeNull();
  });
});

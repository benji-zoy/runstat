import type { BlockCheck } from '../../engine/plan/structure';
import { yearAgo, blocksVerdict, dayRef, friendRun, momentOf, nextDay, nextWeekTitle, untilDay, weekTitle, yearInReview } from './today-view';
import type { FriendWithCard } from './friends.service';

const base = { frozen: false, sunday: false, ran: false, linked: false, race: false, left: true, planned: true };

describe('momentOf', () => {
  it('avant, après, dimanche, données en retard', () => {
    expect(momentOf(base)).toBe('before');
    expect(momentOf({ ...base, left: false })).toBe('before');
    expect(momentOf({ ...base, ran: true, linked: true, left: false })).toBe('after');
    expect(momentOf({ ...base, ran: true, planned: false, left: false })).toBe('after');
    expect(momentOf({ ...base, sunday: true, left: false })).toBe('sunday');
    expect(momentOf({ ...base, frozen: true, sunday: true, left: false })).toBe('stale');
  });
  it('blessure d’abord, puis données en retard, puis longue absence', () => {
    expect(momentOf({ ...base, paused: true, frozen: true })).toBe('paused');
    expect(momentOf({ ...base, stopped: true, frozen: true })).toBe('stale');
    expect(momentOf({ ...base, stopped: true })).toBe('stopped');
  });
  it('un footing en plus ne cache pas la séance encore à faire', () => {
    expect(momentOf({ ...base, ran: true })).toBe('before');
  });
  it('dimanche : ni bilan avant la dernière séance, ni sans plan, ni à la place d’une course', () => {
    expect(momentOf({ ...base, sunday: true })).toBe('before');
    expect(momentOf({ ...base, sunday: true, left: false, planned: false })).toBe('before');
    expect(momentOf({ ...base, sunday: true, left: false, ran: true, race: true })).toBe('after');
  });
});

describe('dates', () => {
  const tue = new Date(2027, 0, 12);
  it('jour proche ou date', () => {
    expect(dayRef(tue, true)).toBe('mardi');
    expect(dayRef(tue, false)).toBe('le 12 janvier');
    expect(untilDay(tue, true)).toBe('jusqu’à mardi');
    expect(untilDay(tue, false)).toBe('jusqu’au 12 janvier');
    expect([nextDay('2027-01-13', tue), nextDay('2027-01-14', tue), nextDay('2027-01-20', tue)]).toEqual(['demain', 'jeudi', 'le 20 janvier']);
  });
  it('récap du 26 décembre au 6 janvier', () => {
    expect([new Date(2026, 11, 25), new Date(2026, 11, 26), new Date(2027, 0, 6), new Date(2027, 0, 7)].map(yearInReview)).toEqual([null, 2026, 2026, null]);
  });
});

describe('blocksVerdict', () => {
  const block = (pace: number, status: BlockCheck['status'], m = 1000) =>
    ({ planned: { sec: null, m, pace: [275, 285], label: '' }, status, done: status === 'missing' ? null : { m, sec: (pace * m) / 1000, pace } }) as unknown as BlockCheck;
  const verdict = (...checks: BlockCheck[]) => blocksVerdict({ completion: { checks } as never });
  it('compte les blocs dans la cible et compare le dernier au premier', () => {
    expect(verdict(block(284, 'ok'), block(281, 'ok'), block(278, 'ok'))).toEqual({ title: 'Bonne allure 3 fois sur 3', pace: 281, last: 'Dernier effort à 4:38 : tu as fini plus vite que tu n’as commencé.' });
    expect(verdict(block(280, 'ok'), block(281, 'ok'), block(300, 'slow'), block(0, 'missing'))!.title).toBe('Bonne allure 2 fois sur 4');
    expect(verdict(block(280, 'ok'), block(300, 'slow'))!.last).toContain('ralenti');
  });
  it('blocs de longueurs différentes : pas de comparaison', () => {
    expect(verdict(block(280, 'ok'), block(270, 'ok', 400))!.last).toBeNull();
  });
  it('sans blocs jugés : rien', () => {
    expect(blocksVerdict(null)).toBeNull();
    expect(verdict(block(280, 'ok'))).toBeNull();
  });
});

describe('textes de la semaine', () => {
  it('bilan et semaine prochaine', () => {
    expect(weekTitle(5, 5)).toBe('Bonne semaine, plan suivi à 100 %');
    expect(weekTitle(2, 4)).toBe('Plan suivi à 50 %');
    expect(nextWeekTitle({ km: 38, sessions: 4 }, 54)).toBe('Semaine allégée : 38 km, 4 séances');
    expect(nextWeekTitle({ km: 60, sessions: 1 }, 50)).toBe('Semaine plus chargée : 60 km, 1 séance');
    expect(nextWeekTitle({ km: 52, sessions: 4 }, 50)).toBe('Même volume : 52 km, 4 séances');
  });
});

describe('friendRun', () => {
  const friend = (name: string, ...days: [string, number][]) =>
    ({ id: name.toLowerCase(), name, card: { volume: { days: days.map(([d, k]) => ({ d, km: k, min: 0, dplus: 0, runs: 1 })) } } }) as unknown as FriendWithCard;
  const today = new Date(2027, 0, 12);
  it('la plus récente, deux jours au plus', () => {
    expect(friendRun([friend('Léo', ['2027-01-11', 12.2], ['2027-01-04', 8]), friend('Zoé', ['2027-01-10', 20])], today)).toMatchObject({ id: 'léo', date: '2027-01-11' });
    expect(friendRun([friend('Léo', ['2027-01-11', 12.2])], today)!.text).toMatch(/^a couru 12.km hier$/);
    expect(friendRun([friend('Léo', ['2027-01-09', 12])], today)).toBeNull();
    expect(friendRun([{ id: 'x', name: 'X', card: null } as FriendWithCard], today)).toBeNull();
    expect(friendRun(null, today)).toBeNull();
  });
});

describe('il y a un an', () => {
  const runs = [{ date: '2025-06-10', distanceKm: 8 }, { date: '2025-06-17', distanceKm: 12 }, { date: '2025-06-13', distanceKm: 5 }];
  it('prend la sortie la plus proche du même jour, à 3 jours près, sinon rien', () => {
    expect(yearAgo(runs, new Date(2026, 5, 15))?.distanceKm).toBe(12);
    expect(yearAgo(runs, new Date(2026, 5, 12))?.distanceKm).toBe(5);
    expect(yearAgo(runs, new Date(2026, 8, 1))).toBeNull();
  });
});

import type { HourForecast, WeekForecast } from '../../engine/week-forecast';
import type { PlannedSession } from './models';
import { sessionWeather } from './session-weather';

const now = new Date(2026, 2, 9, 12);
const session = (extra: Partial<PlannedSession> = {}): PlannedSession => ({ date: '2026-03-10', name: 'Footing', distanceKm: 8, durationSec: 2700, load: 45, kind: 'easy', ...extra });
/** Une journée calme à 8 °C, sauf les heures données */
const forecast = (over: Record<number, [number, number, number]> = {}, date = '2026-03-10', fetchedAt = now.toISOString()): WeekForecast => ({
  fetchedAt,
  hours: Array.from({ length: 24 }, (_, h): HourForecast => [`${date}T${String(h).padStart(2, '0')}`, ...(over[h] ?? ([8, 10, 0] as [number, number, number]))]),
});

describe('météo d’une séance prévue', () => {
  it('dit le temps à l’heure habituelle, sans autre créneau quand tout va bien', () => {
    expect(sessionWeather(session(), forecast(), 18, now)).toEqual({ icon: 'sun', text: '18 h : 8 °C, sec', warn: false });
    expect(sessionWeather(session(), forecast({ 18: [8, 10, 0.4] }), 18, now)).toEqual({ icon: 'cloud', text: '18 h : 8 °C, pluie', warn: false });
  });

  it('propose le meilleur créneau le plus proche seulement s’il change vraiment quelque chose', () => {
    expect(sessionWeather(session(), forecast({ 17: [7, 24, 0], 18: [7, 26, 0] }), 18, now)).toEqual({ icon: 'wind', text: '18 h : 7 °C, vent 26 km/h', better: 'Mieux à 19 h', warn: true });
    // Du vent toute la journée : rien à gagner
    const windy = forecast(Object.fromEntries(Array.from({ length: 24 }, (_, h) => [h, [7, h === 18 ? 26 : 24, 0]])));
    expect(sessionWeather(session(), windy, 18, now)).toMatchObject({ warn: true });
    expect(sessionWeather(session(), windy, 18, now)!.better).toBeUndefined();
  });

  it('compte toutes les heures de la séance', () => {
    expect(sessionWeather(session({ durationSec: 6000 }), forecast({ 10: [8, 30, 0] }), 9, now)).toMatchObject({ text: '9 h : 8 °C, vent 30 km/h', warn: true });
  });

  it('aujourd’hui, jamais une heure passée', () => {
    const today = forecast({ 14: [7, 30, 0], 15: [7, 30, 0] }, '2026-03-09');
    expect(sessionWeather(session({ date: '2026-03-09' }), today, 9, now)!.text).toMatch(/^12 h/);
    expect(sessionWeather(session({ date: '2026-03-09' }), today, 14, now)!.better).toBe('Mieux à 13 h');
  });

  it('se tait sans prévision, périmée, hors de la fenêtre, sans heure habituelle, pour le renfo et une course', () => {
    expect(sessionWeather(session(), undefined, 18, now)).toBeNull();
    expect(sessionWeather(session(), forecast({}, '2026-03-10', new Date(now.getTime() - 25 * 3_600_000).toISOString()), 18, now)).toBeNull();
    expect(sessionWeather(session({ date: '2026-03-20' }), forecast(), 18, now)).toBeNull();
    expect(sessionWeather(session(), forecast(), null, now)).toBeNull();
    expect(sessionWeather(session({ kind: 'strength' }), forecast(), 18, now)).toBeNull();
    expect(sessionWeather(session({ kind: 'race' }), forecast(), 18, now)).toBeNull();
  });
});

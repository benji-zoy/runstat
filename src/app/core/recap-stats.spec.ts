import { Activity } from './models';
import { rhythm } from './recap-stats';

const at = (date: string, h: number | null, km = 10): Activity =>
  ({ id: date + h, date, name: 'Sortie', kind: 'road', distanceKm: km, durationSec: 3600, lat: null, lon: null,
    start: h === null ? null : new Date(`${date}T${String(h).padStart(2, '0')}:00:00`).getTime() / 1000 }) as unknown as Activity;

describe('rhythm', () => {
  it('vide : rien', () => {
    expect(rhythm([])).toEqual({ favDay: null, slot: null, dayStreak: 0, bestWeek: null, bestDay: null });
  });

  it('jour, créneau, série, semaine et jour les plus chargés', () => {
    const acts = [
      at('2026-03-02', 6, 8), // lundi
      at('2026-03-03', 6, 12), // mardi
      at('2026-03-04', 18, 30), // mercredi
      at('2026-03-09', 6, 10), // lundi suivant
      at('2026-03-11', null, 5),
    ];
    const r = rhythm(acts);
    expect(r.favDay).toEqual({ name: 'Lundi', count: 2 });
    expect(r.slot).toEqual({ label: 'tôt le matin', count: 3 });
    expect(r.dayStreak).toBe(3);
    expect(r.bestWeek).toEqual({ start: '2026-03-02', km: 50 });
    expect(r.bestDay).toEqual({ date: '2026-03-04', km: 30 });
  });

  it('sans heure de départ : pas de créneau', () => {
    expect(rhythm([at('2026-03-02', null)]).slot).toBeNull();
  });
});

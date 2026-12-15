import { matchPlan } from '../../engine/plan/match';
import { sessionKey } from '../../engine/plan/links';
import { Activity, PlannedSession } from './models';
import { planWeek, planWeekStarts, sessionAt, sessionLink, stepBlocks, withLink, withoutLinks } from './plan-view';

const at = '2026-12-14T08:00:00Z';

describe('stepBlocks', () => {
  it('déplie les répétitions, estime les durées et l’intensité', () => {
    const b = stepBlocks("15' Z1 + 6×(1000 m @ 4:10-4:15 / 2' Z1) + 10' Z1", 330, 190)!;
    expect(b.length).toBe(1 + 12 + 1);
    expect(b[0]).toEqual({ sec: 900, level: 1, rest: false, label: '15 min Z1' });
    expect(b[1].level).toBe(4);
    expect(Math.round(b[1].sec)).toBe(253);
    expect(b[1].label).toBe('1 km @ 4:10-4:15');
    expect(b[2].rest).toBe(true);
    expect(b.at(-1)!.sec).toBe(600);
  });

  it('FC visée et étapes illisibles', () => {
    expect(stepBlocks('1h40 @ FC 135-145', 330, 190)![0].level).toBe(2);
    expect(stepBlocks('n’importe quoi', 330, 190)).toBeNull();
    expect(stepBlocks(undefined, 330, 190)).toBeNull();
  });
});

describe('liens saisis à la main', () => {
  it('un nouveau lien remplace ceux de la même séance ou des mêmes sorties', () => {
    let f = withLink(null, { session: 'a', activities: ['1'], at });
    f = withLink(f, { session: 'b', activities: ['2'], at });
    f = withLink(f, { session: 'c', activities: ['1'], at });
    expect(f.links.map((l) => l.session)).toEqual(['b', 'c']);
    f = withLink(f, { activity: '2', unplanned: true, at });
    expect(f.links).toEqual([{ session: 'c', activities: ['1'], at }, { activity: '2', unplanned: true, at }]);
    expect(withoutLinks(f, { session: 'c' }).links.length).toBe(1);
    expect(withoutLinks(f, { activity: '2' }).links.length).toBe(1);
  });
});

describe('semaine du plan', () => {
  const planned = (date: string, name: string, kind: PlannedSession['kind'], min: number, km: number): PlannedSession =>
    ({ date, name, kind, durationSec: min * 60, distanceKm: km, load: null, imported: true });
  const act = (id: string, date: string, min: number, km: number): Activity =>
    ({ id, date, durationSec: min * 60, distanceKm: km, name: id, sportType: 100, kind: 'road', start: null, avgHr: null, calories: null, lat: null, lon: null }) as Activity;

  it('anneaux, sorties non prévues, adresse des séances', () => {
    const cal = [planned('2026-12-08', 'Seuil', 'quality', 60, 12), planned('2026-12-09', 'Footing', 'easy', 45, 8), planned('2026-12-09', 'Renfo', 'strength', 30, 0)];
    const acts = [act('q', '2026-12-08', 58, 11.5), act('x', '2026-12-10', 30, 5)];
    const m = matchPlan(
      cal.map((p) => ({ date: p.date, name: p.name, kind: p.kind, durationSec: p.durationSec, distanceKm: p.distanceKm })),
      [{ id: 'q', date: '2026-12-08', durationSec: 3480, distanceKm: 11.5, type: 'interval' }, { id: 'x', date: '2026-12-10', durationSec: 1800, distanceKm: 5, type: 'interval' }],
      [],
      '2026-12-14',
    );
    expect(planWeekStarts(m)).toEqual(['2026-12-07']);
    const w = planWeek(m, '2026-12-07', new Map(cal.map((p) => [sessionKey(p.date, p.name), p])), acts, 330);
    expect(w.rings.sessions).toEqual({ value: 1, max: 2 });
    expect(w.rings.km).toEqual({ value: 17, max: 20 });
    expect(w.rings.quality).toEqual({ value: 58, max: 60 });
    expect(w.unplanned.map((a) => a.id)).toEqual(['x']);
    expect(sessionLink(m, sessionKey('2026-12-09', 'Renfo'))).toEqual(['/seance', '2026-12-09', '1']);
    expect(sessionAt(m, '2026-12-09', 0)?.name).toBe('Footing');
  });
});

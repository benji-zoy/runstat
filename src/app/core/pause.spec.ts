import type { Pause } from '../../engine/journal';
import type { Activity, PlannedSession } from './models';
import { activePause, comeback, declare, resume, softened, unexplainedStop } from './pause';
import { parseDay } from './stats';

const today = parseDay('2026-11-20');
const runs = (...dates: string[]) => dates.map((date) => ({ id: date, date })) as unknown as Activity[];

describe('pause et reprise', () => {
  it('blessure : depuis le lendemain de la dernière sortie, finie la veille de la reprise', () => {
    const p = declare([], runs('2026-11-10'), today, 'injury', 'calf');
    expect(p).toEqual([{ kind: 'injury', since: '2026-11-11', zone: 'calf' }]);
    expect(activePause(p)).toBe(p[0]);
    expect(resume(p, today)).toEqual([{ kind: 'injury', since: '2026-11-11', until: '2026-11-19', zone: 'calf' }]);
    // Déclarée le jour même d'une sortie puis annulée : aucune trace
    expect(resume(declare([], runs('2026-11-20'), today, 'injury'), today)).toEqual([]);
  });

  it('question dès 14 jours sans courir, une seule fois', () => {
    expect(unexplainedStop(runs('2026-11-07'), [], today)).toBeNull();
    expect(unexplainedStop(runs('2026-11-06'), [], today)).toBe(14);
    expect(unexplainedStop([], [], today)).toBeNull();
    const coupure = declare([], runs('2026-11-06'), today, 'break');
    expect(unexplainedStop(runs('2026-11-06'), coupure, today)).toBeNull();
    expect(unexplainedStop(runs('2026-11-06'), coupure, parseDay('2026-12-03'))).toBe(27);
  });

  it('reprise douce : la moitié de l’arrêt, deux semaines au plus', () => {
    expect(comeback(runs('2026-10-07'), [], today)).toEqual({ days: 44 });
    expect(comeback(runs('2026-10-01', '2026-11-08'), [], today)).toEqual({ days: 38 });
    expect(comeback(runs('2026-10-01', '2026-11-05', '2026-11-12'), [], today)).toBeNull();
    const short: Pause = { kind: 'injury', since: '2026-11-15', until: '2026-11-19' };
    expect(comeback(runs('2026-11-14'), [short], today)).toEqual({ days: 5 });
    expect(comeback(runs('2026-11-14', '2026-11-21'), [short], parseDay('2026-11-24'))).toBeNull();
  });

  it('remplace une séance dure ou trop longue, pas un footing court ni une course', () => {
    const p = (kind: PlannedSession['kind'], min: number) => softened({ date: '2026-11-20', name: 'X', kind, durationSec: min * 60, distanceKm: null, load: 50, steps: '3×(10\' Z4)' });
    expect(p('quality', 60)).toMatchObject({ kind: 'easy', durationSec: 1800 });
    expect(p('quality', 60)!.steps).toBeUndefined();
    expect(p('easy', 50)).not.toBeNull();
    expect(p('easy', 30)).toBeNull();
    expect(p('race', 60)).toBeNull();
  });
});

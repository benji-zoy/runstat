import { encodePolyline } from '../../engine/fit/analyse';
import { trackLaps } from './track-laps';

const LAT = 43.6;
const toLatLon = ([x, y]: [number, number]): [number, number] => [LAT + y / 110_540, 1.4 + x / (111_320 * Math.cos((LAT * Math.PI) / 180))];

/** Points tous les 40 m le long d'un parcours fonction de la distance parcourue */
function sample(total: number, at: (d: number) => [number, number]): string {
  const pts: [number, number][] = [];
  for (let d = 0; d <= total; d += 40) pts.push(toLatLon(at(d)));
  return encodePolyline(pts);
}

/** Ovale de piste de longueur `len` (lignes droites + virages) */
function oval(len: number) {
  const straight = len * 0.25;
  const r = (len - 2 * straight) / (2 * Math.PI);
  return (d: number): [number, number] => {
    let s = d % len;
    if (s < straight) return [s, 0];
    s -= straight;
    if (s < Math.PI * r) return [straight + r * Math.sin(s / r), r - r * Math.cos(s / r)];
    s -= Math.PI * r;
    if (s < straight) return [straight - s, 2 * r];
    s -= straight;
    return [-r * Math.sin(s / r), r + r * Math.cos(s / r)];
  };
}

describe('tours de piste', () => {
  it('reconnaît une piste de 330 m comme une de 400 m', () => {
    expect(trackLaps(sample(330 * 8, oval(330)))).toMatchObject({ laps: expect.any(Number) });
    const r330 = trackLaps(sample(330 * 8, oval(330)))!;
    expect(r330.laps).toBeGreaterThanOrEqual(6);
    expect(Math.abs(r330.lapM - 330)).toBeLessThan(25);
    const r400 = trackLaps(sample(400 * 6, oval(400)))!;
    expect(Math.abs(r400.lapM - 400)).toBeLessThan(25);
  });

  it('ignore une ligne droite et des répétitions en côte (aller-retour)', () => {
    expect(trackLaps(sample(5000, (d) => [d, 0]))).toBeNull();
    // Monter puis redescendre 240 m, dix fois : boucles « fermées » de 480 m sans surface
    expect(trackLaps(sample(4800, (d) => { const s = d % 480; return [s < 240 ? s : 480 - s, 0]; }))).toBeNull();
  });

  it('ignore une boucle trop grande pour une piste', () => {
    expect(trackLaps(sample(1000 * 5, oval(1000)))).toBeNull();
  });

  it('il faut au moins trois tours', () => {
    expect(trackLaps(sample(330 * 2, oval(330)))).toBeNull();
  });
});

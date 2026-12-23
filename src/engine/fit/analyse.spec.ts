// Analyse FIT et tracés dans l'environnement de test du navigateur (bundle esbuild : fit-file-parser avec le
// polyfill `buffer`, gunzip par DecompressionStream). Les résultats doivent être ceux du pipeline Node.
import { expected, fractionneFit, gpxExport, sortieFit, tcxExport } from '../testing/fixtures.ts';
import { analyse, bestDistance, bestTime, detectBlocks, encodePolyline, firstPoint, MAX_BLOCKS, minetti, twoMeans, watchLaps } from './analyse.ts';
import { gunzip, isFitFile, parseFit } from './parse-fit.ts';
import { parseGpx, parseStreams, parseTcx, parseTrack } from './track.ts';

const athlete = { hrMax: 190, hrRest: 50, lt1Hr: 150, lt2Hr: 170 };

describe('analyse FIT', () => {
  it('lit le FIT fictif et produit le même résumé que build-fit.mjs', async () => {
    expect(isFitFile(sortieFit)).toBe(true);
    const data = await parseFit(sortieFit);
    expect(data.records?.length).toBe(2701);
    expect(data.records?.[10].timer_time).toBe(10);
    expect(data.laps?.length).toBe(3);
    const { timeline, ...summary } = analyse(data, athlete)!;
    expect(summary).toEqual(expected.sortie);
    // Chronologie tous les 10 m jusqu'à l'arrivée, avec position, altitude et FC
    expect(timeline!.length).toBe(841);
    expect(timeline![1][0]).toBe(10);
    expect(timeline!.at(-1)![0]).toBe(8400);
    expect(timeline!.at(-1)![1]).toBe(2700);
    expect(timeline!.every((p) => p[2] != null && p[3] != null && p[4] != null)).toBe(true);
  });

  it('résumé cohérent : distance, côte, découplage, tours, caps', () => {
    const r = expected.sortie;
    expect(r.distance).toBe(8400);
    expect(r.duration).toBe(2700);
    // Côte de 60 m : allure ajustée plus rapide que l'allure réelle dans la montée
    expect(r.climb!['1200']).toBeGreaterThan(50);
    expect(r.gapDistance).toBeGreaterThan(r.distance);
    expect(r.lapCount).toBe(3);
    expect(r.splits.length).toBe(8);
    expect(r.km.reduce((s, k) => s + k[0], 0)).toBeCloseTo(8400, -1);
    expect(r.headings!.reduce((s, h) => s + h[1], 0)).toBeGreaterThan(8000);
  });

  it('refuse un fichier qui n’est pas un FIT', async () => {
    expect(isFitFile(new TextEncoder().encode('pas un fichier FIT, vraiment pas'))).toBe(false);
    await expect(parseFit(new Uint8Array(20))).rejects.toBeTruthy();
  });
});

describe('blocs de travail', () => {
  it('séance de 6 × 400 m découpée par la montre : un bloc par répétition', async () => {
    const data = await parseFit(fractionneFit);
    expect(data.laps?.length).toBe(14);
    const r = analyse(data, athlete)!;
    expect(r.v).toBe(12);
    expect(r.lapCv).toBeGreaterThan(0.12);
    expect(r.blocks.length).toBe(6);
    for (const [start, d, t, v, hr] of r.blocks) {
      expect(d).toBeCloseTo(400, -1);
      expect(t).toBe(89);
      expect(v).toBeCloseTo(4.5, 1);
      expect(hr).toBe(172);
      expect(start).toBeGreaterThan(2600);
    }
    // Début des blocs croissant, une répétition toutes les ~625 m
    const starts = r.blocks.map((b) => b[0]!);
    expect(starts[1] - starts[0]).toBeCloseTo(625, -1);
  });

  it('lignes droites découpées par la montre (100 m en 22 s) : un bloc chacune ; dernier tour court ignoré', () => {
    // 1 Hz : 30 min à 3 m/s, puis 6 × (22 s à 4,5 m/s / 60 s à 2,5 m/s), puis 5 min à 3 m/s
    const speeds: number[] = [...Array(1800).fill(3)];
    for (let r = 0; r < 6; r++) speeds.push(...Array(22).fill(4.5), ...Array(60).fill(2.5));
    speeds.push(...Array(300).fill(3));
    const time = speeds.map((_, k) => k);
    const dist: number[] = [];
    speeds.reduce((d, v, k) => ((dist[k] = d), d + v), 0);
    const hr = speeds.map(() => 150);
    const laps = [{ distance: 5400, timer: 1800 }, ...Array.from({ length: 6 }, () => [{ distance: 99, timer: 22 }, { distance: 150, timer: 60 }]).flat(), { distance: 900, timer: 300 }];
    const blocks = detectBlocks(time, dist, dist, hr, laps);
    expect(blocks.length).toBe(6);
    for (const b of blocks) expect(b[1]).toBe(99);
    // Tous les tours gardés quand les blocs en viennent, pas quand ils viennent de la vitesse
    expect(watchLaps(laps, blocks)?.slice(0, 3)).toEqual([[0, 1800, 5400], [1800, 22, 99], [1822, 60, 150]]);
    expect(watchLaps(laps, [[0, 300, 70, 4, 150, 12]])).toBeNull();
    expect(watchLaps(laps, [])).toBeNull();
    // Sortie régulière découpée au km, plus un reste de 80 m plus rapide : aucun bloc
    const even = Array.from({ length: 1700 }, (_, k) => k);
    const evenDist = even.map((k) => k * 3);
    const kmLaps = [...Array(5).fill({ distance: 1000, timer: 333 }), { distance: 80, timer: 15 }];
    expect(detectBlocks(even, evenDist, evenDist, even.map(() => 150), kmLaps)).toEqual([]);
  });

  it('même séance sans tours (tracé) : retrouvée par la vitesse ajustée à la pente', async () => {
    const data = await parseFit(fractionneFit);
    const r = analyse({ ...data, laps: [] }, athlete)!;
    expect(r.lapCount).toBe(0);
    expect(r.blocks.length).toBe(6);
    for (const [, d, t, v, hr] of r.blocks) {
      expect(Math.abs(d! - 400)).toBeLessThan(20);
      expect(Math.abs(t! - 89)).toBeLessThan(5);
      expect(v).toBeCloseTo(4.5, 1);
      expect(hr).toBe(172);
    }
  });

  it('pic de FC d’un bloc court (jusqu’à 20 s après), FC sans la première minute d’un bloc long', () => {
    // 1 Hz : 10 min faciles, 4 × (30 s vite / 120 s lent), 4 × (180 s vite / 120 s lent) ; la FC monte avec 10 s de retard
    const speeds: number[] = [...Array(600).fill(2.5)], hr: (number | null)[] = [...Array(600).fill(140)];
    const laps = [{ distance: 1500, timer: 600 }];
    for (const s of [30, 30, 30, 30, 180, 180, 180, 180]) {
      speeds.push(...Array(s).fill(4.5), ...Array(120).fill(1.5));
      hr.push(...Array(10).fill(140), ...Array.from({ length: s }, (_, k) => Math.min(180, 141 + k)), ...Array(110).fill(140));
      laps.push({ distance: 4.5 * s, timer: s }, { distance: 180, timer: 120 });
    }
    hr[620] = 230; // point aberrant du capteur
    const time = speeds.map((_, k) => k), dist: number[] = [];
    speeds.reduce((d, v, k) => ((dist[k] = d), d + v), 0);
    const blocks = detectBlocks(time, dist, dist, hr, laps);
    expect(blocks.length).toBe(8);
    expect(blocks[1][4]).toBeLessThan(150);
    expect(blocks[1].slice(8)).toEqual([168, null]);
    expect(blocks[0][8]).toBeLessThan(175);
    expect(blocks[7][4]).toBeLessThan(175);
    expect(blocks[7].slice(8)).toEqual([180, 180]);
  });

  it('D+ et D− de chaque bloc : répétitions en côte, retours en descente', () => {
    // 1 Hz : 10 min à 2 m/s sur le plat, puis 6 × (60 s en montée à 6 % à 3 m/s / 120 s de retour à 1,5 m/s), altitude lissée par detectBlocks
    const speeds: number[] = [...Array(600).fill(2)];
    const grades: number[] = [...Array(600).fill(0)];
    for (let r = 0; r < 6; r++) speeds.push(...Array(60).fill(3), ...Array(120).fill(1.5)), grades.push(...Array(60).fill(0.06), ...Array(120).fill(-0.06));
    const time = speeds.map((_, k) => k);
    const dist: number[] = [], up: number[] = [], down: number[] = [];
    let d = 0, u = 0, w = 0;
    speeds.forEach((v, k) => { dist[k] = d; up[k] = u; down[k] = w; d += v; if (grades[k] > 0) u += v * grades[k]; else w -= v * grades[k]; });
    // Vitesse ajustée à la pente : les montées ressortent nettement des retours
    const gap = dist.map((x, k) => x + up[k] * 6);
    const laps = [{ distance: 1200, timer: 600 }, ...Array.from({ length: 6 }, () => [{ distance: 180, timer: 60 }, { distance: 180, timer: 120 }]).flat()];
    const blocks = detectBlocks(time, dist, gap, speeds.map(() => 160), laps, { up, down });
    expect(blocks.length).toBe(6);
    for (const b of blocks) {
      expect(b[6]).toBeCloseTo(10.8, -1);
      expect(b[7]).toBe(0);
    }
    // Sans altitude : null
    expect(detectBlocks(time, dist, gap, speeds.map(() => 160), laps)[0].slice(6, 8)).toEqual([null, null]);
  });

  it('sortie régulière : aucun bloc, avec ou sans tours', async () => {
    const data = await parseFit(sortieFit);
    expect(analyse(data, athlete)!.blocks).toEqual([]);
    expect(analyse({ ...data, laps: [] }, athlete)!.blocks).toEqual([]);
  });

  // Sortie synthétique, une mesure par seconde, plat : vitesse donnée seconde par seconde
  const run = (speedAt: (s: number) => number, duration: number, laps: { distance: number; timer: number }[] = []) => {
    const time = Array.from({ length: duration + 1 }, (_, i) => i);
    const dist = [0];
    for (let s = 1; s <= duration; s++) dist.push(dist[s - 1] + speedAt(s));
    return detectBlocks(time, dist, dist, time.map(() => 150), laps);
  };
  // Bruit déterministe de ±4 %
  const noise = (s: number) => 1 + 0.04 * Math.sin(s * 1.3) * Math.cos(s / 7);

  it('régulière et bruitée : aucun bloc', () => {
    expect(run((s) => 3 * noise(s), 3600)).toEqual([]);
  });

  it('trous de moins de 15 s recollés, poussées trop courtes ignorées', () => {
    // 3 min vite coupées par 8 s plus lentes, puis une poussée de 30 s (< 45 s et < 150 m)
    const fast = (s: number) => (s >= 600 && s < 780 && !(s >= 690 && s < 698)) || (s >= 1500 && s < 1530);
    const blocks = run((s) => (fast(s) ? 4.5 : 3) * noise(s), 2400);
    expect(blocks.length).toBe(1);
    expect(blocks[0][2]).toBeGreaterThan(170);
    expect(blocks[0][2]).toBeLessThan(190);
  });

  it('au plus 40 blocs', () => {
    // 60 × (1 min vite / 1 min lent)
    expect(run((s) => (Math.floor(s / 60) % 2 ? 4.5 : 2.8), 7200).length).toBe(MAX_BLOCKS);
  });

  it('tours d’une séance à récupération arrêtée : les répétitions ne sont pas la médiane', () => {
    // Échauffement et retour au calme à 3 m/s, 5 × 1 500 m à 4 m/s ; récupérations sur place (tours de moins de 200 m)
    const laps = [{ distance: 2700, timer: 900 }];
    for (let r = 0; r < 5; r++) laps.push({ distance: 1500, timer: 375 }, { distance: 20, timer: 90 });
    laps.push({ distance: 1800, timer: 600 });
    const total = laps.reduce((s, l) => s + l.timer, 0);
    // Vitesse seconde par seconde reconstruite depuis les tours
    const speedAt = (s: number) => {
      let t = 0;
      for (const l of laps) if (s <= (t += l.timer)) return l.distance / l.timer;
      return 3;
    };
    const blocks = run(speedAt, total, laps);
    expect(blocks.length).toBe(5);
    expect(blocks.every((b) => b[1] === 1500 && b[2] === 375 && b[3] === 4)).toBe(true);
  });

  it('k-means à deux centres', () => {
    const [lo, hi] = twoMeans([[1, 1], [1.2, 1], [0.8, 1], [5, 1], [5.2, 1]]);
    expect(lo).toBeCloseTo(1);
    expect(hi).toBeCloseTo(5.1);
  });
});

describe('fonctions de base', () => {
  const time = Array.from({ length: 601 }, (_, i) => i);
  const dist = time.map((t) => t * 3 + (t > 300 ? (t - 300) : 0));

  it('meilleur temps et meilleure distance sur fenêtre glissante', () => {
    expect(bestTime(dist, time, 400)).toBe(100);
    expect(bestTime(dist, time, 1e6)).toBeNull();
    expect(bestDistance(dist, time, 60)).toBe(240);
  });

  it('Minetti : coût minimal en légère descente, symétrie rompue', () => {
    expect(minetti(0)).toBeCloseTo(3.6);
    expect(minetti(-0.1)).toBeLessThan(minetti(0));
    expect(minetti(0.1)).toBeGreaterThan(minetti(0));
    expect(minetti(1)).toBe(minetti(0.45));
  });

  it('polyline : aller-retour du premier point', () => {
    const poly = encodePolyline([[45.01234, 5.00012], [45.02, 5.01]]);
    expect(firstPoint(poly)).toEqual([45.01234, 5.00012]);
    expect(firstPoint('')).toBeNull();
  });
});

describe('tracés sans FIT', () => {
  it('GPX compressé de l’archive Strava', async () => {
    const data = parseGpx(new TextDecoder().decode(await gunzip(gpxExport)));
    expect(data.records!.length).toBeGreaterThan(100);
    const r = analyse(data, athlete)!;
    expect(r.distance).toBeGreaterThan(1500);
    expect(r.route).toBeTruthy();
  });

  it('TCX avec tours', () => {
    const data = parseTcx(tcxExport);
    expect(data.laps!.length).toBeGreaterThan(0);
    expect(analyse(data, athlete)!.distance).toBeGreaterThan(900);
  });

  it('streams de l’API : pause sans avancer le chrono', () => {
    const n = 60;
    const data = parseStreams({
      start: 1_700_000_000,
      time: { data: Array.from({ length: n }, (_, i) => (i < 30 ? i : i + 120)) },
      distance: { data: Array.from({ length: n }, (_, i) => i * 3) },
      moving: { data: Array.from({ length: n }, () => true) },
    });
    expect(data.records!.at(-1)!.timer_time).toBe(n - 2);
    expect(() => parseTrack('kml', '')).toThrow(/inconnu/);
  });

  it('tours de l’API : une répétition par bloc, sur le chrono (récupérations arrêtées exclues)', () => {
    // 10 min à 3 m/s, 5 × (60 s à 5 m/s, 30 s arrêté, 60 s à 2,5 m/s), 5 min à 3 m/s ; un point par seconde
    const time = [0], distance = [0], moving = [true], starts = [0];
    const go = (sec: number, v: number, lap = true) => {
      if (lap && time.length > 1) starts.push(time.length - 1);
      for (let k = 0; k < sec; k++) time.push(time.at(-1)! + 1), distance.push(distance.at(-1)! + v), moving.push(v > 0);
    };
    go(600, 3);
    for (let r = 0; r < 5; r++) go(60, 5), go(30, 0), go(60, 2.5, false);
    go(300, 3);
    const laps = starts.map((s, k) => ({ start_index: s, end_index: starts[k + 1] ?? time.length - 1 }));
    const streams = { start: 1_700_000_000, time: { data: time }, distance: { data: distance }, moving: { data: moving } };
    const data = parseStreams({ ...streams, laps });
    expect(data.laps!.slice(0, 3)).toEqual([
      { total_distance: 1800, total_timer_time: 600 },
      { total_distance: 300, total_timer_time: 60 },
      { total_distance: 150, total_timer_time: 60 },
    ]);
    const fit = analyse(data, athlete)!;
    expect(fit.blocks.map((b) => [b[1], b[2]])).toEqual(Array(5).fill([300, 60]));
    expect(fit.watchLaps).toHaveLength(12);
    // Indices hors des streams : aucun tour plutôt que des tours faux
    expect(parseStreams({ ...streams, laps: [{ start_index: 0, end_index: 10 }, { start_index: 99_999, end_index: 100_000 }] }).laps).toEqual([]);
    expect(parseStreams(streams).laps).toEqual([]);
  });
});

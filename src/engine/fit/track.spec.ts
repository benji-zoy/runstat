import { describe, expect, it } from 'vitest';
import { parseGpx, parseTcx, xmlBlocks } from './track.ts';

const gpx = (pts: string) => `<?xml version="1.0"?><gpx><trk><trkseg>${pts}</trkseg></trk></gpx>`;
const pt = (i: number) =>
  `<trkpt lat="45.${1000 + i}" lon="4.8"><ele> 200 </ele><time>2026-05-01T08:00:${String(i).padStart(2, '0')}Z</time>` +
  `<extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>150</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions></trkpt>`;

describe('tracés GPX / TCX', () => {
  it('lit les points, les préfixes d’espace de noms et retire les espaces', () => {
    const d = parseGpx(gpx(pt(0) + pt(10)));
    expect(d.records!.length).toBe(2);
    expect(d.records![0].altitude).toBe(200);
    expect(d.records![1].heart_rate).toBe(150);
    expect(d.records![1].distance).toBeGreaterThan(0);
  });

  it('lit un TCX (tours et fréquence cardiaque)', () => {
    const tcx =
      '<TrainingCenterDatabase><Activities><Activity><Lap StartTime="x"><TotalTimeSeconds>10</TotalTimeSeconds><DistanceMeters>30</DistanceMeters><Track>' +
      [0, 10]
        .map((s) => `<Trackpoint><Time>2026-05-01T08:00:${String(s).padStart(2, '0')}Z</Time><DistanceMeters>${s * 3}</DistanceMeters><HeartRateBpm><Value>140</Value></HeartRateBpm></Trackpoint>`)
        .join('') +
      '</Track></Lap></Activity></Activities></TrainingCenterDatabase>';
    const d = parseTcx(tcx);
    expect(d.laps).toEqual([{ total_distance: 30, total_timer_time: 10 }]);
    expect(d.records!.map((r) => r.heart_rate)).toEqual([140, 140]);
  });

  it('une balise jamais fermée ne fige pas la lecture (ReDoS)', () => {
    const t0 = performance.now();
    parseGpx(gpx(pt(0) + '<trkpt lat="1" lon="1"><hr' + ' '.repeat(200_000) + '>' + ' '.repeat(200_000)));
    parseGpx(gpx('<trkpt lat="1" lon="1">'.repeat(20_000)));
    parseGpx(gpx(`<trkpt lat="1" lon="1"><time>${' '.repeat(100_000)}x</trkpt>`));
    parseTcx('<Lap>' + '<Trackpoint><Time>'.repeat(20_000) + ' '.repeat(100_000));
    expect(performance.now() - t0).toBeLessThan(1000);
  });

  it('xmlBlocks : dans l’ordre, s’arrête à une balise non fermée', () => {
    expect([...xmlBlocks('<a>1</a><x:a k="v">2</x:a><a>3', 'a')].map((b) => [b.attrs, b.body])).toEqual([['', '1'], [' k="v"', '2']]);
  });
});

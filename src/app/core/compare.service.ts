import { Injectable, inject, signal } from '@angular/core';
import { analyse } from '../../engine/fit/analyse';
import { gunzip, isFitFile } from '../../engine/fit/fit-magic';
import type { TimelinePoint } from '../../engine/fit/timeline';
import { gzip } from '../../engine/archive/zip';
import { snapshotTimelinePath } from '../../engine/sources';
import { DataService } from './data.service';
import { LocalService } from './local.service';
import { LOCAL_MODE } from './runtime';
import type { Athlete } from './models';

/** Tracé importé (GPX, TCX, FIT) lu sur l'appareil, pour la comparaison ; gardé seulement sur demande */
export interface ImportedTrack {
  /** « fichier:<n> » (importé à l'instant) ou « garde:<nom de fichier> » (gardé dans la zone raw, compare/) */
  id: string;
  name: string;
  distanceKm: number;
  durationSec: number;
  timeline: TimelinePoint[];
}

const GZIP = (b: Uint8Array) => b.length > 2 && b[0] === 0x1f && b[1] === 0x8b;
const decode = async (gz: Uint8Array) => JSON.parse(new TextDecoder().decode(await gunzip(gz)));

/**
 * Comparaison de tracés : chronologies des sorties (zone snapshot, timelines/<clé>.json.gz), lues dans IndexedDB en
 * local-first, sinon servies par le NAS pour le compte de la requête (/api/data/timelines/, en secours data/timelines/
 * pour `ng serve`) ; fichiers importés analysés sur l'appareil par le moteur, jamais envoyés.
 */
@Injectable({ providedIn: 'root' })
export class CompareService {
  private readonly local = inject(LocalService);
  private readonly store = inject(DataService);
  private readonly cache = new Map<string, Promise<TimelinePoint[] | null>>();
  /** Snapshot des chronologies en cache (generatedAt) : nouveau snapshot (synchro, recalcul) = cache vidé */
  private cachedFor: string | undefined;
  private seq = 0;
  /** Fichiers gardés sur l'appareil (local-first) */
  readonly kept = signal<ImportedTrack[]>([]);
  /** Garder un fichier importé n'est possible qu'avec le stockage de l'appareil (appli publique) */
  readonly canKeep = LOCAL_MODE;

  timeline(id: string): Promise<TimelinePoint[] | null> {
    const generated = this.store.data()?.generatedAt;
    if (generated !== this.cachedFor) {
      this.cache.clear();
      this.cachedFor = generated;
    }
    let hit = this.cache.get(id);
    if (!hit) {
      hit = this.fetchTimeline(id).catch(() => null);
      this.cache.set(id, hit);
    }
    return hit;
  }

  private async fetchTimeline(id: string): Promise<TimelinePoint[] | null> {
    const path = snapshotTimelinePath(id);
    const demo = this.store.demoFile(path);
    if (demo !== undefined) return demo && decode(demo);
    if (LOCAL_MODE) {
      const bytes = await this.local.snapshotFile(path);
      return bytes ? decode(bytes) : null;
    }
    for (const url of [`api/data/${path}`, `data/${path}`]) {
      const res = await fetch(url, { cache: 'no-cache' });
      if (!res.ok) continue;
      const bytes = new Uint8Array(await res.arrayBuffer());
      // Sans service de synchro (ng serve), /api/ renvoie la page de l'appli : on passe à l'adresse statique, que le serveur
      // de développement sert avec Content-Encoding: gzip (déjà décompressée par le navigateur)
      if (GZIP(bytes)) return decode(bytes);
      if (bytes[0] === 0x5b) return JSON.parse(new TextDecoder().decode(bytes));
    }
    return null;
  }

  /** GPX, TCX ou FIT (éventuellement .gz) → chronologie, par le même analyse() que les sorties */
  async importFile(file: File, athlete: Athlete): Promise<ImportedTrack> {
    let bytes = new Uint8Array(await file.arrayBuffer());
    let name = file.name;
    if (GZIP(bytes)) {
      bytes = new Uint8Array(await gunzip(bytes));
      name = name.replace(/\.gz$/i, '');
    }
    const ext = name.match(/\.(gpx|tcx|fit)$/i)?.[1].toLowerCase();
    // Lecteurs chargés à la demande : fit-file-parser pèse ≈ 260 Kio, hors du JavaScript initial
    const data = isFitFile(bytes)
      ? await (await import('../../engine/fit/parse-fit')).parseFit(bytes)
      : ext === 'gpx' || ext === 'tcx'
        ? (await import('../../engine/fit/track')).parseTrack(ext, new TextDecoder().decode(bytes))
        : null;
    if (!data) throw new Error('format non reconnu : GPX, TCX ou FIT attendu');
    // Tracé de parcours (GPX officiel d'une course, itinéraire) : des positions, mais aucune heure de passage
    if (!data.records?.length && /<(trkpt|rtept|Trackpoint)\b/.test(new TextDecoder().decode(bytes.subarray(0, 200_000)))) {
      throw new Error('ce fichier est un tracé de parcours, sans heures de passage : il faut l’enregistrement d’une sortie (export Strava, COROS, Garmin…)');
    }
    const res = analyse(data, { hrMax: athlete.hrMax, hrRest: athlete.hrRest, lt1Hr: athlete.lt1Hr, lt2Hr: athlete.lt2Hr });
    if (!res?.timeline) throw new Error('aucun tracé GPS exploitable dans ce fichier');
    return {
      id: `fichier:${++this.seq}`,
      name: name.replace(/\.(gpx|tcx|fit)$/i, '').slice(0, 60) || 'Fichier',
      distanceKm: res.distance / 1000,
      durationSec: res.duration,
      timeline: res.timeline,
    };
  }

  /** Fichiers gardés (zone raw, compare/<n>.json.gz) */
  async loadKept(): Promise<void> {
    if (!LOCAL_MODE) return;
    const raw = await this.local.raw();
    const out: ImportedTrack[] = [];
    for (const f of (await raw.list('compare')).filter((x) => x.endsWith('.json.gz')).sort()) {
      try {
        const t = (await decode((await raw.read(`compare/${f}`))!)) as Omit<ImportedTrack, 'id'>;
        out.push({ ...t, id: `garde:${f}` });
      } catch {
        // Fichier illisible : ignoré
      }
    }
    this.kept.set(out);
  }

  async keep(t: ImportedTrack): Promise<ImportedTrack> {
    const raw = await this.local.raw();
    const file = `${Date.now()}.json.gz`;
    const { id, ...rest } = t;
    await raw.write(`compare/${file}`, await gzip(new TextEncoder().encode(JSON.stringify(rest))));
    void this.local.persist();
    const kept = { ...t, id: `garde:${file}` };
    this.kept.update((list) => [...list, kept]);
    return kept;
  }

  async forget(t: ImportedTrack): Promise<void> {
    if (!t.id.startsWith('garde:')) return;
    await (await this.local.raw()).remove(`compare/${t.id.slice('garde:'.length)}`);
    this.kept.update((list) => list.filter((x) => x.id !== t.id));
  }
}

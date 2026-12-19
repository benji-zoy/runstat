// Import de l'archive Strava sur le NAS ou le poste : lecture et conversion par le moteur (src/engine/archive/), fichier
// ouvert en Blob à accès direct (fs.openAsBlob, jamais chargé en mémoire), écritures atomiques dans data-raw/.
import { openAsBlob } from 'node:fs';
import { join } from 'node:path';
import { MAX_IMPORT_BYTES, STRAVA_FILE, importStravaArchive as importArchive } from '#engine/archive/strava-archive.ts';
import { blobSource } from '#engine/archive/zip.ts';
import { NodeStore } from '../node-storage.mjs';

export { ZipError } from '#engine/archive/zip.ts';
export const stravaFile = (raw) => join(raw, STRAVA_FILE);

/** @returns Promise<{ runs, added, files, skipped }> ; ZipError si ce n'est pas une archive Strava */
export async function importStravaArchive(zipPath, raw, { maxImportBytes = importLimit() } = {}) {
  return importArchive(blobSource(await openAsBlob(zipPath)), new NodeStore(raw), { warn: (m) => console.warn(m), maxImportBytes });
}

/** Borne de décompression : 8 Gio, ou l'espace restant du compte (RUNSTAT_IMPORT_MAX_BYTES, posé par server.mjs) */
function importLimit(env = process.env) {
  const left = Number(env.RUNSTAT_IMPORT_MAX_BYTES);
  return Number.isFinite(left) && env.RUNSTAT_IMPORT_MAX_BYTES !== '' ? Math.min(MAX_IMPORT_BYTES, left) : MAX_IMPORT_BYTES;
}

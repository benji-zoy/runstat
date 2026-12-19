// Lecture d'un fichier FIT par fit-file-parser (JavaScript pur ; dans le navigateur, son import de `buffer`
// est servi par le polyfill npm du même nom) et décompression gzip portable (DecompressionStream : Node ≥ 18 et
// navigateurs).
import FitParser from 'fit-file-parser';
import type { FitData } from './types.ts';

export function parseFit(bytes: Uint8Array): Promise<FitData> {
  // fit-file-parser lit un ArrayBuffer ou toute vue sur des octets (Buffer, Uint8Array) : pas de copie
  const buf = bytes as unknown as ArrayBuffer;
  return new Promise((resolve, reject) => {
    new FitParser({ force: true, speedUnit: 'm/s', lengthUnit: 'm', elapsedRecordField: true, mode: 'list' }).parse(
      buf,
      (err, data) => (err ? reject(err) : resolve(data as FitData)),
    );
  });
}

export { gunzip, isFitFile } from './fit-magic.ts';

// En-tête d'un fichier FIT, sans le lecteur : module minuscule, importable par le code du thread principal
// sans embarquer `fit-file-parser` ni le polyfill `buffer` (réservés au worker et aux pages qui analysent).

/** En-tête d'un fichier FIT valide : « .FIT » aux octets 8 à 11 */
export const isFitFile = (buf: Uint8Array): boolean =>
  buf.length > 12 && String.fromCharCode(buf[8], buf[9], buf[10], buf[11]) === '.FIT';

/** Décompression gzip portable (DecompressionStream) */
export async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  const input = new ReadableStream<BufferSource>({
    start(controller) {
      controller.enqueue(bytes as Uint8Array<ArrayBuffer>);
      controller.close();
    },
  });
  const reader = input.pipeThrough(new DecompressionStream('gzip')).getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (let r = await reader.read(); !r.done; r = await reader.read()) chunks.push(r.value), (size += r.value.length);
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) out.set(c, at), (at += c.length);
  return out;
}

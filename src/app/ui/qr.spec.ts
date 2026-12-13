import { describe, expect, it } from 'vitest';
import { qrMatrix } from './qr';

/** Lit les 15 bits de format autour du repère du haut à gauche et vérifie le code BCH (correction M) */
function formatOk(m: boolean[][]): number | null {
  const b = (x: number, y: number) => (m[y][x] ? 1 : 0);
  const bits = [0, 1, 2, 3, 4, 5].map((i) => b(8, i)).concat([b(8, 7), b(8, 8), b(7, 8)], [9, 10, 11, 12, 13, 14].map((i) => b(14 - i, 8)));
  const value = bits.reduce((acc: number, bit, i) => acc | (bit << i), 0) ^ 0x5412;
  const data = value >>> 10;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) === value && data >>> 3 === 0 ? data & 7 : null;
}

describe('QR code', () => {
  it('choisit la plus petite version et pose les repères', () => {
    expect(qrMatrix('HELLO')!.length).toBe(21);
    const link = 'https://runstat.example.ts.net/club/ajouter#ami=ABCD1234';
    const m = qrMatrix(link)!;
    expect(m.length).toBe(4 * 4 + 17);
    // Repères : carré sombre de 7, liseré clair, centre sombre
    for (const [x, y] of [[0, 0], [m.length - 7, 0], [0, m.length - 7]]) {
      expect(m[y][x] && m[y + 6][x + 6] && m[y + 3][x + 3]).toBe(true);
      expect(m[y + 1][x + 1]).toBe(false);
    }
    expect(formatOk(m)).not.toBeNull();
    expect(m[m.length - 8][8]).toBe(true);
  });

  it('versions 7 à 10 (informations de version), et refus au-delà', () => {
    const m = qrMatrix('x'.repeat(150))!;
    expect(m.length).toBe(4 * 8 + 17);
    expect(formatOk(m)).not.toBeNull();
    expect(qrMatrix('x'.repeat(213))!.length).toBe(57);
    expect(qrMatrix('x'.repeat(214))).toBeNull();
  });
});

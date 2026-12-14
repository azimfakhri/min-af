/** Builds GIFs for both kinds of test. Pixels aren't compressed: every code is a colour, with the table reset before it grows. */
export interface GifOptions {
  width: number;
  height: number;
  /** Up to 128 colours. */
  palette: [number, number, number][];
  /** Palette index of a pixel. `frame` counts from 0. */
  pixel: (x: number, y: number, frame: number) => number;
  frames?: number;
  /** Palette index that's see-through. */
  transparent?: number;
  /** Blocks before the first frame, from `comment` and `xmp`. */
  extra?: number[][];
}

const chars = (s: string) => [...s].map((c) => c.charCodeAt(0));
const le16 = (n: number) => [n & 255, n >> 8];

function pieces(data: number[]): number[] {
  const out: number[] = [];
  for (let i = 0; i < data.length; i += 255) {
    const piece = data.slice(i, i + 255);
    out.push(piece.length, ...piece);
  }
  return [...out, 0];
}

export const comment = (text: string) => [0x21, 0xfe, ...pieces(chars(text))];
/** XMP isn't cut into pieces. The 258 bytes after it lead a reader that expects them to the end, wherever it lands. */
export const xmp = (text: string) => [0x21, 0xff, 11, ...chars('XMP DataXMP'), ...chars(text), 1, ...Array.from({ length: 256 }, (_, i) => 255 - i), 0];

/** As macOS writes it. */
export const xmpInPieces = (text: string) => [0x21, 0xff, 11, ...chars('XMP DataXMP'), ...pieces(chars(text))];

export function makeGif({ width, height, palette, pixel, frames = 1, transparent, extra = [] }: GifOptions): Uint8Array<ArrayBuffer> {
  const CLEAR = 128;
  const END = 129;
  const parts: number[][] = [
    chars('GIF89a'),
    [...le16(width), ...le16(height), 0x80 | 6, 0, 0],
    Array.from({ length: 128 }, (_, i) => palette[i] ?? [0, 0, 0]).flat(),
    ...extra,
  ];
  if (frames > 1) parts.push([0x21, 0xff, 11, ...chars('NETSCAPE2.0'), 3, 1, 0, 0, 0]);
  for (let f = 0; f < frames; f++) {
    parts.push([0x21, 0xf9, 4, transparent === undefined ? 0 : 1, 10, 0, transparent ?? 0, 0], [0x2c, 0, 0, 0, 0, ...le16(width), ...le16(height), 0, 7]);
    const codes: number[] = [];
    for (let i = 0; i < width * height; i++) {
      if (i % 100 === 0) codes.push(CLEAR);
      codes.push(pixel(i % width, Math.floor(i / width), f));
    }
    parts.push(pieces([...codes, END]));
  }
  parts.push([0x3b]);
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

import { describe, expect, it } from 'vitest';
import { detectFormat } from '../../src/lib/detectFormat';

const bytes = (...parts: (number[] | string)[]) =>
  new Uint8Array(parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)));
const u32be = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const ftyp = (major: string, ...compat: string[]) => bytes(u32be(16 + compat.length * 4), 'ftyp', major, [0, 0, 0, 0], ...compat);

describe('detectFormat', () => {
  it('detects JPEG/JFIF regardless of name', () => {
    expect(detectFormat(bytes([0xff, 0xd8, 0xff, 0xe0], 'JFIF'))).toEqual({ ok: true, format: 'jpeg' });
    expect(detectFormat(bytes([0xff, 0xd8, 0xff, 0xe1]))).toEqual({ ok: true, format: 'jpeg' });
  });
  it('detects PNG', () => {
    expect(detectFormat(bytes([0x89], 'PNG', [0x0d, 0x0a, 0x1a, 0x0a]))).toEqual({ ok: true, format: 'png' });
  });
  it('detects still WebP and rejects animated WebP', () => {
    expect(detectFormat(bytes('RIFF', [0, 0, 0, 0], 'WEBP', 'VP8 ', [0, 0, 0, 0]))).toEqual({ ok: true, format: 'webp' });
    const anim = bytes('RIFF', [0, 0, 0, 0], 'WEBP', 'VP8X', [10, 0, 0, 0], [0x12, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(detectFormat(anim).ok).toBe(false);
    // Without the flag in its header, but with frames.
    const frames = bytes('RIFF', [0, 0, 0, 0], 'WEBP', 'VP8X', [10, 0, 0, 0], new Array(10).fill(0), 'ICCP', [1, 0, 0, 0], [7, 0], 'ANIM', [0, 0, 0, 0]);
    expect(detectFormat(frames)).toEqual({ ok: false, reason: 'Animated WebP is not supported.' });
  });
  const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const pngChunk = (type: string, data: number[]) => bytes(u32be(data.length), type, data, [0, 0, 0, 0]);
  const png = (...chunks: Uint8Array[]) => new Uint8Array([...PNG_SIG, ...chunks.flatMap((c) => [...c])]);
  const IHDR = pngChunk('IHDR', new Array(13).fill(0));
  const IDAT = pngChunk('IDAT', [1, 2]);
  const acTL = (frames: number) => pngChunk('acTL', [...u32be(frames), 0, 0, 0, 0]);
  it('rejects animated PNG', () => {
    expect(detectFormat(png(IHDR, acTL(2), IDAT))).toEqual({ ok: false, reason: 'Animated PNG is not supported.' });
    expect(detectFormat(png(IHDR, pngChunk('iCCP', [1, 2, 3]), acTL(8), IDAT)).ok).toBe(false);
  });
  it('accepts a plain PNG, a one-frame APNG and an acTL-like chunk after the image data', () => {
    expect(detectFormat(png(IHDR, IDAT))).toEqual({ ok: true, format: 'png' });
    expect(detectFormat(png(IHDR, acTL(1), IDAT))).toEqual({ ok: true, format: 'png' });
    expect(detectFormat(png(IHDR, IDAT, acTL(2)))).toEqual({ ok: true, format: 'png' });
  });
  it('rejects AVIF sequences, whichever brand comes first', () => {
    expect(detectFormat(ftyp('avis', 'avif', 'msf1'))).toEqual({ ok: false, reason: 'Animated AVIF is not supported.' });
    expect(detectFormat(ftyp('avif', 'avis')).ok).toBe(false);
    expect(detectFormat(ftyp('mif1', 'avif', 'miaf'))).toEqual({ ok: true, format: 'avif' });
  });
  it('classifies ISO-BMFF by major then compatible brands', () => {
    expect(detectFormat(ftyp('heic', 'mif1', 'heic'))).toEqual({ ok: true, format: 'heic' });
    expect(detectFormat(ftyp('avif', 'mif1', 'miaf'))).toEqual({ ok: true, format: 'avif' });
    expect(detectFormat(ftyp('mif1', 'mif1', 'avif'))).toEqual({ ok: true, format: 'avif' });
    expect(detectFormat(ftyp('mif1', 'mif1', 'heic'))).toEqual({ ok: true, format: 'heic' });
    expect(detectFormat(ftyp('isom', 'mp41')).ok).toBe(false);
  });
  it('rejects other formats, garbage and empty input', () => {
    expect(detectFormat(bytes('BM', new Array(60).fill(0))).ok).toBe(false);
    expect(detectFormat(bytes('GIF90a')).ok).toBe(false);
    expect(detectFormat(bytes('hello world!')).ok).toBe(false);
    expect(detectFormat(new Uint8Array()).ok).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import { encodeImage, type Codecs, type EncodeSource } from '../../src/lib/encode';
import { getPreset, type OutputFormat, type Settings } from '../../src/lib/presets';

type Call = { format: OutputFormat; width: number; quality: number; final: boolean };

const settings = (patch: Partial<Settings>): Settings => ({ ...getPreset('content').settings, ...patch });

/** `colors` distinct colours; `alpha` is the first pixel's. */
function image(width: number, height: number, { alpha = 255, colors = 1 } = {}): ImageData {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([(i % colors) & 255, (i % colors) >> 8, 0, i ? 255 : alpha], i * 4);
  return { width, height, data, colorSpace: 'srgb' } as ImageData;
}

const source = (patch: Partial<EncodeSource> & { bytes?: number } = {}): EncodeSource => {
  const img = patch.img ?? image(100, 100);
  return { file: new Blob([new Uint8Array(patch.bytes ?? 1_000_000)]), inputFormat: 'jpeg', inWidth: 200, inHeight: 200, notes: [], ...patch, img };
};

/** Encodes to `size(call)` bytes and scores quality / 100. */
function fakes(size: (c: Call) => number, over: Partial<Codecs> = {}) {
  const calls: Call[] = [];
  const qualities = new Map<ArrayBuffer, number>();
  const codecs: Codecs = {
    async encode(format, img, quality, final) {
      const call = { format, width: img.width, quality, final };
      calls.push(call);
      const bytes = new ArrayBuffer(size(call));
      qualities.set(bytes, quality);
      return bytes;
    },
    resize: async (_img, width, height) => image(width, height),
    scorer: async () => async (bytes) => qualities.get(bytes)! / 100,
    canScore: async () => true,
    ...over,
  };
  return { calls, codecs };
}

/** A minimal PNG, with a text chunk for the stripper to remove. */
function png(): Uint8Array<ArrayBuffer> {
  const chunk = (type: string, length: number) => [0, 0, 0, length, ...[...type].map((c) => c.charCodeAt(0)), ...new Array<number>(length + 4).fill(0)];
  return new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...chunk('IHDR', 13), ...chunk('tEXt', 20), ...chunk('IDAT', 10), ...chunk('IEND', 0)]);
}
const pngSource = () => {
  const bytes = png();
  return source({ file: new Blob([bytes]), inputFormat: 'png', inWidth: 100, inHeight: 100 });
};

describe('fixed quality', () => {
  it('encodes once at the given quality and keeps earlier notes', async () => {
    const { calls, codecs } = fakes(() => 10);
    const out = await encodeImage(source({ notes: ['Cropped to 4:3.'] }), settings({ mode: 'fixed', quality: 70 }), codecs);
    expect(calls).toEqual([{ format: 'webp', width: 100, quality: 70, final: true }]);
    expect(out).toMatchObject({ format: 'webp', quality: 70, width: 100, height: 100, fallback: false, notes: ['Cropped to 4:3.'] });
  });
  it('says why a transparent image is not a JPEG', async () => {
    const out = await encodeImage(source({ img: image(100, 100, { alpha: 0, colors: 1000 }) }), settings({ mode: 'fixed', format: 'jpeg' }), fakes(() => 10).codecs);
    expect(out).toMatchObject({ format: 'webp', notes: ['Has transparency, so saved as WEBP.'] });
  });
});

describe('smart quality', () => {
  it('delivers the final encode of the lowest quality that passes', async () => {
    const { calls, codecs } = fakes((c) => (c.final ? 10 : 20));
    const out = await encodeImage(source(), settings({ ssimTarget: 0.7 }), codecs);
    expect(out).toMatchObject({ quality: 70, ssim: 0.7 });
    expect(out.buffer.byteLength).toBe(10);
    expect(calls.filter((c) => c.final)).toHaveLength(1);
  });
  it('keeps the search encode when the final one scores lower', async () => {
    const { codecs } = fakes((c) => (c.final ? 10 : 20), { scorer: async () => async (bytes) => (bytes.byteLength === 10 ? 0.5 : 0.8) });
    const out = await encodeImage(source(), settings({ ssimTarget: 0.7 }), codecs);
    expect(out.ssim).toBe(0.8);
    expect(out.buffer.byteLength).toBe(20);
  });
  it('uses the fixed quality where the browser cannot decode the format', async () => {
    const { calls, codecs } = fakes(() => 10, { canScore: async (f) => f !== 'avif' });
    const out = await encodeImage(source(), settings({ format: 'avif', quality: 55 }), codecs);
    expect(calls).toHaveLength(1);
    expect(out).toMatchObject({ quality: 55, ssim: undefined, notes: [expect.stringMatching(/can't display AVIF/)] });
  });
});

describe('target size', () => {
  const target = (patch: Partial<Settings> = {}) => settings({ mode: 'target', targetKB: 1, opaqueFormat: 'jpeg', ...patch });

  it('picks the highest quality that fits', async () => {
    const out = await encodeImage(source(), target(), fakes((c) => c.quality * 20).codecs);
    expect(out).toMatchObject({ quality: 51, width: 100, notes: [] });
  });
  it('shrinks the image when no quality fits', async () => {
    const out = await encodeImage(source(), target(), fakes((c) => (c.width > 80 ? 5000 : 500)).codecs);
    expect(out).toMatchObject({ width: 72, height: 72, notes: ['Downscaled to 72×72 to fit 1 KB.'] });
  });
  it('gives up after five sizes', async () => {
    const { calls, codecs } = fakes(() => 5000);
    await expect(encodeImage(source(), target(), codecs)).rejects.toThrow(/Couldn't get under 1 KB/);
    expect(new Set(calls.map((c) => c.width)).size).toBe(5);
  });
  it('uses the whole target before shrinking a file that is already under it', async () => {
    const out = await encodeImage(source({ bytes: 500 }), target(), fakes(() => 800).codecs);
    expect(out).toMatchObject({ width: 100, notes: ['Output is larger than the original.'] });
  });
  it('keeps the search encode when the final one does not fit', async () => {
    const out = await encodeImage(source(), target({ opaqueFormat: 'webp' }), fakes((c) => (c.final ? 2000 : 900)).codecs);
    expect(out.buffer.byteLength).toBe(900);
  });
  it('keeps a file that already fits, without its metadata', async () => {
    const { calls, codecs } = fakes(() => 10);
    const out = await encodeImage(pngSource(), target({ format: 'png' }), codecs);
    expect(calls).toEqual([]);
    expect(out).toMatchObject({ fallback: true, format: 'png' });
    expect(out.buffer.byteLength).toBeLessThan(png().length);
  });
  it('turns a PNG that does not fit into WebP, unless PNG was asked for', async () => {
    const logo = source({ img: image(100, 100, { alpha: 0 }) });
    const { codecs } = fakes((c) => (c.format === 'png' ? 5000 : 500));
    expect(await encodeImage(logo, target(), codecs)).toMatchObject({ format: 'webp', notes: ['As PNG it would be too large, so saved as WebP.'] });
    await expect(encodeImage(logo, target({ format: 'png' }), codecs)).rejects.toThrow(/PNG is lossless/);
  });
  it('keeps a PNG that fits, chosen or not', async () => {
    const logo = source({ img: image(100, 100, { alpha: 0 }) });
    for (const format of ['auto', 'png'] as const) expect(await encodeImage(logo, target({ format }), fakes(() => 900).codecs)).toMatchObject({ format: 'png', width: 100, quality: undefined, notes: [] });
  });
  it('holds a PNG that was asked for to the target only, not to a smaller original', async () => {
    const logo = source({ bytes: 500, img: image(100, 100, { alpha: 0 }) });
    const { codecs } = fakes((c) => (c.format === 'png' ? 900 : 400));
    expect((await encodeImage(logo, target({ format: 'png' }), codecs)).format).toBe('png');
    expect((await encodeImage(logo, target(), codecs)).format).toBe('webp');
  });
  it('keeps a GIF lossless under the target, even if it grows a little', async () => {
    const logo = source({ bytes: 500, inputFormat: 'gif', img: image(100, 100, { alpha: 0 }) });
    const { codecs } = fakes((c) => (c.format === 'png' ? 600 : 300));
    expect(await encodeImage(logo, target(), codecs)).toMatchObject({ format: 'png', notes: ['Output is larger than the original.'] });
    expect((await encodeImage({ ...logo, inputFormat: 'avif' }, target(), codecs)).format).toBe('webp');
    // Not over the target.
    expect((await encodeImage(logo, target(), fakes((c) => (c.format === 'png' ? 2000 : 300)).codecs)).format).toBe('webp');
  });
  it('does not hold HEIC to its original size', async () => {
    const out = await encodeImage(source({ bytes: 500, inputFormat: 'heic' }), target(), fakes((c) => c.quality * 10).codecs);
    expect(out).toMatchObject({ quality: 92, notes: [] });
  });
});

describe('never bigger', () => {
  it('returns the stripped original when encoding does not help', async () => {
    const out = await encodeImage(pngSource(), settings({ format: 'png' }), fakes(() => 5000).codecs);
    expect(out).toMatchObject({ fallback: true, quality: undefined, ssim: undefined });
    expect(out.notes.at(-1)).toBe('Already optimal; original kept (metadata removed).');
  });
  it('never returns an AVIF original, which would keep its metadata', async () => {
    const avif = source({ bytes: 100, inputFormat: 'avif', inWidth: 100, inHeight: 100 });
    expect(await encodeImage(avif, settings({ format: 'avif', mode: 'fixed' }), fakes(() => 200).codecs)).toMatchObject({
      fallback: false,
      notes: ['Output is larger than the original.'],
    });
  });
  it('says why a HEIC grew', async () => {
    const out = await encodeImage(source({ bytes: 100, inputFormat: 'heic' }), settings({ mode: 'fixed' }), fakes(() => 200).codecs);
    expect(out.notes).toEqual([expect.stringMatching(/Larger than the HEIC original/)]);
  });
  it('warns that a photo as PNG is large', async () => {
    const out = await encodeImage(source(), settings({ format: 'png' }), fakes(() => 10).codecs);
    expect(out.notes).toEqual(['PNG is lossless; WebP would be much smaller.']);
  });
  it('never returns an original of another size', async () => {
    const out = await encodeImage({ ...pngSource(), inWidth: 200 }, settings({ format: 'png' }), fakes(() => 5000).codecs);
    expect(out.fallback).toBe(false);
  });
});

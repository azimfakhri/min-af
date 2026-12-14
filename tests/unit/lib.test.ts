import { describe, expect, it } from 'vitest';
import { computeGeometry, formatAspect, parseAspect } from '../../src/lib/geometry';
import { settingsFromParams } from '../../src/lib/params';
import { pastedName, outputName, reserveName, uniquePath } from '../../src/lib/naming';
import { convertQuality, getPreset, mergeSettings, qualityRange } from '../../src/lib/presets';
import { chooseFormat, countColorsUpTo, hasTransparency } from '../../src/lib/pixels';
import { QUALITY_RANGE, searchSmart, searchTarget } from '../../src/lib/search';
import { ENUMS } from '../../src/lib/settingsSchema';
import { ssim, toLuma } from '../../src/lib/ssim';
import { exifOrientation, stripJpeg, stripPng, stripWebp } from '../../src/lib/strip';

describe('geometry', () => {
  it('fits inside without upscaling', () => {
    expect(computeGeometry(6000, 4000, 'inside', 2400)).toMatchObject({ width: 2400, height: 1600 });
    expect(computeGeometry(800, 600, 'inside', 2400)).toMatchObject({ width: 800, height: 600 });
    expect(computeGeometry(3000, 4000, 'inside', 2048, 2048)).toMatchObject({ width: 1536, height: 2048 });
  });
  it('cover-crops to aspect and flags small sources', () => {
    const g = computeGeometry(4000, 3000, 'cover', 1200, 630);
    expect(g).toMatchObject({ width: 1200, height: 630, sw: 4000, belowTarget: false });
    expect(g.sh).toBe(2100);
    const small = computeGeometry(800, 800, 'cover', 1200, 630);
    expect(small).toMatchObject({ width: 800, belowTarget: true });
    expect(small.height).toBe(420);
  });
  it('minAspect crops only images taller than the ratio', () => {
    // Portrait 3000×4000 with minAspect 4:3 → centre crop 3000×2250 → 1600×1200.
    const portrait = computeGeometry(3000, 4000, 'inside', 1600, undefined, { minAspect: 4 / 3 });
    expect(portrait).toMatchObject({ sx: 0, sy: 875, sw: 3000, sh: 2250, width: 1600, height: 1200, clampedTo: 4 / 3 });
    // Wide 16:9 and 3:2 are untouched.
    expect(computeGeometry(4000, 2250, 'inside', 1600, undefined, { minAspect: 4 / 3 })).toMatchObject({ sh: 2250, width: 1600, height: 900 });
    expect(computeGeometry(6000, 4000, 'inside', 1600, undefined, { minAspect: 4 / 3 }).clampedTo).toBeUndefined();
    // Square counts as taller than 4:3.
    expect(computeGeometry(2000, 2000, 'inside', 1600, undefined, { minAspect: 4 / 3 })).toMatchObject({ sh: 1500, width: 1600, height: 1200 });
  });
  it('maxAspect crops wide images; crop position picks the kept part', () => {
    const pano = computeGeometry(9000, 3000, 'inside', undefined, undefined, { maxAspect: 16 / 9 });
    expect(pano).toMatchObject({ sw: 5333, sh: 3000, sx: 1833, width: 5333 });
    expect(computeGeometry(9000, 3000, 'inside', undefined, undefined, { maxAspect: 16 / 9, position: 'left' }).sx).toBe(0);
    expect(computeGeometry(9000, 3000, 'inside', undefined, undefined, { maxAspect: 16 / 9, position: 'right' }).sx).toBe(3667);
    expect(computeGeometry(3000, 4000, 'inside', undefined, undefined, { minAspect: 4 / 3, position: 'top' }).sy).toBe(0);
    expect(computeGeometry(3000, 4000, 'inside', undefined, undefined, { minAspect: 4 / 3, position: 'bottom' }).sy).toBe(1750);
    // Position also applies to cover.
    expect(computeGeometry(3000, 4000, 'cover', 1080, 1080, { position: 'top' })).toMatchObject({ sy: 0, sw: 3000, sh: 3000 });
  });
  it('parses and formats aspect ratios', () => {
    expect(parseAspect(4 / 3)).toBeCloseTo(1.3333);
    expect(parseAspect('4:3')).toBeCloseTo(1.3333);
    expect(parseAspect(' 16 / 9 ')).toBeCloseTo(1.7778);
    expect(parseAspect('1.5')).toBe(1.5);
    for (const bad of ['', 'wide', '4:0', '-1', 0, NaN]) expect(() => parseAspect(bad)).toThrow(TypeError);
    expect(formatAspect(4 / 3)).toBe('4:3');
    expect(formatAspect(16 / 9)).toBe('16:9');
    expect(formatAspect(1)).toBe('1:1');
    expect(formatAspect(1.4142)).toBe('1.41');
  });
});

describe('settingsFromParams', () => {
  const from = (o: Record<string, string>) => settingsFromParams((n) => o[n] ?? null);
  it('parses attributes / URL parameters', () => {
    expect(from({ 'max-width': '1600', 'min-aspect': '4:3', 'crop-position': 'top', format: 'jpeg', 'target-kb': '150' }).settings).toEqual({
      maxWidth: 1600,
      minAspect: 4 / 3,
      cropPosition: 'top',
      format: 'jpeg',
      targetKB: 150,
    });
  });
  it('parses srcset widths and fallback', () => {
    expect(from({ 'srcset-widths': '1200, 600', 'srcset-fallback': 'true' }).settings).toEqual({ srcset: [600, 1200], srcsetFallback: true });
    expect(from({ 'srcset-widths': '600, big', 'srcset-fallback': 'yes' }).errors).toHaveLength(2);
  });
  it('accepts every value of every choice', () => {
    for (const [param, key] of [['fit', 'fit'], ['format', 'format'], ['mode', 'mode'], ['crop-position', 'cropPosition']] as const) {
      for (const value of ENUMS[key]) expect(from({ [param]: value })).toEqual({ settings: { [key]: value }, errors: [] });
    }
  });
  it('skips invalid values and reports them', () => {
    const r = from({ 'max-width': 'big', fit: 'stretch', quality: '101', 'crop-position': 'middle' });
    expect(r.settings).toEqual({});
    expect(r.errors).toHaveLength(4);
    const conflict = from({ 'min-aspect': '16:9', 'max-aspect': '4:3' });
    expect(conflict.settings).toEqual({});
    expect(conflict.errors[0]).toMatch(/larger than max-aspect/);
  });
});

describe('naming', () => {
  it('replaces extension and adds suffix', () => {
    expect(outputName('photo.jfif', 'webp')).toBe('photo.webp');
    expect(outputName('a.b.png', 'jpg', '-1600w')).toBe('a.b-1600w.jpg');
  });
  it('dedupes case-insensitively, keeping folders', () => {
    const t = new Set<string>();
    expect(uniquePath('x/a.webp', t)).toBe('x/a.webp');
    expect(uniquePath('x/A.webp', t)).toBe('x/A-2.webp');
    expect(uniquePath('x/a.webp', t)).toBe('x/a-3.webp');
    expect(uniquePath('y/a.webp', t)).toBe('y/a.webp');
  });
  it('names pasted images', () => {
    expect(pastedName(new Date(2026, 0, 2, 3, 4, 5), 'image/png')).toBe('pasted-20260102-030405.png');
  });
});

describe('pixels', () => {
  const opaque = new Uint8ClampedArray([1, 2, 3, 255, 4, 5, 6, 255]);
  const alpha = new Uint8ClampedArray([1, 2, 3, 255, 4, 5, 6, 254]);
  it('detects transparency by scanning alpha', () => {
    expect(hasTransparency(opaque)).toBe(false);
    expect(hasTransparency(alpha)).toBe(true);
  });
  it('counts colours with early exit', () => {
    expect(countColorsUpTo(opaque, 256)).toBe(2);
    expect(countColorsUpTo(opaque, 1)).toBe(2);
  });
  it('chooses formats', () => {
    expect(chooseFormat('auto', 'webp', false, false)).toBe('webp');
    expect(chooseFormat('auto', 'jpeg', false, false)).toBe('jpeg');
    expect(chooseFormat('jpeg', 'webp', true, true)).toBe('png');
    expect(chooseFormat('jpeg', 'webp', true, false)).toBe('webp');
    expect(chooseFormat('png', 'webp', false, false)).toBe('png');
    expect(chooseFormat('avif', 'webp', false, false)).toBe('avif');
    expect(chooseFormat('avif', 'jpeg', true, true)).toBe('avif'); // AVIF keeps alpha
  });
});

describe('ssim', () => {
  const w = 32, h = 32;
  const img = new Uint8ClampedArray(w * h * 4).map((_, i) => (i % 4 === 3 ? 255 : (i * 37) % 256));
  it('is 1 for identical images and lower for noisy ones', () => {
    const a = toLuma(img, w, h);
    expect(ssim(a, a)).toBeCloseTo(1, 6);
    const noisy = img.map((v, i) => (i % 4 === 3 ? 255 : Math.min(255, v + ((i * 7919) % 41) - 20)));
    expect(ssim(a, toLuma(noisy, w, h))).toBeLessThan(0.99);
  });
});

describe('search', () => {
  const buf = (n: number) => new ArrayBuffer(n);
  it('smart picks the lowest passing quality', async () => {
    let calls = 0;
    const r = await searchSmart(async (q) => (calls++, buf(q)), async (b) => (b.byteLength >= 72 ? 0.99 : 0.9), 0.98);
    expect(r.quality).toBe(72);
    expect(calls).toBeLessThanOrEqual(6);
  });
  it('smart falls back to hi when nothing passes', async () => {
    const r = await searchSmart(async (q) => buf(q), async () => 0.5, 0.98);
    expect(r.quality).toBe(90);
  });
  it('target picks the highest quality under the limit', async () => {
    const r = await searchTarget(async (q) => buf(q * 1000), 61_500);
    expect(r?.quality).toBe(61);
  });
  it('target returns null when even lo is too big', async () => {
    expect(await searchTarget(async (q) => buf(q * 1000), 10_000)).toBeNull();
  });
  it('tries the end of the range when it runs out of encodes first', async () => {
    const tried: number[] = [];
    const encode = async (q: number) => (tried.push(q), buf(q * 1000));
    expect(await searchSmart(encode, async () => 0.5, 0.98, 50, 90, 2)).toMatchObject({ quality: 90, encodes: 3 });
    expect(await searchTarget(encode, 35_000, 30, 92, 1)).toMatchObject({ quality: 30, encodes: 2 });
    expect(await searchTarget(encode, 10_000, 30, 92, 1)).toBeNull();
    expect(tried).toEqual([70, 81, 90, 61, 30, 61, 30]);
  });
});

describe('strip', () => {
  const DQT = [0xff, 0xdb, 0, 3, 7];
  const bytes = (t: string) => [...t].map((c) => c.charCodeAt(0));
  const seg = (marker: number, text: string) => {
    const len = text.length + 2;
    return [0xff, marker, len >> 8, len & 255, ...bytes(text)];
  };
  const SCAN = [0xff, 0xda, 0, 2, 9, 9];
  const exif = (orientation: number) => {
    // APP1 Exif, little-endian TIFF, one IFD entry (0x0112).
    const tiff = [0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, orientation, 0, 0, 0, 0, 0, 0, 0];
    const body = [...'Exif'].map((c) => c.charCodeAt(0)).concat([0, 0], tiff);
    const len = body.length + 2;
    return [0xff, 0xe1, len >> 8, len & 255, ...body];
  };
  const jpeg = (app1: number[]) =>
    new Uint8Array([0xff, 0xd8, ...DQT, ...app1, 0xff, 0xfe, 0, 3, 65, 0xff, 0xda, 0, 2, 9, 9, 0xff, 0xd9]);
  it('reads orientation', () => {
    expect(exifOrientation(new Uint8Array(exif(6)))).toBe(6);
  });
  it('strips EXIF and comments from upright JPEGs', () => {
    const out = stripJpeg(jpeg(exif(1)))!;
    expect(Array.from(out)).toEqual([0xff, 0xd8, ...DQT, ...SCAN, 0xff, 0xd9]);
  });
  it('drops every JPEG APPn segment outside the allowlist, keeping ICC and Adobe', () => {
    const icc = seg(0xe2, 'ICC_PROFILE\0\x01\x01data');
    const adobe = seg(0xee, 'Adobe\0\0');
    const input = [0xff, 0xd8, ...seg(0xeb, 'JUMBF-C2PA'), ...seg(0xe2, 'MPF\0images'), ...seg(0xe3, 'APP3'), ...icc, ...adobe, ...DQT, ...SCAN, 0xff, 0xd9];
    expect(Array.from(stripJpeg(new Uint8Array(input))!)).toEqual([0xff, 0xd8, ...icc, ...adobe, ...DQT, ...SCAN, 0xff, 0xd9]);
  });
  it('keeps JFIF without its thumbnail and drops JFXX', () => {
    const jfif = [...bytes('JFIF\0'), 1, 1, 1, 0, 72, 0, 72, 2, 1, 0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xff];
    const input = [0xff, 0xd8, 0xff, 0xe0, 0, jfif.length + 2, ...jfif, ...seg(0xe0, 'JFXX\0thumb'), ...SCAN, 0xff, 0xd9];
    const expected = [0xff, 0xd8, 0xff, 0xe0, 0, 16, ...bytes('JFIF\0'), 1, 1, 1, 0, 72, 0, 72, 0, 0, ...SCAN, 0xff, 0xd9];
    expect(Array.from(stripJpeg(new Uint8Array(input))!)).toEqual(expected);
  });
  it('walks progressive scans: drops metadata between them and cuts after EOI', () => {
    // Stuffed bytes (FF 00) and restarts (FF D0) are image data, not markers.
    const data = [1, 0xff, 0, 2, 0xff, 0xd0, 3];
    const dht = [0xff, 0xc4, 0, 3, 5];
    const input = [0xff, 0xd8, ...SCAN, ...data, ...seg(0xfe, 'COMMENT'), ...seg(0xe1, 'XMP'), ...dht, ...SCAN, ...data, 0xff, 0xd9, ...bytes('MOTION-PHOTO-GPS')];
    expect(Array.from(stripJpeg(new Uint8Array(input))!)).toEqual([0xff, 0xd8, ...SCAN, ...data, ...dht, ...SCAN, ...data, 0xff, 0xd9]);
  });
  it('refuses JPEGs it cannot follow to EOI', () => {
    expect(stripJpeg(new Uint8Array([0xff, 0xd8, ...SCAN, 1, 2, 3]))).toBeNull(); // no EOI
    expect(stripJpeg(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))).toBeNull(); // no scan
    expect(stripJpeg(new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 0, 1, ...SCAN, 0xff, 0xd9]))).toBeNull(); // bad length
    expect(stripJpeg(new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 0, 200, 1]))).toBeNull(); // segment past the end
    expect(stripJpeg(new Uint8Array([0xff, 0xd8, 1, 2, 3]))).toBeNull(); // not a marker
  });
  it('refuses rotated JPEGs', () => {
    expect(stripJpeg(jpeg(exif(6)))).toBeNull();
  });
  it('drops PNG text chunks', () => {
    const chunk = (type: string, data: number[]) => [0, 0, 0, data.length, ...[...type].map((c) => c.charCodeAt(0)), ...data, 0, 0, 0, 0];
    const png = new Uint8Array([0x89, 80, 78, 71, 13, 10, 26, 10, ...chunk('IHDR', [1]), ...chunk('tEXt', [65]), ...chunk('IEND', [])]);
    const out = stripPng(png)!;
    expect(out.length).toBe(png.length - 13);
  });
  const pngChunk = (type: string, data: number[]) => [0, 0, 0, data.length, ...bytes(type), ...data, 0, 0, 0, 0];
  const PNG_SIG = [0x89, 80, 78, 71, 13, 10, 26, 10];
  it('drops unknown PNG ancillary chunks and anything after IEND', () => {
    const kept = [...pngChunk('IHDR', [1]), ...pngChunk('iCCP', [2]), ...pngChunk('pHYs', [3]), ...pngChunk('IDAT', [4]), ...pngChunk('IEND', [])];
    const png = [...PNG_SIG, ...pngChunk('caBX', bytes('C2PA')), ...pngChunk('iTXt', [65]), ...pngChunk('tIME', [66]), ...kept, ...bytes('TRAILER-GPS-AT-THE-END')];
    expect(Array.from(stripPng(new Uint8Array(png))!)).toEqual([...PNG_SIG, ...kept]);
  });
  it('refuses PNGs with an unknown critical chunk, a rotated eXIf or no IEND', () => {
    const end = pngChunk('IEND', []);
    expect(stripPng(new Uint8Array([...PNG_SIG, ...pngChunk('IHDR', [1]), ...pngChunk('CgBI', [1]), ...end]))).toBeNull();
    expect(stripPng(new Uint8Array([...PNG_SIG, ...pngChunk('IHDR', [1]), ...pngChunk('eXIf', exif(6).slice(10)), ...end]))).toBeNull();
    expect(stripPng(new Uint8Array([...PNG_SIG, ...pngChunk('IHDR', [1]), ...pngChunk('IDAT', [1])]))).toBeNull();
    const upright = stripPng(new Uint8Array([...PNG_SIG, ...pngChunk('IHDR', [1]), ...pngChunk('eXIf', exif(1).slice(10)), ...end]))!;
    expect(String.fromCharCode(...upright)).not.toContain('eXIf');
  });
  const webp = (orientation: number, exifPrefix = false) => {
    const chunk = (type: string, data: number[]) => {
      const n = data.length;
      return [...[...type].map((c) => c.charCodeAt(0)), n & 255, n >> 8, 0, 0, ...data, ...(n & 1 ? [0] : [])];
    };
    const tiff = exif(orientation).slice(10); // the TIFF block after "Exif\0\0"
    const body = [
      ...chunk('VP8X', [0x2c, 0, 0, 0, 9, 0, 0, 9, 0, 0]), // ICC + EXIF + XMP flags
      ...chunk('ICCP', [1, 2]),
      ...chunk('VP8L', [5, 5, 5]), // odd length: padded
      ...chunk('EXIF', exifPrefix ? [...'Exif'].map((c) => c.charCodeAt(0)).concat([0, 0], tiff) : tiff),
      ...chunk('XMP ', [60, 120]),
    ];
    const n = body.length + 4;
    return new Uint8Array([82, 73, 70, 70, n & 255, n >> 8, 0, 0, 87, 69, 66, 80, ...body]);
  };
  it('drops WebP EXIF/XMP chunks and their VP8X flags, keeping ICC', () => {
    for (const prefixed of [false, true]) {
      const out = stripWebp(webp(1, prefixed))!;
      const text = String.fromCharCode(...out);
      expect(text).not.toContain('EXIF');
      expect(text).not.toContain('XMP ');
      expect(text).toContain('ICCP');
      expect(text).toContain('VP8L');
      expect(out[20]).toBe(0x20); // only the ICC flag is left
      expect(new DataView(out.buffer).getUint32(4, true)).toBe(out.length - 8);
      expect(out.length % 2).toBe(0);
    }
  });
  const riff = (body: number[], trailer: number[] = []) => {
    const n = body.length + 4;
    return new Uint8Array([...bytes('RIFF'), n & 255, n >> 8, 0, 0, ...bytes('WEBP'), ...body, ...trailer]);
  };
  const webpChunk = (type: string, data: number[]) => [...bytes(type), data.length & 255, data.length >> 8, 0, 0, ...data, ...(data.length & 1 ? [0] : [])];
  it('drops unknown WebP chunks and anything after the RIFF size', () => {
    const image = webpChunk('VP8L', [1, 2]);
    const out = stripWebp(riff([...webpChunk('C2PA', bytes('AUTHOR')), ...image], bytes('TRAILER-GPS')))!;
    expect(Array.from(out)).toEqual(Array.from(riff(image)));
  });
  it('refuses WebPs without image data or cut short', () => {
    expect(stripWebp(riff([...webpChunk('ICCP', [1, 2, 3, 4, 5, 6, 7, 8])]))).toBeNull();
    const cut = riff(webpChunk('VP8L', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]));
    expect(stripWebp(cut.subarray(0, cut.length - 4))).toBeNull();
  });
  it('refuses rotated WebPs and non-WebP input', () => {
    expect(stripWebp(webp(6))).toBeNull();
    expect(stripWebp(webp(6, true))).toBeNull();
    expect(stripWebp(new Uint8Array(30))).toBeNull();
  });
});

describe('quality across formats', () => {
  it('slider bounds cover every quality the searches can pick', () => {
    for (const f of ['jpeg', 'webp', 'avif'] as const) {
      const [lo, hi] = qualityRange(f);
      for (const [a, b] of Object.values(QUALITY_RANGE[f])) expect(a >= lo && b <= hi).toBe(true);
    }
  });
  it('converts between the JPEG/WebP and AVIF scales, clamped to the new range', () => {
    expect(convertQuality(80, 'auto', 'avif')).toBe(55);
    expect(convertQuality(30, 'webp', 'avif')).toBe(10);
    expect(convertQuality(25, 'avif', 'jpeg')).toBe(50);
    expect(convertQuality(1, 'avif', 'webp')).toBe(qualityRange('webp')[0]);
    expect(convertQuality(80, 'jpeg', 'webp')).toBe(80);
  });
  it('mergeSettings carries quality on a format change unless quality is set', () => {
    const s = getPreset('content').settings;
    const avif = mergeSettings(s, { format: 'avif' });
    expect(avif.quality).toBe(55);
    expect(mergeSettings(avif, { format: 'jpeg' }).quality).toBe(80);
    expect(mergeSettings(s, { format: 'avif', quality: 30 }).quality).toBe(30);
    expect(mergeSettings(avif, { mode: 'fixed' }).quality).toBe(55);
  });
});

describe('reserveName', () => {
  it('gives same-stem files in one folder distinct names, per folder', () => {
    const taken = new Set<string>();
    expect(reserveName('photo.jpg', taken)).toBe('photo.jpg');
    expect(reserveName('Photo.png', taken)).toBe('Photo-2.png');
    expect(reserveName('trip/photo.jpg', taken)).toBe('photo.jpg');
    expect(reserveName('photo.heic', taken)).toBe('photo-3.heic');
  });
});

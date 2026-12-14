import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { probe } from '../../src/core';
import type { InputFormat } from '../../src/lib/detectFormat';
import { describeMetadata, findMetadata } from '../../src/lib/metadata';

const chars = (s: string) => [...s].map((c) => c.charCodeAt(0));
const be = (n: number, bytes: number) => Array.from({ length: bytes }, (_, i) => Math.floor(n / 256 ** (bytes - 1 - i)) & 255);
const le = (n: number, bytes: number) => be(n, bytes).reverse();
const find = (bytes: ArrayLike<number>, format: InputFormat, head = bytes.length) => {
  const b = Uint8Array.from(bytes);
  return findMetadata(new Blob([b]), b.subarray(0, head), format);
};

// Written by macOS (scripts/make-metadata-fixtures.swift), so this doesn't only read what we built ourselves.
describe('files written by macOS', () => {
  it.each([
    ['full.jpg', ['location', 'camera', 'date', 'author']],
    ['full.png', ['location', 'camera', 'date', 'author', 'xmp']],
    ['full.heic', ['location', 'camera', 'date', 'author', 'xmp']],
    ['full.avif', ['location', 'camera', 'date', 'author', 'xmp']],
    ['gps.heic', ['location']],
    ['thumb.jpg', ['location', 'camera', 'date', 'author', 'thumbnail']],
    ['iptc.jpg', ['iptc', 'xmp']],
    // Has an EXIF block and Photoshop resources, with nothing personal in them.
    ['plain.jpg', undefined],
    ['plain.heic', undefined],
  ])('%s', async (name, metadata) => {
    const file = new Blob([readFileSync(`tests/assets/metadata/${name}`)]);
    expect((await probe(file)).metadata).toEqual(metadata);
  });
});

type Tag = [tag: number, type: number, count: number, value: number[]];
const text = (tag: number, s: string): Tag => [tag, 2, s.length + 1, [...chars(s), 0]];
const ratios = (tag: number, ...n: number[]): Tag => [tag, 5, n.length, n.flatMap((x) => [...le(x, 4), ...le(1, 4)])];

/** A little-endian TIFF block with these directories. */
function tiff({ main = [], details, gps, second }: { main?: Tag[]; details?: Tag[]; gps?: Tag[]; second?: Tag[] }) {
  const out = [...chars('II*\0'), ...le(8, 4)];
  const write = (tags: Tag[], links: [number, Tag[] | undefined][] = [], next?: Tag[]) => {
    const all = [...tags, ...links.filter(([, t]) => t).map(([tag]): Tag => [tag, 4, 1, [0, 0, 0, 0]])];
    const at = out.length;
    out.push(...le(all.length, 2), ...new Array(all.length * 12 + 4).fill(0));
    all.forEach(([tag, type, count, value], i) => {
      let data = value;
      const target = links.find(([t]) => t === tag)?.[1];
      if (target) data = le(write(target), 4);
      else if (value.length > 4) {
        data = le(out.length, 4);
        out.push(...value);
      }
      out.splice(at + 2 + i * 12, 12, ...le(tag, 2), ...le(type, 2), ...le(count, 4), ...data, ...new Array(4 - data.length).fill(0));
    });
    if (next) out.splice(at + 2 + all.length * 12, 4, ...le(write(next), 4));
    return at;
  };
  write(main, [[0x8769, details], [0x8825, gps]], second);
  return out;
}
const segment = (marker: number, data: number[]) => [0xff, marker, ...be(data.length + 2, 2), ...data];
const jpeg = (...segments: number[][]) => [0xff, 0xd8, ...segments.flat(), 0xff, 0xda, 0, 2, 1, 2, 0xff, 0xd9];
const exifJpeg = (t: Parameters<typeof tiff>[0]) => jpeg(segment(0xe1, [...chars('Exif\0\0'), ...tiff(t)]));

describe('EXIF', () => {
  it('counts coordinates as location, not an empty GPS block', async () => {
    const version: Tag = [0, 1, 4, [2, 3, 0, 0]];
    expect(await find(exifJpeg({ gps: [version, ratios(2, 3, 8, 20), ratios(4, 101, 41, 12)] }), 'jpeg')).toEqual(['location']);
    // Greenwich and the equator are places.
    expect(await find(exifJpeg({ gps: [ratios(2, 51, 28, 40), ratios(4, 0, 0, 0)] }), 'jpeg')).toEqual(['location']);
    for (const gps of [[version], [ratios(2, 0, 0, 0), ratios(4, 0, 0, 0)], [ratios(2, 3, 8, 20)]]) expect(await find(exifJpeg({ gps }), 'jpeg')).toEqual([]);
  });
  it('does not count blank fields, or what only describes the image', async () => {
    const orientation: Tag = [0x0112, 3, 1, [6, 0]];
    const main = [orientation, text(0x010f, '    '), text(0x0110, ''), text(0x0132, '0000:00:00 00:00:00'), text(0x013b, ' '), text(0x010e, '      ')];
    const details: Tag[] = [[0x9000, 7, 4, chars('0232')], [0xa002, 4, 1, le(6000, 4)], [0x9286, 7, 12, [...chars('ASCII\0\0\0'), 0, 0, 0, 0]]];
    expect(await find(exifJpeg({ main, details }), 'jpeg')).toEqual([]);
  });
  it('finds each kind on its own', async () => {
    expect(await find(exifJpeg({ main: [text(0x0110, 'Camera')] }), 'jpeg')).toEqual(['camera']);
    expect(await find(exifJpeg({ details: [text(0xa431, 'SN123')] }), 'jpeg')).toEqual(['camera']);
    expect(await find(exifJpeg({ details: [text(0x9003, '2026:01:02 03:04:05')] }), 'jpeg')).toEqual(['date']);
    expect(await find(exifJpeg({ main: [text(0x8298, '(c) Me')] }), 'jpeg')).toEqual(['author']);
    expect(await find(exifJpeg({ details: [[0x9286, 7, 13, chars('ASCII\0\0\0hello')]] }), 'jpeg')).toEqual(['text']);
    expect(await find(exifJpeg({ second: [[0x0201, 4, 1, le(500, 4)], [0x0202, 4, 1, le(100, 4)]] }), 'jpeg')).toEqual(['thumbnail']);
  });
});

describe('JPEG', () => {
  it('finds XMP with coordinates, Content Credentials and comments', async () => {
    const xmp = (body: string) => segment(0xe1, chars(`http://ns.adobe.com/xap/1.0/\0<x ${body}/>`));
    expect(await find(jpeg(xmp('')), 'jpeg')).toEqual(['xmp']);
    expect(await find(jpeg(xmp('exif:GPSLatitude="3,8.34N"')), 'jpeg')).toEqual(['location', 'xmp']);
    expect(await find(jpeg(xmp('exif:GPSLatitude=""')), 'jpeg')).toEqual(['xmp']);
    expect(await find(jpeg(segment(0xeb, chars('JP\0\0jumbc2pa')), segment(0xfe, chars('hi'))), 'jpeg')).toEqual(['text', 'credentials']);
  });
  it('ignores a colour profile, and anything that only looks like metadata in the image data', async () => {
    const fake = segment(0xfe, chars('not a comment'));
    expect(await find([...jpeg(segment(0xe2, chars('ICC_PROFILE\0\x01\x01x'))), ...fake], 'jpeg')).toEqual([]);
  });
});

it('PNG: finds EXIF, text and Content Credentials before the image data', async () => {
  const chunk = (type: string, data: number[]) => [...be(data.length, 4), ...chars(type), ...data, 0, 0, 0, 0];
  const png = (...chunks: number[][]) => [0x89, ...chars('PNG\r\n\x1a\n'), ...chunk('IHDR', new Array(13).fill(0)), ...chunks.flat(), ...chunk('IDAT', [1]), ...chunk('IEND', [])];
  expect(await find(png(chunk('eXIf', tiff({ main: [text(0x0110, 'Camera')] })), chunk('tEXt', chars('Author\0Me')), chunk('caBX', [1])), 'png')).toEqual(['camera', 'text', 'credentials']);
  expect(await find(png(chunk('iCCP', [1]), chunk('pHYs', [1])), 'png')).toEqual([]);
});

it('WebP: finds EXIF and XMP after the image data, beyond the part already read', async () => {
  const chunk = (type: string, data: number[]) => [...chars(type), ...le(data.length, 4), ...data, ...(data.length & 1 ? [0] : [])];
  const webp = (...chunks: number[][]) => [...chars('RIFF'), ...le(0, 4), ...chars('WEBP'), ...chunk('VP8X', new Array(10).fill(0)), ...chunk('VP8 ', new Array(5001).fill(7)), ...chunks.flat()];
  const block = tiff({ main: [text(0x0110, 'Camera')] });
  for (const exif of [block, [...chars('Exif\0\0'), ...block]]) expect(await find(webp(chunk('EXIF', exif), chunk('XMP ', chars('<x/>'))), 'webp', 100)).toEqual(['camera', 'xmp']);
  expect(await find(webp(), 'webp', 100)).toEqual([]);
});

// The file is anyone's, so it must not be able to hang or break the page.
describe('broken and hostile files', () => {
  it('never throws, however much of a file is missing or wrong', async () => {
    for (const [name, format] of [['full.jpg', 'jpeg'], ['full.png', 'png'], ['full.heic', 'heic'], ['full.avif', 'avif']] as const) {
      const b = readFileSync(`tests/assets/metadata/${name}`);
      for (let n = 0; n < b.length; n += 7) {
        await expect(find(b.subarray(0, n), format)).resolves.toBeInstanceOf(Array);
        const wrong = Uint8Array.from(b);
        wrong[n] = 0xff;
        await expect(find(wrong, format)).resolves.toBeInstanceOf(Array);
      }
    }
  });
  it('stops at directories and boxes that point at themselves or claim to be huge', async () => {
    const loop = tiff({ main: [text(0x0110, 'Camera')] });
    loop.splice(2 + 8 + 12, 4, ...le(8, 4)); // the next directory is this one
    expect(await find(jpeg(segment(0xe1, [...chars('Exif\0\0'), ...loop])), 'jpeg')).toEqual(['camera']);
    expect(await find(exifJpeg({ main: [[0x0110, 2, 0xffffffff, [1, 2, 3, 4, 5]]] }), 'jpeg')).toBeInstanceOf(Array);
    const free = Array.from({ length: 10_000 }, () => [...be(8, 4), ...chars('free')]).flat();
    expect(await find(free, 'heic')).toEqual([]);
    expect(await find([...be(0, 4), ...chars('meta')], 'heic')).toEqual([]);
  });
  it('does not stop the file from being optimised', async () => {
    const heic = readFileSync('tests/assets/metadata/full.heic');
    const file = new Blob([heic]);
    const slice = file.slice.bind(file);
    let reads = 0;
    // As when the file is moved while it's being read.
    file.slice = (...a) => (reads++ ? ({ arrayBuffer: () => Promise.reject(new DOMException('Gone', 'NotReadableError')) } as unknown as Blob) : slice(a[0], Math.min(200, a[1]!)));
    expect(await probe(file)).toEqual({ format: 'heic' });
    expect(reads).toBeGreaterThan(1);
  });
});

it('describeMetadata reads as a sentence', () => {
  expect(describeMetadata(['location'])).toBe('location');
  expect(describeMetadata(['location', 'camera', 'xmp'])).toBe('location, camera details and XMP');
});

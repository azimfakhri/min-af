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
  it('does not count coordinates that are not a place', async () => {
    const raw = (tag: number, ...pairs: [number, number][]): Tag => [tag, 5, pairs.length, pairs.flatMap(([n, d]) => [...le(n, 4), ...le(d, 4)])];
    const place = (latitude: Tag, longitude: Tag) => find(exifJpeg({ gps: [latitude, longitude] }), 'jpeg');
    const none: [number, number][] = [[0xffffffff, 0], [0xffffffff, 0], [0xffffffff, 0]];
    expect(await place(raw(2, ...none), raw(4, ...none))).toEqual([]);
    expect(await place(raw(2, [0, 0], [0, 0], [0, 0]), raw(4, [0, 0], [0, 0], [0, 0]))).toEqual([]);
    expect(await place(ratios(2, 95, 0, 0), ratios(4, 10, 0, 0))).toEqual([]);
    // Some write the seconds as 0/0, with the fraction in the minutes.
    expect(await place(raw(2, [3, 1], [834, 100], [0, 0]), raw(4, [101, 1], [4121, 100], [0, 0]))).toEqual(['location']);
  });
  it('does not count blank fields, or what only describes the image', async () => {
    const orientation: Tag = [0x0112, 3, 1, [6, 0]];
    const main = [orientation, text(0x010f, '    '), text(0x0110, ''), text(0x0132, '0000:00:00 00:00:00'), text(0x013b, ' '), text(0x010e, '      ')];
    const details: Tag[] = [[0x9000, 7, 4, chars('0232')], [0xa002, 4, 1, le(6000, 4)], [0x9286, 7, 12, [...chars('ASCII\0\0\0'), 0, 0, 0, 0]]];
    expect(await find(exifJpeg({ main, details }), 'jpeg')).toEqual([]);
  });
  it('does not count fractions of zero', async () => {
    const exposure = (top: number): Tag => [0x829a, 5, 1, [...le(top, 4), ...le(100, 4)]];
    expect(await find(exifJpeg({ details: [exposure(0)] }), 'jpeg')).toEqual([]);
    expect(await find(exifJpeg({ details: [exposure(1)] }), 'jpeg')).toEqual(['camera']);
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
    const at = (latitude: string, longitude: string) => find(jpeg(xmp(`dc:title="T" exif:GPSLatitude="${latitude}" exif:GPSLongitude="${longitude}"`)), 'jpeg');
    expect(await at('3,8.34N', '101,41.2E')).toEqual(['location', 'xmp']);
    expect(await at('51,28.6N', '0,0.0E')).toEqual(['location', 'xmp']);
    // Not filled in, or only half of it.
    for (const [latitude, longitude] of [['', ''], ['0,0.0N', '0,0.0E'], ['3,8.34N', '']]) expect(await at(latitude, longitude)).toEqual(['xmp']);
    expect(await find(jpeg(segment(0xe1, chars('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta><rdf:RDF><rdf:Description><exif:GPSLatitude>3,8N</exif:GPSLatitude><exif:GPSLongitude>101,4E</exif:GPSLongitude></rdf:Description>'))), 'jpeg')).toEqual(['location', 'xmp']);
    expect(await find(jpeg(segment(0xeb, chars('JP\0\0jumbc2pa')), segment(0xfe, chars('hi'))), 'jpeg')).toEqual(['text', 'credentials']);
  });
  it('does not count an XMP packet or IPTC block with nothing in it', async () => {
    const packet = '<x:xmpmeta xmlns:x="adobe:ns:meta/" x:xmptk="XMP Core"><rdf:RDF xmlns:rdf="http://www.w3.org/rdf#"><rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/"/></rdf:RDF></x:xmpmeta>';
    expect(await find(jpeg(segment(0xe1, chars(`http://ns.adobe.com/xap/1.0/\0${packet}`))), 'jpeg')).toEqual([]);
    const says = (body: string) => find(jpeg(segment(0xe1, chars(`http://ns.adobe.com/xap/1.0/\0${packet.replace('/></rdf:RDF>', `>${body}</rdf:Description></rdf:RDF>`)}`))), 'jpeg');
    for (const nothing of ['<dc:title/>', '<dc:creator></dc:creator>', '<dc:creator><rdf:Seq><rdf:li> </rdf:li></rdf:Seq></dc:creator>']) expect(await says(nothing)).toEqual([]);
    // Only about the image itself.
    for (const technical of ['<tiff:Orientation>1</tiff:Orientation>', '<exif:PixelXDimension>600</exif:PixelXDimension>', '<hdrgm:Version>1.0</hdrgm:Version>', '<rdf:Description tiff:Orientation="1" hdrgm:Version="1.0" exif:ColorSpace="1"/>']) expect(await says(technical)).toEqual([]);
    for (const something of ['<dc:creator><rdf:Seq><rdf:li>Me</rdf:li></rdf:Seq></dc:creator>', '<rdf:Description xmp:Rating="5"/>', "<rdf:Description tiff:Orientation='1' xmpMM:DocumentID='x'/>"]) expect(await says(something)).toEqual(['xmp']);
    const iptc = (...fields: number[][]) => segment(0xed, [...chars('Photoshop 3.0\0' + '8BIM\x04\x04\0\0'), ...be(fields.flat().length, 4), ...fields.flat()]);
    const charset = [0x1c, 1, 90, 0, 3, 0x1b, 0x25, 0x47];
    const version = [0x1c, 2, 0, 0, 2, 0, 4];
    expect(await find(jpeg(iptc(charset, version)), 'jpeg')).toEqual([]);
    expect(await find(jpeg(iptc(charset, version, [0x1c, 2, 90, 0, 4, ...chars('Town')])), 'jpeg')).toEqual(['iptc']);
  });
  it('does not count comments that programs write by themselves', async () => {
    const says = (s: string) => find(jpeg(segment(0xfe, chars(s))), 'jpeg');
    for (const s of ['CREATOR: gd-jpeg v1.0 (using IJG JPEG v80), quality = 90\n', 'Created with GIMP', 'Lavc60.3.100', '  ']) expect(await says(s)).toEqual([]);
    expect(await says('Grandma at the beach')).toEqual(['text']);
  });
  it('ignores a colour profile, and anything that only looks like metadata in the image data', async () => {
    const fake = segment(0xfe, chars('not a comment'));
    expect(await find([...jpeg(segment(0xe2, chars('ICC_PROFILE\0\x01\x01x'))), ...fake], 'jpeg')).toEqual([]);
  });
});

it('PNG: finds EXIF, text and Content Credentials before the image data', async () => {
  const chunk = (type: string, data: number[]) => [...be(data.length, 4), ...chars(type), ...data, 0, 0, 0, 0];
  const png = (...chunks: number[][]) => [0x89, ...chars('PNG\r\n\x1a\n'), ...chunk('IHDR', new Array(13).fill(0)), ...chunks.flat(), ...chunk('IDAT', [1]), ...chunk('IEND', [])];
  expect(await find(png(chunk('eXIf', tiff({ main: [text(0x0110, 'Camera')] })), chunk('tEXt', chars('Comment\0Hi')), chunk('caBX', [1])), 'png')).toEqual(['camera', 'text', 'credentials']);
  expect(await find(png(chunk('iCCP', [1]), chunk('pHYs', [1])), 'png')).toEqual([]);

  const says = (type: string, s: string) => find(png(chunk(type, chars(s))), 'png');
  expect(await says('tEXt', 'Author\0Me')).toEqual(['author']);
  expect(await says('tEXt', 'Creation Time\x002026')).toEqual(['date']);
  expect(await says('iTXt', 'Title\0\0\0en\0\0Hi')).toEqual(['text']);
  expect(await says('zTXt', 'Comment\0\0ABCDEFGHIJ')).toEqual(['text']);
  // Written by programs, or empty.
  for (const s of ['Software\0Editor', 'date:create\x002026', 'Comment\0', 'Comment\0  ', 'Comment\0Created with GIMP', 'no separator']) expect(await says('tEXt', s)).toEqual([]);
  expect(await says('iTXt', 'Title\0\0\0en\0\0')).toEqual([]);
  expect(await says('iTXt', 'Title\0\0\0')).toEqual([]);
});

it('WebP: finds EXIF and XMP after the image data, beyond the part already read', async () => {
  const chunk = (type: string, data: number[]) => [...chars(type), ...le(data.length, 4), ...data, ...(data.length & 1 ? [0] : [])];
  const webp = (...chunks: number[][]) => [...chars('RIFF'), ...le(0, 4), ...chars('WEBP'), ...chunk('VP8X', new Array(10).fill(0)), ...chunk('VP8 ', new Array(5001).fill(7)), ...chunks.flat()];
  const block = tiff({ main: [text(0x0110, 'Camera')] });
  for (const exif of [block, [...chars('Exif\0\0'), ...block]]) expect(await find(webp(chunk('EXIF', exif), chunk('XMP ', chars('<dc:title>T</dc:title>'))), 'webp', 100)).toEqual(['camera', 'xmp']);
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
  it('reads each item of a HEIC once, and only a few, however many it lists', async () => {
    const box = (type: string, ...parts: number[][]) => [...be(parts.flat().length + 8, 4), ...chars(type), ...parts.flat()];
    const infe = (id: number) => box('infe', [2, 0, 0, 0], be(id, 2), [0, 0], chars('mime'), [0], chars('application/rdf+xml\0'));
    const heic = (ids: number[], listed: number[]) => {
      const iloc = box('iloc', [0, 0, 0, 0, 0x44, 0], be(listed.length, 2), listed.flatMap((id) => [...be(id, 2), 0, 0, 0, 1, ...be(1_000_000, 4), ...be(200_000, 4)]));
      return Uint8Array.from([...box('ftyp', chars('heic')), ...box('meta', [0, 0, 0, 0], box('iinf', [0, 0, 0, 0], be(ids.length, 2), ids.flatMap(infe)), iloc)]);
    };
    const reads = async (b: Uint8Array<ArrayBuffer>) => {
      const file = new Blob([b, new Uint8Array(1_500_000)]);
      const slice = file.slice.bind(file);
      let large = 0;
      file.slice = (start, end) => {
        if (end! - start! === 200_000) large++;
        return slice(start, end);
      };
      await findMetadata(file, b.subarray(0, 16), 'heic');
      return large;
    };
    expect(await reads(heic([1], new Array(20_000).fill(1)))).toBe(1);
    const many = Array.from({ length: 1000 }, (_, i) => i + 1);
    expect(await reads(heic(many, many))).toBe(8);
  });
  it('reads text made to be slow to search in no time', async () => {
    const fill = (s: string) => chars(s.repeat(Math.ceil(250_000 / s.length)));
    const webp = (xmp: number[]) => [...chars('RIFF'), 0, 0, 0, 0, ...chars('WEBPXMP '), ...le(xmp.length, 4), ...xmp];
    for (const s of ['<', '<a', '< ', ' ', ' a', ' a:a', 'a', '<tiff:a>', '<tiff:a', ' a:a=" ', ':GPSLatitude', ':GPSLatitude>', ' tiff:a', '="']) {
      const started = performance.now();
      await find(webp(chars('<').concat(fill(s))), 'webp');
      expect(performance.now() - started, s).toBeLessThan(1000);
    }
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
  it('keeps what it had found when the rest cannot be read', async () => {
    const chunk = (type: string, data: number[]) => [...chars(type), ...le(data.length, 4), ...data];
    const b = Uint8Array.from([...chars('RIFF'), 0, 0, 0, 0, ...chars('WEBP'), ...chunk('EXIF', tiff({ main: [text(0x0110, 'Camera')] })), ...chunk('XMP ', new Array(500).fill(32))]);
    const file = new Blob([b]);
    file.slice = () => ({ arrayBuffer: () => Promise.reject(new DOMException('Gone', 'NotReadableError')) }) as unknown as Blob;
    expect(await findMetadata(file, b.subarray(0, b.length - 400), 'webp')).toEqual(['camera']);
  });
});

it('describeMetadata reads as a sentence', () => {
  expect(describeMetadata(['location'])).toBe('location');
  expect(describeMetadata(['location', 'camera', 'xmp'])).toBe('location, camera details and editing data (XMP)');
});

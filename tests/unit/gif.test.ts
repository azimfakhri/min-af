import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { probe } from '../../src/core';
import { detectFormat } from '../../src/lib/detectFormat';
import { isAnimatedGif } from '../../src/lib/gif';
import { comment, makeGif, xmp, xmpInPieces, type GifOptions } from '../gif';

const gif = (o: Partial<GifOptions> = {}) => makeGif({ width: 20, height: 10, palette: [[255, 0, 0], [0, 0, 255]], pixel: (x) => x & 1, ...o });
const ANIMATED = { code: 'unsupported', message: 'Animated GIF is not supported.' };

describe('still or animated', () => {
  it('tells them apart by the number of frames', async () => {
    expect(detectFormat(gif())).toEqual({ ok: true, format: 'gif' });
    expect(detectFormat(gif({ frames: 2 }))).toEqual({ ok: false, reason: ANIMATED.message });
    expect(await probe(new Blob([gif()]))).toEqual({ format: 'gif', width: 20, height: 10, displayWidth: 20, displayHeight: 10 });
    await expect(probe(new Blob([gif({ frames: 3 })]))).rejects.toMatchObject(ANIMATED);
    // A real one.
    await expect(probe(new Blob([readFileSync('docs/demo.gif')]))).rejects.toMatchObject(ANIMATED);
  });
  it('does not take extensions or a colour table of its own for a frame', () => {
    expect(isAnimatedGif(gif({ extra: [comment(','.repeat(600)), xmp('<x>,,,,</x>')] }))).toBe(false);
    const own = gif();
    const at = own.lastIndexOf(0x2c);
    const local = Uint8Array.from([...own.subarray(0, at + 9), 0x81, ...new Array(12).fill(0x2c), ...own.subarray(at + 10)]);
    expect(isAnimatedGif(local)).toBe(false);
  });
  it('needs more bytes until the second frame, or the end', () => {
    const two = gif({ frames: 2 });
    const second = two.lastIndexOf(0x2c);
    expect(isAnimatedGif(two.subarray(0, second))).toBeNull();
    expect(isAnimatedGif(two.subarray(0, second + 1))).toBe(true);
    const one = gif();
    expect(isAnimatedGif(one.subarray(0, one.length - 1))).toBeNull();
  });
  it('looks beyond the header when the first frame is large', async () => {
    const large = { width: 1000, height: 1500 };
    expect(gif(large).length).toBeGreaterThan(1.4e6);
    await expect(probe(new Blob([gif({ ...large, frames: 2 })]))).rejects.toMatchObject(ANIMATED);
    expect(await probe(new Blob([gif(large)]))).toMatchObject({ format: 'gif', ...large });
    // Cut short: the browser shows what there is.
    expect(await probe(new Blob([gif(large).subarray(0, 1.2e6)]))).toMatchObject({ format: 'gif' });
  });
  it('only reads on until it knows', async () => {
    const file = new Blob([gif({ width: 1000, height: 600, frames: 2 }), new Uint8Array(20e6)]);
    const slice = file.slice.bind(file);
    let most = 0;
    file.slice = (start, end) => {
      most = Math.max(most, end!);
      return slice(start, end);
    };
    await expect(probe(file)).rejects.toMatchObject(ANIMATED);
    expect(most).toBeLessThan(3e6);
  });
});

it('finds comments and XMP, but not what programs write', async () => {
  const says = async (...extra: number[][]) => (await probe(new Blob([gif({ extra })]))).metadata;
  expect(await says(comment('Grandma at the beach '.repeat(30)))).toEqual(['text']);
  expect(await says(comment('Created with GIMP'))).toBeUndefined();
  expect(await says(comment('  '))).toBeUndefined();
  const packet = (attributes: string) => `<x:xmpmeta><rdf:RDF><rdf:Description rdf:about=""${attributes}/></rdf:RDF></x:xmpmeta>`;
  for (const write of [xmp, xmpInPieces]) {
    expect(await says(write(packet('')))).toBeUndefined();
    expect(await says(write(packet(' xmp:Rating="5"')))).toEqual(['xmp']);
    // Wherever a piece ends, the text is whole again.
    for (let n = 190; n < 260; n += 7) expect(await says(write(packet(`${' '.repeat(n)}exif:GPSLatitude="3,8.34N" exif:GPSLongitude="101,41.2E"`)))).toEqual(['location', 'xmp']);
  }
});

it('copes with any broken file', async () => {
  const b = gif({ extra: [comment('hello'), xmp('<a/>')], frames: 2 });
  for (let n = 0; n < b.length; n++) {
    const wrong = Uint8Array.from(b);
    wrong[n] ^= 0xff;
    for (const bytes of [b.subarray(0, n), wrong]) await probe(new Blob([Uint8Array.from(bytes)])).catch((e: unknown) => expect(e).toMatchObject({ code: expect.stringMatching(/unsupported|too-large/) }));
  }
});

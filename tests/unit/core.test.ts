import { describe, expect, it } from 'vitest';
import { createOptimizer, OptimizeError, PRESETS, resolveSettings } from '../../src/core';
import { readDimensions, readOrientation } from '../../src/lib/dimensions';
import { Pool } from '../../src/lib/pipeline';
import { CANCELLED, CODEC_LOAD_FAILED, DECODE_FAILED, failureError, OUT_OF_MEMORY, TOO_MANY_MEGAPIXELS, WORKER_START_FAILED, workerFailure, type Failure, type JobRequest } from '../../src/workers/protocol';

describe('readDimensions', () => {
  it('reads JPEG SOF after APP segments', () => {
    const b = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, 0x0f, 0xa0, 0x17, 0x70, 3, 0, 0]);
    expect(readDimensions(b, 'jpeg')).toEqual({ width: 6000, height: 4000 });
  });
  it('reads PNG IHDR', () => {
    const b = new Uint8Array(24);
    b.set([0, 0, 7, 8], 16);
    b.set([0, 0, 3, 0xf4], 20);
    expect(readDimensions(b, 'png')).toEqual({ width: 1800, height: 1012 });
  });
  it('reads WebP VP8X', () => {
    const b = new Uint8Array(30);
    b.set([...'RIFF'].map((c) => c.charCodeAt(0)), 0);
    b.set([...'WEBPVP8X'].map((c) => c.charCodeAt(0)), 8);
    b.set([0x57, 0x02, 0x00], 24); // 600-1
    b.set([0x50, 0x01, 0x00], 27); // 337-1
    expect(readDimensions(b, 'webp')).toEqual({ width: 600, height: 337 });
  });

  it('reads the largest HEIC ispe (skipping tile/thumbnail extents)', () => {
    const ispe = (w: number, h: number) => {
      const box = new Uint8Array(20);
      const v = new DataView(box.buffer);
      v.setUint32(0, 20);
      box.set([...'ispe'].map((c) => c.charCodeAt(0)), 4);
      v.setUint32(12, w);
      v.setUint32(16, h);
      return box;
    };
    const b = new Uint8Array(100);
    b.set(ispe(512, 512), 10);
    b.set(ispe(4032, 3024), 40);
    b.set(ispe(320, 240), 70);
    expect(readDimensions(b, 'heic')).toEqual({ width: 4032, height: 3024 });
    expect(readDimensions(new Uint8Array(40), 'heic')).toBeNull();
  });
});

describe('readOrientation', () => {
  it('finds the EXIF orientation in a JPEG header', () => {
    const tiff = [0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0];
    const body = [...'Exif'].map((c) => c.charCodeAt(0)).concat([0, 0], tiff);
    const app1 = [0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 0xff, ...body];
    expect(readOrientation(new Uint8Array([0xff, 0xd8, ...app1, 0xff, 0xda]))).toBe(6);
    expect(readOrientation(new Uint8Array([0xff, 0xd8, 0xff, 0xda]))).toBe(1);
    expect(readOrientation(new Uint8Array([0x89, 0x50]))).toBe(1);
  });
});

describe('resolveSettings', () => {
  it('accepts aspect limits as numbers or strings and validates them', () => {
    expect(resolveSettings({ minAspect: '4:3', cropPosition: 'top' })).toMatchObject({ minAspect: 4 / 3, cropPosition: 'top', maxWidth: 1600 });
    expect(resolveSettings({ maxAspect: 16 / 9 }).maxAspect).toBeCloseTo(1.7778);
    expect(() => resolveSettings({ minAspect: '16:9', maxAspect: '4:3' })).toThrow(/larger than maxAspect/);
    expect(() => resolveSettings({ minAspect: 'tall' })).toThrow(TypeError);
    expect('minAspect' in resolveSettings({ minAspect: undefined })).toBe(true);
  });

  it('starts from the preset and applies overrides', () => {
    const s = resolveSettings({ preset: 'og', quality: 70 });
    expect(s).toMatchObject({ maxWidth: 1200, maxHeight: 630, fit: 'cover', quality: 70, opaqueFormat: 'jpeg' });
  });
  it('ignores undefined fields except explicit size limits', () => {
    expect(resolveSettings({ preset: 'og', quality: undefined }).quality).toBe(82);
    expect(resolveSettings({ preset: 'content', maxWidth: undefined }).maxWidth).toBeUndefined();
  });
  it('rejects invalid srcset widths', () => {
    expect(resolveSettings({ srcset: [600, 1200] }).srcset).toEqual([600, 1200]);
    for (const srcset of [[], [0], [Number.NaN], [600.5], [30000]]) expect(() => resolveSettings({ srcset })).toThrow(/srcset needs/);
  });
  it.each([
    ['preset', 'wordpres'],
    ['fit', 'contain'],
    ['format', 'gif'],
    ['opaqueFormat', 'avif'],
    ['mode', 'smrt'],
    ['cropPosition', 'middle'],
  ])('rejects an unknown %s', (key, value) => {
    expect(() => resolveSettings({ [key]: value })).toThrow(TypeError);
    expect(() => resolveSettings({ [key]: value })).toThrow(new RegExp(`^${key} must be one of: `));
  });
  it('accepts every built-in preset', () => {
    for (const p of PRESETS) expect(resolveSettings({ preset: p.id })).toEqual(p.settings);
  });
  it('accepts sizes the UI does not, which are harmless', () => {
    expect(resolveSettings({ maxWidth: 99_999, maxHeight: 1333.5 })).toMatchObject({ maxWidth: 99_999, maxHeight: 1333.5 });
  });
  it('accepts cover with a size cleared, which the UI can produce', () => {
    expect(resolveSettings({ preset: 'og', maxHeight: undefined }).fit).toBe('cover');
  });
  it('defaults to the content preset', () => {
    expect(resolveSettings().maxWidth).toBe(1600);
  });
  it('moves the preset quality to the AVIF scale unless quality is given', () => {
    expect(resolveSettings({ format: 'avif' }).quality).toBe(55);
    expect(resolveSettings({ format: 'avif', quality: 70 }).quality).toBe(70);
  });
});

/** Fake worker: replies after `release(id)` is called. */
class FakeWorker {
  static all: FakeWorker[] = [];
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  job: JobRequest | null = null;
  terminated = false;
  constructor() {
    FakeWorker.all.push(this);
  }
  onmessageerror: (() => void) | null = null;
  postMessage(job: JobRequest) {
    this.job = job;
  }
  terminate() {
    this.terminated = true;
  }
  finish(extra: object = {}) {
    const id = this.job!.id;
    this.job = null;
    this.onmessage?.({ data: { id, ok: false, code: 'failed', error: 'done', ...extra } } as MessageEvent);
  }
  ready() {
    this.onmessage?.({ data: { ready: true } } as MessageEvent);
  }
  crash() {
    this.onerror?.({ preventDefault() {} } as ErrorEvent);
  }
}

const job = (id: string) => ({ id, file: new Blob(), inputFormat: 'jpeg', settings: resolveSettings() }) as JobRequest;
const busy = () => FakeWorker.all.filter((w) => w.job && !w.terminated).map((w) => w.job!.id);

describe('Pool', () => {
  it('reports a job that cannot be sent, and carries on', async () => {
    FakeWorker.all = [];
    let fail = true;
    class Full extends FakeWorker {
      postMessage(j: JobRequest) {
        if (fail) throw new RangeError('Array buffer allocation failed');
        super.postMessage(j);
      }
    }
    const pool = new Pool({ concurrency: 1, workerFactory: () => new Full() as unknown as Worker });
    const first = pool.run(job('a'), 1).catch((e: unknown) => ({ threw: String(e) }));
    const outcome = await Promise.race([first, new Promise((done) => setTimeout(() => done('never settled'), 50))]);
    expect(outcome).toMatchObject({ ok: false, ...OUT_OF_MEMORY });
    fail = false;
    void pool.run(job('b'), 1);
    expect(busy()).toEqual(['b']);
  });

  it('starts one worker at a time', () => {
    FakeWorker.all = [];
    const pool = new Pool({ concurrency: 3, budgetMP: 500, workerFactory: () => new FakeWorker() as unknown as Worker });
    for (const id of ['a', 'b', 'c']) void pool.run(job(id), 1);
    expect(busy()).toEqual(['a']);
    FakeWorker.all[0].ready();
    expect(busy()).toEqual(['a', 'b']);
    FakeWorker.all[1].ready();
    expect(busy()).toEqual(['a', 'b', 'c']);
  });

  it('moves on when a starting worker fails to load', async () => {
    FakeWorker.all = [];
    const pool = new Pool({ concurrency: 2, budgetMP: 500, workerFactory: () => new FakeWorker() as unknown as Worker });
    const first = pool.run(job('a'), 1);
    void pool.run(job('b'), 1);
    FakeWorker.all[0].crash();
    expect(await first).toMatchObject({ ok: false, ...WORKER_START_FAILED });
    expect(busy()).toEqual(['b']);
  });

  it('respects concurrency and the megapixel budget', async () => {
    FakeWorker.all = [];
    const pool = new Pool({ concurrency: 3, budgetMP: 50, workerFactory: () => new FakeWorker() as unknown as Worker });
    const done: string[] = [];
    for (const [id, mp] of [['a', 24], ['b', 24], ['c', 24], ['d', 1]] as const) pool.run(job(id), mp).then(() => done.push(id));
    FakeWorker.all[0].ready();
    expect(busy()).toEqual(['a', 'b']); // c would exceed 50 MP; d waits behind it (FIFO)
    FakeWorker.all.find((w) => w.job?.id === 'a')!.finish();
    await Promise.resolve();
    FakeWorker.all[1].ready();
    expect(busy().sort()).toEqual(['b', 'c', 'd']);
  });
  it('runs an over-budget job alone', () => {
    FakeWorker.all = [];
    const pool = new Pool({ concurrency: 2, budgetMP: 10, workerFactory: () => new FakeWorker() as unknown as Worker });
    pool.run(job('huge'), 100);
    pool.run(job('small'), 1);
    expect(busy()).toEqual(['huge']);
  });
  it('cancels queued and running jobs', async () => {
    FakeWorker.all = [];
    const pool = new Pool({ concurrency: 1, workerFactory: () => new FakeWorker() as unknown as Worker });
    const a = pool.run(job('a'));
    const b = pool.run(job('b'));
    pool.cancel('b');
    expect(await b).toMatchObject({ ok: false, ...CANCELLED });
    pool.cancel('a');
    expect(await a).toMatchObject({ ok: false, ...CANCELLED });
    expect(FakeWorker.all[0].terminated).toBe(true);
  });
  const pool1 = () => {
    FakeWorker.all = [];
    return new Pool({ concurrency: 1, workerFactory: () => new FakeWorker() as unknown as Worker });
  };
  it('does not respawn a worker that fails to load', async () => {
    const pool = pool1();
    const a = pool.run(job('a'));
    FakeWorker.all[0].crash();
    expect(await a).toMatchObject({ ok: false, ...WORKER_START_FAILED });
    expect(FakeWorker.all).toHaveLength(1); // no job, so no replacement
    expect(FakeWorker.all[0].terminated).toBe(true);
    const b = pool.run(job('b')); // a later job tries again
    expect(FakeWorker.all).toHaveLength(2);
    FakeWorker.all[1].crash();
    expect(await b).toMatchObject(WORKER_START_FAILED);
  });
  it('gives each queued job one worker when workers keep failing', async () => {
    const pool = pool1();
    const runs = [pool.run(job('a')), pool.run(job('b'))];
    FakeWorker.all[0].crash();
    FakeWorker.all[1].crash();
    expect(await Promise.all(runs)).toMatchObject([{ id: 'a', ok: false }, { id: 'b', ok: false }]);
    expect(FakeWorker.all).toHaveLength(2);
  });
  it('reports a crash after the worker started as out of memory', async () => {
    const pool = pool1();
    const a = pool.run(job('a'));
    FakeWorker.all[0].ready();
    FakeWorker.all[0].crash();
    expect(await a).toMatchObject({ ok: false, ...OUT_OF_MEMORY });
  });
  it('ignores the ready message for job state', () => {
    const pool = pool1();
    pool.run(job('a'));
    pool.run(job('b'));
    FakeWorker.all[0].ready();
    expect(busy()).toEqual(['a']);
  });
  it('replaces a worker after a fatal failure, but keeps it after a normal one', async () => {
    const pool = pool1();
    const a = pool.run(job('a'));
    const b = pool.run(job('b'));
    FakeWorker.all[0].finish();
    await a;
    expect(FakeWorker.all).toHaveLength(1);
    expect(busy()).toEqual(['b']);
    FakeWorker.all[0].finish({ fatal: true });
    await b;
    expect(FakeWorker.all[0].terminated).toBe(true);
    pool.run(job('c'));
    expect(FakeWorker.all).toHaveLength(2);
    expect(busy()).toEqual(['c']);
  });
  it('fails the job when the response cannot be read', async () => {
    const pool = pool1();
    const a = pool.run(job('a'));
    FakeWorker.all[0].onmessageerror!();
    expect(await a).toMatchObject({ ok: false, error: expect.stringContaining('Could not read') });
  });
});

describe('workerFailure', () => {
  it.each([
    'Failed to fetch',
    'Failed to fetch dynamically imported module: https://x/assets/avif.js',
    'error loading dynamically imported module: https://x/assets/avif.js',
    'Importing a module script failed.',
    'NetworkError when attempting to fetch resource.',
    'Load failed',
  ])('reports a codec that could not download: %s', (msg) => {
    expect(workerFailure(new TypeError(msg))).toEqual(CODEC_LOAD_FAILED);
  });
  it('does not treat a failed WASM download as a crash', () => {
    expect(workerFailure(new WebAssembly.RuntimeError('Aborted(both async and sync fetching of the wasm failed)'))).toEqual(CODEC_LOAD_FAILED);
  });
  it('marks WASM traps and out-of-memory errors as fatal', () => {
    expect(workerFailure(new WebAssembly.RuntimeError('unreachable'))).toMatchObject({ code: 'memory', fatal: true, error: expect.stringMatching(/out of memory/) });
    expect(workerFailure(new RangeError('Out of memory at ImageData creation'))).toEqual({ ...OUT_OF_MEMORY, fatal: true });
  });
  it('keeps other errors, and the worker', () => {
    expect(workerFailure(new Error('The source image could not be decoded.'))).toEqual(DECODE_FAILED);
    expect(workerFailure(new Error('nope'))).toEqual({ code: 'failed', error: 'nope' });
  });
  it('keeps the code of our own errors, whatever they say', () => {
    expect(workerFailure(failureError(TOO_MANY_MEGAPIXELS))).toEqual(TOO_MANY_MEGAPIXELS);
    expect(workerFailure(new OptimizeError('failed', 'decode: out of memory'))).toEqual({ code: 'failed', error: 'decode: out of memory' });
  });
  it('knows our errors from a second copy of the module', () => {
    const copy = Object.assign(new Error(TOO_MANY_MEGAPIXELS.error), { name: 'OptimizeError', code: 'too-large' });
    expect(copy).not.toBeInstanceOf(OptimizeError);
    expect(workerFailure(copy)).toEqual(TOO_MANY_MEGAPIXELS);
  });
});

describe('optimizer errors', () => {
  const opt = (reply: Failure) =>
    createOptimizer({
      workerFactory: () => {
        const w = new FakeWorker();
        w.postMessage = (j: JobRequest) => queueMicrotask(() => w.onmessage?.({ data: { id: j.id, ok: false, ...reply } } as MessageEvent));
        return w as unknown as Worker;
      },
    });
  const jpeg = new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], 'a.jpg');
  it('passes on the code and message of a failure', async () => {
    for (const failure of [OUT_OF_MEMORY, WORKER_START_FAILED, { code: 'decode', error: 'Any text.' } as const]) {
      const error = await opt(failure).optimize(jpeg).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(OptimizeError);
      expect(error).toMatchObject({ code: failure.code, message: failure.error });
    }
  });
  it('gives a failure without a code, from an older self-hosted worker, a valid one', async () => {
    await expect(opt({ error: 'Old.' } as Failure).optimize(jpeg)).rejects.toMatchObject({ code: 'failed', message: 'Old.' });
  });
  it('does not start a job when aborted during the probe', async () => {
    FakeWorker.all = [];
    const o = createOptimizer({ workerFactory: () => new FakeWorker() as unknown as Worker });
    const ctl = new AbortController();
    const p = o.optimize(jpeg, {}, { signal: ctl.signal });
    ctl.abort();
    await expect(p).rejects.toMatchObject({ code: 'cancelled' });
    expect(FakeWorker.all).toHaveLength(0);
  });
  it('rejects numeric settings out of range', () => {
    for (const bad of [{ quality: 0 }, { quality: 101 }, { quality: NaN }, { maxWidth: -5 }, { maxHeight: 0 }, { targetKB: -1 }, { targetKB: Infinity }, { ssimTarget: 2 }]) {
      expect(() => resolveSettings(bad)).toThrow(TypeError);
    }
    expect(resolveSettings({ quality: 1, maxWidth: 1, targetKB: 1, ssimTarget: 1 })).toMatchObject({ quality: 1 });
    expect(resolveSettings({ maxWidth: undefined }).maxWidth).toBeUndefined();
  });
  it('runs jobs with a concurrency below one', () => {
    FakeWorker.all = [];
    new Pool({ concurrency: 0, workerFactory: () => new FakeWorker() as unknown as Worker }).run(job('a'));
    expect(busy()).toEqual(['a']);
  });
  it('limits the number of srcset widths', () => {
    expect(() => resolveSettings({ srcset: Array.from({ length: 13 }, (_, i) => 100 + i) })).toThrow(/at most 12/);
    expect(resolveSettings({ srcset: Array.from({ length: 12 }, (_, i) => 100 + i) }).srcset).toHaveLength(12);
  });
});

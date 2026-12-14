import { describe, expect, it, vi } from 'vitest';
import { createOptimizer, type Probe, type Optimizer, type OptimizeResult } from '../../src/core';
import { exportImage } from '../../src/core/exportImage';
import type { JobRequest } from '../../src/workers/protocol';
import { parseWidths, srcsetHtml, variantWidths } from '../../src/lib/srcset';

describe('variantWidths', () => {
  it('keeps widths clearly below the full size, then the full size', () => {
    expect(variantWidths(2400)).toEqual([600, 1200, 1800, 2400]);
    expect(variantWidths(1600)).toEqual([600, 1200, 1600]);
    expect(variantWidths(1300)).toEqual([600, 1300]); // 1200 is within 10 % of 1300
    expect(variantWidths(500)).toEqual([500]);
    expect(variantWidths(1000, [800, 400, 400, 0, 2.5])).toEqual([400, 800, 1000]);
  });
});

describe('parseWidths', () => {
  it('parses lists with commas, spaces and w suffixes', () => {
    expect(parseWidths('1200, 600 1800w')).toEqual([600, 1200, 1800]);
    expect(parseWidths('600,600')).toEqual([600]);
  });
  it('rejects empty or invalid input', () => {
    expect(parseWidths('  ')).toBeNull();
    expect(parseWidths('600, big')).toBeNull();
    expect(parseWidths('0')).toBeNull();
    expect(parseWidths('12, 600')).toBeNull(); // below MIN_SRCSET_WIDTH
    expect(parseWidths('600.5')).toBeNull();
    expect(parseWidths(Array.from({ length: 13 }, (_, i) => 100 + i).join())).toBeNull(); // too many
    expect(parseWidths(Array.from({ length: 13 }, () => 100).join())).toEqual([100]); // duplicates don't count
  });
});

describe('srcsetHtml', () => {
  const webp = {
    mime: 'image/webp',
    candidates: [
      { name: 'my photo-600w.webp', width: 600, height: 400 },
      { name: 'my photo-1200w.webp', width: 1200, height: 800 },
    ],
  };
  it('builds an <img srcset> for one format', () => {
    expect(srcsetHtml([webp], { sizes: '(min-width: 800px) 50vw, 100vw', alt: 'A "cat"' })).toBe(
      '<img src="my%20photo-1200w.webp" srcset="my%20photo-600w.webp 600w, my%20photo-1200w.webp 1200w" ' +
        'sizes="(min-width: 800px) 50vw, 100vw" width="1200" height="800" alt="A &quot;cat&quot;" loading="lazy" decoding="async">',
    );
  });
  it('builds a <picture> with the last source as the <img> fallback', () => {
    const jpeg = { mime: 'image/jpeg', candidates: webp.candidates.map((c) => ({ ...c, name: c.name.replace('webp', 'jpg') })) };
    const html = srcsetHtml([webp, jpeg], { base: '/img/' });
    expect(html.split('\n')).toEqual([
      '<picture>',
      '  <source type="image/webp" srcset="/img/my%20photo-600w.webp 600w, /img/my%20photo-1200w.webp 1200w" sizes="100vw">',
      '  <img src="/img/my%20photo-1200w.jpg" srcset="/img/my%20photo-600w.jpg 600w, /img/my%20photo-1200w.jpg 1200w" sizes="100vw" width="1200" height="800" alt="" loading="lazy" decoding="async">',
      '</picture>',
    ]);
  });
  it('omits srcset/sizes for a single candidate', () => {
    expect(srcsetHtml([{ mime: 'image/webp', candidates: [webp.candidates[0]] }])).toBe(
      '<img src="my%20photo-600w.webp" width="600" height="400" alt="" loading="lazy" decoding="async">',
    );
  });
});

/**
 * Fake encoder worker: a 3000×2000 source; Auto → WebP. `transparent` makes JPEG → PNG. `shrinkTo` is the width target
 * mode has to shrink the full size to. Every job it's given goes in `jobs`; `hold` leaves encodes unanswered, except
 * one of `failWidth`, which fails.
 */
function fakeWorker({ transparent = false, shrinkTo = Infinity, hold = false, failWidth = 0 } = {}, jobs: JobRequest[] = []) {
  const px = (width: number, height: number) => ({ img: { width, height, data: new Uint8ClampedArray(4) } as unknown as ImageData, notes: [] });
  return class {
    onmessage: ((e: MessageEvent) => void) | null = null;
    onerror = null;
    constructor() {
      queueMicrotask(() => this.onmessage?.({ data: { ready: true } } as MessageEvent));
    }
    postMessage(job: JobRequest) {
      jobs.push(job);
      const s = job.settings;
      let res: object;
      if (job.kind === 'resize') {
        const width = Math.min(s.maxWidth ?? 3000, 3000);
        const height = s.fit === 'cover' && s.maxHeight ? s.maxHeight : Math.round((width * 2) / 3);
        const sizes = variantWidths(width, job.widths).map((w) => px(w, Math.round((w * height) / width)));
        res = { id: job.id, ok: true, kind: 'resize', inWidth: 3000, inHeight: 2000, sizes, alpha: transparent, fewColors: transparent, ms: 3000 };
      } else {
        const { img, size } = job.source!;
        if (img.width === failWidth) {
          queueMicrotask(() => this.onmessage?.({ data: { id: job.id, ok: false, code: 'memory', error: 'out of memory' } } as MessageEvent));
          return;
        }
        if (hold) return;
        const from = size ?? img;
        const width = Math.min(from.width, shrinkTo);
        const height = Math.round((from.height * width) / from.width);
        const format = s.format === 'auto' ? 'webp' : s.format === 'jpeg' && transparent ? 'png' : s.format;
        res = { id: job.id, ok: true, kind: 'encode', buffer: new ArrayBuffer(width), format, inWidth: 3000, inHeight: 2000, width, height, fallback: false, notes: [], ms: 1 };
      }
      queueMicrotask(() => this.onmessage?.({ data: res } as MessageEvent));
    }
    terminate() {}
  };
}

const info: Probe = { format: 'jpeg', width: 3000, height: 2000 };
const file = new File([new Uint8Array(10)], 'my photo.jpg');
const names = (rs: { file: File }[]) => rs.map((r) => r.file.name);

describe('optimizer.srcset', () => {
  const make = (transparent = false, options: Parameters<typeof fakeWorker>[0] = {}, jobs: JobRequest[] = []) => {
    const W = fakeWorker({ transparent, ...options }, jobs);
    return createOptimizer({ workerFactory: () => new W() as unknown as Worker });
  };
  it('exports each width below the full size, named by width, in one format', async () => {
    const r = await make().srcset(file, { maxWidth: 1600, srcset: [600, 1200, 1800] }, { probe: info });
    expect(names(r.variants)).toEqual(['my photo-600w.webp', 'my photo-1200w.webp', 'my photo-1600w.webp']);
    expect(r.fallback).toBeUndefined();
    expect(r.html()).toContain('srcset="my%20photo-600w.webp 600w, my%20photo-1200w.webp 1200w, my%20photo-1600w.webp 1600w"');
  });
  it('keeps the crop for cover presets', async () => {
    const r = await make().srcset(file, { preset: 'og', srcset: [600] }, { probe: info });
    expect(r.variants.map((v) => [v.width, v.height])).toEqual([[600, 315], [1200, 630]]);
  });
  it('adds a JPEG fallback set and a <picture>', async () => {
    const r = await make().srcset(file, { maxWidth: 1600, format: 'avif', srcset: [600], srcsetFallback: true }, { probe: info });
    expect(names(r.variants)).toEqual(['my photo-600w.avif', 'my photo-1600w.avif']);
    expect(names(r.fallback!)).toEqual(['my photo-600w.jpg', 'my photo-1600w.jpg']);
    expect(r.html().split('\n')[1]).toMatch(/^ {2}<source type="image\/avif"/);
  });
  it('skips the fallback when the output is JPEG, or the JPEG would come back in the same format', async () => {
    expect((await make().srcset(file, { format: 'jpeg', srcset: [600], srcsetFallback: true }, { probe: info })).fallback).toBeUndefined();
    const t = await make(true).srcset(file, { format: 'png', srcset: [600], srcsetFallback: true }, { probe: info });
    expect(t.fallback).toBeUndefined();
    expect(t.variants.every((v) => v.format === 'png')).toBe(true);
  });
  it('decodes once, then encodes every width of both sets from pixels', async () => {
    const jobs: JobRequest[] = [];
    await make(false, {}, jobs).srcset(file, { maxWidth: 1600, srcset: [600, 1200], srcsetFallback: true }, { probe: info });
    expect(jobs.filter((j) => !j.source).map((j) => j.kind)).toEqual(['resize']);
    expect(jobs.filter((j) => j.source)).toHaveLength(6);
  });
  it('target mode: widths and the fallback follow a full size that had to shrink', async () => {
    const r = await make(false, { shrinkTo: 1000 }).srcset(file, { maxWidth: 1600, format: 'webp', mode: 'target', targetKB: 20, srcset: [600, 950, 1200], srcsetFallback: true }, { probe: info });
    expect(r.variants.map((v) => v.width)).toEqual([600, 1000]);
    expect(r.fallback!.map((v) => v.width)).toEqual([600, 1000]);
  });
  it('cancels every width', async () => {
    const jobs: JobRequest[] = [];
    const ctl = new AbortController();
    const run = make(false, { hold: true }, jobs).srcset(file, { maxWidth: 1600, srcset: [600, 1200] }, { probe: info, signal: ctl.signal });
    await vi.waitFor(() => expect(jobs.some((j) => j.source)).toBe(true));
    ctl.abort();
    await expect(run).rejects.toMatchObject({ code: 'cancelled' });
    const started = jobs.length;
    await new Promise((done) => setTimeout(done, 10));
    expect(jobs).toHaveLength(started);
  });
  it('finishes one image before starting the next, so pixels do not pile up', async () => {
    const jobs: JobRequest[] = [];
    const W = fakeWorker({}, jobs);
    const o = createOptimizer({ concurrency: 1, workerFactory: () => new W() as unknown as Worker });
    await Promise.all([1, 2, 3].map(() => o.srcset(file, { maxWidth: 1600, srcset: [600, 1200] }, { probe: info })));
    expect(jobs.map((j) => (j.source ? 'e' : 'R')).join('')).toBe('ReeeReeeReee');
  });
  it('holds the budget for resized pixels until they are encoded', async () => {
    const jobs: JobRequest[] = [];
    const W = fakeWorker({ hold: true }, jobs);
    // 6 MP sources and outputs: one image's source fits in the budget, but not next to another image's pixels.
    const o = createOptimizer({ concurrency: 8, budgetMP: 10, workerFactory: () => new W() as unknown as Worker });
    for (let n = 0; n < 4; n++) o.srcset(file, { maxWidth: undefined, srcset: [600] }, { probe: info }).catch(() => {});
    await new Promise((done) => setTimeout(done, 30));
    expect(jobs.filter((j) => !j.source)).toHaveLength(1);
    o.dispose();
  });
  it('stops the other widths when one fails', async () => {
    const jobs: JobRequest[] = [];
    const W = fakeWorker({ hold: true, failWidth: 1600 }, jobs);
    let stopped = 0;
    class Counted extends W {
      terminate() {
        stopped++;
      }
    }
    const o = createOptimizer({ concurrency: 2, workerFactory: () => new Counted() as unknown as Worker });
    await expect(o.srcset(file, { maxWidth: 1600, srcset: [300, 600, 900, 1200], srcsetFallback: true }, { probe: info })).rejects.toMatchObject({ code: 'memory' });
    await new Promise((done) => setTimeout(done, 30));
    const started = jobs.filter((j) => j.source).length;
    expect(started).toBeLessThanOrEqual(3);
    expect(stopped).toBeGreaterThan(0);
  });
  it('counts the shared decode and resize in the full-size result', async () => {
    const r = await make().srcset(file, { maxWidth: 1600, srcset: [600] }, { probe: info });
    expect(r.variants.map((v) => v.ms)).toEqual([1, 3001]);
  });
});

describe('exportImage', () => {
  const result = (name: string) => ({ file: new File([], name) }) as OptimizeResult;
  const optimizer = (fallback?: OptimizeResult[]) =>
    ({
      optimize: async () => result('a.webp'),
      srcset: async () => ({ variants: [result('a-600w.webp'), result('a-1200w.webp')], fallback, html: () => '' }),
    }) as unknown as Optimizer;

  it('gives one file without srcset', async () => {
    const r = await exportImage(optimizer(), file, {});
    expect(r.main.file.name).toBe('a.webp');
    expect(r.files).toEqual([r.main.file]);
    expect(r.set).toBeNull();
  });
  it('gives every width and then the fallback, with the full size as the main file', async () => {
    const r = await exportImage(optimizer([result('a-600w.jpg'), result('a-1200w.jpg')]), file, { srcset: [600] });
    expect(r.main.file.name).toBe('a-1200w.webp');
    expect(r.files.map((f) => f.name)).toEqual(['a-600w.webp', 'a-1200w.webp', 'a-600w.jpg', 'a-1200w.jpg']);
    expect((await exportImage(optimizer(), file, { srcset: [600] })).files).toHaveLength(2);
  });
});

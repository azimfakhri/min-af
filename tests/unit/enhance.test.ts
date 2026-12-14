import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enhance } from '../../src/integrations/enhance';
import type { JobRequest } from '../../src/workers/protocol';
import { makeGif } from '../gif';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
const photo = (name = 'a.jpg') => new File([JPEG], name, { type: 'image/jpeg' });

class FakeForm extends EventTarget {
  requestSubmit = vi.fn();
}

class FakeInput extends EventTarget {
  files: File[] = [];
  form = new FakeForm();
  attrs = new Set<string>();
  setAttribute(name: string) {
    this.attrs.add(name);
  }
  removeAttribute(name: string) {
    this.attrs.delete(name);
  }
  pick(...files: File[]) {
    this.files = files;
    this.dispatchEvent(new Event('change', { bubbles: true }));
  }
}

/** Fake worker that answers when `release()` is called. */
function setup() {
  const held: (() => void)[] = [];
  const release = () => {
    for (const f of held.splice(0)) f();
  };
  class W {
    onmessage: ((e: MessageEvent) => void) | null = null;
    postMessage(job: JobRequest) {
      held.push(() =>
        this.onmessage?.({
          data: { id: job.id, ok: true, kind: 'encode', buffer: new ArrayBuffer(1), format: 'webp', inWidth: 1, inHeight: 1, width: 1, height: 1, fallback: false, notes: [], ms: 1 },
        } as MessageEvent),
      );
    }
    terminate() {}
  }
  return { pool: { workerFactory: () => new W() as unknown as Worker }, release, jobs: () => held.length };
}

const flush = () => new Promise((r) => setTimeout(r, 5));
const make = () => new FakeInput();
const asInput = (i: FakeInput) => i as unknown as HTMLInputElement;

describe('enhance', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'DataTransfer',
      class {
        files: File[] = [];
        items = { add: (f: File) => this.files.push(f) };
      },
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('replaces the files and fires change', async () => {
    const input = make();
    const { pool, release } = setup();
    const h = enhance(asInput(input), { pool });
    const seen = vi.fn();
    input.addEventListener('change', seen);
    input.pick(photo());
    expect(seen).not.toHaveBeenCalled();
    expect(input.attrs.has('data-optimizing')).toBe(true);
    await flush();
    release();
    await h.ready();
    expect(input.files.map((f) => f.name)).toEqual(['a.webp']);
    expect(seen).toHaveBeenCalledTimes(1);
    expect(input.attrs.has('data-optimizing')).toBe(false);
  });

  it('a new selection without images cancels the batch', async () => {
    const input = make();
    const { pool, release } = setup();
    const h = enhance(asInput(input), { pool });
    input.pick(photo());
    await flush();
    const pdf = new File(['x'], 'doc.pdf', { type: 'application/pdf' });
    input.pick(pdf);
    expect(input.attrs.has('data-optimizing')).toBe(false);
    release();
    await h.ready();
    expect(input.files).toEqual([pdf]);
  });

  it('does not write over a selection that changed without a change event', async () => {
    const input = make();
    const { pool, release } = setup();
    const h = enhance(asInput(input), { pool });
    const seen = vi.fn();
    input.addEventListener('change', seen);
    input.pick(photo());
    await flush();
    input.files = []; // form.reset()
    release();
    await h.ready();
    expect(input.files).toEqual([]);
    expect(seen).not.toHaveBeenCalled();
    expect(input.attrs.has('data-optimizing')).toBe(false);
  });

  it('a throwing callback does not wedge the input or block a held submit', async () => {
    const input = make();
    const { pool, release } = setup();
    const errors: unknown[] = [];
    const onError = (e: unknown) => errors.push(e);
    process.on('uncaughtException', onError);
    const boom = () => {
      throw new Error('host bug');
    };
    const h = enhance(asInput(input), { pool, onProgress: boom, onDone: boom });
    input.pick(photo());
    const submit = Object.assign(new Event('submit', { cancelable: true }), { submitter: null });
    input.form.dispatchEvent(submit);
    expect(submit.defaultPrevented).toBe(true);
    await flush();
    release();
    await h.ready();
    await flush();
    process.off('uncaughtException', onError);
    expect(input.files.map((f) => f.name)).toEqual(['a.webp']);
    expect(input.attrs.has('data-optimizing')).toBe(false);
    expect(input.form.requestSubmit).toHaveBeenCalledTimes(1);
    expect(errors.length).toBeGreaterThan(0);
  });

  it('holds one submit however many arrive during a batch', async () => {
    const input = make();
    const { pool, release } = setup();
    const h = enhance(asInput(input), { pool });
    input.pick(photo());
    for (let i = 0; i < 2; i++) input.form.dispatchEvent(Object.assign(new Event('submit', { cancelable: true }), { submitter: null }));
    await flush();
    release();
    await h.ready();
    await flush();
    expect(input.form.requestSubmit).toHaveBeenCalledTimes(1);
  });

  it('keeps files it cannot optimise, in order, and reports the images among them', async () => {
    const input = make();
    const { pool, release } = setup();
    const onError = vi.fn();
    const onProgress = vi.fn();
    const onDone = vi.fn();
    const h = enhance(asInput(input), { pool, onError, onProgress, onDone });
    const pdf = new File(['x'], 'doc.pdf', { type: 'application/pdf' });
    const fake = new File(['BM, a bitmap'], 'fake.jpg', { type: 'image/jpeg' });
    input.pick(fake, pdf, photo());
    await flush();
    release();
    await h.ready();
    expect(input.files.map((f) => f.name)).toEqual(['fake.jpg', 'doc.pdf', 'a.webp']);
    expect(input.files[0]).toBe(fake);
    expect(onError).toHaveBeenCalledExactlyOnceWith(fake, expect.objectContaining({ code: 'unsupported' }));
    expect(onProgress.mock.calls.map(([done, total]) => [done, total])).toEqual([[0, 2], [1, 2], [2, 2]]);
    expect(onDone).toHaveBeenCalledOnce();
  });

  it('keeps an animated GIF, and optimises a still one', async () => {
    const input = make();
    const { pool, release } = setup();
    const onError = vi.fn();
    const h = enhance(asInput(input), { pool, onError });
    const gif = (name: string, frames: number) => new File([makeGif({ width: 4, height: 4, palette: [[1, 2, 3]], pixel: () => 0, frames })], name, { type: 'image/gif' });
    const moving = gif('moving.gif', 2);
    input.pick(moving, gif('still.gif', 1));
    await flush();
    release();
    await h.ready();
    expect(input.files.map((f) => f.name)).toEqual(['moving.gif', 'still.webp']);
    expect(input.files[0]).toBe(moving);
    expect(onError).toHaveBeenCalledExactlyOnceWith(moving, expect.objectContaining({ code: 'unsupported' }));
  });

  it('reports a wrong option for each image and keeps the originals', async () => {
    const input = make();
    const onError = vi.fn();
    const h = enhance(asInput(input), { pool: setup().pool, preset: 'wordpres', onError });
    const original = photo();
    input.pick(original);
    await h.ready();
    expect(input.files).toEqual([original]);
    expect(onError).toHaveBeenCalledExactlyOnceWith(original, expect.objectContaining({ message: expect.stringContaining('preset must be one of') }));
  });

  it('dispose during a batch clears data-optimizing and keeps the files', async () => {
    const input = make();
    const { pool } = setup();
    const h = enhance(asInput(input), { pool });
    const original = photo();
    input.pick(original);
    await flush();
    h.dispose();
    await h.ready();
    expect(input.attrs.has('data-optimizing')).toBe(false);
    expect(input.files).toEqual([original]);
  });
});

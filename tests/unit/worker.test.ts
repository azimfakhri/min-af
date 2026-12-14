import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { resolveSettings } from '../../src/core';
import { DECODE_FAILED, TOO_MANY_MEGAPIXELS, type JobRequest } from '../../src/workers/protocol';

// WASM, which needs a browser. The e2e tests run the real ones.
vi.mock('@jsquash/jpeg/encode', () => ({ default: vi.fn() }));
vi.mock('@jsquash/webp/encode', () => ({ default: vi.fn() }));
vi.mock('@jsquash/oxipng/optimise', () => ({ default: vi.fn() }));
vi.mock('@jsquash/resize', () => ({ default: vi.fn() }));

const scope = { postMessage: vi.fn(), onmessage: null as ((e: MessageEvent<JobRequest>) => Promise<void>) | null };

beforeEach(async () => {
  vi.resetModules();
  scope.postMessage.mockClear();
  vi.stubGlobal('self', scope);
  await import('../../src/workers/encoder.worker');
});
afterEach(() => vi.unstubAllGlobals());

async function reply(kind: JobRequest['kind']) {
  const data: JobRequest = { id: 'a', kind, file: new Blob(['x']), inputFormat: 'jpeg', settings: resolveSettings(), widths: [600] };
  await scope.onmessage!({ data } as MessageEvent<JobRequest>);
  return scope.postMessage.mock.lastCall![0];
}

it('says when it has loaded', () => {
  expect(scope.postMessage).toHaveBeenCalledExactlyOnceWith({ ready: true });
});

// probe() only sees dimensions near the start of the file, so this is the check that always runs.
it.each(['encode', 'reference', 'resize'] as const)('refuses an image over the megapixel cap once decoded, and frees it (%s)', async (kind) => {
  const bitmap = { width: 20_000, height: 10_001, close: vi.fn() };
  vi.stubGlobal('createImageBitmap', async () => bitmap);
  expect(await reply(kind)).toEqual({ id: 'a', ok: false, ...TOO_MANY_MEGAPIXELS });
  expect(bitmap.close).toHaveBeenCalled();
});

it('reports an image the browser cannot decode', async () => {
  vi.stubGlobal('createImageBitmap', async () => {
    throw new DOMException('The source image could not be decoded.', 'InvalidStateError');
  });
  expect(await reply('encode')).toEqual({ id: 'a', ok: false, ...DECODE_FAILED });
});

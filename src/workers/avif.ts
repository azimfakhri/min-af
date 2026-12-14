/// <reference lib="webworker" />
// Single-threaded AVIF encode. `@jsquash/avif/encode` picks a multithreaded build when wasm threads are
// available and imports it dynamically, which would bundle a second ~3.5 MB WASM we never use (no COOP/COEP).
// Importing the single-threaded codec directly keeps only that one.
import factory from '@jsquash/avif/codec/enc/avif_enc.js';
import { defaultOptions, type EncodeOptions } from '@jsquash/avif/meta.js';
import { initEmscriptenModule } from '@jsquash/avif/utils.js';
import { OptimizeError } from '../lib/errors';

interface AvifModule {
  encode(data: BufferSource, width: number, height: number, options: Omit<EncodeOptions, 'lossless'>): Uint8Array | null;
}

let mod: Promise<AvifModule> | undefined;

export async function encodeAvif(img: ImageData, options: Partial<EncodeOptions>): Promise<ArrayBuffer> {
  // A failed load (chunk/WASM fetch, OOM) isn't cached, so a retry can load it again.
  mod ??= (initEmscriptenModule(factory) as Promise<AvifModule>).catch((e: unknown) => {
    mod = undefined;
    throw e;
  });
  const { lossless: _, ...opts } = { ...defaultOptions, ...options };
  const out = (await mod).encode(new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength), img.width, img.height, opts);
  if (!out) throw new OptimizeError('failed', 'AVIF encoding failed.');
  return out.buffer as ArrayBuffer;
}

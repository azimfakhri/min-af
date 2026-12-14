/**
 * HEIC/HEIF decoding for browsers without native support (Chrome, Firefox).
 * libheif (LGPL-3.0) is emitted as a plain file (vite.libheif.ts), not bundled, so the build ships the upstream file
 * byte for byte (scripts/check-libheif.mjs verifies it). It's a separate, replaceable file that is only downloaded
 * when someone actually drops a HEIC. See THIRD_PARTY_NOTICES.md.
 */

import { displayP3ToSrgb, iccToSrgb, type ToSrgb } from '../lib/icc';
import { OptimizeError } from '../lib/errors';
import { MAX_SOURCE_MP, TOO_MANY_MEGAPIXELS } from './protocol';

/** Relative URL of the libheif file, set by vite.libheif.ts. */
declare const __LIBHEIF_FILE__: string;
const LIBHEIF_FILE = __LIBHEIF_FILE__;

interface HeifImage {
  /** libheif's C handle, wrapped by Embind. */
  handle: { $$?: { ptr: number } };
  get_width(): number;
  get_height(): number;
  is_primary(): boolean;
  display(target: ImageData, cb: (result: ImageData | null) => void): void;
  free(): void;
}
interface Libheif {
  HeifDecoder: new () => { decoder: number | null; decode(data: Uint8Array): HeifImage[] };
  heif_context_free(context: number): void;
  // The C functions, for what the JS wrapper leaves out. The ones returning a struct take a pointer to it first.
  HEAPU8: Uint8Array;
  _malloc(size: number): number;
  _free(ptr: number): void;
  _heif_image_handle_get_raw_color_profile_size(handle: number): number;
  _heif_image_handle_get_raw_color_profile(error: number, handle: number, out: number): void;
  _heif_image_handle_get_nclx_color_profile(error: number, handle: number, out: number): void;
  _heif_nclx_color_profile_free(profile: number): void;
}

/** `heif_error`: two enums and a pointer. */
const ERROR_BYTES = 12;
/** ITU-T H.273 codes, as used in nclx. */
const PRIMARIES_P3 = 12;
const TRANSFER_SRGB = 13;

let lib: Promise<Libheif> | null = null;

function load(): Promise<Libheif> {
  lib ??= (import(/* @vite-ignore */ new URL(LIBHEIF_FILE, import.meta.url).href) as Promise<{ default: () => Libheif | Promise<Libheif> }>).then((m) => m.default());
  lib.catch(() => (lib = null));
  return lib;
}

/**
 * How to get this image's pixels to sRGB: libheif reads the colour profile but doesn't apply it. Null if they already
 * are, or if the profile can't be read: the image is decoded by then, and less accurate colours beat no image.
 */
function colorConversion(lib: Libheif, img: HeifImage): ToSrgb | null {
  try {
    return readProfile(lib, img);
  } catch (e) {
    // A WASM crash leaves libheif unusable, so it has to reach the pool, which then replaces this worker.
    if (e instanceof WebAssembly.RuntimeError) throw e;
    return null;
  }
}

function readProfile(lib: Libheif, img: HeifImage): ToSrgb | null {
  const handle = img.handle.$$?.ptr;
  if (!handle) return null;
  const u32 = (ptr: number) => new DataView(lib.HEAPU8.buffer).getUint32(ptr, true);
  const size = lib._heif_image_handle_get_raw_color_profile_size(handle);
  const buf = lib._malloc(ERROR_BYTES + Math.max(size, 4));
  if (!buf) return null;
  const out = buf + ERROR_BYTES;
  try {
    if (size) {
      lib._heif_image_handle_get_raw_color_profile(buf, handle, out);
      return u32(buf) === 0 ? iccToSrgb(lib.HEAPU8.slice(out, out + size)) : null;
    }
    lib._heif_image_handle_get_nclx_color_profile(buf, handle, out);
    if (u32(buf) !== 0) return null;
    // struct { uint8 version; enum primaries; enum transfer; … }
    const nclx = u32(out);
    const p3 = u32(nclx + 4) === PRIMARIES_P3 && u32(nclx + 8) === TRANSFER_SRGB;
    lib._heif_nclx_color_profile_free(nclx);
    return p3 ? displayP3ToSrgb() : null;
  } finally {
    lib._free(buf);
  }
}

/** Decodes the primary image to sRGB RGBA. libheif applies the HEIF rotation/mirror transforms itself. */
export async function decodeHeic(file: Blob): Promise<ImageData> {
  const libheif = await load();
  const data = new Uint8Array(await file.arrayBuffer());
  const decoder = new libheif.HeifDecoder();
  let images: HeifImage[] = [];
  try {
    images = decoder.decode(data);
    if (!images.length) throw new Error("Couldn't decode this HEIC file.");
    const img = images.find((i) => i.is_primary()) ?? images[0];
    if ((img.get_width() * img.get_height()) / 1e6 > MAX_SOURCE_MP) throw new OptimizeError('too-large', TOO_MANY_MEGAPIXELS);
    const out = new ImageData(img.get_width(), img.get_height());
    await new Promise<void>((resolve, reject) =>
      img.display(out, (r) => (r ? resolve() : reject(new Error("Couldn't decode this HEIC file.")))),
    );
    colorConversion(libheif, img)?.(out.data);
    return out;
  } finally {
    for (const i of images) i.free();
    // The decoder only frees its context on its next decode(), and this one has no next: the worker would keep it.
    if (decoder.decoder) libheif.heif_context_free(decoder.decoder);
  }
}

/// <reference lib="webworker" />
import encodeJpeg from '@jsquash/jpeg/encode';
import encodeWebp from '@jsquash/webp/encode';
import optimisePng from '@jsquash/oxipng/optimise';
import resize from '@jsquash/resize';
import { encodeImage, type Codecs } from '../lib/encode';
import { OptimizeError } from '../lib/errors';
import { computeGeometry, formatAspect } from '../lib/geometry';
import { countColorsUpTo, hasTransparency } from '../lib/pixels';
import type { OutputFormat, Settings } from '../lib/presets';
import { variantWidths } from '../lib/srcset';
import { ssim, toLuma, type Luma } from '../lib/ssim';
import { failureError, MAX_SOURCE_MP, MIME, TOO_MANY_MEGAPIXELS, workerFailure, type JobRequest, type JobResponse, type JobSuccess, type Resized, type ResizeSuccess, type WorkerReady } from './protocol';

declare const self: DedicatedWorkerGlobalScope;

/** iOS Safari caps canvas area at 16,777,216 px; stay under it everywhere. */
const MAX_CANVAS_PX = 16_777_216;
/** SSIM is computed on a copy no larger than this on its long side. */
const SSIM_MAX_SIDE = 1024;

type Encoder = (img: ImageData, q: number, final: boolean) => Promise<ArrayBuffer>;

const encoders: Record<OutputFormat, Encoder> = {
  jpeg: (img, q) =>
    encodeJpeg(img, {
      quality: q,
      progressive: true,
      optimize_coding: true,
      trellis_multipass: true,
      auto_subsample: false,
      chroma_subsample: q >= 90 ? 1 : 2,
    }),
  // Search with method 4 (fast); the final encode uses method 6 (smallest).
  webp: (img, q, final) =>
    encodeWebp(img, { quality: q, method: final ? 6 : 4, use_sharp_yuv: 1, alpha_quality: 100 }),
  png: (img) => optimisePng(img, { level: 2, optimiseAlpha: true }),
  // Same idea as WebP: speed 8 while searching, speed 6 (libavif's default) for the final encode.
  // Alpha at quality 100 like WebP's alpha_quality (the default ties it to the colour quality).
  // Lazy chunk: the codec is ~3.5 MB of WASM (inlined in the npm build), so only AVIF users load it.
  avif: async (img, q, final) =>
    (await import('./avif')).encodeAvif(img, { quality: q, qualityAlpha: 100, speed: final ? 6 : 8, enableSharpYUV: true }),
};

let avifDecodes: Promise<boolean> | undefined;

/** Some browsers (Safari 15, Edge < 121) can't decode AVIF, so smart mode can't score it. An encode error is thrown, not cached. */
async function canDecodeAvif(): Promise<boolean> {
  if (!avifDecodes) {
    const bytes = await encoders.avif(new ImageData(new Uint8ClampedArray(8 * 8 * 4).fill(255), 8, 8), 50, false);
    avifDecodes = createImageBitmap(new Blob([bytes], { type: MIME.avif })).then(
      (b) => (b.close(), true),
      () => false,
    );
  }
  return avifDecodes;
}

function canvas2d(w: number, h: number) {
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' });
  if (!ctx) throw new OptimizeError('failed', 'Canvas 2D is unavailable');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  return { c, ctx };
}

/** Free a large pixel buffer now instead of at the next garbage collection, which can lag by gigabytes in a batch. */
function free(img: ImageData) {
  // Not in older browsers, where it waits for garbage collection as before.
  (img.data.buffer as ArrayBuffer & { transfer?: (size: number) => ArrayBuffer }).transfer?.(0);
}

/** Browser-decode + scale so the long side ≤ SSIM_MAX_SIDE, then to luma. */
async function lumaOf(src: Blob | ImageData, w: number, h: number): Promise<Luma> {
  const s = Math.min(1, SSIM_MAX_SIDE / Math.max(w, h));
  const tw = Math.max(1, Math.round(w * s));
  const th = Math.max(1, Math.round(h * s));
  const bmp = await createImageBitmap(src, { premultiplyAlpha: 'none' });
  const { ctx } = canvas2d(tw, th);
  ctx.drawImage(bmp, 0, 0, tw, th);
  bmp.close();
  const d = ctx.getImageData(0, 0, tw, th);
  return toLuma(d.data, tw, th);
}

async function lanczos(img: ImageData, width: number, height: number): Promise<ImageData> {
  if (img.width === width && img.height === height) return img;
  return resize(img, { width, height, method: 'lanczos3', fitMethod: 'stretch', premultiply: true, linearRGB: true });
}

interface Prepared extends Resized {
  inWidth: number;
  inHeight: number;
}

const DECODE: ImageBitmapOptions = { imageOrientation: 'from-image', premultiplyAlpha: 'none', colorSpaceConversion: 'default' };

/** Browser decode; HEIC falls back to libheif (lazy-loaded) where the browser can't decode it (all but Safari). */
async function decode(file: Blob, format: JobRequest['inputFormat']): Promise<ImageBitmap> {
  if (format !== 'heic') return createImageBitmap(file, DECODE);
  try {
    return await createImageBitmap(file, DECODE);
  } catch {
    const { decodeHeic } = await import('./heic');
    return createImageBitmap(await decodeHeic(file), { premultiplyAlpha: 'none' });
  }
}

/** Decode (EXIF-aware). probe() can't see dimensions past its header window, so the cap is enforced on what was really decoded. */
async function open(job: JobRequest): Promise<ImageBitmap> {
  const bitmap = await decode(job.file, job.inputFormat);
  if ((bitmap.width * bitmap.height) / 1e6 > MAX_SOURCE_MP) {
    bitmap.close();
    throw failureError(TOO_MANY_MEGAPIXELS);
  }
  return bitmap;
}

interface Plan {
  /** Part of the source to draw, and the canvas size to draw it at. */
  crop: [sx: number, sy: number, sw: number, sh: number, drawW: number, drawH: number];
  outW: number;
  outH: number;
  notes: string[];
}

function plan(inWidth: number, inHeight: number, s: Settings): Plan {
  const notes: string[] = [];
  const geo = computeGeometry(inWidth, inHeight, s.fit, s.maxWidth, s.maxHeight, {
    minAspect: s.minAspect,
    maxAspect: s.maxAspect,
    position: s.cropPosition,
  });
  if (geo.belowTarget) notes.push(`Source is smaller than ${s.maxWidth}×${s.maxHeight}; not upscaled.`);
  if (geo.clampedTo) notes.push(`Cropped to ${formatAspect(geo.clampedTo)}.`);

  // The browser pre-shrinks the crop only if it exceeds the canvas limit.
  let outW = geo.width;
  let outH = geo.height;
  const pre = Math.min(1, Math.sqrt(MAX_CANVAS_PX / (geo.sw * geo.sh)));
  const drawW = Math.max(1, Math.floor(geo.sw * pre));
  const drawH = Math.max(1, Math.floor(geo.sh * pre));
  if (outW > drawW || outH > drawH) {
    outW = drawW;
    outH = drawH;
    notes.push('Output limited to 16 MP.');
  }
  return { crop: [geo.sx, geo.sy, geo.sw, geo.sh, drawW, drawH], outW, outH, notes };
}

/** Crop and Lanczos3-resize to each plan. Closes the bitmap as soon as the last crop is drawn, to free it before resizing. */
async function render(bitmap: ImageBitmap, plans: Plan[]): Promise<Resized[]> {
  const out: Resized[] = [];
  let drawn: { key: string; pixels: ImageData } | undefined;
  try {
    for (const [i, p] of plans.entries()) {
      const key = p.crop.join();
      // Rounding can give a `cover` width a crop a pixel different, so only an identical crop is reused.
      if (drawn?.key !== key) {
        drawn = undefined;
        const [sx, sy, sw, sh, drawW, drawH] = p.crop;
        const { c, ctx } = canvas2d(drawW, drawH);
        ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, drawW, drawH);
        drawn = { key, pixels: ctx.getImageData(0, 0, drawW, drawH) };
        // Frees the canvas's own copy right away.
        c.width = c.height = 0;
        if (plans.slice(i + 1).every((x) => x.crop.join() === key)) bitmap.close();
      }
      out.push({ img: await lanczos(drawn.pixels, p.outW, p.outH), notes: p.notes });
    }
  } finally {
    bitmap.close();
  }
  return out;
}

async function prepare(job: JobRequest): Promise<Prepared> {
  if (job.source) {
    const { img, size, inWidth, inHeight, notes } = job.source;
    return { inWidth, inHeight, notes, img: size ? await lanczos(img, size.width, size.height) : img };
  }
  const bitmap = await open(job);
  const { width: inWidth, height: inHeight } = bitmap;
  const [only] = await render(bitmap, [plan(inWidth, inHeight, job.settings)]);
  return { ...only, inWidth, inHeight };
}

/** Responsive export: one decode for every width. The pool then encodes the widths side by side. */
async function resizeAll(job: JobRequest): Promise<ResizeSuccess> {
  const t0 = performance.now();
  const s = job.settings;
  const bitmap = await open(job);
  const { width: inWidth, height: inHeight } = bitmap;
  const full = plan(inWidth, inHeight, s);
  const smaller = variantWidths(full.outW, job.widths)
    .slice(0, -1)
    // Same crop: aspect limits are ratios; for `cover` the height scales with the width.
    .map((w) => plan(inWidth, inHeight, { ...s, maxWidth: w, maxHeight: s.fit === 'cover' ? Math.max(1, Math.round((w * full.outH) / full.outW)) : undefined }));
  const sizes = await render(bitmap, [...smaller, full]);
  const { data } = sizes[sizes.length - 1].img;
  const alpha = hasTransparency(data);
  const fewColors = alpha && countColorsUpTo(data, 256) <= 256;
  return { id: job.id, ok: true, kind: 'resize', inWidth, inHeight, sizes, alpha, fewColors, ms: Math.round(performance.now() - t0) };
}

const codecs: Codecs = {
  encode: (format, img, quality, final) => encoders[format](img, quality, final),
  resize: lanczos,
  async scorer(img, format) {
    const ref = await lumaOf(img, img.width, img.height);
    return async (bytes) => ssim(ref, await lumaOf(new Blob([bytes], { type: MIME[format] }), img.width, img.height));
  },
  canScore: async (format) => format !== 'avif' || canDecodeAvif(),
};

async function run(job: JobRequest): Promise<JobSuccess> {
  const t0 = performance.now();
  const prep = await prepare(job);
  const out = await encodeImage({ ...prep, file: job.file, inputFormat: job.inputFormat }, job.settings, codecs);
  const { inWidth, inHeight } = prep;
  return { id: job.id, ok: true, kind: 'encode', inWidth, inHeight, ...out, ms: Math.round(performance.now() - t0) };
}

self.onmessage = async (e: MessageEvent<JobRequest>) => {
  const job = e.data;
  let res: JobResponse;
  try {
    if (job.kind === 'reference') {
      const { img } = await prepare(job);
      const bitmap = await createImageBitmap(img, { premultiplyAlpha: 'none' });
      self.postMessage({ id: job.id, ok: true, kind: 'reference', bitmap } satisfies JobResponse, [bitmap]);
      return;
    }
    if (job.kind === 'resize') {
      const resized = await resizeAll(job);
      self.postMessage(resized, resized.sizes.map((r) => r.img.data.buffer));
      return;
    }
    const out = await run(job);
    if (job.source) free(job.source.img);
    self.postMessage(out, [out.buffer]);
    return;
  } catch (err) {
    res = { id: job.id, ok: false, ...workerFailure(err) };
  }
  self.postMessage(res);
};

self.postMessage({ ready: true } satisfies WorkerReady);

/**
 * Framework-free API. Used by the app, the npm library, the web component and the input enhancer.
 *
 *   import { optimize } from 'min-af';
 *   const r = await optimize(file, { preset: 'og' });
 *   upload(r.file);
 */
import { ANIMATED_GIF, detectFormat, type InputFormat } from '../lib/detectFormat';
import { chooseFormat } from '../lib/pixels';
import { PROBE_BYTES, readDimensions, readOrientation } from '../lib/dimensions';
import { OptimizeError, toOptimizeError, type ErrorCode } from '../lib/errors';
import { formatAspect, parseAspect, type AspectInput, type CropPosition } from '../lib/geometry';
import { GifFrames } from '../lib/gif';
import { findMetadata, type MetadataKind } from '../lib/metadata';
import { outputName } from '../lib/naming';
import { Pool, type PoolOptions } from '../lib/pipeline';
import { DEFAULT_PRESET_ID, getPreset, mergeSettings, PRESETS, type OutputFormat, type Preset, type Settings } from '../lib/presets';
import { ENUMS, MIN_SSIM_TARGET, oneOf } from '../lib/settingsSchema';
import { MAX_SRCSET_WIDTH, MAX_SRCSET_WIDTHS, MIN_SRCSET_WIDTH, SRCSET_WIDTHS, srcsetHtml, variantWidths, type SnippetOptions } from '../lib/srcset';
import { CANCELLED, EXT, failureError, MAX_SOURCE_MP, MIME, TOO_MANY_MEGAPIXELS, type JobRequest, type JobResponse, type ResizedSource } from '../workers/protocol';

export { OptimizeError, PRESETS, getPreset, detectFormat, parseAspect, formatAspect, SRCSET_WIDTHS, MAX_SOURCE_MP };
export type { ErrorCode, InputFormat, MetadataKind, OutputFormat, Preset, Settings, PoolOptions, AspectInput, CropPosition, SnippetOptions };

export const MAX_FILE_BYTES = 100 * 1024 * 1024;

export interface OptimizeOptions extends Omit<Partial<Settings>, 'minAspect' | 'maxAspect'> {
  /** Preset id to start from (default: 'content'). Other fields override it. */
  preset?: string;
  /** Crop images narrower/taller than this width/height ratio: `4 / 3` or `'4:3'`. Wider images are untouched. */
  minAspect?: AspectInput;
  /** Crop images wider than this width/height ratio: `16 / 9` or `'16:9'`. */
  maxAspect?: AspectInput;
}

export interface OptimizeResult {
  /** Optimised file with its new name (e.g. photo.jfif → photo.webp). */
  file: File;
  format: OutputFormat;
  inputFormat: InputFormat;
  originalSize: number;
  width: number;
  height: number;
  inWidth: number;
  inHeight: number;
  quality?: number;
  ssim?: number;
  /** True if the original (metadata stripped) was kept because re-encoding didn't help. */
  fallback: boolean;
  notes: string[];
  ms: number;
}

export interface Probe {
  format: InputFormat;
  /** Stored dimensions from the header, if readable (not rotation-corrected). */
  width?: number;
  height?: number;
  /** EXIF orientation (1–8; JPEG only). 5–8 mean the photo displays rotated 90°. */
  orientation?: number;
  /** Dimensions as displayed, after EXIF rotation. Use these to tell portrait from landscape. */
  displayWidth?: number;
  displayHeight?: number;
  /**
   * Kinds of metadata found, such as `location` or `camera`, never their values. Left out when there are none. The
   * optimised file has none of them.
   */
  metadata?: MetadataKind[];
}

/**
 * A large first frame can end beyond the header, and only a second one tells an animation. Reads on until that's known,
 * a part at a time: many files are probed at once, so none of them can be in memory as a whole.
 */
async function checkStillGif(file: Blob, head: Uint8Array): Promise<void> {
  const frames = new GifFrames();
  frames.add(head);
  for (let o = head.length; frames.animated === null && o < file.size; o += PROBE_BYTES) {
    frames.add(new Uint8Array(await file.slice(o, o + PROBE_BYTES).arrayBuffer()));
  }
  if (frames.animated) throw new OptimizeError('unsupported', ANIMATED_GIF);
}

/** The format and dimensions, and the bytes they were read from. */
async function readHeader(file: Blob): Promise<{ info: Probe; head: Uint8Array }> {
  if (file.size > MAX_FILE_BYTES) throw new OptimizeError('too-large', 'Larger than 100 MB.');
  const head = new Uint8Array(await file.slice(0, PROBE_BYTES).arrayBuffer());
  const d = detectFormat(head);
  if (!d.ok) throw new OptimizeError('unsupported', d.reason);
  const dims = readDimensions(head, d.format);
  if (dims && (dims.width * dims.height) / 1e6 > MAX_SOURCE_MP) throw failureError(TOO_MANY_MEGAPIXELS);
  if (d.format === 'gif' && file.size > head.length) await checkStillGif(file, head);
  if (!dims) return { info: { format: d.format }, head };
  const orientation = d.format === 'jpeg' ? readOrientation(head) : undefined;
  const swap = orientation !== undefined && orientation >= 5;
  const info: Probe = {
    format: d.format,
    ...dims,
    ...(orientation !== undefined && { orientation }),
    displayWidth: swap ? dims.height : dims.width,
    displayHeight: swap ? dims.width : dims.height,
  };
  return { info, head };
}

/** Sniff the format (magic bytes), header dimensions and kinds of metadata. Throws OptimizeError('unsupported' | 'too-large'). */
export async function probe(file: Blob): Promise<Probe> {
  const { info, head } = await readHeader(file);
  const metadata = await findMetadata(file, head, info.format);
  return metadata.length ? { ...info, metadata } : info;
}

/** Fields where an explicit `undefined` means "off/unbounded" instead of "use the preset's value". */
const CLEARABLE = new Set(['maxWidth', 'maxHeight', 'minAspect', 'maxAspect']);

/**
 * Allowed ranges of the numeric settings. Sizes have no upper limit here, unlike in the UI and saved presets: images are
 * never upscaled, so a huge one is a harmless way to say "no limit".
 */
const NUMERIC_RANGES: [keyof Settings & ('maxWidth' | 'maxHeight' | 'quality' | 'ssimTarget' | 'targetKB'), number, number][] = [
  ['maxWidth', 1, Number.MAX_SAFE_INTEGER],
  ['maxHeight', 1, Number.MAX_SAFE_INTEGER],
  ['quality', 1, 100],
  ['ssimTarget', MIN_SSIM_TARGET, 1],
  ['targetKB', 1, Number.MAX_SAFE_INTEGER],
];

/** Preset and overrides as full settings. Throws a TypeError for a preset or value that doesn't exist or is out of range. */
export function resolveSettings(opts: OptimizeOptions = {}): Settings {
  const { preset: chosen, minAspect, maxAspect, ...rest } = opts;
  const preset = chosen ?? DEFAULT_PRESET_ID;
  // getPreset() falls back to the default, which here would hide a typo.
  if (!PRESETS.some((p) => p.id === preset)) throw new TypeError(`preset must be one of: ${PRESETS.map((p) => p.id).join(', ')}.`);
  const overrides: Partial<Settings> = { ...rest };
  if ('minAspect' in opts) overrides.minAspect = minAspect === undefined ? undefined : parseAspect(minAspect);
  if ('maxAspect' in opts) overrides.maxAspect = maxAspect === undefined ? undefined : parseAspect(maxAspect);
  const defined = Object.fromEntries(Object.entries(overrides).filter(([k, v]) => v !== undefined || CLEARABLE.has(k)));
  const s: Settings = mergeSettings(getPreset(preset).settings, defined);
  for (const key of Object.keys(ENUMS) as (keyof typeof ENUMS)[]) if (s[key] !== undefined) oneOf(key, s[key]);
  for (const [key, min, max] of NUMERIC_RANGES) {
    const v = s[key];
    if (v !== undefined && !(Number.isFinite(v) && v >= min && v <= max)) throw new TypeError(`${key} must be a number from ${min} to ${max}, got ${v}.`);
  }
  if (s.minAspect && s.maxAspect && s.minAspect > s.maxAspect)
    throw new TypeError(`minAspect (${s.minAspect}) is larger than maxAspect (${s.maxAspect}).`);
  if (s.srcset && (!s.srcset.length || s.srcset.some((w) => !Number.isInteger(w) || w < MIN_SRCSET_WIDTH || w > MAX_SRCSET_WIDTH)))
    throw new TypeError(`srcset needs whole-number widths ${MIN_SRCSET_WIDTH}–${MAX_SRCSET_WIDTH}, got [${s.srcset.join(', ')}].`);
  if (s.srcset && new Set(s.srcset).size > MAX_SRCSET_WIDTHS) throw new TypeError(`srcset takes at most ${MAX_SRCSET_WIDTHS} widths, got ${s.srcset.length}.`);
  return s;
}

export interface CallOptions {
  signal?: AbortSignal;
  /** Output name base; defaults to the File's name. */
  name?: string;
  /** Skip probing when the caller already did it. */
  probe?: Probe;
}

export interface SrcsetResult {
  /** Ascending by width, all in one format; the last is the full-size output. Named `photo-600w.webp`, … */
  variants: OptimizeResult[];
  /** JPEG copies of the same widths (`srcsetFallback`), unless the output is JPEG or the image needs transparency. */
  fallback?: OptimizeResult[];
  /** `<img srcset>`, or `<picture>` with a `<source>` when there's a fallback. */
  html(options?: SnippetOptions): string;
}

export interface Optimizer {
  optimize(file: Blob, options?: OptimizeOptions, call?: CallOptions): Promise<OptimizeResult>;
  /**
   * Responsive variants: the full-size output plus each width in `options.srcset` (default 600, 1200, 1800, 2400)
   * below it, same crop, and the HTML to use them. The image is decoded and resized once, then each width is one pool job.
   */
  srcset(file: Blob, options?: OptimizeOptions, call?: CallOptions): Promise<SrcsetResult>;
  /** The resized, unencoded crop (what the optimised file is compared against). Caller must close() it. */
  reference(file: Blob, options?: OptimizeOptions, call?: CallOptions): Promise<ImageBitmap>;
  optimizeAll(
    files: Blob[],
    options?: OptimizeOptions,
    onEach?: (index: number, result: OptimizeResult | OptimizeError) => void,
    call?: Omit<CallOptions, 'name' | 'probe'>,
  ): Promise<(OptimizeResult | OptimizeError)[]>;
  dispose(): void;
}

let seq = 0;

export function createOptimizer(poolOptions: PoolOptions = {}): Optimizer {
  let pool: Pool | null = null;
  const getPool = () => (pool ??= new Pool(poolOptions));

  async function submit<K extends NonNullable<JobRequest['kind']>>(
    kind: K,
    file: Blob,
    options: OptimizeOptions | undefined,
    call: CallOptions = {},
    extra: Pick<JobRequest, 'widths' | 'source'> = {},
    after?: string,
  ) {
    if (call.signal?.aborted) throw failureError(CANCELLED);
    const info = call.probe ?? (await readHeader(file)).info;
    // The signal may have fired during the probe; its abort event won't fire again for the listener below.
    if (call.signal?.aborted) throw failureError(CANCELLED);
    const settings = resolveSettings(options);
    const id = `j${++seq}`;
    // A job given pixels decodes nothing, so it only costs what it was given.
    const pixels = extra.source?.img ?? info;
    const cost = pixels.width && pixels.height ? (pixels.width * pixels.height) / 1e6 : Math.max(4, file.size / 250_000);
    const onAbort = () => pool?.cancel(id);
    call.signal?.addEventListener('abort', onAbort, { once: true });
    try {
      const res = await getPool().run({ id, kind, file, inputFormat: info.format, settings, ...extra }, cost, after);
      if (!res.ok) throw failureError(res);
      if (res.kind !== kind) throw new OptimizeError('failed', 'Unexpected worker response.');
      return { res: res as Extract<JobResponse, { ok: true; kind: K }>, info, settings };
    } finally {
      call.signal?.removeEventListener('abort', onAbort);
    }
  }

  async function encode(file: Blob, options: OptimizeOptions | undefined, call: CallOptions, source?: ResizedSource, after?: string): Promise<OptimizeResult> {
    const { res, info, settings } = await submit('encode', file, options, call, { source }, after);
    const base = call.name ?? (file instanceof File ? file.name : 'image');
    const out = new File([res.buffer], outputName(base, EXT[res.format], settings.suffix), { type: MIME[res.format] });
    return {
      file: out,
      format: res.format,
      inputFormat: info.format,
      originalSize: file.size,
      width: res.width,
      height: res.height,
      inWidth: res.inWidth,
      inHeight: res.inHeight,
      quality: res.quality,
      ssim: res.ssim,
      fallback: res.fallback,
      notes: res.notes,
      ms: res.ms,
    };
  }

  /** `onResized` gets the id to release once the pixels are no longer needed. */
  async function exportSet(file: Blob, options: OptimizeOptions | undefined, call: CallOptions, onResized: (id: string) => void): Promise<SrcsetResult> {
    const s = resolveSettings(options);
    const name = call.name ?? (file instanceof File ? file.name : 'image');
    const c: CallOptions = { ...call, name, probe: call.probe ?? (await readHeader(file)).info };
    const widths = s.srcset ?? SRCSET_WIDTHS;
    const { res: resized } = await submit('resize', file, s, c, { widths });
    onResized(resized.id);
    const { inWidth, inHeight } = resized;
    const fullSize = resized.sizes[resized.sizes.length - 1];

    const encodeFull = (base: Settings, size?: ResizedSource['size']) => encode(file, base, c, { ...fullSize, inWidth, inHeight, size, last: !s.srcsetFallback }, resized.id);
    /**
     * Every width below `full`, pinned to the full-size output's format (a downscaled flat logo would otherwise flip
     * PNG → WebP). Largest first, so the longest encode doesn't start last.
     */
    const encodeSmaller = (base: Settings, format: OutputFormat, full: number) => {
      const wanted = new Set(variantWidths(full, widths).slice(0, -1));
      return Promise.all(
        resized.sizes
          .slice(0, -1)
          .filter((r) => wanted.has(r.img.width))
          .reverse()
          .map((r) => encode(file, { ...base, format }, c, { ...r, inWidth, inHeight, last: !s.srcsetFallback }, resized.id)),
      );
    };
    // Target mode may downscale further, so name by the actual width and drop duplicates.
    const named = (smaller: OptimizeResult[], full: OptimizeResult) =>
      [...smaller.reverse(), full]
        .filter((r, i, a) => a.findIndex((x) => x.width === r.width) === i)
        .map((r) => ({ ...r, file: new File([r.file], outputName(name, EXT[r.format], `${s.suffix}-${r.width}w`), { type: MIME[r.format] }) }));

    const jpeg = mergeSettings(s, { format: 'jpeg' });
    let variants: OptimizeResult[];
    let fallback: OptimizeResult[] | undefined;
    if (s.mode === 'target') {
      // The full size may change format or shrink to fit, and both decide the other widths, so it goes first.
      const full = await encodeFull(s);
      const jpegSet = async () => {
        const top = await encodeFull(jpeg, { width: full.width, height: full.height });
        // A transparent image asked for as JPEG comes back as PNG/WebP: only a different format is a fallback.
        return top.format === full.format ? undefined : named(await encodeSmaller(jpeg, top.format, top.width), top);
      };
      [variants, fallback] = await Promise.all([
        encodeSmaller(s, full.format, full.width).then((r) => named(r, full)),
        s.srcsetFallback && full.format !== 'jpeg' ? jpegSet() : undefined,
      ]);
    } else {
      // The format is known from the pixels, so every width can start at once.
      const formatFor = (x: Settings) => chooseFormat(x.format, x.opaqueFormat, resized.alpha, resized.fewColors);
      const set = async (base: Settings, format: OutputFormat) => {
        const [full, smaller] = await Promise.all([encodeFull(base), encodeSmaller(base, format, fullSize.img.width)]);
        return named(smaller, full);
      };
      const main = formatFor(s);
      const other = formatFor(jpeg);
      [variants, fallback] = await Promise.all([set(s, main), s.srcsetFallback && main !== 'jpeg' && other !== main ? set(jpeg, other) : undefined]);
    }
    // The shared decode and resize count towards the full-size output, as they do in optimize().
    variants[variants.length - 1].ms += resized.ms;
    const source = (rs: OptimizeResult[]) => ({ mime: MIME[rs[0].format], candidates: rs.map((r) => ({ name: r.file.name, width: r.width, height: r.height })) });
    const sources = fallback ? [source(variants), source(fallback)] : [source(variants)];
    return { variants, fallback, html: (o) => srcsetHtml(sources, o) };
  }

  const api: Optimizer = {
    optimize: (file, options, call = {}) => encode(file, options, call),
    async srcset(file, options, call = {}) {
      // Its own signal, so one failed width also stops the others. (AbortSignal.any needs Safari 17.4.)
      const ctl = new AbortController();
      let resizeId: string | undefined;
      const stop = () => {
        if (resizeId) pool?.cancelQueuedAfter(resizeId);
        ctl.abort();
      };
      if (call.signal?.aborted) stop();
      call.signal?.addEventListener('abort', stop, { once: true });
      try {
        return await exportSet(file, options, { ...call, signal: ctl.signal }, (id) => (resizeId = id));
      } catch (e) {
        stop();
        throw e;
      } finally {
        call.signal?.removeEventListener('abort', stop);
        if (resizeId) pool?.release(resizeId);
      }
    },
    async reference(file, options, call = {}) {
      const { res } = await submit('reference', file, options, call);
      return res.bitmap;
    },
    async optimizeAll(files, options, onEach, call = {}) {
      return Promise.all(
        files.map((f, i) =>
          api.optimize(f, options, call).then(
            (r) => (onEach?.(i, r), r),
            (e: unknown) => {
              const err = toOptimizeError(e);
              onEach?.(i, err);
              return err;
            },
          ),
        ),
      );
    },
    dispose() {
      pool?.dispose();
      pool = null;
    },
  };
  return api;
}

let shared: Optimizer | null = null;

/** Optimise one image with a shared default optimizer. */
export function optimize(file: Blob, options?: OptimizeOptions, call?: CallOptions): Promise<OptimizeResult> {
  return (shared ??= createOptimizer()).optimize(file, options, call);
}

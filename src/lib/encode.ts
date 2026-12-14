import type { InputFormat } from './detectFormat';
import { OptimizeError } from './errors';
import { chooseFormat, countColorsUpTo, hasTransparency } from './pixels';
import type { OutputFormat, Settings } from './presets';
import { QUALITY_RANGE, searchSmart, searchTarget } from './search';
import { stripJpeg, stripPng, stripWebp } from './strip';

type LossyFormat = Exclude<OutputFormat, 'png'>;

/** What the encoding rules need from the browser and the WASM codecs. The worker provides them; tests use fakes. */
export interface Codecs {
  /** `final` is the delivered encode, which can be slower and smaller than the search encodes. */
  encode(format: OutputFormat, img: ImageData, quality: number, final: boolean): Promise<ArrayBuffer>;
  resize(img: ImageData, width: number, height: number): Promise<ImageData>;
  /** Returns a function that gives the SSIM of an encoded file against `img`. */
  scorer(img: ImageData, format: OutputFormat): Promise<(bytes: ArrayBuffer) => Promise<number>>;
  /** Whether this browser can decode the format, which scoring needs. */
  canScore(format: OutputFormat): Promise<boolean>;
}

export interface EncodeSource {
  /** The original file. */
  file: Blob;
  inputFormat: InputFormat;
  /** Dimensions of the decoded original. */
  inWidth: number;
  inHeight: number;
  /** The cropped and resized pixels to encode. */
  img: ImageData;
  notes: string[];
}

interface Encoded {
  buffer: ArrayBuffer;
  quality?: number;
  ssim?: number;
  /** Set when target mode made the image smaller. */
  size?: { width: number; height: number };
  /** The original (metadata-stripped) file was kept. */
  fallback?: boolean;
}

export interface EncodeOutput {
  buffer: ArrayBuffer;
  format: OutputFormat;
  width: number;
  height: number;
  quality?: number;
  ssim?: number;
  fallback: boolean;
  notes: string[];
}

/** Formats whose final encode differs from the search encodes, so the chosen quality is re-encoded. */
const REENCODE: ReadonlySet<OutputFormat> = new Set(['webp', 'avif']);

/**
 * Lossless metadata strippers for the "never bigger" fallback. AVIF has none (its metadata items sit behind iloc
 * offsets), and an unstripped original would keep its EXIF/GPS, so an AVIF original is never returned.
 */
const STRIPPERS: Partial<Record<OutputFormat, (b: Uint8Array) => Uint8Array | null>> = { jpeg: stripJpeg, png: stripPng, webp: stripWebp };

/** The original with its metadata removed, if it already has the output's size and format. */
async function strippedOriginal({ file, inputFormat, inWidth, inHeight, img }: EncodeSource, format: OutputFormat): Promise<ArrayBuffer | null> {
  const strip = STRIPPERS[format];
  if (img.width !== inWidth || img.height !== inHeight || inputFormat !== format || !strip) return null;
  return strip(new Uint8Array(await file.arrayBuffer()))?.slice().buffer ?? null;
}

/** PNG is lossless, so there's no quality to search: it either fits or it doesn't. Null means use another format. */
async function pngUnderTarget(img: ImageData, s: Settings, cap: number, codecs: Codecs): Promise<Encoded | null> {
  const buffer = await codecs.encode('png', img, 100, true);
  if (s.format !== 'png') return buffer.byteLength <= cap ? { buffer } : null;
  // The format was asked for, so it's only held to the target, not to a smaller original in another format.
  if (buffer.byteLength > s.targetKB * 1024) throw new OptimizeError('failed', `PNG is lossless, so this image can't be made to fit ${s.targetKB} KB. Use Auto or WebP.`);
  return { buffer };
}

async function encodeFixed(img: ImageData, format: OutputFormat, quality: number, codecs: Codecs): Promise<Encoded> {
  return { quality, buffer: await codecs.encode(format, img, quality, true) };
}

/** The lowest quality that reaches the SSIM target. */
async function encodeSmart(img: ImageData, format: LossyFormat, s: Settings, codecs: Codecs, notes: string[]): Promise<Encoded> {
  if (!(await codecs.canScore(format))) {
    const out = await encodeFixed(img, format, s.quality, codecs);
    notes.push(`This browser can't display ${format.toUpperCase()}: saved at quality ${s.quality} instead of smart quality, and previews won't show.`);
    return out;
  }
  const score = await codecs.scorer(img, format);
  const [lo, hi] = QUALITY_RANGE[format].smart;
  const found = await searchSmart((q) => codecs.encode(format, img, q, false), score, s.ssimTarget, lo, hi);
  if (REENCODE.has(format)) {
    // The final encode differs from the scored search encode, so score it too. Keep it unless it falls
    // short of what the search measured; either way the reported SSIM is the delivered file's.
    const buffer = await codecs.encode(format, img, found.quality, true);
    const ssim = await score(buffer);
    if (ssim >= Math.min(s.ssimTarget, found.ssim)) return { buffer, quality: found.quality, ssim };
  }
  return { buffer: found.bytes, quality: found.quality, ssim: found.ssim };
}

const MAX_TARGET_ROUNDS = 5;
const TARGET_SHRINK = 0.85;

/** The highest quality that fits in `cap` bytes, at a smaller size if none does. */
async function encodeTarget(original: ImageData, format: LossyFormat, s: Settings, cap: number, codecs: Codecs, notes: string[]): Promise<Encoded> {
  const targetBytes = s.targetKB * 1024;
  const [lo, hi] = QUALITY_RANGE[format].target;
  let img = original;
  const search = () => searchTarget((q) => codecs.encode(format, img, q, false), cap, lo, hi);
  let found = await search();
  // A file already under the target that can't beat its own size (it needs converting, or is tiny): the target
  // is what was asked for, and it's still met at full size, so don't shrink the image to beat the original.
  if (!found && cap < targetBytes) {
    cap = targetBytes;
    found = await search();
  }
  for (let round = 1; !found && round < MAX_TARGET_ROUNDS; round++) {
    img = await codecs.resize(img, Math.max(1, Math.round(img.width * TARGET_SHRINK)), Math.max(1, Math.round(img.height * TARGET_SHRINK)));
    found = await search();
  }
  const { width, height } = img;
  if (!found) throw new OptimizeError('failed', `Couldn't get under ${s.targetKB} KB even at ${width}×${height}.`);
  if (width !== original.width) notes.push(`Downscaled to ${width}×${height} to fit ${s.targetKB} KB.`);
  let buffer = found.bytes;
  if (REENCODE.has(format)) {
    const final = await codecs.encode(format, img, found.quality, true);
    if (final.byteLength <= cap) buffer = final;
  }
  return { buffer, quality: found.quality, size: { width, height } };
}

/** "Never bigger": the stripped original if it already matches the output's size and format, or a note saying why not. */
async function neverBigger(out: Encoded, src: EncodeSource, format: OutputFormat, notes: string[]): Promise<Encoded> {
  if (out.buffer.byteLength < src.file.size) return out;
  const kept = await strippedOriginal(src, format);
  if (kept && kept.byteLength <= out.buffer.byteLength) {
    notes.push('Already optimal; original kept (metadata removed).');
    return { buffer: kept, fallback: true };
  }
  notes.push(
    src.inputFormat === 'heic'
      ? 'Larger than the HEIC original, which compresses better but most apps and sites can’t open.'
      : 'Output is larger than the original.',
  );
  return out;
}

/** Choose the format and quality, encode, and fall back to the original where that's better. */
export async function encodeImage(src: EncodeSource, s: Settings, codecs: Codecs): Promise<EncodeOutput> {
  const { file, inputFormat, img } = src;
  const notes = [...src.notes];
  const alpha = hasTransparency(img.data);
  const fewColors = alpha && countColorsUpTo(img.data, 256) <= 256;
  let format = chooseFormat(s.format, s.opaqueFormat, alpha, fewColors);
  let out: Encoded | null = null;

  const target = s.mode === 'target';
  const targetBytes = s.targetKB * 1024;
  // Never spend more bytes than the original, even if the target allows it. HEIC is the exception:
  // it's converted for compatibility, and JPEG/WebP can't match HEVC's compression.
  const cap = inputFormat === 'heic' ? targetBytes : Math.min(targetBytes, file.size);

  if (target && file.size <= targetBytes) {
    // Already fits: re-encoding could only lose quality.
    const kept = await strippedOriginal(src, format);
    if (kept) {
      out = { buffer: kept, fallback: true };
      notes.push('Already under the target; original kept (metadata removed).');
    }
  }
  if (!out && target && format === 'png') {
    // A GIF is lossless too, and PNG can come out slightly larger. That's still better than losing quality under the target.
    out = await pngUnderTarget(img, s, inputFormat === 'gif' ? targetBytes : cap, codecs);
    if (!out) {
      format = 'webp';
      notes.push('As PNG it would be too large, so saved as WebP.');
    }
  }
  if (alpha && s.format === 'jpeg') notes.push(`Has transparency, so saved as ${format.toUpperCase()}.`);

  if (!out) {
    if (format === 'png') {
      out = { buffer: await codecs.encode('png', img, 100, true) };
      if (!fewColors) notes.push('PNG is lossless; WebP would be much smaller.');
    } else if (s.mode === 'fixed') out = await encodeFixed(img, format, s.quality, codecs);
    else if (s.mode === 'smart') out = await encodeSmart(img, format, s, codecs, notes);
    else out = await encodeTarget(img, format, s, cap, codecs, notes);
  }

  if (!target) out = await neverBigger(out, src, format, notes);
  else if (out.buffer.byteLength > file.size && inputFormat !== 'heic') notes.push('Output is larger than the original.');

  const { width, height } = out.size ?? img;
  return { buffer: out.buffer, format, width, height, quality: out.quality, ssim: out.ssim, fallback: out.fallback ?? false, notes };
}

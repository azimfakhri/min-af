import { qualityRange, type Settings } from './presets';

/** The accepted values and limits below are shared by every way in: the API, attributes and URL parameters, and saved presets. */
export const ENUMS = {
  fit: ['inside', 'cover'],
  format: ['auto', 'jpeg', 'webp', 'png', 'avif'],
  opaqueFormat: ['jpeg', 'webp'],
  mode: ['smart', 'fixed', 'target'],
  cropPosition: ['center', 'top', 'bottom', 'left', 'right'],
} as const satisfies { [K in keyof Settings]?: readonly Settings[K][] };

const REQUIRED = ['fit', 'format', 'opaqueFormat', 'mode', 'quality', 'ssimTarget', 'targetKB', 'suffix'] as const;
const OPTIONAL = ['maxWidth', 'maxHeight', 'minAspect', 'maxAspect', 'cropPosition'] as const;
const KNOWN = new Set<string>([...REQUIRED, ...OPTIONAL]);
export const MAX_DIMENSION = 20000;
export const MAX_TARGET_KB = 100000;
export const MIN_SSIM_TARGET = 0.01;
export const MAX_SUFFIX_LENGTH = 40;
/** What can't be in a file name: the suffix field removes these, and files containing them are refused. */
export const BAD_SUFFIX_CHARS = /[\\/:*?"<>|\p{Cc}]/gu;

/** Throws unless the suffix is safe in a file name. */
export function checkSuffix(value: unknown): string {
  if (typeof value !== 'string' || value.length > MAX_SUFFIX_LENGTH || value.search(BAD_SUFFIX_CHARS) !== -1) {
    throw new TypeError(`suffix must be up to ${MAX_SUFFIX_LENGTH} characters, without control characters or any of \\ / : * ? " < > |.`);
  }
  return value;
}

function wholeNumber(key: string, value: unknown, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > max) throw new TypeError(`${key} must be a whole number from 1 to ${max}.`);
  return value;
}

/** Throws unless `value` is one the setting accepts. */
export function oneOf<K extends keyof typeof ENUMS>(key: K, value: unknown): (typeof ENUMS)[K][number] {
  const allowed = ENUMS[key] as readonly unknown[];
  if (!allowed.includes(value)) throw new TypeError(`${key} must be one of: ${allowed.join(', ')}.`);
  return value as (typeof ENUMS)[K][number];
}

function aspect(key: string, value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) throw new TypeError(`${key} must be a positive number.`);
  return value;
}

/**
 * Strict check of the settings a saved preset can hold, for data that didn't come from the UI. Rejects unknown fields,
 * including `srcset` and `srcsetFallback`, which aren't part of a preset. Add new `Settings` fields here.
 */
export function parseSettings(value: unknown): Settings {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new TypeError('Settings must be an object.');
  const v = value as Record<string, unknown>;
  for (const key of Object.keys(v)) if (!KNOWN.has(key)) throw new TypeError(`Unknown setting: ${key}.`);
  for (const key of REQUIRED) if (v[key] === undefined) throw new TypeError(`Missing setting: ${key}.`);

  const format = oneOf('format', v.format);
  const [minQuality, maxQuality] = qualityRange(format);
  if (typeof v.quality !== 'number' || !Number.isInteger(v.quality) || v.quality < minQuality || v.quality > maxQuality) {
    throw new TypeError(`quality must be a whole number from ${minQuality} to ${maxQuality} for this format.`);
  }
  if (typeof v.ssimTarget !== 'number' || !(v.ssimTarget >= MIN_SSIM_TARGET && v.ssimTarget <= 1)) throw new TypeError(`ssimTarget must be a number from ${MIN_SSIM_TARGET} to 1.`);

  const out: Settings = {
    fit: oneOf('fit', v.fit),
    format,
    opaqueFormat: oneOf('opaqueFormat', v.opaqueFormat),
    mode: oneOf('mode', v.mode),
    quality: v.quality,
    ssimTarget: v.ssimTarget,
    targetKB: wholeNumber('targetKB', v.targetKB, MAX_TARGET_KB),
    suffix: checkSuffix(v.suffix),
  };
  if (v.maxWidth !== undefined) out.maxWidth = wholeNumber('maxWidth', v.maxWidth, MAX_DIMENSION);
  if (v.maxHeight !== undefined) out.maxHeight = wholeNumber('maxHeight', v.maxHeight, MAX_DIMENSION);
  if (v.minAspect !== undefined) out.minAspect = aspect('minAspect', v.minAspect);
  if (v.maxAspect !== undefined) out.maxAspect = aspect('maxAspect', v.maxAspect);
  if (v.cropPosition !== undefined) out.cropPosition = oneOf('cropPosition', v.cropPosition);
  if (out.minAspect && out.maxAspect && out.minAspect > out.maxAspect) throw new TypeError('minAspect is larger than maxAspect.');
  if (out.fit === 'cover' && !(out.maxWidth && out.maxHeight)) throw new TypeError('fit "cover" needs both maxWidth and maxHeight.');
  return out;
}

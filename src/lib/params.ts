import { formatAspect, parseAspect } from './geometry';
import type { Settings } from './presets';
import { checkSuffix, ENUMS, MAX_DIMENSION, MAX_TARGET_KB, MIN_SSIM_TARGET } from './settingsSchema';
import { MAX_SRCSET_WIDTH, MAX_SRCSET_WIDTHS, MIN_SRCSET_WIDTH, parseWidths } from './srcset';

/**
 * Settings for the web component (attributes), the iframe embed and links to the site (URL parameters), all kebab-case:
 * `max-width` and `max-height` (`none` for no limit), `fit`, `format`, `opaque-format` (what Auto uses without
 * transparency), `mode`, `quality`, `ssim-target`, `target-kb`, `min-aspect`, `max-aspect`, `crop-position`, `suffix`,
 * `srcset-widths` (e.g. "600,1200"; turns on responsive export), `srcset-fallback` (true | false).
 * Invalid values are skipped and reported in `errors`, and their parameters' names in `invalid`.
 */
export const SETTING_PARAMS = [
  'max-width',
  'max-height',
  'fit',
  'format',
  'opaque-format',
  'mode',
  'quality',
  'ssim-target',
  'target-kb',
  'min-aspect',
  'max-aspect',
  'crop-position',
  'suffix',
  'srcset-widths',
  'srcset-fallback',
] as const;

const oneOf =
  <T extends string>(vals: readonly T[]) =>
  (v: string): T => {
    if ((vals as readonly string[]).includes(v)) return v as T;
    throw new Error(`expected ${vals.join(' | ')}`);
  };

const posInt = (min: number, max: number) => (v: string) => {
  const n = Number(v);
  if (Number.isInteger(n) && n >= min && n <= max) return n;
  throw new Error(`expected a whole number ${min}–${max}`);
};

const limit = (v: string) => (v === 'none' ? undefined : posInt(1, MAX_DIMENSION)(v));

const ssimTarget = (v: string) => {
  const n = Number(v);
  if (n >= MIN_SSIM_TARGET && n <= 1) return n;
  throw new Error(`expected a number ${MIN_SSIM_TARGET}–1`);
};

const widths = (v: string) => {
  const w = parseWidths(v);
  if (w) return w;
  throw new Error(`expected up to ${MAX_SRCSET_WIDTHS} widths like "600,1200" (each ${MIN_SRCSET_WIDTH}–${MAX_SRCSET_WIDTH})`);
};

const parsers: Record<(typeof SETTING_PARAMS)[number], [keyof Settings, (v: string) => unknown]> = {
  'max-width': ['maxWidth', limit],
  'max-height': ['maxHeight', limit],
  fit: ['fit', oneOf(ENUMS.fit)],
  format: ['format', oneOf(ENUMS.format)],
  'opaque-format': ['opaqueFormat', oneOf(ENUMS.opaqueFormat)],
  mode: ['mode', oneOf(ENUMS.mode)],
  quality: ['quality', posInt(1, 100)],
  'ssim-target': ['ssimTarget', ssimTarget],
  'target-kb': ['targetKB', posInt(1, MAX_TARGET_KB)],
  'min-aspect': ['minAspect', parseAspect],
  'max-aspect': ['maxAspect', parseAspect],
  'crop-position': ['cropPosition', oneOf(ENUMS.cropPosition)],
  suffix: ['suffix', checkSuffix],
  'srcset-widths': ['srcset', widths],
  'srcset-fallback': ['srcsetFallback', (v) => oneOf(['true', 'false'])(v) === 'true'],
};

/** '4:3' where that means exactly the same ratio. */
const aspectParam = (r: number) => {
  const short = formatAspect(r);
  // It can also be a rounded number, down to 0.00.
  return /^\d+:\d+$/.test(short) && parseAspect(short) === r ? short : String(r);
};

/** The inverse of `settingsFromParams`. A size that's unset is written as `none`; anything else unset is left out. */
export function settingsToParams(settings: Partial<Settings>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of SETTING_PARAMS) {
    const [key] = parsers[name];
    const value = settings[key];
    if (value === undefined) {
      if (key in settings && (key === 'maxWidth' || key === 'maxHeight')) out[name] = 'none';
    } else out[name] = key === 'minAspect' || key === 'maxAspect' ? aspectParam(value as number) : String(value);
  }
  return out;
}

export function settingsFromParams(get: (name: string) => string | null): { settings: Partial<Settings>; errors: string[]; invalid: string[] } {
  const settings: Partial<Settings> = {};
  const errors: string[] = [];
  const invalid: string[] = [];
  for (const name of SETTING_PARAMS) {
    const raw = get(name);
    // Spaces can be part of a suffix.
    const value = name === 'suffix' ? raw : raw?.trim();
    if (!value) continue;
    const [key, parse] = parsers[name];
    try {
      (settings as Record<string, unknown>)[key] = parse(value);
    } catch (e) {
      invalid.push(name);
      errors.push(`${name}="${raw}": ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (settings.minAspect && settings.maxAspect && settings.minAspect > settings.maxAspect) {
    invalid.push('min-aspect', 'max-aspect');
    errors.push('min-aspect is larger than max-aspect; both ignored.');
    delete settings.minAspect;
    delete settings.maxAspect;
  }
  return { settings, errors, invalid };
}

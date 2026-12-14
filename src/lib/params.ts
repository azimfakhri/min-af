import { parseAspect } from './geometry';
import type { Settings } from './presets';
import { ENUMS, MAX_DIMENSION, MAX_TARGET_KB } from './settingsSchema';
import { MAX_SRCSET_WIDTH, MAX_SRCSET_WIDTHS, MIN_SRCSET_WIDTH, parseWidths } from './srcset';

/**
 * Settings for the web component (attributes) and the iframe embed (URL parameters), both kebab-case:
 * `max-width`, `max-height`, `fit`, `format`, `mode`, `quality`, `target-kb`, `min-aspect`, `max-aspect`, `crop-position`,
 * `srcset-widths` (e.g. "600,1200"; turns on responsive export), `srcset-fallback` (true | false).
 * Invalid values are skipped and reported in `errors`.
 */
export const SETTING_PARAMS = [
  'max-width',
  'max-height',
  'fit',
  'format',
  'mode',
  'quality',
  'target-kb',
  'min-aspect',
  'max-aspect',
  'crop-position',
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

const widths = (v: string) => {
  const w = parseWidths(v);
  if (w) return w;
  throw new Error(`expected up to ${MAX_SRCSET_WIDTHS} widths like "600,1200" (each ${MIN_SRCSET_WIDTH}–${MAX_SRCSET_WIDTH})`);
};

const parsers: Record<(typeof SETTING_PARAMS)[number], [keyof Settings, (v: string) => unknown]> = {
  'max-width': ['maxWidth', posInt(1, MAX_DIMENSION)],
  'max-height': ['maxHeight', posInt(1, MAX_DIMENSION)],
  fit: ['fit', oneOf(ENUMS.fit)],
  format: ['format', oneOf(ENUMS.format)],
  mode: ['mode', oneOf(ENUMS.mode)],
  quality: ['quality', posInt(1, 100)],
  'target-kb': ['targetKB', posInt(1, MAX_TARGET_KB)],
  'min-aspect': ['minAspect', parseAspect],
  'max-aspect': ['maxAspect', parseAspect],
  'crop-position': ['cropPosition', oneOf(ENUMS.cropPosition)],
  'srcset-widths': ['srcset', widths],
  'srcset-fallback': ['srcsetFallback', (v) => oneOf(['true', 'false'])(v) === 'true'],
};

export function settingsFromParams(get: (name: string) => string | null): { settings: Partial<Settings>; errors: string[] } {
  const settings: Partial<Settings> = {};
  const errors: string[] = [];
  for (const name of SETTING_PARAMS) {
    const raw = get(name);
    if (raw === null || raw.trim() === '') continue;
    const [key, parse] = parsers[name];
    try {
      (settings as Record<string, unknown>)[key] = parse(raw.trim());
    } catch (e) {
      errors.push(`${name}="${raw}": ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (settings.minAspect && settings.maxAspect && settings.minAspect > settings.maxAspect) {
    errors.push('min-aspect is larger than max-aspect; both ignored.');
    delete settings.minAspect;
    delete settings.maxAspect;
  }
  return { settings, errors };
}

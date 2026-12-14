import { settingsFromParams, settingsToParams } from './params';
import { DEFAULT_PRESET_ID, getPreset, mergeSettings, presetAfterEdit, PRESETS, qualityRange, type Settings } from './presets';

/** Where a tab starts when it's opened with a link to settings. Unlike an embed's, they aren't pinned: the user can change everything. */
export interface LinkedSettings {
  presetId: string;
  settings: Settings;
  /** `sizes` for the srcset HTML. */
  sizes?: string;
  /** Parameters that couldn't be used. Names only: a link's values are anyone's text, which the page mustn't show as its own. */
  ignored: string[];
}

const isBuiltIn = (id: string) => PRESETS.some((p) => p.id === id);

/** The settings (other than off or unset ones) that aren't the preset's own. */
function changes(presetId: string, s: Settings): Partial<Settings> {
  const base = getPreset(presetId).settings;
  const keys = [...new Set([...Object.keys(base), ...Object.keys(s)])] as (keyof Settings)[];
  return Object.fromEntries(keys.filter((k) => JSON.stringify(s[k] || undefined) !== JSON.stringify(base[k] || undefined)).map((k) => [k, s[k]]));
}

/** `cover` needs both sizes. Without them the encoder doesn't crop, so it's the same as `inside`. */
const hasBothSizes = (s: Settings) => !!(s.maxWidth && s.maxHeight);

/**
 * Query string that opens the site with these settings. A built-in preset is linked by name. Custom settings and saved
 * presets, which other browsers don't have, are written out, so a link keeps its meaning if our defaults change. Only
 * what's in use: a target size in a link with a fixed quality would be misleading.
 */
export function settingsQuery(presetId: string, settings: Settings, sizes: string): string {
  const s: Settings = settings.fit === 'cover' && !hasBothSizes(settings) ? { ...settings, fit: 'inside' } : settings;
  const custom = presetId === 'custom' || !isBuiltIn(presetId);
  const written: Partial<Settings> = custom ? { maxWidth: undefined, maxHeight: undefined, ...s } : changes(presetId, s);
  // Without it, a format alone would convert the preset's quality to its own scale.
  if (written.format) written.quality = s.quality;
  if (s.mode !== 'fixed') delete written.quality;
  if (s.mode !== 'smart') delete written.ssimTarget;
  if (s.mode !== 'target') delete written.targetKB;
  if (s.format !== 'auto') delete written.opaqueFormat;
  // Off, as without the parameter.
  if (!written.suffix) delete written.suffix;
  if (!written.srcset) delete written.srcset;
  if (!written.srcsetFallback) delete written.srcsetFallback;
  const params = new URLSearchParams({ preset: custom ? 'custom' : presetId, ...settingsToParams(written) });
  if (s.srcset && sizes.trim() && sizes !== '100vw') params.set('srcset-sizes', sizes);
  return `?${params}`;
}

/**
 * Reads a link to settings. `fallback` is the preset it starts from when it names none. Null if the URL has no settings,
 * so other parameters (such as campaign tags) change nothing.
 */
export function parseSettingsQuery(search: string, fallback = DEFAULT_PRESET_ID): LinkedSettings | null {
  const params = new URLSearchParams(search);
  // The last one, so adding to the end of a copied link changes what's already in it.
  const get = (name: string) => params.getAll(name).at(-1) ?? null;
  const { settings: given, invalid } = settingsFromParams(get);
  const preset = get('preset');
  const sizes = get('srcset-sizes')?.trim() || undefined;
  if (!preset && !sizes && !Object.keys(given).length && !invalid.length) return null;
  const known = !preset || isBuiltIn(preset);
  const ignored = known ? invalid : ['preset', ...invalid];
  const start = preset && known ? preset : fallback;
  const base = getPreset(start).settings;
  // The panel and saved presets only go as low as the format's slider.
  const [lo, hi] = qualityRange(given.format ?? base.format);
  if (given.quality !== undefined && (given.quality < lo || given.quality > hi)) {
    delete given.quality;
    ignored.push('quality');
  }
  const settings = mergeSettings(base, given);
  if (settings.fit === 'cover' && !hasBothSizes(settings)) {
    settings.fit = 'inside';
    if (given.fit) ignored.push('fit');
  }
  return { presetId: presetAfterEdit(start, Object.keys(changes(start, settings))), settings, sizes, ignored };
}

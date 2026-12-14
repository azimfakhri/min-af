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

/**
 * Query string that opens the site with these settings. Built on a built-in preset, because other browsers don't have
 * this one's saved presets.
 */
export function settingsQuery(presetId: string, s: Settings, sizes: string): string {
  const base = isBuiltIn(presetId) ? presetId : 'custom';
  const changed = changes(base, s);
  // Without it, a format alone would convert the preset's quality to its own scale.
  if (changed.format) changed.quality = s.quality;
  const params = new URLSearchParams({ preset: base, ...settingsToParams(changed) });
  if (s.srcset && sizes.trim() && sizes !== '100vw') params.set('srcset-sizes', sizes);
  return `?${params}`;
}

/** Reads a link to settings. Null if the URL has none, so other parameters (such as campaign tags) change nothing. */
export function parseSettingsQuery(search: string): LinkedSettings | null {
  const params = new URLSearchParams(search);
  const { settings: given, errors } = settingsFromParams((name) => params.get(name));
  const preset = params.get('preset');
  const sizes = params.get('srcset-sizes')?.trim() || undefined;
  if (!preset && !sizes && !Object.keys(given).length && !errors.length) return null;
  const known = !preset || isBuiltIn(preset);
  // Each error starts with its parameter's name.
  const ignored = errors.map((e) => e.match(/^[a-z-]+/)![0]);
  if (!known) ignored.unshift('preset');
  const start = preset && known ? preset : DEFAULT_PRESET_ID;
  const settings = mergeSettings(getPreset(start).settings, given);
  // The panel and saved presets only go as low as the format's slider.
  const [lo, hi] = qualityRange(settings.format);
  settings.quality = Math.min(hi, Math.max(lo, settings.quality));
  return { presetId: presetAfterEdit(start, Object.keys(changes(start, settings))), settings, sizes, ignored };
}

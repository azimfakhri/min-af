import { applyPreset, getPreset, type Preset, type Settings } from './presets';

export type SettingsView = 'simple' | 'advanced';

/** The embeds' `view` attribute or URL parameter. Invalid values are reported in `error`, like the other settings. */
export function parseView(value: string | null): { view?: SettingsView; error?: string } {
  if (value === null) return {};
  return value === 'simple' || value === 'advanced' ? { view: value } : { error: `view="${value}" (use simple or advanced)` };
}

/** The built-in presets offered in Simple view, in plain words. */
export const SIMPLE_PRESETS: Preset[] = [
  { id: 'content', label: 'Website', hint: 'Photos for a website or blog' },
  { id: 'og', label: 'WhatsApp / Facebook', hint: 'Link previews when you share a page' },
  { id: 'instagram', label: 'Instagram', hint: 'A portrait Instagram post' },
  { id: 'email', label: 'Email', hint: 'Photos in an email or newsletter' },
  { id: 'form', label: 'Form upload', hint: 'Under 100 KB, for forms with a size limit' },
].map((p) => ({ ...p, settings: getPreset(p.id).settings }));

/** Plain words for the smart quality target. */
export const SIMPLE_QUALITY = [
  { ssimTarget: 0.97, label: 'Smaller file' },
  { ssimTarget: 0.98, label: 'Balanced' },
  { ssimTarget: 0.99, label: 'Best quality' },
];

const isSimpleQuality = (ssimTarget: number) => SIMPLE_QUALITY.some((q) => q.ssimTarget === ssimTarget);

/** A built-in preset's settings, keeping the user's quality choice if it's one the UI can show. */
export function withQualityChoice(preset: Settings, current: Settings): Settings {
  return isSimpleQuality(current.ssimTarget) ? { ...preset, ssimTarget: current.ssimTarget } : preset;
}

/** Saved presets for Simple view, told apart from a built-in choice with the same name. */
export function labelSaved(saved: Preset[]): Preset[] {
  const taken = new Set(SIMPLE_PRESETS.map((p) => p.label.toLowerCase()));
  return saved.map((p) => (taken.has(p.label.toLowerCase()) ? { ...p, label: `${p.label} (saved)` } : p));
}

const KEYS = (a: Settings, b: Settings) => [...new Set([...Object.keys(a), ...Object.keys(b)])] as (keyof Settings)[];

/**
 * Whether the settings are more than Simple view can show, so it should say so instead of hiding them. A quality
 * Simple view offers isn't counted, because it has its own control. Saved presets count as understood while still selected.
 */
export function hasCustomSettings(settings: Settings, presetId: string, pinned: Partial<Settings> = {}): boolean {
  if (settings.srcset && !pinned.srcset) return true;
  if (presetId.startsWith('saved:')) return false;
  if (!SIMPLE_PRESETS.some((p) => p.id === presetId)) return true;
  if (settings.mode === 'smart' && !isSimpleQuality(settings.ssimTarget) && settings.ssimTarget !== pinned.ssimTarget) return true;
  const expected = applyPreset(getPreset(presetId).settings, settings, pinned);
  return KEYS(settings, expected).some((k) => k !== 'ssimTarget' && JSON.stringify(settings[k]) !== JSON.stringify(expected[k]));
}

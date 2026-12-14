import { QUALITY_RANGE } from './search';
import type { CropPosition, Fit } from './geometry';

export type OutputFormat = 'jpeg' | 'webp' | 'png' | 'avif';
export type FormatChoice = OutputFormat | 'auto';
export type QualityMode = 'smart' | 'fixed' | 'target';

export interface Settings {
  maxWidth?: number;
  maxHeight?: number;
  fit: Fit;
  /** Crop images narrower/taller than this width/height ratio (e.g. 4/3). Unset = never. */
  minAspect?: number;
  /** Crop images wider than this width/height ratio (e.g. 16/9). Unset = never. */
  maxAspect?: number;
  /** Part of the image kept when cropping (aspect limits and `cover`). Default 'center'. */
  cropPosition?: CropPosition;
  format: FormatChoice;
  /** Format Auto uses for opaque images. */
  opaqueFormat: 'jpeg' | 'webp';
  mode: QualityMode;
  /** Used in fixed mode. */
  quality: number;
  /** Used in smart mode. */
  ssimTarget: number;
  /** Used in target mode. */
  targetKB: number;
  suffix: string;
  /** Responsive export: widths (px) below the full-size output to also export. Unset = off. See `optimizer.srcset()`. */
  srcset?: number[];
  /** Responsive export: also export every width as JPEG for a `<picture>` fallback (skipped when the output is JPEG). */
  srcsetFallback?: boolean;
}

export interface Preset {
  id: string;
  label: string;
  hint: string;
  settings: Settings;
}

const base: Settings = {
  fit: 'inside',
  format: 'auto',
  opaqueFormat: 'webp',
  mode: 'smart',
  quality: 80,
  ssimTarget: 0.98,
  targetKB: 200,
  suffix: '',
};

const p = (id: string, label: string, hint: string, s: Partial<Settings>): Preset => ({
  id,
  label,
  hint,
  settings: { ...base, ...s },
});

export const PRESETS: Preset[] = [
  p('hero', 'Web hero', 'Max 2400 px wide, WebP', { maxWidth: 2400, opaqueFormat: 'webp', quality: 80 }),
  p('content', 'Content image', 'Max 1600 px wide, WebP', { maxWidth: 1600, opaqueFormat: 'webp', quality: 80 }),
  p('thumb', 'Thumbnail', 'Max 600 px wide, WebP', { maxWidth: 600, opaqueFormat: 'webp', quality: 78 }),
  p('og', 'WhatsApp / Facebook', '1200×630 link preview, JPEG', {
    maxWidth: 1200,
    maxHeight: 630,
    fit: 'cover',
    opaqueFormat: 'jpeg',
    quality: 82,
  }),
  p('instagram', 'Instagram post', '1080×1350 portrait, JPEG', {
    maxWidth: 1080,
    maxHeight: 1350,
    fit: 'cover',
    opaqueFormat: 'jpeg',
    quality: 85,
  }),
  p('wordpress', 'WordPress', 'Max 2560 px, JPEG', { maxWidth: 2560, maxHeight: 2560, opaqueFormat: 'jpeg', quality: 82 }),
  p('shopify', 'Shopify product', 'Max 2048×2048, WebP', { maxWidth: 2048, maxHeight: 2048, opaqueFormat: 'webp', quality: 82 }),
  p('email', 'Email newsletter', '1200 px (2× of 600), JPEG', { maxWidth: 1200, opaqueFormat: 'jpeg', quality: 78 }),
  p('form', 'Form upload', 'Under 100 KB, JPEG', { maxWidth: 1200, maxHeight: 1200, opaqueFormat: 'jpeg', mode: 'target', targetKB: 100 }),
  p('custom', 'Custom', 'Your own size, format and quality', { maxWidth: 1600 }),
];

export const DEFAULT_PRESET_ID = 'content';

/**
 * Quality slider bounds. They start where target mode's search does, so any quality the encoder picks can be shown.
 * AVIF's scale runs lower than JPEG/WebP's (~55 ≈ JPEG/WebP 80).
 */
export function qualityRange(format: FormatChoice | undefined): [number, number] {
  return [QUALITY_RANGE[format === 'avif' ? 'avif' : 'jpeg'].target[0], 100];
}

const AVIF_OFFSET = 25;

/** Carry a quality across a format change: AVIF ≈ JPEG/WebP − 25, clamped to the new format's range. */
export function convertQuality(q: number, from: FormatChoice, to: FormatChoice): number {
  const a = from === 'avif';
  const b = to === 'avif';
  if (a === b) return q;
  const [lo, hi] = qualityRange(to);
  return Math.min(hi, Math.max(lo, a ? q + AVIF_OFFSET : q - AVIF_OFFSET));
}

/** Apply a patch; a format change without an explicit quality carries the quality over to the new scale. */
export function mergeSettings(s: Settings, patch: Partial<Settings>): Settings {
  const out = { ...s, ...patch };
  if (patch.format !== undefined && patch.quality === undefined) out.quality = convertQuality(s.quality, s.format, out.format);
  return out;
}

/** Settings after switching to a preset. Responsive export isn't part of a preset, and embedder-pinned settings always win. */
export function applyPreset(preset: Settings, current: Settings, pinned: Partial<Settings> = {}): Settings {
  return mergeSettings(preset, { srcset: current.srcset, srcsetFallback: current.srcsetFallback, ...pinned });
}

/** Settings no preset sets (responsive export); editing them keeps the current preset selected. */
const NOT_IN_PRESETS = new Set(['srcset', 'srcsetFallback']);

/**
 * The selected preset once these settings have been edited. An edit turns the selection into Custom. The smart quality
 * level is a choice on top of a built-in preset, so it keeps the selection; a saved preset includes its own level, so
 * there it's an edit.
 */
export function presetAfterEdit(id: string, keys: string[]): string {
  const edited = keys.filter((k) => !NOT_IN_PRESETS.has(k));
  return edited.every((k) => k === 'ssimTarget' && !id.startsWith('saved:')) ? id : 'custom';
}

export function getPreset(id: string): Preset {
  return PRESETS.find((x) => x.id === id) ?? PRESETS.find((x) => x.id === DEFAULT_PRESET_ID)!;
}

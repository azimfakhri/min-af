import { describe, expect, it } from 'vitest';
import { applyPreset, getPreset, type Settings } from '../../src/lib/presets';
import { SIMPLE_PRESETS, hasCustomSettings, labelSaved, parseView, withQualityChoice } from '../../src/lib/simpleView';

const content = getPreset('content').settings;

describe('hasCustomSettings', () => {
  it('is false for each Simple preset as it comes', () => {
    for (const p of SIMPLE_PRESETS) expect(hasCustomSettings(getPreset(p.id).settings, p.id)).toBe(false);
  });
  it('ignores the quality choice', () => {
    expect(hasCustomSettings({ ...content, ssimTarget: 0.99 }, 'content')).toBe(false);
  });
  it('reports presets Simple view does not offer', () => {
    expect(hasCustomSettings(getPreset('hero').settings, 'hero')).toBe(true);
    expect(hasCustomSettings(content, 'custom')).toBe(true);
  });
  it('reports a changed value', () => {
    expect(hasCustomSettings({ ...content, maxWidth: 800 }, 'content')).toBe(true);
    expect(hasCustomSettings({ ...content, format: 'avif' }, 'content')).toBe(true);
  });
  it('reports responsive export, unless the embedder pinned it', () => {
    const on: Settings = { ...content, srcset: [600] };
    expect(hasCustomSettings(on, 'content')).toBe(true);
    expect(hasCustomSettings(on, 'content', { srcset: [600] })).toBe(false);
  });
  it('does not count pinned settings as custom', () => {
    const pinned = { maxWidth: 800, format: 'webp' as const };
    expect(hasCustomSettings(applyPreset(content, content, pinned), 'content', pinned)).toBe(false);
  });
  it('reports a smart quality Simple view cannot show', () => {
    expect(hasCustomSettings({ ...content, ssimTarget: 0.85 }, 'content')).toBe(true);
  });
  it('does not count a pinned smart quality as custom, whatever it is', () => {
    const pinned = { ssimTarget: 0.95 };
    expect(hasCustomSettings(applyPreset(content, content, pinned), 'content', pinned)).toBe(false);
    expect(hasCustomSettings({ ...content, ssimTarget: 0.9 }, 'content', pinned)).toBe(true);
  });
  it('accepts a selected saved preset, whatever it holds', () => {
    expect(hasCustomSettings({ ...content, maxWidth: 800 }, 'saved:blog')).toBe(false);
  });
});

it('parseView takes the two views, and reports anything else', () => {
  expect(parseView(null)).toEqual({});
  expect(parseView('simple')).toEqual({ view: 'simple' });
  expect(parseView('advanced')).toEqual({ view: 'advanced' });
  for (const bad of ['', 'Simple', 'basic']) expect(parseView(bad)).toEqual({ error: expect.stringContaining(`view="${bad}"`) });
});

it('withQualityChoice carries a quality the UI can show, and no other', () => {
  expect(withQualityChoice(content, { ...content, ssimTarget: 0.99 }).ssimTarget).toBe(0.99);
  expect(withQualityChoice(content, { ...content, ssimTarget: 0.85 })).toEqual(content);
});

it('labelSaved tells a saved preset from a built-in choice of the same name', () => {
  const saved = ['website', 'Blog'].map((label) => ({ id: `saved:${label}`, label, hint: '', settings: content }));
  expect(labelSaved(saved).map((p) => p.label)).toEqual(['website (saved)', 'Blog']);
});

import { describe, expect, it } from 'vitest';
import { settingsFromParams, settingsToParams } from '../../src/lib/params';
import { getPreset, PRESETS, type Settings } from '../../src/lib/presets';
import { parseSettings } from '../../src/lib/settingsSchema';
import { parseSettingsQuery, settingsQuery } from '../../src/lib/settingsLink';

const custom = getPreset('custom').settings;
const open = (presetId: string, s: Settings, sizes = '100vw') => parseSettingsQuery(settingsQuery(presetId, s, sizes))!;

/** Every field, none at its default. `Required` makes a new field fail the type check until it's here. */
const everything: Required<Settings> = {
  maxWidth: 1234,
  maxHeight: 567,
  fit: 'cover',
  minAspect: 4 / 3,
  maxAspect: 1.9,
  cropPosition: 'top',
  format: 'avif',
  opaqueFormat: 'jpeg',
  mode: 'fixed',
  quality: 42,
  ssimTarget: 0.97,
  targetKB: 321,
  suffix: ' -web & more+',
  srcset: [400, 800],
  srcsetFallback: true,
};

describe('a link to settings', () => {
  it('carries every setting', () => {
    expect(open('custom', everything, '(min-width: 800px) 50vw, 100vw')).toEqual({ presetId: 'custom', settings: everything, sizes: '(min-width: 800px) 50vw, 100vw', ignored: [] });
  });
  it('is short for a built-in preset, and selects it', () => {
    for (const p of PRESETS) {
      expect(settingsQuery(p.id, p.settings, '100vw')).toBe(`?preset=${p.id}`);
      expect(open(p.id, p.settings)).toEqual({ presetId: p.id, settings: p.settings, sizes: undefined, ignored: [] });
    }
  });
  it('keeps the preset selected with another quality level or responsive sizes, as the panel does', () => {
    const og = { ...getPreset('og').settings, ssimTarget: 0.99, srcset: [600] };
    expect(open('og', og)).toMatchObject({ presetId: 'og', settings: og });
  });
  it('writes out a saved preset, which other browsers do not have', () => {
    const blog = { ...custom, maxWidth: 800 };
    expect(settingsQuery('saved:blog', blog, '100vw')).toBe('?preset=custom&max-width=800');
    expect(open('saved:blog', blog)).toMatchObject({ presetId: 'custom', settings: blog });
  });
  it('can say that there is no size limit', () => {
    expect(open('custom', { ...custom, maxWidth: undefined }).settings.maxWidth).toBeUndefined();
    expect(open('custom', { ...custom, maxWidth: undefined, maxHeight: 500 }).settings).toMatchObject({ maxWidth: undefined, maxHeight: 500 });
  });
  it('keeps a quality that happens to be the preset’s when the format changes', () => {
    expect(open('custom', { ...custom, format: 'avif', quality: 80 }).settings).toMatchObject({ format: 'avif', quality: 80 });
  });
  it('drops an empty sizes, and sizes without responsive export', () => {
    expect(open('custom', { ...custom, srcset: [600] }, ' ').sizes).toBeUndefined();
    expect(open('custom', custom, '50vw').sizes).toBeUndefined();
  });
});

describe('parseSettingsQuery', () => {
  it('ignores a URL without settings', () => {
    for (const search of ['', '?', '?utm_source=news&view=simple', '?max-width=']) expect(parseSettingsQuery(search)).toBeNull();
  });
  it('takes hand-written links, starting from the default preset', () => {
    expect(parseSettingsQuery('?max-width=800&utm_source=news')).toMatchObject({ presetId: 'custom', settings: { ...getPreset('content').settings, maxWidth: 800 } });
    expect(parseSettingsQuery('?preset=form&target-kb=150')).toMatchObject({ presetId: 'custom', settings: { ...getPreset('form').settings, targetKB: 150 } });
    // The preset's own value isn't an edit.
    expect(parseSettingsQuery('?preset=og&max-width=1200')!.presetId).toBe('og');
    expect(parseSettingsQuery('?format=avif')!.settings.quality).toBe(55);
  });
  it('names what it cannot use, without repeating its text, and uses the rest', () => {
    const r = parseSettingsQuery('?preset=<b>Pay+here</b>&max-width=big&quality=70&suffix=../x&min-aspect=2&max-aspect=1')!;
    expect(r.ignored).toEqual(['preset', 'max-width', 'suffix', 'min-aspect']);
    expect(r).toMatchObject({ presetId: 'custom', settings: { ...getPreset('content').settings, quality: 70 } });
    expect(parseSettingsQuery('?preset=saved:blog')).toMatchObject({ presetId: 'content', ignored: ['preset'] });
    expect(parseSettingsQuery('?preset=__proto__')).toMatchObject({ presetId: 'content', ignored: ['preset'] });
  });
  it('only gives settings the panel can show and a preset can hold', () => {
    for (const search of ['?format=jpeg&quality=1', '?format=avif&quality=1', '?ssim-target=0.5', '?max-width=none']) {
      const { settings } = parseSettingsQuery(search)!;
      expect(() => parseSettings(JSON.parse(JSON.stringify(settings)))).not.toThrow();
    }
    expect(parseSettingsQuery('?format=jpeg&quality=1')!.settings.quality).toBe(30);
  });
});

describe('settingsToParams', () => {
  it('is the inverse of settingsFromParams', () => {
    const params = settingsToParams(everything);
    expect(params).toMatchObject({ 'min-aspect': '4:3', 'max-aspect': '19:10', 'srcset-widths': '400,800', suffix: everything.suffix });
    expect(settingsFromParams((n) => params[n] ?? null)).toEqual({ settings: everything, errors: [] });
  });
  it('keeps a ratio exact when its short form would not be', () => {
    const r = 1.3333;
    expect(settingsToParams({ minAspect: r })).toEqual({ 'min-aspect': '1.3333' });
  });
});

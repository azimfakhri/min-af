import { describe, expect, it } from 'vitest';
import { outputName } from '../../src/lib/naming';
import { SETTING_PARAMS, settingsFromParams, settingsToParams } from '../../src/lib/params';
import { getPreset, PRESETS, type Settings } from '../../src/lib/presets';
import { parseSettings } from '../../src/lib/settingsSchema';
import { parseSettingsQuery, settingsQuery } from '../../src/lib/settingsLink';
import { srcsetHtml } from '../../src/lib/srcset';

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
  it('carries every setting in use', () => {
    const { ssimTarget, targetKB, opaqueFormat } = custom;
    expect(open('custom', everything, '(min-width: 800px) 50vw, 100vw')).toEqual({
      presetId: 'custom',
      settings: { ...everything, ssimTarget, targetKB, opaqueFormat },
      sizes: '(min-width: 800px) 50vw, 100vw',
      ignored: [],
    });
    const { quality } = custom;
    expect(open('custom', { ...everything, format: 'auto', mode: 'smart' }).settings).toEqual({ ...everything, format: 'auto', mode: 'smart', quality, targetKB });
    expect(open('custom', { ...everything, format: 'auto', mode: 'target' }).settings).toEqual({ ...everything, format: 'auto', mode: 'target', quality, ssimTarget });
  });
  it('only mentions the quality mode in use', () => {
    const names = (mode: Settings['mode']) => [...new URLSearchParams(settingsQuery('custom', { ...custom, mode }, '100vw')).keys()].filter((k) => ['quality', 'ssim-target', 'target-kb'].includes(k));
    expect([names('fixed'), names('smart'), names('target')]).toEqual([['quality'], ['ssim-target'], ['target-kb']]);
  });
  it('is short for a built-in preset, and selects it', () => {
    for (const p of PRESETS.filter((x) => x.id !== 'custom')) {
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
    expect(settingsQuery('saved:blog', blog, '100vw')).toBe(settingsQuery('custom', blog, '100vw'));
    expect(open('saved:blog', blog)).toMatchObject({ presetId: 'custom', settings: blog });
  });
  it('writes out custom settings, so it means the same if a default changes', () => {
    expect(settingsQuery('custom', custom, '100vw')).toBe(
      '?preset=custom&max-width=1600&max-height=none&fit=inside&format=auto&opaque-format=webp&mode=smart&ssim-target=0.98',
    );
    expect(open('custom', custom)).toEqual({ presetId: 'custom', settings: custom, sizes: undefined, ignored: [] });
  });
  it('can be made whatever the crop limits are', () => {
    for (const r of [1 / 300, 0.003, 1e-7, 1.3333, 4 / 3, 250, 1e21]) expect(open('custom', { ...custom, minAspect: r }).settings.minAspect).toBe(r);
  });
  it('does not crop to a size that was cleared, like the encoder', () => {
    expect(open('custom', { ...getPreset('og').settings, maxHeight: undefined })).toMatchObject({ settings: { fit: 'inside', maxWidth: 1200, maxHeight: undefined }, ignored: [] });
  });
  it('can say that there is no size limit', () => {
    expect(open('custom', { ...custom, maxWidth: undefined }).settings.maxWidth).toBeUndefined();
    expect(open('custom', { ...custom, maxWidth: undefined, maxHeight: 500 }).settings).toMatchObject({ maxWidth: undefined, maxHeight: 500 });
  });
  it('keeps a quality that happens to be the preset’s when the format changes', () => {
    expect(open('custom', { ...custom, mode: 'fixed', format: 'avif', quality: 80 }).settings).toMatchObject({ format: 'avif', quality: 80 });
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
    expect(r.ignored).toEqual(['preset', 'max-width', 'suffix', 'min-aspect', 'max-aspect']);
    expect(r).toMatchObject({ presetId: 'custom', settings: { ...getPreset('content').settings, quality: 70 } });
    expect(parseSettingsQuery('?preset=saved:blog')).toMatchObject({ presetId: 'content', ignored: ['preset'] });
    expect(parseSettingsQuery('?preset=__proto__')).toMatchObject({ presetId: 'content', ignored: ['preset'] });
  });
  it('only gives settings the panel can show and a preset can hold', () => {
    for (const search of ['?format=jpeg&quality=1', '?format=avif&quality=1', '?ssim-target=0.5', '?max-width=none', '?fit=cover', '?preset=og&max-height=none']) {
      const { settings } = parseSettingsQuery(search)!;
      expect(() => parseSettings(JSON.parse(JSON.stringify(settings)))).not.toThrow();
    }
    // Ignored and named, not changed to another quality.
    expect(parseSettingsQuery('?mode=fixed&quality=5')).toMatchObject({ settings: { quality: 80 }, ignored: ['quality'] });
    expect(parseSettingsQuery('?format=avif&quality=20')).toMatchObject({ settings: { quality: 20 }, ignored: [] });
    expect(parseSettingsQuery('?fit=cover')).toMatchObject({ settings: { fit: 'inside' }, ignored: ['fit'] });
    expect(parseSettingsQuery('?fit=cover&max-width=500&max-height=500')).toMatchObject({ settings: { fit: 'cover' }, ignored: [] });
  });
  it('lets what is added to the end of a link replace what it had', () => {
    const link = settingsQuery('custom', { ...custom, mode: 'fixed' }, '100vw');
    expect(parseSettingsQuery(`${link}&quality=45`)).toMatchObject({ settings: { quality: 45 }, ignored: [] });
    expect(parseSettingsQuery(`${link}&quality=5`)).toMatchObject({ settings: { quality: 80 }, ignored: ['quality'] });
    expect(parseSettingsQuery('?preset=og&preset=thumb')!.presetId).toBe('thumb');
  });
  it('starts from the page’s own preset when the link names none', () => {
    expect(parseSettingsQuery('?suffix=-web', 'og')!.settings).toEqual({ ...getPreset('og').settings, suffix: '-web' });
    expect(parseSettingsQuery('?preset=thumb', 'og')!.presetId).toBe('thumb');
    expect(parseSettingsQuery('', 'og')).toBeNull();
  });
});

// Anyone can write a link and send it to someone, so nothing in it is trusted.
describe('a hostile link', () => {
  const MARKUP = `"><img src=x onerror="alert(1)"><script>alert(1)</script>`;

  it('cannot put anything but valid settings in any parameter', () => {
    for (const name of ['preset', ...SETTING_PARAMS]) {
      for (const bad of [MARKUP, 'javascript:alert(1)', '__proto__', 'constructor', '${1}', '1e999', '-1', '\0', '\u202e'.repeat(50), '9'.repeat(10_000)]) {
        const r = parseSettingsQuery(`?${new URLSearchParams({ [name]: bad })}`)!;
        // A suffix is free text, apart from what isn't safe in a file name.
        if (name === 'suffix' && r.settings.suffix === bad) expect(bad).not.toMatch(/[\\/:*?"<>|\p{Cc}]/u);
        else expect(r, `${name}=${bad.slice(0, 40)}`).toMatchObject({ presetId: 'content', settings: getPreset('content').settings, ignored: [name] });
      }
    }
  });
  it('cannot reach outside the folder or change the file type with a suffix', () => {
    for (const suffix of ['/../../x', '..\\x', 'a/b', 'C:x', 'x\0.exe', 'a\r\nb', 'x'.repeat(41)]) {
      expect(parseSettingsQuery(`?${new URLSearchParams({ suffix })}`)).toMatchObject({ settings: { suffix: '' }, ignored: ['suffix'] });
    }
    expect(outputName('photo.jpg', 'webp', parseSettingsQuery('?suffix=.exe')!.settings.suffix)).toBe('photo.exe.webp');
  });
  it('cannot pollute prototypes', () => {
    const r = parseSettingsQuery('?__proto__=x&constructor=x&__proto__[maxWidth]=1&max-width=800')!;
    expect(r.settings).toEqual({ ...getPreset('content').settings, maxWidth: 800 });
    expect(Object.getPrototypeOf(r.settings)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).maxWidth).toBeUndefined();
  });
  it('cannot ask for more work than the panel allows', () => {
    const widths = Array.from({ length: 13 }, (_, i) => 100 + i).join();
    expect(parseSettingsQuery(`?max-width=20001&max-height=1e9&target-kb=100001&srcset-widths=${widths}`)).toMatchObject({
      settings: getPreset('content').settings,
      ignored: ['max-width', 'max-height', 'target-kb', 'srcset-widths'],
    });
  });
  it('cannot put its own markup in the HTML people copy to their site', () => {
    const { sizes } = parseSettingsQuery(`?${new URLSearchParams({ 'srcset-widths': '600', 'srcset-sizes': MARKUP })}`)!;
    const candidates = [600, 1200].map((width) => ({ name: `a' onload='x-${width}w.webp`, width, height: 100 }));
    const html = srcsetHtml([{ mime: 'image/webp', candidates }], { sizes });
    expect(html.match(/</g)).toHaveLength(1);
    expect(html).toContain('sizes="&quot;>&lt;img src=x onerror=&quot;alert(1)&quot;>&lt;script>alert(1)&lt;/script>"');
  });
  it('is not what a copied link becomes, whatever was typed', () => {
    const s = { ...custom, suffix: '&preset=og#&max-width=1', srcset: [600] };
    expect(open('custom', s, '50vw&preset=og#"><b>')).toEqual({ presetId: 'custom', settings: s, sizes: '50vw&preset=og#"><b>', ignored: [] });
  });
});

describe('settingsToParams', () => {
  it('is the inverse of settingsFromParams', () => {
    const params = settingsToParams(everything);
    expect(params).toMatchObject({ 'min-aspect': '4:3', 'max-aspect': '19:10', 'srcset-widths': '400,800', suffix: everything.suffix });
    expect(settingsFromParams((n) => params[n] ?? null)).toEqual({ settings: everything, errors: [], invalid: [] });
  });
  it('keeps a ratio exact when its short form would not be', () => {
    const r = 1.3333;
    expect(settingsToParams({ minAspect: r })).toEqual({ 'min-aspect': '1.3333' });
  });
});

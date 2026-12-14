import { describe, expect, it } from 'vitest';
import { PRESETS, applyPreset, getPreset, type Settings } from '../../src/lib/presets';
import { MAX_SAVED_PRESETS, checkName, checkNewName, makePreset, mergePresets, parsePresetFile, parseStoredPresets, serializePresets, withoutNames } from '../../src/lib/savedPresets';
import { parseSettings } from '../../src/lib/settingsSchema';

const base = getPreset('content').settings;
const file = (presets: unknown[], extra: object = {}) => JSON.stringify({ app: 'af-image-optimizer', version: 1, presets, ...extra });

describe('parseSettings', () => {
  it('accepts every built-in preset', () => {
    for (const p of PRESETS) expect(parseSettings(p.settings)).toEqual(p.settings);
  });

  it.each([
    ['an unknown field', { ...base, evil: 1 }, /Unknown setting/],
    ['a prototype key', JSON.parse(`{"__proto__": {"x": 1}, "fit": "inside"}`), /Unknown setting/],
    ['srcset', { ...base, srcset: [600] }, /Unknown setting/],
    ['a missing field', { ...base, mode: undefined }, /Missing setting: mode/],
    ['a bad enum', { ...base, format: 'gif' }, /format must be/],
    ['a bad opaque format', { ...base, opaqueFormat: 'avif' }, /opaqueFormat must be/],
    ['a bad crop position', { ...base, cropPosition: 'middle' }, /cropPosition must be/],
    ['a string number', { ...base, maxWidth: '100' }, /maxWidth/],
    ['a fractional width', { ...base, maxWidth: 10.5 }, /maxWidth/],
    ['a huge width', { ...base, maxWidth: 20001 }, /maxWidth/],
    ['quality below the format range', { ...base, format: 'jpeg', quality: 1 }, /quality/],
    ['ssim out of range', { ...base, ssimTarget: 2 }, /ssimTarget/],
    ['a path in the suffix', { ...base, suffix: '../x' }, /suffix/],
    ['crossed aspect limits', { ...base, minAspect: 2, maxAspect: 1 }, /minAspect/],
    ['cover without both sizes', { ...base, fit: 'cover', maxHeight: undefined }, /cover/],
    ['an array', [], /object/],
    ['null', null, /object/],
  ])('rejects %s', (_label, value, message) => {
    expect(() => parseSettings(value)).toThrow(message);
  });

  it('uses the lower quality range for AVIF', () => {
    expect(parseSettings({ ...base, format: 'avif', quality: 20 }).quality).toBe(20);
  });
});

describe('checkName', () => {
  it('trims', () => expect(checkName('  Blog  ')).toEqual({ name: 'Blog' }));
  it('rejects empty, long and built-in names', () => {
    expect(checkName('   ')).toHaveProperty('error');
    expect(checkName('x'.repeat(41))).toHaveProperty('error');
    expect(checkName('content IMAGE')).toHaveProperty('error');
  });
});

it('checkNewName also refuses the names Simple view shows, which older presets may have', () => {
  expect(checkName('website')).toEqual({ name: 'website' });
  expect(checkNewName('website')).toEqual({ error: expect.stringContaining('built-in choice in Simple') });
  expect(checkNewName(' Blog ')).toEqual({ name: 'Blog' });
  expect(checkNewName('')).toHaveProperty('error');
});

describe('makePreset', () => {
  const settings: Settings = { ...base, maxHeight: undefined, srcset: [600], srcsetFallback: true };
  it('saves cover with a size cleared as inside', () => {
    expect(makePreset('Link', { ...base, fit: 'cover', maxWidth: 1200, maxHeight: undefined }).settings.fit).toBe('inside');
    expect(makePreset('Link', { ...base, fit: 'cover', maxWidth: 1200, maxHeight: 630 }).settings.fit).toBe('cover');
  });
  it('leaves out responsive export and unset fields', () => {
    const { settings: kept } = makePreset('Blog', settings);
    expect(kept).not.toHaveProperty('srcset');
    expect(kept).not.toHaveProperty('srcsetFallback');
    expect(kept).not.toHaveProperty('maxHeight');
  });
  it('can never take a built-in id', () => {
    expect(PRESETS.map((p) => p.id)).not.toContain(makePreset('content', base).id);
  });
});

describe('mergePresets', () => {
  it('replaces the same name, ignoring case', () => {
    const { presets, replaced } = mergePresets([makePreset('Blog', base), makePreset('Shop', base)], [makePreset('BLOG', { ...base, quality: 70 })]);
    expect(replaced).toBe(1);
    expect(presets.map((p) => p.label)).toEqual(['Shop', 'BLOG']);
  });
});

describe('preset files', () => {
  it('round-trips', () => {
    const presets = [makePreset('Blog', { ...base, maxWidth: 800, minAspect: 4 / 3, cropPosition: 'top' })];
    expect(parsePresetFile(serializePresets(presets))).toEqual(presets);
  });

  it.each([
    ['not JSON', 'nope', /valid JSON/],
    ['another file', '{"a":1}', /isn't a MinAF/],
    ['null', 'null', /isn't a MinAF/],
    ['a newer version', file([], { version: 2 }), /different version/],
    ['a built-in name', file([{ name: 'Custom', settings: base }]), /built-in/],
    ['a missing name', file([{ settings: base }]), /no name/],
    ['too many', file(Array.from({ length: MAX_SAVED_PRESETS + 1 }, (_, i) => ({ name: `p${i}`, settings: base }))), /up to/],
  ])('rejects %s', (_label, text, message) => {
    expect(() => parsePresetFile(text)).toThrow(message);
  });

  it('rejects the whole file for one bad entry, naming it', () => {
    const text = file([{ name: 'Good', settings: base }, { name: 'Bad', settings: { ...base, format: 'gif' } }]);
    expect(() => parsePresetFile(text)).toThrow(/"Bad": format/);
  });

  it('keeps the last of names that differ only by case', () => {
    const presets = parsePresetFile(file([{ name: 'Blog', settings: { ...base, maxWidth: 800 } }, { name: 'BLOG', settings: { ...base, maxWidth: 1200 } }]));
    expect(presets.map((p) => [p.label, p.settings.maxWidth])).toEqual([['BLOG', 1200]]);
  });

  it('rejects an unsafe suffix', () => {
    for (const suffix of ['x'.repeat(41), 'a\nb', 'a\u0000b', 'a\tb']) expect(() => parseSettings({ ...base, suffix })).toThrow(/suffix/);
    expect(parseSettings({ ...base, suffix: 'x'.repeat(40) }).suffix).toHaveLength(40);
  });
});

describe('parseStoredPresets', () => {
  const future = { name: 'Future', settings: { ...base, lqip: 'blur' } };

  it('reads nothing from empty or corrupt data, and may overwrite it', () => {
    for (const text of ['', 'garbage', '{"a":1}', 'null']) expect(parseStoredPresets(text)).toEqual({ presets: [], unreadable: [], newer: false });
  });

  it('keeps entries it cannot read, for writing back', () => {
    const stored = parseStoredPresets(file([{ name: 'Good', settings: base }, future]));
    expect(stored.presets.map((p) => p.label)).toEqual(['Good']);
    expect(stored.unreadable).toEqual([future]);
    expect(JSON.parse(serializePresets(stored.presets, stored.unreadable)).presets[1]).toEqual(future);
  });

  it('flags a newer file version', () => {
    expect(parseStoredPresets(file([{ name: 'Good', settings: base }], { version: 2 }))).toEqual({ presets: [], unreadable: [], newer: true });
  });

  it('lets the user replace an unreadable entry by name', () => {
    expect(withoutNames([future, 'odd', null], [makePreset('FUTURE', base)])).toEqual(['odd', null]);
  });
});

describe('applyPreset', () => {
  const current: Settings = { ...base, srcset: [600, 1200], srcsetFallback: true };
  it('keeps responsive export across a switch', () => {
    const out = applyPreset(makePreset('Blog', { ...base, maxWidth: 800 }).settings, current);
    expect(out).toMatchObject({ maxWidth: 800, srcset: [600, 1200], srcsetFallback: true });
  });
  it('reapplies pinned settings over a saved preset', () => {
    const out = applyPreset(makePreset('Blog', { ...base, maxWidth: 800, format: 'jpeg' }).settings, current, { maxWidth: 400, format: 'webp' });
    expect(out).toMatchObject({ maxWidth: 400, format: 'webp' });
  });
  it('does not leave values from the previous preset behind', () => {
    const out = applyPreset(makePreset('Blog', { ...base, maxHeight: undefined }).settings, { ...base, maxHeight: 500, minAspect: 1 });
    expect(out.maxHeight).toBeUndefined();
    expect(out.minAspect).toBeUndefined();
  });
});

import { describe, expect, it } from 'vitest';
import { displayP3ToSrgb, iccToSrgb, type ToSrgb } from '../../src/lib/icc';
import { cicpTag, curvTag, iccProfile, paraTag, PRIMARIES, SRGB_CURVE } from '../iccProfile';

const srgbCurve = paraTag(3, SRGB_CURVE);
const p3 = iccProfile(PRIMARIES.p3, srgbCurve);

function expectNear(convert: ToSrgb | null, input: number[], want: number[]) {
  const px = new Uint8ClampedArray(input);
  convert!(px);
  px.forEach((v, i) => expect(Math.abs(v - want[i]), `${[...px]} vs ${want}`).toBeLessThanOrEqual(1));
}

// Expected values come from Chromium and WebKit, which agree on them.
describe('iccToSrgb', () => {
  it('converts Display P3, clips what sRGB can’t show, and leaves alpha alone', () => {
    expectNear(iccToSrgb(p3), [180, 110, 90, 7, 60, 170, 80, 255], [191, 106, 85, 7, 0, 173, 67, 255]);
  });
  it('keeps black, grey and white', () => {
    const grey = [0, 0, 0, 255, 128, 128, 128, 255, 255, 255, 255, 255];
    expectNear(iccToSrgb(p3), grey, grey);
  });
  it('converts Adobe RGB (a single gamma)', () => {
    expectNear(iccToSrgb(iccProfile(PRIMARIES.adobe, curvTag([2.19921875]))), [180, 110, 90, 255], [201, 110, 89, 255]);
  });
  it('reads curves stored as a table', () => {
    const table = Array.from({ length: 1024 }, (_, i) => (i / 1023 <= 0.04045 ? i / 1023 / 12.92 : ((i / 1023 + 0.055) / 1.055) ** 2.4));
    expectNear(iccToSrgb(iccProfile(PRIMARIES.p3, curvTag(table))), [180, 110, 90, 255], [191, 106, 85, 255]);
  });
  it('reads a profile that starts partway into its buffer', () => {
    const padded = new Uint8Array(p3.length + 5);
    padded.set(p3, 5);
    expectNear(iccToSrgb(padded.subarray(5)), [180, 110, 90, 255], [191, 106, 85, 255]);
  });
  it('has nothing to do for sRGB', () => {
    expect(iccToSrgb(iccProfile(PRIMARIES.srgb, srgbCurve))).toBeNull();
  });
  it('ignores profiles it can’t use', () => {
    expect(iccToSrgb(new Uint8Array())).toBeNull();
    expect(iccToSrgb(new Uint8Array(600))).toBeNull();
    expect(iccToSrgb(iccProfile(PRIMARIES.p3, srgbCurve, { space: 'CMYK' }))).toBeNull();
    expect(iccToSrgb(iccProfile(PRIMARIES.p3, paraTag(9, SRGB_CURVE)))).toBeNull();
    const noRed = Buffer.from(p3);
    noRed.write('xxxx', noRed.indexOf('rXYZ'), 'latin1');
    expect(iccToSrgb(noRed)).toBeNull();
  });
  it('leaves HDR and lookup-table profiles alone, though they have a matrix too', () => {
    const withTag = (name: string, tag: Buffer) => iccToSrgb(iccProfile(PRIMARIES.p3, srgbCurve, { extra: [[name, tag]] }));
    expect(withTag('cicp', cicpTag(12, 16))).toBeNull();
    expect(withTag('cicp', cicpTag(9, 18))).toBeNull();
    expect(withTag('A2B0', Buffer.alloc(32))).toBeNull();
    expect(withTag('cicp', cicpTag(12, 13))).not.toBeNull();
  });
  it('never throws on a truncated profile', () => {
    for (let n = 0; n < p3.length; n++) expect(() => iccToSrgb(p3.subarray(0, n))).not.toThrow();
  });
});

it('displayP3ToSrgb matches the embedded profile', () => {
  expectNear(displayP3ToSrgb(), [180, 110, 90, 7, 60, 170, 80, 255], [191, 106, 85, 7, 0, 173, 67, 255]);
});

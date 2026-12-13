/** Converts pixels to sRGB using an embedded colour profile, for decoders that leave that to the caller (libheif). */

/** Converts RGBA pixels in place. Alpha is untouched; colours outside sRGB are clipped. */
export type ToSrgb = (rgba: Uint8ClampedArray) => void;

type Vec3 = [number, number, number];
/** Encoded value (0–1) to linear light. */
type Curve = (x: number) => number;

/** XYZ (D50, as in ICC profiles) to linear sRGB, by row. */
const XYZ_TO_SRGB: [Vec3, Vec3, Vec3] = [
  [3.1338561, -1.6168667, -0.4906146],
  [-0.9787684, 1.9161415, 0.033454],
  [0.0719453, -0.2289914, 1.4052427],
];
/** Display P3 red, green and blue in XYZ (D50). */
const P3_COLORANTS: [Vec3, Vec3, Vec3] = [
  [0.515102, 0.241182, -0.00105],
  [0.291965, 0.692236, 0.041885],
  [0.157153, 0.066582, 0.784378],
];

const srgbCurve: Curve = (x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);

/** Linear light to 8-bit sRGB. Fine enough for the steep dark end (about five steps per output value). */
const STEPS = 16384;
let encodeTable: Uint8ClampedArray | undefined;
function encodeLut(): Uint8ClampedArray {
  encodeTable ??= Uint8ClampedArray.from({ length: STEPS + 1 }, (_, i) => {
    const x = i / STEPS;
    return 255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
  });
  return encodeTable;
}

function converter(colorants: [Vec3, Vec3, Vec3], curves: [Curve, Curve, Curve]): ToSrgb {
  const [r, g, b] = curves.map((c) => Float32Array.from({ length: 256 }, (_, i) => c(i / 255)));
  const m = XYZ_TO_SRGB.flatMap((row) => colorants.map((c) => row[0] * c[0] + row[1] * c[1] + row[2] * c[2]));
  if (![...r, ...g, ...b, ...m].every(Number.isFinite)) throw new RangeError('Damaged colour profile');
  const [m0, m1, m2, m3, m4, m5, m6, m7, m8] = m;
  const lut = encodeLut();
  const index = (v: number) => (v <= 0 ? 0 : v >= 1 ? STEPS : (v * STEPS + 0.5) | 0);
  return (px) => {
    for (let i = 0; i < px.length; i += 4) {
      const lr = r[px[i]];
      const lg = g[px[i + 1]];
      const lb = b[px[i + 2]];
      px[i] = lut[index(m0 * lr + m1 * lg + m2 * lb)];
      px[i + 1] = lut[index(m3 * lr + m4 * lg + m5 * lb)];
      px[i + 2] = lut[index(m6 * lr + m7 * lg + m8 * lb)];
    }
  };
}

/** Whether converting changes nothing, so sRGB images can skip the work. */
function isSrgb(convert: ToSrgb): boolean {
  const levels = [0, 32, 64, 128, 192, 255];
  const sample = Uint8ClampedArray.from(levels.flatMap((x) => levels.flatMap((y) => levels.flatMap((z) => [x, y, z, 255]))));
  const converted = sample.slice();
  convert(converted);
  return converted.every((v, i) => Math.abs(v - sample[i]) <= 1);
}

/** Display P3, for files that name it by number (nclx) instead of embedding a profile. */
export function displayP3ToSrgb(): ToSrgb {
  p3Converter ??= converter(P3_COLORANTS, [srgbCurve, srgbCurve, srgbCurve]);
  return p3Converter;
}
let p3Converter: ToSrgb | undefined;

/**
 * Reads an RGB matrix profile, which is what cameras and phones embed (Display P3, Adobe RGB). Null means leave the
 * pixels as they are: the profile is sRGB, another kind (lookup tables, HDR, CMYK), or damaged.
 */
export function iccToSrgb(icc: Uint8Array): ToSrgb | null {
  try {
    return parse(new DataView(icc.buffer, icc.byteOffset, icc.byteLength));
  } catch (e) {
    // Reading past the end of a truncated profile, or numbers that make no sense.
    if (e instanceof RangeError) return null;
    throw e;
  }
}

function parse(v: DataView): ToSrgb | null {
  const text = (o: number) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  const fixed = (o: number) => v.getInt32(o) / 65536;
  if (text(36) !== 'acsp' || text(16) !== 'RGB ' || text(20) !== 'XYZ ') return null;

  const tags = new Map<string, number>();
  for (let i = 0, n = Math.min(v.getUint32(128), 100); i < n; i++) tags.set(text(132 + i * 12), v.getUint32(132 + i * 12 + 4));

  // Lookup tables take precedence over the matrix, which is then only an approximation.
  if (['A2B0', 'A2B1', 'A2B2'].some((name) => tags.has(name))) return null;
  // HDR (PQ is 16, HLG is 18) needs tone mapping; its matrix and curves are a fallback too.
  const cicp = tags.get('cicp');
  if (cicp !== undefined && [16, 18].includes(v.getUint8(cicp + 9))) return null;

  const colorant = (name: string): Vec3 | null => {
    const o = tags.get(name);
    return o === undefined || text(o) !== 'XYZ ' ? null : [fixed(o + 8), fixed(o + 12), fixed(o + 16)];
  };
  const curve = (name: string): Curve | null => {
    const o = tags.get(name);
    if (o === undefined) return null;
    if (text(o) === 'curv') {
      const n = v.getUint32(o + 8);
      if (n === 0) return (x) => x;
      if (n === 1) {
        const gamma = v.getUint16(o + 12) / 256;
        return (x) => x ** gamma;
      }
      v.getUint16(o + 12 + (n - 1) * 2);
      const at = (i: number) => v.getUint16(o + 12 + i * 2) / 65535;
      return (x) => {
        const p = x * (n - 1);
        const i = Math.min(n - 2, Math.floor(p));
        return at(i) + (at(i + 1) - at(i)) * (p - i);
      };
    }
    if (text(o) !== 'para') return null;
    const type = v.getUint16(o + 8);
    const count = [1, 3, 4, 5, 7][type];
    if (!count) return null;
    const [g, a = 1, b = 0, c = 0, d = 0, e = 0, f = 0] = Array.from({ length: count }, (_, i) => fixed(o + 12 + i * 4));
    switch (type) {
      case 0:
        return (x) => x ** g;
      case 1:
        return (x) => (x >= -b / a ? (a * x + b) ** g : 0);
      case 2:
        return (x) => (x >= -b / a ? (a * x + b) ** g + c : c);
      default:
        return (x) => (x >= d ? (a * x + b) ** g + e : c * x + f);
    }
  };

  const colorants = [colorant('rXYZ'), colorant('gXYZ'), colorant('bXYZ')];
  const curves = [curve('rTRC'), curve('gTRC'), curve('bTRC')];
  if (colorants.includes(null) || curves.includes(null)) return null;
  const convert = converter(colorants as [Vec3, Vec3, Vec3], curves as [Curve, Curve, Curve]);
  return isSrgb(convert) ? null : convert;
}

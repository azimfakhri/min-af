/** Builds small ICC matrix profiles, so tests don't need to ship someone else's. */
type Vec3 = [number, number, number];

/** Red, green and blue in XYZ (D50). */
export const PRIMARIES: Record<'srgb' | 'p3' | 'adobe', [Vec3, Vec3, Vec3]> = {
  srgb: [[0.43607, 0.22249, 0.01392], [0.38515, 0.71687, 0.09708], [0.14307, 0.06061, 0.7141]],
  p3: [[0.5151, 0.24118, -0.00105], [0.29196, 0.69224, 0.04189], [0.15715, 0.06658, 0.78438]],
  adobe: [[0.60974, 0.31111, 0.01947], [0.20528, 0.62567, 0.06087], [0.14919, 0.06322, 0.74457]],
};
/** `para` type 3 parameters of the sRGB curve, which Display P3 uses too. */
export const SRGB_CURVE = [2.4, 1 / 1.055, 0.055 / 1.055, 1 / 12.92, 0.04045];

const s15 = (values: number[]) => {
  const b = Buffer.alloc(values.length * 4);
  values.forEach((v, i) => b.writeInt32BE(Math.round(v * 65536), i * 4));
  return b;
};
const head = (type: string, extra = 0) => Buffer.concat([Buffer.from(type.padEnd(4), 'latin1'), Buffer.alloc(4 + extra)]);
export const xyzTag = (v: Vec3) => Buffer.concat([head('XYZ '), s15(v)]);
export const paraTag = (type: number, params: number[]) => {
  const h = head('para', 4);
  h.writeUInt16BE(type, 8);
  return Buffer.concat([h, s15(params)]);
};
/** No values: linear. One: a gamma. More: a table from 0 to 1. */
export const curvTag = (values: number[]) => {
  const b = Buffer.concat([head('curv', 4), Buffer.alloc(values.length * 2)]);
  b.writeUInt32BE(values.length, 8);
  values.forEach((v, i) => b.writeUInt16BE(Math.round(v * (values.length === 1 ? 256 : 65535)), 12 + i * 2));
  return b;
};
/** Colour space by number (ITU-T H.273): primaries, transfer, matrix, full range. */
export const cicpTag = (primaries: number, transfer: number) => Buffer.concat([head('cicp'), Buffer.from([primaries, transfer, 0, 1])]);
const textTag = (text: string) => {
  const b = Buffer.concat([head('mluc', 20), Buffer.from(text, 'utf16le').swap16()]);
  b.writeUInt32BE(1, 8);
  b.writeUInt32BE(12, 12);
  b.write('enUS', 16, 'latin1');
  b.writeUInt32BE(text.length * 2, 20);
  b.writeUInt32BE(28, 24);
  return b;
};

export function iccProfile([r, g, b]: [Vec3, Vec3, Vec3], curve: Buffer, { space = 'RGB ', extra = [] as [string, Buffer][] } = {}): Buffer {
  const tags: [string, Buffer][] = [
    ['desc', textTag('Test')],
    ['cprt', textTag('None')],
    ['wtpt', xyzTag([0.9642, 1, 0.82491])],
    ['rXYZ', xyzTag(r)],
    ['gXYZ', xyzTag(g)],
    ['bXYZ', xyzTag(b)],
    ['rTRC', curve],
    ['gTRC', curve],
    ['bTRC', curve],
    ...extra,
  ];
  const header = Buffer.alloc(128);
  header.writeUInt32BE(0x04300000, 8); // version 4.3
  header.write('mntr', 12, 'latin1');
  header.write(space, 16, 'latin1');
  header.write('XYZ ', 20, 'latin1');
  header.writeUInt16BE(2026, 24);
  header.writeUInt16BE(1, 26);
  header.writeUInt16BE(1, 28);
  header.write('acsp', 36, 'latin1');
  s15([0.9642, 1, 0.82491]).copy(header, 68);
  const table = Buffer.alloc(4 + tags.length * 12);
  table.writeUInt32BE(tags.length, 0);
  const body: Buffer[] = [];
  let offset = header.length + table.length;
  tags.forEach(([name, data], i) => {
    table.write(name, 4 + i * 12, 'latin1');
    table.writeUInt32BE(offset, 8 + i * 12);
    table.writeUInt32BE(data.length, 12 + i * 12);
    const padded = Buffer.concat([data, Buffer.alloc(-data.length & 3)]);
    body.push(padded);
    offset += padded.length;
  });
  const out = Buffer.concat([header, table, ...body]);
  out.writeUInt32BE(out.length, 0);
  return out;
}

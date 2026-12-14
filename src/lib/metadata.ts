import type { InputFormat } from './detectFormat';
import { gifTexts } from './gif';

/**
 * Kinds of metadata a file can carry, in the order they're shown. Only whether a kind is there is ever reported, never
 * its value. The orientation and colour profile aren't listed: they're applied to or kept for the image.
 */
export const METADATA_LABELS = {
  location: 'location',
  camera: 'camera details',
  date: 'date',
  author: 'author details',
  thumbnail: 'embedded thumbnail',
  text: 'text comments',
  iptc: 'IPTC',
  xmp: 'editing data (XMP)',
  credentials: 'Content Credentials',
} as const;

export type MetadataKind = keyof typeof METADATA_LABELS;

/** Enough of an item for its tags: EXIF keeps them at the start, before the maker's own data and the thumbnail. */
const MAX_ITEM_BYTES = 256 * 1024;
const MAX_META_BOX_BYTES = 1024 * 1024;
/** Chunks or boxes followed through a file before giving up, so a crafted one can't keep us busy. */
const MAX_STEPS = 32;
/** A photo has one EXIF and one XMP item. A crafted file can list thousands, all of them the same large part of it. */
const MAX_ITEMS = 8;

type Found = Set<MetadataKind>;
type Read = (offset: number, length: number) => Promise<Uint8Array>;

const decoder = new TextDecoder('latin1');
const latin1 = (b: Uint8Array) => decoder.decode(b);
const ascii = (b: Uint8Array, o: number, n: number) => latin1(b.subarray(o, o + n));
const be = (b: Uint8Array, o: number, bytes: number) => {
  let n = 0;
  for (let i = 0; i < bytes; i++) n = n * 256 + (b[o + i] ?? 0);
  return n;
};
const le32 = (b: Uint8Array, o: number) => be(new Uint8Array([b[o + 3], b[o + 2], b[o + 1], b[o]]), 0, 4);

/**
 * Which kinds of metadata the file has. A kind is only reported if it's really there, with something in it. Some can be
 * missed: in a JPEG, PNG or GIF, only `head` (the start of the file) is searched, and in the first two only up to the
 * image data. If the file
 * can't be read further, the result is what was found so far.
 */
export async function findMetadata(file: Blob, head: Uint8Array, format: InputFormat): Promise<MetadataKind[]> {
  const found: Found = new Set();
  const read: Read = async (offset, length) => {
    if (offset + length <= head.length) return head.subarray(offset, offset + length);
    return new Uint8Array(await file.slice(offset, offset + length).arrayBuffer());
  };
  try {
    if (format === 'jpeg') jpeg(head, found);
    else if (format === 'png') png(head, found);
    else if (format === 'webp') await webp(read, found);
    else if (format === 'gif') gif(head, found);
    else await isoBmff(read, file.size, found);
  } catch {
    // Only information, so a file it can't follow is still optimised.
  }
  return (Object.keys(METADATA_LABELS) as MetadataKind[]).filter((k) => found.has(k));
}

/** "location, camera details and editing data (XMP)" */
export function describeMetadata(kinds: readonly MetadataKind[]): string {
  const labels = kinds.map((k) => METADATA_LABELS[k]);
  return labels.length < 2 ? labels.join() : `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;
}

/** Comments that encoders and editors write by themselves. */
const TOOL_COMMENT = /^\s*(creator: gd-jpeg|created with |file written by |file source: |lavc|lead technologies|compressed by |optimized (by|with) |processed by |resized (on|with) |edited with |converted with |generated (by|with) |software: )|ezgif\.com/i;

function comment(b: Uint8Array, found: Found) {
  if (hasText(b) && !TOOL_COMMENT.test(latin1(b))) found.add('text');
}

function gif(b: Uint8Array, found: Found) {
  const texts = gifTexts(b);
  for (const c of texts.comments) comment(c, found);
  for (const x of texts.xmp) xmp(x, found);
}

function jpeg(b: Uint8Array, found: Found) {
  let o = 2;
  while (o + 4 <= b.length && b[o] === 0xff) {
    const marker = b[o + 1];
    if (marker === 0xff) {
      o++;
      continue;
    }
    if (marker === 0xda || marker === 0xd9) return;
    // These have no length.
    if (marker >= 0xd0 && marker <= 0xd8) {
      o += 2;
      continue;
    }
    const end = o + 2 + be(b, o + 2, 2);
    const data = b.subarray(o + 4, end);
    if (marker === 0xe1 && ascii(data, 0, 6) === 'Exif\0\0') exif(data.subarray(6), found);
    else if (marker === 0xe1 && ascii(data, 0, 28) === 'http://ns.adobe.com/xap/1.0/') xmp(data, found);
    else if (marker === 0xeb && latin1(data).includes('c2pa')) found.add('credentials');
    else if (marker === 0xed && ascii(data, 0, 14) === 'Photoshop 3.0\0') photoshop(data, found);
    else if (marker === 0xfe) comment(data, found);
    o = end;
  }
}

function png(b: Uint8Array, found: Found) {
  let o = 8;
  while (o + 12 <= b.length) {
    const type = ascii(b, o + 4, 4);
    const data = b.subarray(o + 8, o + 8 + be(b, o, 4));
    if (type === 'IDAT' || type === 'IEND') return;
    if (type === 'eXIf') exif(data, found);
    else if (type === 'caBX') found.add('credentials');
    else if (type === 'iTXt' && ascii(data, 0, 17) === 'XML:com.adobe.xmp') xmp(data, found);
    else if (type === 'tEXt' || type === 'zTXt' || type === 'iTXt') pngText(type, data, found);
    o += 12 + be(b, o, 4);
  }
}

/** What programs write by themselves, which says nothing about a person, and other formats' blocks packed as text. */
const PNG_IGNORED = /^(software$|date:|raw profile type )/i;
const PNG_AUTHOR = /^(author|copyright)$/i;

/** A keyword, a zero, and the text: after a compression byte in zTXt, and after two bytes and two more names in iTXt. */
function pngText(type: string, b: Uint8Array, found: Found) {
  const end = b.indexOf(0);
  if (end < 1) return;
  const keyword = ascii(b, 0, end);
  let start = end + 1;
  // Compressed, "nothing" is 8 bytes.
  if (type === 'zTXt') start += 1 + 8;
  else if (type === 'iTXt') {
    const compressed = b[start] === 1;
    const language = b.indexOf(0, start + 2);
    const translated = language < 0 ? -1 : b.indexOf(0, language + 1);
    if (translated < 0) return;
    start = translated + 1 + (compressed ? 8 : 0);
  }
  const text = b.subarray(start);
  if (PNG_IGNORED.test(keyword) || !hasText(text) || TOOL_COMMENT.test(latin1(text))) return;
  found.add(PNG_AUTHOR.test(keyword) ? 'author' : keyword === 'Creation Time' ? 'date' : 'text');
}

/** EXIF and XMP come after the image data, so this steps from chunk to chunk. */
async function webp(read: Read, found: Found) {
  let o = 12;
  for (let i = 0; i < MAX_STEPS; i++) {
    const head = await read(o, 8);
    if (head.length < 8) return;
    const type = ascii(head, 0, 4);
    const size = le32(head, 4);
    const data = () => read(o + 8, Math.min(size, MAX_ITEM_BYTES));
    if (type === 'EXIF') {
      const d = await data();
      exif(ascii(d, 0, 6) === 'Exif\0\0' ? d.subarray(6) : d, found);
    } else if (type === 'XMP ') xmp(await data(), found);
    else if (type === 'C2PA') found.add('credentials');
    o += 8 + size + (size & 1);
  }
}

interface Box {
  type: string;
  /** Where its contents start and end. */
  start: number;
  end: number;
}

/** The box whose header is at `o` in `b`. `at` is where `b` starts in whatever `limit` measures. */
function box(b: Uint8Array, o: number, at: number, limit: number): Box | null {
  if (o + 8 > b.length) return null;
  let size = be(b, o, 4);
  let header = 8;
  if (size === 1) {
    size = be(b, o + 8, 8);
    header = 16;
  }
  const end = size === 0 ? limit : at + o + size;
  return size !== 0 && size < header ? null : { type: ascii(b, o + 4, 4), start: at + o + header, end: Math.min(end, limit) };
}

function children(b: Uint8Array, start: number, end: number): Box[] {
  const out: Box[] = [];
  for (let o = start; o < end; ) {
    const next = box(b, o, 0, end);
    if (!next) break;
    out.push(next);
    o = next.end;
  }
  return out;
}

const C2PA_UUID = 'd8fec3d61b0e483c92975828877ec481';

/** HEIC and AVIF: the `meta` box lists the items, and says where each one is. */
async function isoBmff(read: Read, fileSize: number, found: Found) {
  let o = 0;
  for (let i = 0; i < MAX_STEPS && o < fileSize; i++) {
    const top = box(await read(o, 16), 0, o, fileSize);
    if (!top) return;
    if (top.type === 'uuid') {
      const id = await read(top.start, 16);
      if (Array.from(id, (x) => x.toString(16).padStart(2, '0')).join('') === C2PA_UUID) found.add('credentials');
    } else if (top.type === 'meta') {
      const meta = await read(top.start, Math.min(top.end - top.start, MAX_META_BOX_BYTES));
      for (const item of metadataItems(meta)) {
        const data = item.inMeta ? meta.subarray(item.offset, item.offset + item.length) : await read(item.offset, Math.min(item.length, MAX_ITEM_BYTES));
        // An Exif item starts with the distance to its TIFF header.
        if (item.kind === 'exif') exif(data.subarray(4 + be(data, 0, 4)), found);
        else xmp(data, found);
      }
      // There's only one.
      return;
    }
    o = top.end;
  }
}

interface MetadataItem {
  kind: 'exif' | 'xmp';
  offset: number;
  length: number;
  /** The offset is inside the `meta` box, not the file. */
  inMeta: boolean;
}

function metadataItems(meta: Uint8Array): MetadataItem[] {
  // `meta`, `iinf`, `infe` and `iloc` start with a version (1 byte) and flags (3).
  const boxes = children(meta, 4, meta.length);
  const find = (type: string) => boxes.find((x) => x.type === type);
  const iinf = find('iinf');
  const iloc = find('iloc');
  if (!iinf || !iloc) return [];

  const kinds = new Map<number, MetadataItem['kind']>();
  for (const infe of children(meta, iinf.start + (meta[iinf.start] === 0 ? 6 : 8), iinf.end)) {
    const version = meta[infe.start];
    if (infe.type !== 'infe' || version < 2) continue;
    const idBytes = version === 2 ? 2 : 4;
    const type = infe.start + 4 + idBytes + 2;
    const id = be(meta, infe.start + 4, idBytes);
    if (ascii(meta, type, 4) === 'Exif') kinds.set(id, 'exif');
    else if (ascii(meta, type, 4) === 'mime' && latin1(meta.subarray(type + 4, infe.end)).includes('application/rdf+xml')) kinds.set(id, 'xmp');
  }

  const version = meta[iloc.start];
  const [offsetBytes, lengthBytes] = [meta[iloc.start + 4] >> 4, meta[iloc.start + 4] & 15];
  const [baseBytes, indexBytes] = [meta[iloc.start + 5] >> 4, version ? meta[iloc.start + 5] & 15 : 0];
  const idBytes = version < 2 ? 2 : 4;
  let o = iloc.start + 6;
  const next = (bytes: number) => {
    o += bytes;
    return be(meta, o - bytes, bytes);
  };
  const idat = find('idat');
  const items: MetadataItem[] = [];
  for (let left = next(idBytes); left > 0 && o < iloc.end && items.length < MAX_ITEMS; left--) {
    const id = next(idBytes);
    const method = version ? next(2) & 15 : 0;
    next(2);
    const base = next(baseBytes);
    const extents = next(2);
    const first = o + indexBytes;
    const offset = base + be(meta, first, offsetBytes);
    const length = be(meta, first + offsetBytes, lengthBytes);
    o += extents * (indexBytes + offsetBytes + lengthBytes);
    const kind = kinds.get(id);
    // Each item once.
    kinds.delete(id);
    if (!kind || !extents || !length) continue;
    if (method === 0) items.push({ kind, offset, length, inMeta: false });
    else if (method === 1 && idat) items.push({ kind, offset: idat.start + offset, length, inMeta: true });
  }
  return items;
}

/** Anything but spaces and zeros, which cameras write in place of an empty field. */
const hasText = (b: Uint8Array) => b.some((x) => x > 0x20);

/** Make, model, exposure, aperture, ISO, focal length, the maker's own data, serial number and lens. */
const CAMERA_TAGS = new Set([0x010f, 0x0110, 0x829a, 0x829d, 0x8827, 0x920a, 0x927c, 0xa431, 0xa433, 0xa434]);
/** Changed, taken and digitised. */
const DATE_TAGS = new Set([0x0132, 0x9003, 0x9004]);
/** Artist, copyright, camera owner, and Windows' author. */
const AUTHOR_TAGS = new Set([0x013b, 0x8298, 0xa430, 0x9c9d]);
/** Description, and Windows' title, comment, keywords and subject. */
const TEXT_TAGS = new Set([0x010e, 0x9c9b, 0x9c9c, 0x9c9e, 0x9c9f]);
const USER_COMMENT = 0x9286;
/** Types of a fraction: two numbers of 4 bytes each, signed or not. */
const FRACTIONS = new Set([5, 10]);
const TYPE_BYTES = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];

/** `b` starts at the TIFF header, which every offset counts from. */
function exif(b: Uint8Array, found: Found) {
  const little = b[0] === 0x49;
  if (b.length < 8 || (!little && b[0] !== 0x4d)) return;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const u16 = (o: number) => (o + 2 <= b.length ? view.getUint16(o, little) : 0);
  const u32 = (o: number) => (o + 4 <= b.length ? view.getUint32(o, little) : 0);

  /** The values of a directory's tags, which of them are fractions, and the offset of the next directory. */
  const directory = (at: number) => {
    const tags = new Map<number, Uint8Array>();
    const fractions = new Set<number>();
    if (!at) return { tags, fractions, next: 0, pointer: () => 0 };
    const count = u16(at);
    for (let e = at + 2; e < at + 2 + count * 12 && e + 12 <= b.length; e += 12) {
      const size = (TYPE_BYTES[u16(e + 2)] ?? 0) * u32(e + 4);
      const start = size <= 4 ? e + 8 : u32(e + 8);
      tags.set(u16(e), b.subarray(start, start + size));
      if (FRACTIONS.has(u16(e + 2))) fractions.add(u16(e));
    }
    const pointer = (tag: number) => {
      const value = tags.get(tag);
      return value?.length === 4 ? u32(value.byteOffset - b.byteOffset) : 0;
    };
    return { tags, fractions, next: u32(at + 2 + count * 12), pointer };
  };

  /** Unset ones are written as 0/1, 0/0 or a number over 0. The last two come out as NaN and Infinity, and are left out. */
  const fractions = (value: Uint8Array) => {
    const at = value.byteOffset - b.byteOffset;
    return Array.from({ length: value.length >> 3 }, (_, i) => u32(at + i * 8) / u32(at + i * 8 + 4)).filter(Number.isFinite);
  };

  const main = directory(u32(4));
  const details = directory(main.pointer(0x8769));
  for (const [tag, value] of [...main.tags, ...details.tags]) {
    const isFraction = main.fractions.has(tag) || details.fractions.has(tag);
    if (CAMERA_TAGS.has(tag) && (isFraction ? fractions(value).some((n) => n > 0) : value.some((x) => x !== 0 && x !== 0x20))) found.add('camera');
    // An unset date is 0000:00:00 00:00:00, or blank.
    else if (DATE_TAGS.has(tag) && /[1-9]/.test(latin1(value))) found.add('date');
    else if (AUTHOR_TAGS.has(tag) && hasText(value)) found.add('author');
    else if (TEXT_TAGS.has(tag) && hasText(value)) found.add('text');
    // Its first 8 bytes name the character set.
    else if (tag === USER_COMMENT && hasText(value.subarray(8))) found.add('text');
  }

  // Phones write a GPS directory even with location off. Only coordinates count, and 0°, 0° is an empty field.
  const gps = directory(main.pointer(0x8825)).tags;
  /** In degrees, or null if it isn't one. Seconds are sometimes 0/0. */
  const coordinate = (tag: number, max: number) => {
    const value = gps.get(tag);
    if (value?.length !== 24 || !fractions(value.subarray(0, 8)).length) return null;
    const [degrees = 0, minutes = 0, seconds = 0] = fractions(value);
    const all = degrees + minutes / 60 + seconds / 3600;
    return all <= max ? all : null;
  };
  const latitude = coordinate(2, 90);
  const longitude = coordinate(4, 180);
  if (latitude !== null && longitude !== null && (latitude || longitude)) found.add('location');

  const second = directory(main.next);
  if (second.pointer(0x0201) && second.pointer(0x0202)) found.add('thumbnail');
}

/** What every packet has, and what only describes the image: its size, orientation, colour space and HDR gain map. */
const XMP_TECHNICAL = '(?:rdf|xml|xmlns|x|hdrgm|HDRGainMap|Container|Item|GContainer|tiff):[\\w-]+|exif:(?:PixelXDimension|PixelYDimension|ColorSpace|ExifVersion|FlashpixVersion)';
const XMP_ATTRIBUTE = new RegExp(`\\s(?!(?:${XMP_TECHNICAL})\\s*=)[\\w-]+:[\\w-]+\\s*=\\s*(?:"\\s*[^"\\s]|'\\s*[^'\\s])`);
const XMP_TECHNICAL_ELEMENT = /<((?:hdrgm|HDRGainMap|tiff):[\w-]+|exif:(?:PixelXDimension|PixelYDimension|ColorSpace|ExifVersion|FlashpixVersion))>[^<]*<\/\1>/g;

/** Whether an XMP packet says anything, in an attribute or as the text of an element. */
function xmpSaysSomething(text: string): boolean {
  const packet = text.slice(text.indexOf('<'));
  if (XMP_ATTRIBUTE.test(packet)) return true;
  // `[^<>]`, not `[^>]`: otherwise a file full of `<` takes minutes.
  return packet.replace(XMP_TECHNICAL_ELEMENT, '').replace(/<[^<>]*>/g, '').replace(/[\s\0]/g, '') !== '';
}

function xmp(b: Uint8Array, found: Found) {
  const text = latin1(b);
  if (!text.includes('<') || !xmpSaysSomething(text)) return;
  found.add('xmp');
  const coordinate = (name: string) => text.match(new RegExp(`:${name}(?:\\s*=\\s*["']|>)([^"'<]*)`))?.[1] ?? '';
  const [latitude, longitude] = [coordinate('GPSLatitude'), coordinate('GPSLongitude')];
  // As in EXIF: both, and not 0°, 0°.
  if (/\d/.test(latitude) && /\d/.test(longitude) && /[1-9]/.test(latitude + longitude)) found.add('location');
}

/** IPTC is one of the resources Photoshop stores: "8BIM", 0x0404, a name (empty: two zeros) and its size. */
function photoshop(b: Uint8Array, found: Found) {
  const at = latin1(b).indexOf('8BIM\x04\x04\0\0');
  if (at < 0) return;
  const end = Math.min(b.length, at + 12 + be(b, at + 8, 4));
  // Fields: 0x1C, record, number, size (2 bytes) and the value. Record 1 and field 2:0 only describe the format.
  for (let o = at + 12; o + 5 <= end && b[o] === 0x1c; ) {
    const size = be(b, o + 3, 2);
    if (b[o + 1] !== 1 && !(b[o + 1] === 2 && b[o + 2] === 0) && hasText(b.subarray(o + 5, Math.min(end, o + 5 + size)))) found.add('iptc');
    o += 5 + size;
  }
}

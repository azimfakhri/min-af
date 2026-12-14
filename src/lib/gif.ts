/** What `walkGif` meets on the way. */
interface GifVisitor {
  /** A frame starts. Return false to stop there. */
  frame?: () => boolean;
  /** An extension, with everything after its label up to the next block: pieces of up to 255 bytes, each after its length. */
  extension?: (label: number, data: Uint8Array) => void;
}

const EXTENSION = 0x21;
const FRAME = 0x2c;

/** Bytes of a colour table, from the flags that announce it. */
const tableBytes = (flags: number) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);

/** Offset after a run of pieces, which ends with an empty one. -1 if it isn't all there. */
function skipPieces(b: Uint8Array, o: number): number {
  while (o < b.length) {
    if (b[o] === 0) return o + 1;
    o += b[o] + 1;
  }
  return -1;
}

/**
 * Steps through a GIF's blocks. False if `b` ended before the GIF did. Anything that isn't a block counts as its end,
 * as it does for browsers.
 */
function walkGif(b: Uint8Array, { frame, extension }: GifVisitor): boolean {
  if (b.length < 13) return false;
  let o = 13 + tableBytes(b[10]);
  while (o < b.length) {
    if (b[o] === EXTENSION) {
      const end = skipPieces(b, o + 2);
      if (end < 0) return false;
      extension?.(b[o + 1], b.subarray(o + 2, end));
      o = end;
    } else if (b[o] === FRAME) {
      if (frame?.() === false) return true;
      if (o + 10 > b.length) return false;
      // The position and size, a colour table, and the first byte of the pixels, which isn't a length.
      o = skipPieces(b, o + 10 + tableBytes(b[o + 9]) + 1);
      if (o < 0) return false;
    } else return true;
  }
  return false;
}

/** Whether the GIF has more than one frame. Null if these bytes aren't enough to tell. */
export function isAnimatedGif(b: Uint8Array): boolean | null {
  let frames = 0;
  const ended = walkGif(b, { frame: () => ++frames < 2 });
  return frames > 1 ? true : ended ? false : null;
}

const COMMENT = 0xfe;
const APPLICATION = 0xff;
/** What follows XMP that isn't cut into pieces, so that a reader expecting them finds the end wherever it lands: 1, 255 … 0, 0. */
const XMP_TRAILER = 258;

const hasTrailer = (data: Uint8Array) => {
  const at = data.length - XMP_TRAILER;
  return at >= 0 && data[at] === 1 && data[at + 1] === 255 && data[at + 2] === 254;
};

/** Puts the pieces from `o` on back together. */
function joined(data: Uint8Array, o: number): Uint8Array {
  const out = new Uint8Array(data.length);
  let length = 0;
  for (; data[o]; o += data[o] + 1) {
    const piece = data.subarray(o + 1, o + 1 + data[o]);
    out.set(piece, length);
    length += piece.length;
  }
  return out.subarray(0, length);
}

/** The comments and XMP packets in these bytes. */
export function gifTexts(b: Uint8Array): { comments: Uint8Array[]; xmp: Uint8Array[] } {
  const comments: Uint8Array[] = [];
  const xmp: Uint8Array[] = [];
  walkGif(b, {
    extension(label, data) {
      if (label === COMMENT) comments.push(joined(data, 0));
      else if (label === APPLICATION && String.fromCharCode(...data.subarray(1, 12)) === 'XMP DataXMP') {
        // By the book it follows the application's name in one go, but macOS writes pieces.
        xmp.push(hasTrailer(data) ? data.subarray(12, data.length - XMP_TRAILER) : joined(data, 12));
      }
    },
  });
  return { comments, xmp };
}

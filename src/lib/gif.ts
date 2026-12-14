const EXTENSION = 0x21;
const FRAME = 0x2c;

/** Bytes of a colour table, from the flags that announce it. */
const tableBytes = (flags: number) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);

/** What the next byte is: the flags of the file or a frame, the start of a block, or the length of a piece of data (0: the last). */
type Next = 'fileFlags' | 'block' | 'frameFlags' | 'piece';

/**
 * Counts a GIF's frames from its bytes, given in order and in parts of any size, so a large file never has to be in
 * memory. `animated` is null until it's known.
 */
export class GifFrames {
  animated: boolean | null = null;
  private frames = 0;
  /** Bytes to pass over before `next`: at first, the signature and the size. */
  private skip = 10;
  private next: Next = 'fileFlags';

  add(b: Uint8Array): void {
    let o = 0;
    while (this.animated === null) {
      if (this.skip >= b.length - o) {
        this.skip -= b.length - o;
        return;
      }
      o += this.skip;
      this.skip = 0;
      this.read(b[o++]);
    }
  }

  private read(byte: number): void {
    switch (this.next) {
      case 'fileFlags':
        this.skip = 2 + tableBytes(byte);
        this.next = 'block';
        break;
      case 'block':
        if (byte === EXTENSION) {
          // Its label.
          this.skip = 1;
          this.next = 'piece';
        } else if (byte === FRAME) {
          if (++this.frames > 1) this.animated = true;
          // Its position and size.
          this.skip = 8;
          this.next = 'frameFlags';
          // Some programs write zeros between blocks. Anything else is the end, as it is for browsers.
        } else if (byte !== 0) this.animated = false;
        break;
      case 'frameFlags':
        // And the first byte of the pixels, which isn't a length.
        this.skip = tableBytes(byte) + 1;
        this.next = 'piece';
        break;
      case 'piece':
        if (byte) this.skip = byte;
        else this.next = 'block';
    }
  }
}

/** Whether the GIF has more than one frame. Null if these bytes aren't enough to tell. */
export function isAnimatedGif(b: Uint8Array): boolean | null {
  const frames = new GifFrames();
  frames.add(b);
  return frames.animated;
}

/** Offset after a run of pieces, which ends with an empty one. -1 if it isn't all there. */
function skipPieces(b: Uint8Array, o: number): number {
  while (o < b.length) {
    if (b[o] === 0) return o + 1;
    o += b[o] + 1;
  }
  return -1;
}

interface GifBlocks {
  /** Offset of the first frame. */
  frame?: number;
  /** Label, and everything after it up to the next block: pieces of up to 255 bytes, each after its length. */
  extensions: { label: number; data: Uint8Array }[];
}

/** The blocks that are complete in these bytes. */
function gifBlocks(b: Uint8Array): GifBlocks {
  const out: GifBlocks = { extensions: [] };
  let o = 13 + tableBytes(b[10] ?? 0);
  while (o >= 0 && o < b.length) {
    if (b[o] === EXTENSION) {
      const end = skipPieces(b, o + 2);
      if (end >= 0) out.extensions.push({ label: b[o + 1], data: b.subarray(o + 2, end) });
      o = end;
    } else if (b[o] === FRAME) {
      out.frame ??= o;
      o = skipPieces(b, o + 10 + tableBytes(b[o + 9] ?? 0) + 1);
    } else if (b[o] === 0) o++;
    else break;
  }
  return out;
}

/** The size a browser shows it at: the one it declares, or the first frame's where that's larger. */
export function gifSize(b: Uint8Array): { width: number; height: number } | null {
  if (b.length < 10) return null;
  const le16 = (o: number) => (b[o] ?? 0) | ((b[o + 1] ?? 0) << 8);
  const { frame } = gifBlocks(b);
  const width = Math.max(le16(6), frame === undefined ? 0 : le16(frame + 5));
  const height = Math.max(le16(8), frame === undefined ? 0 : le16(frame + 7));
  return width && height ? { width, height } : null;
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
  for (const { label, data } of gifBlocks(b).extensions) {
    if (label === COMMENT) comments.push(joined(data, 0));
    else if (label === APPLICATION && String.fromCharCode(...data.subarray(1, 12)) === 'XMP DataXMP') {
      // By the book it follows the application's name in one go, but macOS writes pieces.
      xmp.push(hasTrailer(data) ? data.subarray(12, data.length - XMP_TRAILER) : joined(data, 12));
    }
  }
  return { comments, xmp };
}

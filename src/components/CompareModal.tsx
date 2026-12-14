import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { formatBytes, formatChange } from '../lib/format';
import { hasTransparency } from '../lib/pixels';
import { qualityRange } from '../lib/presets';
import type { Item } from '../store';
import { useFocusFallback } from '../useFocusFallback';
import { useNotice } from '../useNotice';
import { ChipRadios } from './ChipRadios';
import { ImageActions } from './ImageActions';

type Zoom = 'fit' | 1 | 2;
const ZOOMS: { value: Zoom; label: string }[] = [
  { value: 'fit', label: 'Fit' },
  { value: 1, label: '100%' },
  { value: 2, label: '200%' },
];

type Backdrop = 'checks' | 'light' | 'dark';
const BACKDROPS: { value: Backdrop; label: string; title: string }[] = [
  { value: 'checks', label: 'Checks', title: 'Checkerboard behind transparent parts' },
  { value: 'light', label: 'Light', title: 'White behind transparent parts' },
  { value: 'dark', label: 'Dark', title: 'Near-black behind transparent parts' },
];
/** The same in both themes: they stand for the page an image will be on. */
const BACKDROP_CLASS: Record<Backdrop, string> = { checks: 'checks', light: 'bg-white', dark: 'bg-[#1a1a18]' };

/** How long a file has to stay before its original is decoded, after moving to it. Not for each one passed on the way. */
const SETTLE_MS = 150;

interface Props {
  item: Item;
  /** The files that can be compared, `item` among them, in the order of the list. */
  files: Item[];
  /** Show another of `files`. */
  onChoose: (id: string) => void;
  defaultQuality: number;
  loadReference: (it: Item, signal: AbortSignal) => Promise<ImageBitmap>;
  onQuality: (id: string, q: number | undefined) => void;
  /** `encoding`: closing applied a quality, so the file is about to be encoded again. */
  onClose: (encoding: boolean) => void;
  /** Adds Copy and Share. Site only. */
  actions?: boolean;
}

/**
 * Split-view comparison of the resized original vs the optimised output, with live re-encode. This is the part that stays
 * when moving to another file, so the dialog doesn't close and the focus stays where it is.
 */
export function CompareModal({ item, files, onChoose, defaultQuality, loadReference, onQuality, onClose, actions }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const view = useRef<HTMLDivElement>(null);
  const [split, setSplit] = useState(50);
  const [zoom, setZoom] = useState<Zoom>('fit');
  const [backdrop, setBackdrop] = useState<Backdrop>('checks');
  /** Until the next file is known, this is still the last one's, so the choice of backdrop doesn't flicker between two logos. */
  const [transparent, setTransparent] = useState(false);
  const [moved, setMoved] = useNotice();
  /** Applies a quality that's still waiting, and says whether there was one. Set by the file being shown. */
  const applyWaitingRef = useRef<() => boolean>(null);
  /** How far the last file was scrolled, from 0 to 1, to look at the same part of the next. */
  const scrolled = useRef({ x: 0, y: 0 });

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  useLayoutEffect(() => {
    const v = view.current;
    v?.scrollTo((v.scrollWidth - v.clientWidth) * scrolled.current.x, (v.scrollHeight - v.clientHeight) * scrolled.current.y);
  }, [item.id]);

  // What had the focus can go away with the last file, or with its transparency.
  useLayoutEffect(() => {
    const d = dialog.current;
    if (!d?.open) return;
    const { activeElement } = d.getRootNode() as Document | ShadowRoot;
    if (!activeElement || activeElement === d || !d.contains(activeElement)) view.current?.focus({ preventScroll: true });
  }, [item.id, transparent]);

  const index = files.findIndex((f) => f.id === item.id);
  const step = (by: number) => {
    const next = files[index + by];
    if (!next) return;
    applyWaitingRef.current?.();
    const v = view.current;
    if (v) scrolled.current = { x: v.scrollLeft / (v.scrollWidth - v.clientWidth || 1), y: v.scrollTop / (v.scrollHeight - v.clientHeight || 1) };
    setMoved(`${next.relativePath}, ${index + by + 1} of ${files.length}`);
    onChoose(next.id);
  };

  // On the window, because after clicking something that doesn't take the focus (in Safari, a button) keys go to the page.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const by = e.key === 'PageDown' ? 1 : e.key === 'PageUp' ? -1 : 0;
      if (!by || files.length < 2 || !dialog.current?.open || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      // These keys also move a slider, and scroll an image that's larger than its space. The path also sees into a shadow root.
      const target = e.composedPath()[0];
      const v = view.current;
      if (target instanceof HTMLInputElement || (v && target === v && v.scrollHeight > v.clientHeight)) return;
      e.preventDefault();
      if (!e.repeat) step(by);
    };
    addEventListener('keydown', onKeyDown);
    return () => removeEventListener('keydown', onKeyDown);
  });

  return (
    <dialog
      ref={dialog}
      onClose={() => onClose(applyWaitingRef.current?.() ?? false)}
      onClick={(e) => e.target === dialog.current && dialog.current?.close()}
      aria-labelledby="compare-title"
      className="m-auto h-[min(92vh,100%)] w-[min(1200px,100%)] max-w-none rounded-2xl border border-line bg-surface p-0 text-text backdrop:bg-black/60"
    >
      <div className="flex h-full flex-col">
        <header className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
          <h2 id="compare-title" className="min-w-40 flex-1 truncate font-semibold">
            {item.relativePath}
          </h2>
          <ChipRadios label="Zoom" options={ZOOMS} value={zoom} onChange={setZoom} className="flex gap-1 max-sm:order-1" />
          {transparent && <ChipRadios label="Backdrop" options={BACKDROPS} value={backdrop} onChange={setBackdrop} className="flex gap-1 max-sm:order-1" />}
          {files.length > 1 && (
            <div role="group" aria-label="Files" className="flex items-center gap-1 max-sm:order-1">
              {/* aria-disabled, not disabled, which would drop the focus on reaching an end. */}
              <button type="button" className="btn" aria-label="Previous file" title="Previous file (Page Up)" aria-disabled={index <= 0} onClick={() => step(-1)}>
                ‹
              </button>
              <span className="text-sm text-muted tabular-nums">
                {index + 1} of {files.length}
              </span>
              <button type="button" className="btn" aria-label="Next file" title="Next file (Page Down)" aria-disabled={index >= files.length - 1} onClick={() => step(1)}>
                ›
              </button>
            </div>
          )}
          {/* On a phone, where the rest wraps, this stays next to the name. */}
          <button type="button" className="btn-ghost" onClick={() => dialog.current?.close()} aria-label="Close comparison">
            ✕
          </button>
          <p role="status" className="sr-only">{moved && <span key={moved.id}>{moved.text}</span>}</p>
        </header>
        <ComparedFile
          key={item.id}
          item={item}
          view={view}
          zoom={zoom}
          split={split}
          onSplit={setSplit}
          backdrop={transparent ? BACKDROP_CLASS[backdrop] : ''}
          onTransparent={setTransparent}
          applyWaitingRef={applyWaitingRef}
          settle={moved ? SETTLE_MS : 0}
          defaultQuality={defaultQuality}
          loadReference={loadReference}
          onQuality={(q) => onQuality(item.id, q)}
          actions={actions}
        />
      </div>
    </dialog>
  );
}

interface FileProps extends Pick<Props, 'item' | 'defaultQuality' | 'loadReference' | 'actions'> {
  view: RefObject<HTMLDivElement | null>;
  zoom: Zoom;
  split: number;
  onSplit: (split: number) => void;
  /** Classes for what's behind the image. */
  backdrop: string;
  onTransparent: (transparent: boolean) => void;
  applyWaitingRef: RefObject<(() => boolean) | null>;
  /** Wait this long (ms) before decoding the original. */
  settle: number;
  onQuality: (q: number | undefined) => void;
}

/** Long side of the copy that's searched for transparency. */
const SEARCH_SIDE = 512;

/**
 * Looks at a small copy, as the image can be 16 megapixels. A hole too small to show up in it needs no backdrop either.
 * False if it can't be told (phones limit the memory of canvases): the comparison works without a backdrop.
 */
function isTransparent(image: ImageBitmap): boolean {
  try {
    return searchTransparency(image);
  } catch {
    return false;
  }
}

function searchTransparency(image: ImageBitmap): boolean {
  const scale = Math.min(1, SEARCH_SIDE / Math.max(image.width, image.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(image.width * scale));
  c.height = Math.max(1, Math.round(image.height * scale));
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(image, 0, 0, c.width, c.height);
  return hasTransparency(ctx.getImageData(0, 0, c.width, c.height).data);
}

/** One file's images, numbers and quality. Starts afresh for each file. */
function ComparedFile({ item, view, zoom, split, onSplit, backdrop, onTransparent, applyWaitingRef, settle, defaultQuality, loadReference, onQuality, actions }: FileProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const qualitySlider = useRef<HTMLInputElement>(null);
  // Shown here: what's behind the dialog can't be seen, nor read out.
  const [said, say] = useNotice();
  const [problem, setProblem] = useNotice();
  const [refErr, setRefErr] = useState<string | null>(null);
  /** Geometry key of the reference currently drawn on the canvas. */
  const [drawnKey, setDrawnKey] = useState('');
  const r = item.result;
  const [quality, setQuality] = useState(item.override ?? r?.quality ?? defaultQuality);
  const lossy = r?.format !== 'png';
  // A new quality can turn the output into a PNG, which has no slider.
  const sliderFocus = useFocusFallback(lossy, view);
  const [qMin, qMax] = qualityRange(r?.format);

  // Reference = same crop/resize as the output, before encoding. Reload when output geometry changes.
  const refKey = r ? `${r.width}x${r.height}` : '';
  const refReady = drawnKey === refKey;
  useEffect(() => {
    let bmp: ImageBitmap | null = null;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ctl = new AbortController();
    // Stopping a decode also stops its worker, so files that are only passed shouldn't start one.
    const wait = new Promise<void>((go) => (timer = setTimeout(go, settle)));
    wait
      .then(() => loadReference(item, ctl.signal))
      .then((b) => {
        bmp = b;
        if (!live || !canvas.current) return b.close();
        canvas.current.width = b.width;
        canvas.current.height = b.height;
        canvas.current.getContext('2d')!.drawImage(b, 0, 0);
        onTransparent(isTransparent(b));
        setDrawnKey(refKey);
      })
      .catch((e) => {
        if (!live) return;
        onTransparent(false);
        setRefErr(e instanceof Error ? e.message : String(e));
      });
    return () => {
      live = false;
      clearTimeout(timer);
      ctl.abort();
      bmp?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id, refKey]);

  // Debounced live re-encode, only when the slider differs from what was last applied.
  const applied = useRef<number | null>(quality);
  const pending = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** Also when coming back to a file whose reset is still encoding. */
  const resetting = useRef(item.status === 'processing' && item.override === undefined);
  useEffect(() => {
    if (quality === applied.current) return;
    pending.current = setTimeout(() => {
      applied.current = quality;
      onQuality(quality);
    }, 300);
    return () => clearTimeout(pending.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quality]);

  // Read when leaving this file, so it needs the latest values.
  useEffect(() => {
    applyWaitingRef.current = () => {
      clearTimeout(pending.current);
      // While a reset is encoding, the slider still shows the quality that was reset.
      if (resetting.current || quality === applied.current) return false;
      applied.current = quality;
      onQuality(quality);
      return true;
    };
    return () => {
      applyWaitingRef.current = null;
    };
  });

  // After "Reset to preset", show the quality the preset settled on, without treating that as a new choice.
  useEffect(() => {
    if (!resetting.current || item.status !== 'done' || item.override !== undefined) return;
    resetting.current = false;
    const settled = r?.quality ?? defaultQuality;
    applied.current = settled;
    setQuality(settled);
  }, [item.status, item.override, r, defaultQuality]);

  const chooseQuality = (q: number) => {
    // A choice made while the reset is still encoding wins over it.
    resetting.current = false;
    setQuality(q);
  };

  const w = r?.width ?? 0;
  const h = r?.height ?? 0;
  const sizeStyle = zoom === 'fit' ? { width: '100%', maxWidth: w, aspectRatio: `${w} / ${h}` } : { width: w * zoom, height: h * zoom };
  const busy = item.status === 'processing';
  /** The result is what the slider says: not waiting to be encoded, being encoded, or left over from a failed encode. */
  const current = item.status === 'done' && quality === (item.override ?? r?.quality ?? defaultQuality);

  return (
    <>
      {/* Focusable, so the arrow keys can scroll a zoomed image. */}
      <div ref={view} role="region" aria-label="Comparison" tabIndex={0} className="relative flex-1 overflow-auto bg-sunken p-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent">
        {refErr && <p role="alert" className="text-danger">{refErr}</p>}
        <div className={`relative mx-auto select-none ${backdrop}`} style={sizeStyle}>
          {/* Each on its own side only, or one would show through the other's transparent parts. Until the original is there, all of it. */}
          {r && <img src={r.url} alt="Optimised" className="absolute inset-0 h-full w-full" style={{ clipPath: refReady ? `inset(0 0 0 ${split}%)` : undefined }} draggable={false} />}
          <canvas
            ref={canvas}
            role="img"
            aria-label="Original"
            className={`absolute inset-0 h-full w-full ${refReady ? '' : 'invisible'}`}
            style={{ clipPath: `inset(0 ${100 - split}% 0 0)` }}
          />
          <input
            type="range"
            min={0}
            max={100}
            value={split}
            onChange={(e) => onSplit(+e.target.value)}
            aria-label="Comparison divider position"
            aria-valuetext={`${split}% original`}
            className="peer absolute inset-0 h-full w-full cursor-ew-resize opacity-0"
          />
          <div className="pointer-events-none absolute inset-y-0 w-0.5 bg-white shadow-[0_0_0_1px_rgba(0,0,0,.4)] peer-focus-visible:outline-3 peer-focus-visible:outline-offset-1 peer-focus-visible:outline-accent" style={{ left: `${split}%` }} />
          <span className="pointer-events-none absolute top-2 left-2 rounded bg-black/60 px-2 py-0.5 text-xs text-white">Original</span>
          <span className="pointer-events-none absolute top-2 right-2 rounded bg-black/60 px-2 py-0.5 text-xs text-white">Optimised</span>
        </div>
      </div>

      <footer className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-line px-4 py-3 text-sm">
        {r && (
          <p aria-live="polite">
            {formatBytes(item.file.size)} → <strong>{formatBytes(r.blob.size)}</strong> ({formatChange(item.file.size, r.blob.size)}) · {r.width}×{r.height} ·{' '}
            {r.format.toUpperCase()}
            {r.ssim !== undefined && ` · SSIM ${r.ssim.toFixed(3)}`}
            {busy && ' · re-encoding…'}
          </p>
        )}
        {lossy ? (
          <label className="flex items-center gap-2">
            Quality
            <input ref={qualitySlider} type="range" min={qMin} max={qMax} value={quality} onChange={(e) => chooseQuality(+e.target.value)} {...sliderFocus} className="w-40 accent-[var(--accent)]" />
            <span className="w-8 tabular-nums">{quality}</span>
          </label>
        ) : (
          <span className="text-muted">PNG is lossless; no quality setting.</span>
        )}
        {item.override !== undefined && (
          <button
            type="button"
            className="btn"
            onClick={() => {
              // A slider move still waiting to be applied would undo the reset.
              clearTimeout(pending.current);
              resetting.current = true;
              // Nothing is applied now, so any choice from here on counts, even the one just reset.
              applied.current = null;
              // This button goes away with the custom quality.
              (qualitySlider.current ?? view.current)?.focus();
              onQuality(undefined);
            }}
          >
            Reset to preset
          </button>
        )}
        {actions && r && (
          <div className="ml-auto flex gap-2">
            <ImageActions
              result={r}
              busy={!current}
              onSay={(text) => {
                setProblem(null);
                say(text);
              }}
              onError={setProblem}
            />
          </div>
        )}
        {item.status === 'error' && <p role="alert" className="basis-full text-danger">{item.error}</p>}
        <p role="status" className="sr-only">{said && <span key={said.id}>{said.text}</span>}</p>
        <p role="alert" className={problem ? 'basis-full text-danger' : 'sr-only'}>{problem && <span key={problem.id}>{problem.text}</span>}</p>
      </footer>
    </>
  );
}

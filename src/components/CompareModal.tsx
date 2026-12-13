import { useEffect, useRef, useState } from 'react';
import { formatBytes, formatChange } from '../lib/format';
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

interface Props {
  item: Item;
  defaultQuality: number;
  loadReference: (it: Item) => Promise<ImageBitmap>;
  onQuality: (q: number | undefined) => void;
  onClose: () => void;
  /** Adds Copy and Share. Site only. */
  actions?: boolean;
}

/** Split-view comparison of the resized original vs the optimised output, with live re-encode. */
export function CompareModal({ item, defaultQuality, loadReference, onQuality, onClose, actions }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef<HTMLDivElement>(null);
  const qualitySlider = useRef<HTMLInputElement>(null);
  // Shown here: what's behind the dialog can't be seen, nor read out.
  const [said, say] = useNotice();
  const [problem, setProblem] = useNotice();
  const [split, setSplit] = useState(50);
  const [zoom, setZoom] = useState<Zoom>('fit');
  const [refErr, setRefErr] = useState<string | null>(null);
  /** Geometry key of the reference currently drawn on the canvas. */
  const [drawnKey, setDrawnKey] = useState('');
  const r = item.result;
  const [quality, setQuality] = useState(item.override ?? r?.quality ?? defaultQuality);
  const lossy = r?.format !== 'png';
  // A new quality can turn the output into a PNG, which has no slider.
  const sliderFocus = useFocusFallback(lossy, view);
  const [qMin, qMax] = qualityRange(r?.format);

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  // Reference = same crop/resize as the output, before encoding. Reload when output geometry changes.
  const refKey = r ? `${r.width}x${r.height}` : '';
  const refReady = drawnKey === refKey;
  useEffect(() => {
    let bmp: ImageBitmap | null = null;
    let live = true;
    loadReference(item)
      .then((b) => {
        bmp = b;
        if (!live || !canvas.current) return b.close();
        canvas.current.width = b.width;
        canvas.current.height = b.height;
        canvas.current.getContext('2d')!.drawImage(b, 0, 0);
        setDrawnKey(refKey);
      })
      .catch((e) => live && setRefErr(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
      bmp?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id, refKey]);

  // Debounced live re-encode, only when the slider differs from what was last applied.
  const applied = useRef<number | null>(quality);
  const pending = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    if (quality === applied.current) return;
    pending.current = setTimeout(() => {
      applied.current = quality;
      onQuality(quality);
    }, 300);
    return () => clearTimeout(pending.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quality]);

  // After "Reset to preset", show the quality the preset settled on, without treating that as a new choice.
  const resetting = useRef(false);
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
    <dialog
      ref={dialog}
      onClose={onClose}
      onClick={(e) => e.target === dialog.current && dialog.current?.close()}
      aria-labelledby="compare-title"
      className="m-auto h-[min(92vh,100%)] w-[min(1200px,100%)] max-w-none rounded-2xl border border-line bg-surface p-0 text-text backdrop:bg-black/60"
    >
      <div className="flex h-full flex-col">
        <header className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3">
          <h2 id="compare-title" className="min-w-0 flex-1 truncate font-semibold">
            {item.relativePath}
          </h2>
          <ChipRadios label="Zoom" options={ZOOMS} value={zoom} onChange={setZoom} className="flex gap-1" />
          <button type="button" className="btn-ghost" onClick={() => dialog.current?.close()} aria-label="Close comparison">
            ✕
          </button>
        </header>

        {/* Focusable, so the arrow keys can scroll a zoomed image. */}
        <div ref={view} role="region" aria-label="Comparison" tabIndex={0} className="relative flex-1 overflow-auto bg-sunken p-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent">
          {refErr && <p role="alert" className="text-danger">{refErr}</p>}
          <div className="relative mx-auto select-none" style={sizeStyle}>
            {r && <img src={r.url} alt="Optimised" className="absolute inset-0 h-full w-full" draggable={false} />}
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
              onChange={(e) => setSplit(+e.target.value)}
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
          <p role="status" className="sr-only">{said && <span key={said.id}>{said.text}</span>}</p>
          <p role="alert" className={problem ? 'basis-full text-danger' : 'sr-only'}>{problem && <span key={problem.id}>{problem.text}</span>}</p>
        </footer>
      </div>
    </dialog>
  );
}

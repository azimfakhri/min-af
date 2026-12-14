import { memo, useRef, useState } from 'react';
import { formatBytes, formatChange } from '../lib/format';
import { describeMetadata } from '../lib/metadata';
import { baseName } from '../lib/naming';
import { buildZip, download } from '../lib/zip';
import { resultFiles, type Item, type Result } from '../store';
import { ImageActions } from './ImageActions';

interface Props {
  item: Item;
  /** Plain result details, without quality numbers. */
  simple?: boolean;
  /** `sizes` attribute for the srcset snippet. */
  sizes: string;
  onRemove: (id: string, row: HTMLElement) => void;
  onCompare: (id: string) => void;
  onRetry: (id: string) => void;
  /** Reports a failed download, copy or share. */
  onNotice: (message: string | null) => void;
  /** Adds Copy and Share, which tell screen readers how they went. Site only. */
  onSay?: (message: string) => void;
}

/** Srcset mode: the HTML snippet with a copy button. */
function SrcsetHtml({ name, html }: { name: string; html: string }) {
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle');
  const flash = (state: 'copied' | 'failed') => {
    setCopy(state);
    setTimeout(() => setCopy('idle'), 2000);
  };
  return (
    <details className="mt-1 text-xs">
      <summary className="cursor-pointer text-muted">HTML</summary>
      <textarea readOnly aria-label={`HTML for ${name}`} className="input mt-1 h-24 w-full font-mono text-xs" value={html} />
      <button
        type="button"
        className="btn mt-1"
        // The clipboard can be unavailable (insecure context, or a cross-origin frame without clipboard-write).
        onClick={() => (navigator.clipboard?.writeText(html) ?? Promise.reject()).then(() => flash('copied'), () => flash('failed'))}
      >
        {copy === 'copied' ? 'Copied' : 'Copy HTML'}
      </button>
      {copy === 'failed' && <span className="ml-2 text-danger">Couldn't copy; select the text above instead.</span>}
    </details>
  );
}

/** One file, or a ZIP of every variant in srcset mode (`photo-srcset.zip`, folders kept like Download all). */
async function save(r: Result) {
  if (!r.variants) return download(r.blob, r.blob.name);
  download(await buildZip(resultFiles(r)), `${baseName(r.blob.name).replace(/-\d+w$/, '')}-srcset.zip`);
}

export const FileRow = memo(function FileRow({ item, simple, sizes, onRemove, onCompare, onRetry, onNotice, onSay }: Props) {
  const row = useRef<HTMLLIElement>(null);
  const r = item.result;
  const busy = item.status === 'detecting' || item.status === 'queued' || item.status === 'processing';
  const done = item.status === 'done' && r;
  const grew = r && r.blob.size > item.file.size;

  return (
    // Takes the focus when one of its buttons goes away: a row does nothing on a repeated Enter, unlike the next button.
    // The scroll margin keeps what's focused clear of the bar at the bottom of the screen.
    <li ref={row} tabIndex={-1} className="scroll-mb-28 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface p-3 md:flex-nowrap [&_button]:scroll-mb-28" aria-busy={busy}>
      <div className="h-14 w-14 shrink-0 overflow-hidden rounded-lg bg-sunken">
        {r && <img src={r.url} alt="" className="h-full w-full object-cover" loading="lazy" decoding="async" />}
      </div>
      <div className="min-w-0 flex-1 basis-40">
        <p className="truncate font-medium" title={item.relativePath}>
          {item.relativePath}
          {item.override !== undefined && (
            <span className="ml-2 rounded-full bg-sunken px-2 py-0.5 align-middle text-xs font-normal text-muted">{simple ? 'custom quality' : `custom q${item.override}`}</span>
          )}
        </p>
        {busy && (
          <p className="flex items-center gap-2 text-sm text-muted">
            <span className="spinner" aria-hidden /> {item.status === 'processing' ? 'Optimising…' : 'Waiting…'} · {formatBytes(item.file.size)}
          </p>
        )}
        {(item.status === 'error' || item.status === 'rejected') && <p className="text-sm text-danger">{item.error}</p>}
        {done && (
          <>
            <p className="text-sm">
              {formatBytes(item.file.size)} → <strong>{formatBytes(r.blob.size)}</strong>{' '}
              <span className={grew ? 'text-danger' : 'text-good'}>({formatChange(item.file.size, r.blob.size)})</span>
            </p>
            <p className="text-xs wrap-break-word text-muted">
              {simple ? (
                `${r.width}×${r.height} · ${r.format.toUpperCase()}`
              ) : (
                <>
                  {r.inWidth}×{r.inHeight} → {r.width}×{r.height} · {r.format.toUpperCase()}
                  {r.quality !== undefined && ` q${r.quality}`}
                  {r.ssim !== undefined && ` · SSIM ${r.ssim.toFixed(3)}`}
                </>
              )}
              {r.notes.length > 0 && ` · ${r.notes.join(' ')}`}
            </p>
            {item.probe?.metadata && <p className="text-xs wrap-break-word text-muted">Removed: {describeMetadata(item.probe.metadata)}</p>}
            {r.variants && (
              <>
                <p className="text-xs wrap-break-word text-muted">
                  {r.variants.length} files: {r.variants.map((f) => `${f.name} ${formatBytes(f.size)}`).join(' · ')}
                </p>
                <SrcsetHtml name={item.relativePath} html={r.html!(sizes)} />
              </>
            )}
          </>
        )}
      </div>
      <div className="ml-auto flex flex-wrap justify-end gap-1 md:shrink-0">
        {done && (
          <>
            <button type="button" data-compare className="btn" onClick={() => onCompare(item.id)} aria-label={`Compare ${item.relativePath}`}>
              Compare
            </button>
            {onSay && <ImageActions result={r} compact onSay={onSay} onError={onNotice} />}
            <button type="button" className="btn" onClick={() => save(r).catch((e: unknown) => onNotice(`Couldn't download: ${e instanceof Error ? e.message : String(e)}`))} aria-label={`Download ${r.path}`}>
              Download
            </button>
          </>
        )}
        {item.status === 'error' && (
          <button
            type="button"
            className="btn"
            aria-label={`Retry ${item.relativePath}`}
            onClick={() => {
              // This button goes away while the file is processed.
              row.current?.focus();
              onRetry(item.id);
            }}
          >
            Retry
          </button>
        )}
        <button type="button" className="btn-ghost" onClick={() => onRemove(item.id, row.current!)} aria-label={`Remove ${item.relativePath}`}>
          ✕
        </button>
      </div>
    </li>
  );
});

import { useLayoutEffect, useRef } from 'react';
import { canSaveToFolder } from '../lib/folderOutput';
import { formatBytes, formatChange } from '../lib/format';
import type { Item } from '../store';
import type { BatchExport } from '../useBatchExport';
import { useFocusFallback } from '../useFocusFallback';
import { ReportMenu } from './ReportMenu';

/** Longer than most double-clicks. */
const CLEAR_GUARD_MS = 500;

interface Props {
  items: Item[];
  /** Number of finished files. */
  done: number;
  failed: number;
  working: boolean;
  /** Bytes of the finished files. */
  totals: { before: number; after: number };
  batch: BatchExport;
  /** Offer the report once there's something to report. */
  report: boolean;
  /** Embeds: hand the finished files to the host, instead of downloading them. */
  onUse?: () => void;
  /** Who receives them. */
  useTarget?: string;
  onCancel: () => void;
  onClear: () => void;
  onSay: (message: string) => void;
}

/** The bar under the file list: progress, and the actions on all files. */
export function BatchBar({ items, done, failed, working, totals, batch, report, onUse, useTarget = 'this site', onCancel, onClear, onSay }: Props) {
  const bar = useRef<HTMLDivElement>(null);
  const cancelOrClear = useFocusFallback(working, bar);
  /** When Clear last took Cancel's place. */
  const clearShown = useRef(0);
  useLayoutEffect(() => {
    if (!working) clearShown.current = performance.now();
  }, [working]);
  const showReport = report && !working && (done > 0 || failed > 0);
  const extras = useFocusFallback(`${showReport} ${batch.canShareAll}`, bar);

  return (
    <div ref={bar} tabIndex={-1} role="group" aria-label="All files" className="sticky bottom-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface/95 p-3 shadow-lg backdrop-blur focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
      <p className="text-sm">
        {done}/{items.length} done
        {failed > 0 && <span className="text-danger"> · {failed} failed</span>}
        {done > 0 && (
          <>
            {' · '}
            {formatBytes(totals.before)} → <strong>{formatBytes(totals.after)}</strong> ({formatChange(totals.before, totals.after)})
          </>
        )}
        {working && ' · working…'}
        {batch.busy && ` · ${batch.busy}`}
      </p>
      <div className="flex flex-wrap gap-2">
        {working ? (
          // The keys keep Cancel from turning into Clear while it has the focus: a second Enter would remove every file.
          <button key="cancel" type="button" className="btn" {...cancelOrClear} onClick={onCancel}>
            Cancel
          </button>
        ) : (
          <button
            key="clear"
            type="button"
            className="btn"
            {...cancelOrClear}
            onClick={(e) => {
              // The second half of a double-click on Cancel, or a click on Cancel just as the batch ended. Not for
              // the keyboard (detail 0), where the focus has to be moved to Clear first.
              if (e.detail > 1 || (e.detail === 1 && performance.now() - clearShown.current < CLEAR_GUARD_MS)) return;
              onClear();
            }}
          >
            Clear
          </button>
        )}
        {(showReport || batch.canShareAll) && (
          <div className="flex flex-wrap gap-2" {...extras}>
            {showReport && <ReportMenu items={items} onSay={onSay} />}
            {batch.canShareAll && (
              <button type="button" className="btn" onClick={batch.shareAll}>
                Share all
              </button>
            )}
          </div>
        )}
        {onUse ? (
          <button type="button" className="btn-primary" title={`Sends the images to ${useTarget}`} aria-disabled={!done || working} onClick={() => done && !working && onUse()}>
            Use {done} image{done === 1 ? '' : 's'}
          </button>
        ) : (
          <>
            {canSaveToFolder() && (
              <button type="button" className="btn" aria-disabled={!done || !!batch.busy} onClick={batch.saveAll}>
                Save to folder…
              </button>
            )}
            <button type="button" className="btn-primary" aria-disabled={!done || !!batch.busy} onClick={batch.zipAll}>
              Download all (ZIP)
            </button>
          </>
        )}
      </div>
    </div>
  );
}

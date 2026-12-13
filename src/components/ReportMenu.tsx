import { useEffect, useRef, useState } from 'react';
import { toCsv, toJson } from '../lib/report';
import { download } from '../lib/zip';
import type { Item } from '../store';

/** Downloads a list of every file with its sizes and settings. Made here, without any image data. */
export function ReportMenu({ items, onSay }: { items: Item[]; onSay: (message: string) => void }) {
  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const outside = (e: Event) => !e.composedPath().includes(menu.current!) && setOpen(false);
    addEventListener('pointerdown', outside);
    addEventListener('focusin', outside);
    return () => {
      removeEventListener('pointerdown', outside);
      removeEventListener('focusin', outside);
    };
  }, [open]);

  const close = () => {
    button.current?.focus();
    setOpen(false);
  };
  const save = (text: string, type: string, name: string) => {
    download(new Blob([text], { type }), name);
    onSay(`Report ready: ${name}.`);
    close();
  };

  return (
    <div
      ref={menu}
      className="relative"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) close();
      }}
    >
      <button ref={button} type="button" className="btn" aria-expanded={open} onClick={() => setOpen(!open)}>
        Report <span aria-hidden className="ml-1">▾</span>
      </button>
      {open && (
        <div role="group" aria-label="Report format" className="absolute bottom-full left-0 z-10 mb-2 flex w-max flex-col gap-1 rounded-lg border border-line bg-surface p-2 shadow-lg">
          <button type="button" className="btn-ghost justify-start" onClick={() => save(toCsv(items), 'text/csv', 'minaf-report.csv')}>
            CSV (spreadsheet)
          </button>
          <button type="button" className="btn-ghost justify-start" onClick={() => save(toJson(items, new Date()), 'application/json', 'minaf-report.json')}>
            JSON
          </button>
        </div>
      )}
    </div>
  );
}

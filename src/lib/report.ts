import type { OutputFormat } from './presets';

/** What the report needs of an item in the list. */
export interface ReportItem {
  relativePath: string;
  file: { size: number };
  status: string;
  error?: string;
  cancelled?: boolean;
  result?: {
    path: string;
    blob: { size: number };
    format: OutputFormat;
    width: number;
    height: number;
    inWidth: number;
    inHeight: number;
    quality?: number;
    ssim?: number;
    fallback: boolean;
    notes: string[];
    variants?: { size: number }[];
  };
}

export interface ReportFile {
  original: string;
  status: 'done' | 'failed' | 'cancelled';
  originalBytes: number;
  originalWidth?: number;
  originalHeight?: number;
  output?: string;
  format?: OutputFormat;
  outputBytes?: number;
  savedPercent?: number;
  width?: number;
  height?: number;
  quality?: number;
  ssim?: number;
  /** The original was kept, without its metadata. */
  originalKept?: boolean;
  /** More than one with responsive sizes: every width and fallback. */
  exportedFiles?: number;
  exportedBytes?: number;
  notes?: string;
}

const savedPercent = (before: number, after: number) => (before ? Math.round((1 - after / before) * 1000) / 10 : 0);

/** One entry per finished, failed or cancelled file. Files still being processed are left out. */
export function reportFiles(items: ReportItem[]): ReportFile[] {
  return items.flatMap((it): ReportFile[] => {
    const base = { original: it.relativePath, originalBytes: it.file.size };
    if (it.status === 'error' || it.status === 'rejected') return [{ ...base, status: it.cancelled ? 'cancelled' : 'failed', notes: it.error }];
    const r = it.result;
    if (it.status !== 'done' || !r) return [];
    const exported = r.variants ?? [r.blob];
    return [
      {
        ...base,
        status: 'done',
        originalWidth: r.inWidth,
        originalHeight: r.inHeight,
        output: r.path,
        format: r.format,
        outputBytes: r.blob.size,
        savedPercent: savedPercent(it.file.size, r.blob.size),
        width: r.width,
        height: r.height,
        quality: r.quality,
        ssim: r.ssim === undefined ? undefined : Math.round(r.ssim * 10000) / 10000,
        originalKept: r.fallback,
        exportedFiles: exported.length,
        exportedBytes: exported.reduce((n, f) => n + f.size, 0),
        notes: r.notes.join(' ') || undefined,
      },
    ];
  });
}

const COLUMNS: [keyof ReportFile, string][] = [
  ['original', 'Original'],
  ['status', 'Status'],
  ['originalBytes', 'Original bytes'],
  ['originalWidth', 'Original width'],
  ['originalHeight', 'Original height'],
  ['output', 'Output'],
  ['format', 'Format'],
  ['outputBytes', 'Output bytes'],
  ['savedPercent', 'Saved %'],
  ['width', 'Width'],
  ['height', 'Height'],
  ['quality', 'Quality'],
  ['ssim', 'SSIM'],
  ['originalKept', 'Original kept'],
  ['exportedFiles', 'Exported files'],
  ['exportedBytes', 'Exported bytes'],
  ['notes', 'Notes'],
];

function cell(value: string | number | boolean | undefined): string {
  if (value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (typeof value === 'number') return String(value);
  // Spreadsheets run text starting with these as a formula, and file names can come from anyone. Where `;` separates
  // columns, Excel also splits inside the text, quoted or not, so what follows one counts as a start too.
  const safe = value.replace(/(^|[;\r\n])(\s*)(?=[=+\-@])/g, "$1'$2");
  return `"${safe.replaceAll('"', '""')}"`;
}

/** Byte order mark: without it, Excel misreads names with accents. As a code, because the character itself is invisible. */
const BOM = String.fromCharCode(0xfeff);

export function toCsv(items: ReportItem[]): string {
  const rows = [COLUMNS.map(([, title]) => title), ...reportFiles(items).map((f) => COLUMNS.map(([key]) => cell(f[key])))];
  return `${BOM}${rows.map((r) => r.join(',')).join('\r\n')}\r\n`;
}

export function toJson(items: ReportItem[], created: Date): string {
  const files = reportFiles(items);
  const done = files.filter((f) => f.status === 'done');
  const originalBytes = done.reduce((n, f) => n + f.originalBytes, 0);
  const outputBytes = done.reduce((n, f) => n + f.outputBytes!, 0);
  const count = (status: ReportFile['status']) => files.filter((f) => f.status === status).length;
  const totals = { done: done.length, failed: count('failed'), cancelled: count('cancelled'), originalBytes, outputBytes, savedPercent: savedPercent(originalBytes, outputBytes) };
  return JSON.stringify({ app: 'MinAF', created: created.toISOString(), totals, files }, null, 2);
}

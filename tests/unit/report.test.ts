import { describe, expect, it } from 'vitest';
import { reportFiles, toCsv, toJson, type ReportItem } from '../../src/lib/report';
import { shareNames } from '../../src/lib/share';

const done: ReportItem = {
  relativePath: 'trip/photo.jpg',
  file: { size: 1000 },
  status: 'done',
  result: { path: 'trip/photo.webp', blob: { size: 250 }, format: 'webp', width: 1600, height: 1067, inWidth: 6000, inHeight: 4000, quality: 78, ssim: 0.98123456, fallback: false, notes: ['Cropped to 4:3.', 'Second.'] },
};
const failed: ReportItem = { relativePath: 'bad.jpg', file: { size: 20 }, status: 'rejected', error: 'Not a supported image, sorry.' };
const cancelled: ReportItem = { relativePath: 'late.jpg', file: { size: 30 }, status: 'error', error: 'Cancelled.', cancelled: true };
const busy: ReportItem = { relativePath: 'busy.jpg', file: { size: 40 }, status: 'processing' };

describe('report', () => {
  it('describes finished, failed and cancelled files, and leaves out the rest', () => {
    const files = reportFiles([done, failed, cancelled, busy]);
    expect(files.map((f) => f.status)).toEqual(['done', 'failed', 'cancelled']);
    expect(files[0]).toMatchObject({ output: 'trip/photo.webp', savedPercent: 75, ssim: 0.9812, exportedFiles: 1, exportedBytes: 250, notes: 'Cropped to 4:3. Second.' });
  });
  it('a file that grew has a negative saving, and an empty one none', () => {
    const bigger = { ...done, file: { size: 200 } };
    const empty = { ...done, file: { size: 0 } };
    expect(reportFiles([bigger, empty]).map((f) => f.savedPercent)).toEqual([-25, 0]);
  });
  it('counts every responsive size', () => {
    const set = { ...done, result: { ...done.result!, variants: [{ size: 100 }, { size: 250 }, { size: 300 }] } };
    expect(reportFiles([set])[0]).toMatchObject({ outputBytes: 250, exportedFiles: 3, exportedBytes: 650 });
  });
  it('writes CSV that Excel reads, quoting what needs it', () => {
    const csv = toCsv([{ ...done, relativePath: 'a, "b".jpg' }, failed]);
    expect(csv.startsWith(`${String.fromCharCode(0xfeff)}Original,Status,`)).toBe(true);
    const lines = csv.trimEnd().split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toBe('"a, ""b"".jpg","done",1000,6000,4000,"trip/photo.webp","webp",250,75,1600,1067,78,0.9812,no,1,250,"Cropped to 4:3. Second."');
    expect(lines[2]).toBe('"bad.jpg","failed",20,,,,,,,,,,,,,,"Not a supported image, sorry."');
  });
  it('never lets a file name become a spreadsheet formula', () => {
    for (const name of ['=HYPERLINK("http://x")', '+1', '-1', '@SUM(A1)', '\t=1']) {
      const cell = toCsv([{ ...failed, relativePath: name }]).split('\r\n')[1];
      expect(cell.replace(/^"/, '').startsWith("'")).toBe(true);
    }
    // Excel splits at `;` in many countries, also in the middle of a row, where quotes don't help.
    for (const name of ['x;=1+1;.jpg', 'x; @SUM(A1).jpg', 'x\n=1.jpg']) {
      const csv = toCsv([{ ...done, relativePath: name, result: { ...done.result!, path: name } }]);
      expect(csv).not.toMatch(/(^|[;\r\n])\s*[=+\-@]/m);
    }
    expect(toCsv([{ ...failed, relativePath: 'a-b=c;d.jpg' }])).toContain('"a-b=c;d.jpg"');
    // Negative numbers stay numbers.
    expect(toCsv([{ ...done, file: { size: 200 } }])).toContain(',-25,');
  });
  it('writes JSON with totals of the finished files', () => {
    const json = JSON.parse(toJson([done, failed, cancelled], new Date('2026-01-02T03:04:05Z')));
    expect(json).toMatchObject({ app: 'MinAF', created: '2026-01-02T03:04:05.000Z', totals: { done: 1, failed: 1, cancelled: 1, originalBytes: 1000, outputBytes: 250, savedPercent: 75 } });
    expect(json.files).toHaveLength(3);
  });
});

it('shareNames keeps same-named files from different folders apart', async () => {
  const files = [new File(['1'], 'a.webp', { type: 'image/webp' }), new File(['22'], 'a.webp', { type: 'image/webp' })];
  const named = shareNames(files);
  expect(named.map((f) => [f.name, f.type, f.size])).toEqual([['a.webp', 'image/webp', 1], ['a-2.webp', 'image/webp', 2]]);
});

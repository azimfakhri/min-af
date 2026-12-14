import { unzipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatBytes, formatChange } from '../../src/lib/format';
import { canShareFiles, copyImage, shareFiles, shareNames } from '../../src/lib/share';
import { buildZip } from '../../src/lib/zip';

afterEach(() => vi.unstubAllGlobals());

describe('format', () => {
  it('writes sizes in the largest fitting unit', () => {
    expect([0, 1023, 1024, 1024 * 1024, 1.55 * 1024 * 1024].map(formatBytes)).toEqual(['0 B', '1023 B', '1 KB', '1.0 MB', '1.6 MB']);
  });
  it('writes changes with a sign', () => {
    expect([formatChange(100, 6), formatChange(100, 150), formatChange(100, 100), formatChange(0, 10)]).toEqual(['−94%', '+50%', '0%', '0%']);
  });
});

it('buildZip keeps folders and contents, and renames what would collide', async () => {
  const zip = await buildZip([
    { path: 'trip/a.webp', blob: new Blob(['1']) },
    { path: 'trip/A.webp', blob: new Blob(['22']) },
    { path: 'a.webp', blob: new Blob(['333']) },
  ]);
  expect(zip.type).toBe('application/zip');
  const files = unzipSync(new Uint8Array(await zip.arrayBuffer()));
  expect(Object.entries(files).map(([path, data]) => [path, new TextDecoder().decode(data)])).toEqual([
    ['trip/a.webp', '1'],
    ['trip/A-2.webp', '22'],
    ['a.webp', '333'],
  ]);
});

describe('share', () => {
  const file = new File(['1'], 'a.webp', { type: 'image/webp' });
  const share = (error?: Error) => {
    const fn = vi.fn(async () => {
      if (error) throw error;
    });
    vi.stubGlobal('navigator', { share: fn });
    return fn;
  };

  it('keeps same-named files from different folders apart', () => {
    const named = shareNames([file, new File(['22'], 'a.webp', { type: 'image/webp' })]);
    expect(named.map((f) => [f.name, f.type, f.size])).toEqual([['a.webp', 'image/webp', 1], ['a-2.webp', 'image/webp', 2]]);
  });
  it('knows when the browser cannot share files', () => {
    const can = (canShare: unknown, files = [file]) => {
      vi.stubGlobal('navigator', { canShare });
      return canShareFiles(files);
    };
    expect(can(() => true)).toBe(true);
    expect(can(() => true, [])).toBe(false);
    expect(can(() => false)).toBe(false);
    expect(can(undefined)).toBe(false);
    expect(can(() => {
      throw new TypeError('No files');
    })).toBe(false);
  });
  it('ignores a closed sheet and a second tap, but not a refusal', async () => {
    for (const name of ['AbortError', 'InvalidStateError']) {
      share(new DOMException('', name));
      await expect(shareFiles([file])).resolves.toBeUndefined();
    }
    share(new DOMException('Denied', 'NotAllowedError'));
    await expect(shareFiles([file])).rejects.toThrow('Denied');
  });
  it('opens the sheet and the clipboard before anything is awaited, or Safari refuses', async () => {
    const opened = share();
    void shareFiles([file]);
    expect(opened).toHaveBeenCalledOnce();

    const write = vi.fn<(items: { data: Record<string, Promise<Blob>> }[]) => Promise<void>>(async () => {});
    vi.stubGlobal('navigator', { clipboard: { write } });
    vi.stubGlobal('ClipboardItem', class {
      data: Record<string, Promise<Blob>>;
      constructor(data: Record<string, Promise<Blob>>) {
        this.data = data;
      }
    });
    const png = new Blob(['p'], { type: 'image/png' });
    void copyImage(png);
    expect(write).toHaveBeenCalledOnce();
    expect(await write.mock.calls[0][0][0].data['image/png']).toBe(png);
  });
});

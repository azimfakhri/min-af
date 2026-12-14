import { afterEach, describe, expect, it, vi } from 'vitest';
import { saveToFolder } from '../../src/lib/folderOutput';

const notFound = () => Object.assign(new Error('missing'), { name: 'NotFoundError' });

/** In-memory folder: a set of `dir/file` paths that exist. */
function folder(paths: string[]) {
  const files = new Set(paths);
  const written: string[] = [];
  const dirs = () => new Set([...files].flatMap((p) => p.split('/').slice(0, -1).map((_, i, a) => a.slice(0, i + 1).join('/'))));
  const handle = (prefix: string) => ({
    async getDirectoryHandle(name: string, o?: { create?: boolean }) {
      const path = prefix + name;
      if (!o?.create && !dirs().has(path)) throw notFound();
      return handle(`${path}/`);
    },
    async getFileHandle(name: string, o?: { create?: boolean }) {
      const path = prefix + name;
      if (!o?.create && !files.has(path)) throw notFound();
      return {
        async createWritable() {
          return {
            async write() {
              written.push(path);
              files.add(path);
            },
            async close() {},
          };
        },
      };
    },
  });
  vi.stubGlobal('window', { showDirectoryPicker: async () => handle('') });
  return written;
}

const blob = new Blob(['x']);

describe('saveToFolder', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('writes without asking when nothing would be replaced', async () => {
    const written = folder(['other.jpg']);
    const ask = vi.fn(() => false);
    expect(await saveToFolder([{ path: 'a.webp', blob }, { path: 'sub/b.webp', blob }], undefined, ask)).toBe(2);
    expect(ask).not.toHaveBeenCalled();
    expect(written).toEqual(['a.webp', 'sub/b.webp']);
  });

  it('asks before replacing, listing the files, and writes nothing if declined', async () => {
    const written = folder(['photo.jpg', 'sub/b.jpg']);
    const ask = vi.fn(() => false);
    expect(await saveToFolder([{ path: 'photo.jpg', blob }, { path: 'new.jpg', blob }, { path: 'sub/b.jpg', blob }], undefined, ask)).toBeNull();
    expect(ask).toHaveBeenCalledWith(['photo.jpg', 'sub/b.jpg']);
    expect(written).toEqual([]);
  });

  it('replaces when confirmed', async () => {
    const written = folder(['photo.jpg']);
    expect(await saveToFolder([{ path: 'photo.jpg', blob }], undefined, () => true)).toBe(1);
    expect(written).toEqual(['photo.jpg']);
  });

  it('counts progress, and keeps every file inside the chosen folder', async () => {
    const written = folder([]);
    const progress = vi.fn();
    expect(await saveToFolder([{ path: '../../a.webp', blob }, { path: './sub//b.webp', blob }, { path: 'sub/c.webp', blob }], progress)).toBe(3);
    expect(written).toEqual(['a.webp', 'sub/b.webp', 'sub/c.webp']);
    expect(progress.mock.calls).toEqual([[1], [2], [3]]);
  });

  it('does nothing when the folder picker is closed, and passes on any other error', async () => {
    const picker = (name: string) => vi.stubGlobal('window', { showDirectoryPicker: () => Promise.reject(new DOMException('No', name)) });
    picker('AbortError');
    expect(await saveToFolder([{ path: 'a.webp', blob }])).toBeNull();
    picker('SecurityError');
    await expect(saveToFolder([{ path: 'a.webp', blob }])).rejects.toThrow('No');
  });

  it('never replaces without a confirmation callback', async () => {
    const written = folder(['photo.jpg']);
    expect(await saveToFolder([{ path: 'photo.jpg', blob }])).toBeNull();
    expect(written).toEqual([]);
  });
});

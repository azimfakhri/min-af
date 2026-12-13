import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { takeOpenedFiles } from '../../src/fileLaunch';
import { ACCEPT, type Picked } from '../../src/lib/folderInput';

const handle = (name: string) => ({ getFile: async () => new File(['x'], name) }) as unknown as FileSystemFileHandle;
const gone = { getFile: () => Promise.reject(new DOMException('Gone', 'NotFoundError')) } as unknown as FileSystemFileHandle;
function fakeQueue() {
  let consumer: (params: { files?: readonly FileSystemFileHandle[] }) => void = () => {};
  return { setConsumer: (c: typeof consumer) => void (consumer = c), open: (...files: FileSystemFileHandle[]) => consumer({ files }) };
}
const settle = () => new Promise((r) => setTimeout(r));

describe('takeOpenedFiles', () => {
  it('passes on opened files, and counts the ones it can’t read', async () => {
    const queue = fakeQueue();
    const onFiles = vi.fn();
    takeOpenedFiles(onFiles, queue);
    queue.open(handle('a.jpg'), gone, handle('b.png'));
    await settle();
    expect(onFiles).toHaveBeenCalledTimes(1);
    const [picked, unreadable] = onFiles.mock.calls[0];
    expect(picked.map((p: Picked) => p.relativePath)).toEqual(['a.jpg', 'b.png']);
    expect(unreadable).toBe(1);
  });
  it('ignores a normal launch, and browsers without the feature', async () => {
    const queue = fakeQueue();
    const onFiles = vi.fn();
    takeOpenedFiles(onFiles, queue);
    queue.open();
    await settle();
    expect(onFiles).not.toHaveBeenCalled();
    expect(() => takeOpenedFiles(onFiles, undefined)).not.toThrow();
  });
});

describe('manifest', () => {
  const manifest = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8'));
  it('offers to open exactly the files the app accepts', () => {
    const [handler, ...rest] = manifest.file_handlers as { action: string; accept: Record<string, string[]> }[];
    expect(rest).toEqual([]);
    expect(handler.action).toBe('/');
    const listed = new Set([...Object.keys(handler.accept), ...Object.values(handler.accept).flat()]);
    expect([...listed].sort()).toEqual(ACCEPT.split(',').sort());
  });
  it('has no share target: it would POST images to the server whenever the service worker is missing or out of date', () => {
    expect(manifest).not.toHaveProperty('share_target');
  });
});

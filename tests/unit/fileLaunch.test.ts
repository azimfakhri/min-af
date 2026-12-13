import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { listenForOpenedFiles, type Opened } from '../../src/fileLaunch';
import { ACCEPT } from '../../src/lib/folderInput';

const handle = (name: string) => ({ getFile: async () => new File(['x'], name) }) as unknown as FileSystemFileHandle;
const gone = { getFile: () => Promise.reject(new DOMException('Gone', 'NotFoundError')) } as unknown as FileSystemFileHandle;
const names = (o: Opened) => o.files.map((f) => f.name);

function fakeQueue() {
  let consumer: (params: { files?: readonly FileSystemFileHandle[] }) => void = () => {};
  return { setConsumer: (c: typeof consumer) => void (consumer = c), open: (...files: FileSystemFileHandle[]) => consumer({ files }) };
}
const settle = () => new Promise((r) => setTimeout(r));

describe('listenForOpenedFiles', () => {
  it('keeps files opened before the app listens', async () => {
    const queue = fakeQueue();
    const onOpened = listenForOpenedFiles(queue);
    queue.open(handle('a.jpg'), handle('b.png'));
    await settle();
    const listener = vi.fn();
    onOpened(listener);
    await settle();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(names(listener.mock.calls[0][0])).toEqual(['a.jpg', 'b.png']);
  });
  it('passes on files opened later, and counts the ones it can’t read', async () => {
    const queue = fakeQueue();
    const listener = vi.fn();
    listenForOpenedFiles(queue)(listener);
    queue.open(handle('a.jpg'), gone);
    await settle();
    expect(names(listener.mock.calls[0][0])).toEqual(['a.jpg']);
    expect(listener.mock.calls[0][0].failed).toBe(1);
  });
  it('delivers once when React subscribes twice', async () => {
    const queue = fakeQueue();
    const onOpened = listenForOpenedFiles(queue);
    queue.open(handle('a.jpg'));
    await settle();
    const first = vi.fn();
    const second = vi.fn();
    onOpened(first)();
    onOpened(second);
    await settle();
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });
  it('ignores a normal launch, and browsers without the feature', async () => {
    const queue = fakeQueue();
    const listener = vi.fn();
    listenForOpenedFiles(queue)(listener);
    queue.open();
    await settle();
    expect(listener).not.toHaveBeenCalled();
    expect(() => listenForOpenedFiles(undefined)(listener)()).not.toThrow();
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

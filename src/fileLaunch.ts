import { filesFromInput, type Picked } from './lib/folderInput';

/** Chromium on computers only, and not in TypeScript's DOM types. It keeps what was opened until there's a consumer. */
interface LaunchQueue {
  setConsumer(consumer: (params: { files?: readonly FileSystemFileHandle[] }) => void): void;
}

/**
 * Files opened with the installed app ("Open with MinAF"), from this launch and later ones. The browser hands them
 * straight to the page: nothing is sent. `unreadable` counts those that couldn't be read, such as ones moved meanwhile.
 */
export function takeOpenedFiles(
  onFiles: (picked: Picked[], unreadable: number) => void,
  queue = (globalThis as { launchQueue?: LaunchQueue }).launchQueue,
): void {
  queue?.setConsumer(async ({ files: handles = [] }) => {
    // Also called without files, when the app is opened normally.
    if (!handles.length) return;
    const results = await Promise.allSettled(handles.map((h) => h.getFile()));
    const files = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    onFiles(filesFromInput(files), results.length - files.length);
  });
}

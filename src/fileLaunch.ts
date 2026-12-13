/** Files opened with the installed app ("Open with MinAF"), which the browser hands straight to the page: nothing is sent. */

export interface Opened {
  files: File[];
  /** Files that couldn't be read, such as ones moved or deleted meanwhile. */
  failed: number;
}

/** Calls back with files as they're opened, from this launch or a later one. Returns an unsubscribe function. */
export type OnOpened = (listener: (opened: Opened) => void) => () => void;

/** Chromium on computers only, and not in TypeScript's DOM types. */
interface LaunchQueue {
  setConsumer(consumer: (params: { files?: readonly FileSystemFileHandle[] }) => void): void;
}

/** Site only, once per page. Files opened before the app has rendered wait until it listens. */
export function listenForOpenedFiles(queue = (globalThis as { launchQueue?: LaunchQueue }).launchQueue): OnOpened {
  let waiting: Opened[] = [];
  let listener: ((opened: Opened) => void) | null = null;
  const deliver = () => {
    if (!listener) return;
    const ready = waiting;
    waiting = [];
    ready.forEach(listener);
  };

  queue?.setConsumer(async ({ files: handles = [] }) => {
    // Also called without files, whenever the app is opened normally.
    if (!handles.length) return;
    const results = await Promise.allSettled(handles.map((h) => h.getFile()));
    const files = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    waiting.push({ files, failed: results.length - files.length });
    deliver();
  });

  return (next) => {
    listener = next;
    // Not right away: in development, React's StrictMode unsubscribes and subscribes again first.
    queueMicrotask(deliver);
    return () => {
      if (listener === next) listener = null;
    };
  };
}

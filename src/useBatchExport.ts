import { useMemo, useState } from 'react';
import { saveToFolder } from './lib/folderOutput';
import { canShareFiles, shareFiles } from './lib/share';
import { buildZip, download } from './lib/zip';
import { resultFiles, type Item } from './store';

function confirmReplace(names: string[]): boolean {
  const shown = names.slice(0, 5).join(', ') + (names.length > 5 ? `, and ${names.length - 5} more` : '');
  return window.confirm(`${names.length} file${names.length === 1 ? '' : 's'} already in this folder will be replaced, including any originals with the same name: ${shown}. Replace?`);
}

const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));

interface Options {
  /** Copy and Share are site only. */
  canShare: boolean;
  onNotice: (text: string) => void;
  /** For screen readers: the browser shows a download, but nothing on the page says it's ready. */
  onOutcome: (text: string | null) => void;
}

/** Everything that takes the whole batch off the page: ZIP, folder and share sheet. `done` are the finished items. */
export function useBatchExport(done: Item[], { canShare, onNotice, onOutcome }: Options) {
  /** What's running, as shown to the user. */
  const [busy, setBusy] = useState<string | null>(null);
  const outputs = () => done.flatMap((i) => resultFiles(i.result!));
  /** Every output for the share sheet, which is worth a button of its own from two images on. */
  const shareable = useMemo(() => {
    const files = !canShare || done.length < 2 ? [] : done.flatMap((i) => resultFiles(i.result!).map((f) => f.blob as File));
    return canShareFiles(files) ? files : [];
  }, [canShare, done]);

  // While one runs, or nothing is done, these buttons are aria-disabled, not disabled, which would drop the focus.
  const zipAll = async () => {
    if (busy || !done.length) return;
    onOutcome(null);
    setBusy('Zipping…');
    try {
      download(await buildZip(outputs()), 'optimized-images.zip');
      onOutcome('ZIP ready.');
    } catch (e) {
      onNotice(`Couldn't create the ZIP: ${reason(e)}`);
    } finally {
      setBusy(null);
    }
  };

  const saveAll = async () => {
    if (busy || !done.length) return;
    onOutcome(null);
    setBusy('Saving…');
    try {
      const files = outputs();
      const n = await saveToFolder(files, (k) => setBusy(`Saving ${k}/${files.length}…`), confirmReplace);
      if (n !== null) onNotice(`Saved ${n} file${n === 1 ? '' : 's'} to the chosen folder.`);
    } catch (e) {
      onNotice(`Couldn't save: ${reason(e)}`);
    } finally {
      setBusy(null);
    }
  };

  // Called straight from the click, with nothing awaited first, or Safari refuses.
  const shareAll = () => {
    shareFiles(shareable).catch((e: unknown) =>
      onNotice(`Couldn't share ${shareable.length} files at once. Download the ZIP instead, or share them one by one. (${reason(e)})`),
    );
  };

  return { busy, canShareAll: shareable.length > 0, zipAll, saveAll, shareAll };
}

export type BatchExport = ReturnType<typeof useBatchExport>;

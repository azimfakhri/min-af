import { useRef, useState } from 'react';
import { canCopyImage, canShareFiles, copyImage, shareFiles } from '../lib/share';
import { resultFiles, type Result } from '../store';

interface Props {
  result: Result;
  /** This result is about to be replaced, or doesn't match what was asked for, so it shouldn't be used. */
  busy?: boolean;
  /** Hide Copy on phones, where Share is what people use and the row has no room for both. */
  compact?: boolean;
  /** For screen readers. */
  onSay: (message: string) => void;
  /** Null when a new try replaces the last error. */
  onError: (message: string | null) => void;
}

const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Copy and Share for one image, each only where the browser can do it. Site only. */
export function ImageActions({ result, busy = false, compact, onSay, onError }: Props) {
  const [copy, setCopy] = useState<'idle' | 'copying' | 'copied'>('idle');
  const failed = useRef(false);
  const start = () => {
    if (failed.current) onError(null);
    failed.current = false;
  };
  const fail = (message: string) => {
    failed.current = true;
    onError(message);
  };
  const files = resultFiles(result).map((f) => f.blob as File);

  const onCopy = async () => {
    if (busy || copy === 'copying') return;
    start();
    setCopy('copying');
    try {
      await copyImage(result.blob);
      setCopy('copied');
      onSay('Copied as PNG.');
      setTimeout(() => setCopy((c) => (c === 'copied' ? 'idle' : c)), 2000);
    } catch (e) {
      setCopy('idle');
      fail(`Couldn't copy the image: ${reason(e)}`);
    }
  };

  return (
    <>
      {canCopyImage() && (
        <button type="button" className={`btn ${compact ? 'max-sm:hidden' : ''}`} aria-disabled={busy || copy === 'copying'} title="Copies as PNG, the only image type browsers can copy" aria-label={copy === 'copying' ? `Copying… ${result.path}` : copy === 'copied' ? `Copied as PNG: ${result.path}` : `Copy ${result.path} as PNG`} onClick={onCopy}>
          {copy === 'copying' ? 'Copying…' : copy === 'copied' ? 'Copied as PNG' : 'Copy'}
        </button>
      )}
      {canShareFiles(files) && (
        <button
          type="button"
          className="btn"
          aria-disabled={busy}
          aria-label={`Share ${result.path}`}
          onClick={() => {
            if (busy) return;
            start();
            shareFiles(files).catch((e: unknown) => fail(`Couldn't share: ${reason(e)}`));
          }}
        >
          Share
        </button>
      )}
    </>
  );
}

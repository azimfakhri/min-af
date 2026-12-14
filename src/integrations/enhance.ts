import { createOptimizer, type OptimizeError, type OptimizeOptions, type OptimizeResult, type Optimizer, type PoolOptions } from '../core';
import { exportImage } from '../core/exportImage';
import { toOptimizeError } from '../lib/errors';
import { isAcceptedImage } from '../lib/folderInput';

export interface EnhanceOptions extends OptimizeOptions {
  /** Pool settings (concurrency, memory budget, self-hosted worker URL). */
  pool?: PoolOptions;
  /** Called as each file finishes. */
  onProgress?: (done: number, total: number, result?: OptimizeResult) => void;
  /** Called when a file can't be optimised; the original file is kept. */
  onError?: (file: File, error: OptimizeError) => void;
  /** Called after the input's files have been replaced. */
  onDone?: (results: (OptimizeResult | OptimizeError)[]) => void;
}

export interface Enhanced {
  /** Resolves when the current batch (if any) has finished. */
  ready(): Promise<void>;
  dispose(): void;
}

const ours = new WeakSet<Event>();

/** Run a host callback; its bugs surface as uncaught errors, but can't wedge the input or block the form. */
function safely(callback: () => void) {
  try {
    callback();
  } catch (e) {
    setTimeout(() => {
      throw e;
    });
  }
}

const sameFile = (a: File, b: File) => a === b || (a.name === b.name && a.size === b.size && a.lastModified === b.lastModified);

/**
 * Optimise images picked in an existing `<input type="file">` before the page sees them.
 * The original `change` event is held back; once done, the input's `files` are replaced and
 * fresh `input` + `change` events are fired. Form submits wait for the batch to finish.
 * Non-image files pass through untouched; failed images keep their original file.
 * With `srcset` (widths), each image is replaced by all its variants (`photo-600w.webp`, …, then the JPEG fallback
 * with `srcsetFallback`), so the form submits several files per image.
 *
 * Sets `data-optimizing` on the input while working.
 */
export function enhance(input: HTMLInputElement, options: EnhanceOptions = {}): Enhanced {
  const { pool, onProgress, onError, onDone, ...optimizeOptions } = options;
  let optimizer: Optimizer | null = null;
  let current: Promise<void> = Promise.resolve();
  let pending = false;
  let abort: AbortController | null = null;
  let submitHeld = false;

  /** Stop treating a batch as in progress. A new batch sets this up again. */
  function settle() {
    pending = false;
    input.removeAttribute('data-optimizing');
  }

  function cancelRun() {
    abort?.abort();
    abort = null;
    settle();
  }

  /** Whether the input still holds the selection this batch started from (a form reset fires no `change`). */
  const stillSelected = (files: File[]) => {
    const now = Array.from(input.files ?? []);
    return now.length === files.length && now.every((f, i) => sameFile(f, files[i]));
  };

  async function run(files: File[]) {
    optimizer ??= createOptimizer(pool);
    abort?.abort();
    const ctl = (abort = new AbortController());
    pending = true;
    input.setAttribute('data-optimizing', '');
    try {
      await replaceFiles(files, ctl);
    } catch (e) {
      // The input keeps the original files, and a held submit still goes through.
      if (!ctl.signal.aborted) settle();
      setTimeout(() => {
        throw e;
      });
    }
  }

  async function replaceFiles(files: File[], ctl: AbortController) {
    let done = 0;
    const images = files.filter(isAcceptedImage);
    safely(() => onProgress?.(0, images.length));
    const results: (OptimizeResult | OptimizeError)[] = [];
    const out = await Promise.all(
      files.map(async (f) => {
        if (!images.includes(f)) return f;
        try {
          const { main, files: outputs } = await exportImage(optimizer!, f, optimizeOptions, { signal: ctl.signal });
          results.push(main);
          ++done;
          safely(() => onProgress?.(done, images.length, main));
          return outputs;
        } catch (e) {
          const err = toOptimizeError(e);
          results.push(err);
          if (err.code !== 'cancelled') safely(() => onError?.(f, err));
          ++done;
          safely(() => onProgress?.(done, images.length));
          return f;
        }
      }),
    );
    if (ctl.signal.aborted) return;
    if (!stillSelected(files)) return settle();
    const dt = new DataTransfer();
    for (const f of out.flat()) dt.items.add(f);
    input.files = dt.files;
    settle();
    for (const type of ['input', 'change']) {
      const ev = new Event(type, { bubbles: true });
      ours.add(ev);
      input.dispatchEvent(ev);
    }
    safely(() => onDone?.(results));
  }

  const hasImages = () => Array.from(input.files ?? []).some(isAcceptedImage);
  // Capture-phase listeners on the target run before the page's own listeners.
  // Hide the native `input` event too, so the page never sees the unoptimised files.
  const onInput = (e: Event) => {
    if (!ours.has(e) && hasImages()) e.stopImmediatePropagation();
  };
  const onChange = (e: Event) => {
    if (ours.has(e)) return;
    // A new selection, even one with no images, makes the running batch stale: it must not overwrite this one.
    if (!hasImages()) return cancelRun();
    e.stopImmediatePropagation();
    current = run(Array.from(input.files ?? []));
  };
  const onSubmit = (e: SubmitEvent) => {
    if (!pending) return;
    // Hold the submit entirely (the page's handlers must not see the unoptimised files), then replay it.
    e.preventDefault();
    e.stopImmediatePropagation();
    // A double click holds one submit, not two.
    if (submitHeld) return;
    submitHeld = true;
    const form = e.target as HTMLFormElement;
    const submitter = e.submitter;
    current.then(() => {
      submitHeld = false;
      form.requestSubmit(submitter as HTMLElement | null);
    });
  };

  input.addEventListener('change', onChange, { capture: true });
  input.addEventListener('input', onInput, { capture: true });
  const form = input.form;
  form?.addEventListener('submit', onSubmit, { capture: true });

  return {
    ready: () => current,
    dispose() {
      cancelRun();
      input.removeEventListener('change', onChange, { capture: true });
      input.removeEventListener('input', onInput, { capture: true });
      form?.removeEventListener('submit', onSubmit, { capture: true });
      optimizer?.dispose();
    },
  };
}

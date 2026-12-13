import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { createOptimizer, OptimizeError, probe, type Optimizer, type Probe } from './core';
import type { InputFormat } from './lib/detectFormat';
import { isAcceptedImage, type Picked } from './lib/folderInput';
import { baseName, reserveName } from './lib/naming';
import { applyPreset, DEFAULT_PRESET_ID, getPreset, mergeSettings, type OutputFormat, type Settings } from './lib/presets';
import { useNotice } from './useNotice';

export const MAX_FILES = 500;

export interface Result {
  blob: File;
  url: string;
  /** Output path relative to the picked root (folders kept). */
  path: string;
  format: OutputFormat;
  width: number;
  height: number;
  inWidth: number;
  inHeight: number;
  quality?: number;
  ssim?: number;
  fallback: boolean;
  notes: string[];
  ms: number;
  /** Srcset mode: every exported file (all widths, then the JPEG fallback), `blob` among them. */
  variants?: File[];
  /**
   * Srcset mode: `<img srcset>` / `<picture>` HTML. Paths are relative to the picked root, or bare file names with
   * `flat` (for embedders, which receive the files without their folders).
   */
  html?: (sizes?: string, flat?: boolean) => string;
}

/** Every file a result exports (all variants in srcset mode), with paths relative to the picked root. */
export function resultFiles(r: Result): { path: string; blob: Blob }[] {
  const dir = r.path.slice(0, r.path.lastIndexOf('/') + 1);
  return r.variants ? r.variants.map((f) => ({ path: dir + f.name, blob: f })) : [{ path: r.path, blob: r.blob }];
}

export type Status = 'detecting' | 'queued' | 'processing' | 'done' | 'error' | 'rejected';

export interface Item {
  id: string;
  file: File;
  relativePath: string;
  /** Output name base, unique per folder among the items (`reserveName`), so exports never need renaming. */
  outName: string;
  status: Status;
  probe?: Probe;
  inputFormat?: InputFormat;
  /** With status `error`: stopped by the user, so not a failure. */
  cancelled?: boolean;
  /** Per-file fixed quality set from the compare view. */
  override?: number;
  error?: string;
  result?: Result;
}

type Action =
  | { type: 'add'; items: Item[] }
  | { type: 'patch'; id: string; patch: Partial<Item> }
  | { type: 'patchAll'; patch: (it: Item) => Partial<Item> | null }
  | { type: 'remove'; id: string }
  | { type: 'clear' };

function revoke(it: Item | undefined, next?: Result) {
  if (it?.result && it.result !== next) URL.revokeObjectURL(it.result.url);
}

function reducer(state: Item[], a: Action): Item[] {
  switch (a.type) {
    case 'add':
      return [...state, ...a.items];
    case 'patch':
      return state.map((it) => {
        if (it.id !== a.id) return it;
        if ('result' in a.patch) revoke(it, a.patch.result);
        return { ...it, ...a.patch };
      });
    case 'patchAll':
      return state.map((it) => {
        const p = a.patch(it);
        return p ? { ...it, ...p } : it;
      });
    case 'remove':
      revoke(state.find((x) => x.id === a.id));
      return state.filter((x) => x.id !== a.id);
    case 'clear':
      for (const it of state) revoke(it);
      return [];
  }
}

type Runnable = Pick<Item, 'id' | 'file' | 'relativePath' | 'outName' | 'probe' | 'override'>;

let seq = 0;

/** Settings no preset sets (responsive export); editing them keeps the current preset selected. */
const NOT_IN_PRESETS = new Set(['srcset', 'srcsetFallback']);

/** The `reserveName` key an item holds. */
const nameKey = (it: Pick<Item, 'relativePath' | 'outName'>) =>
  (it.relativePath.slice(0, it.relativePath.lastIndexOf('/') + 1) + baseName(it.outName)).toLowerCase();

/**
 * @param fixed Settings an embedder pins (web component attributes, iframe URL parameters). They're applied on top of
 *   the initial preset and every preset the user picks later.
 */
export function useOptimizer(initialPresetId = DEFAULT_PRESET_ID, fixed?: Partial<Settings>) {
  const [items, dispatch] = useReducer(reducer, []);
  const [presetId, setPresetId] = useState(initialPresetId);
  const [pinned] = useState<Partial<Settings>>(() => fixed ?? {});
  const [settings, setSettingsState] = useState<Settings>(() => mergeSettings(getPreset(initialPresetId).settings, pinned));
  const [notice, setNotice] = useNotice();

  const optimizer = useRef<Optimizer | null>(null);
  /**
   * Output names in use (`reserveName` keys). Kept in a ref that's updated synchronously: itemsRef only catches up
   * after a render, so two quick adds would otherwise hand out the same name.
   */
  const reserved = useRef(new Set<string>());
  const settingsRef = useRef(settings);
  const itemsRef = useRef(items);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);
  /** AbortController of each item's latest run; superseded runs are aborted and their results dropped. */
  const runs = useRef(new Map<string, AbortController>());
  /** Items still being probed. Cancelling or removing one drops it from here, so it doesn't start after its probe. */
  const detecting = useRef(new Set<string>());

  const process = useCallback(async (it: Runnable) => {
    if (!it.probe) return;
    runs.current.get(it.id)?.abort();
    const ctl = new AbortController();
    runs.current.set(it.id, ctl);
    const base = settingsRef.current;
    const s: Settings = it.override === undefined ? base : { ...base, mode: 'fixed', quality: it.override };
    dispatch({ type: 'patch', id: it.id, patch: { status: 'processing', error: undefined, cancelled: undefined } });
    try {
      optimizer.current ??= createOptimizer();
      const call = { signal: ctl.signal, probe: it.probe, name: it.outName };
      const set = s.srcset ? await optimizer.current.srcset(it.file, s, call) : null;
      const r = set ? set.variants[set.variants.length - 1] : await optimizer.current.optimize(it.file, s, call);
      if (runs.current.get(it.id) !== ctl) return;
      const dir = it.relativePath.slice(0, it.relativePath.lastIndexOf('/') + 1);
      const base = dir.split('/').map(encodeURIComponent).join('/');
      const result: Result = {
        blob: r.file,
        url: URL.createObjectURL(r.file),
        path: dir + r.file.name,
        format: r.format,
        width: r.width,
        height: r.height,
        inWidth: r.inWidth,
        inHeight: r.inHeight,
        quality: r.quality,
        ssim: r.ssim,
        fallback: r.fallback,
        notes: r.notes,
        ms: r.ms,
        ...(set && {
          variants: [...set.variants, ...(set.fallback ?? [])].map((v) => v.file),
          html: (sizes?: string, flat?: boolean) => set.html({ sizes, base: flat ? '' : base }),
        }),
      };
      dispatch({ type: 'patch', id: it.id, patch: { status: 'done', result } });
    } catch (e) {
      if (runs.current.get(it.id) !== ctl) return;
      const err = e instanceof OptimizeError ? e : new OptimizeError('failed', String(e));
      dispatch({ type: 'patch', id: it.id, patch: { status: 'error', error: err.message } });
    }
  }, []);

  const addFiles = useCallback(
    /** @param unreadable Files that couldn't be read, so aren't in `picked`. */
    async (picked: Picked[], unreadable = 0) => {
      const notices: string[] = [];
      // One reserved name per item, and up to date at once, unlike itemsRef: two quick adds can't pass the limit.
      const room = Math.max(0, MAX_FILES - reserved.current.size);
      if (picked.length > room) {
        notices.push(`Only ${MAX_FILES} files per batch; ${picked.length - room} ignored.`);
        picked = picked.slice(0, room);
      }
      let skipped = 0;
      const fresh: Item[] = [];
      for (const p of picked) {
        // Quietly skip non-images found while walking folders (.DS_Store, .txt…).
        if (p.relativePath.includes('/') && !isAcceptedImage(p.file) && !p.file.type.startsWith('image/')) {
          skipped++;
          continue;
        }
        const outName = reserveName(p.relativePath, reserved.current);
        fresh.push({ id: `f${++seq}`, file: p.file, relativePath: p.relativePath, outName, status: 'detecting' });
      }
      if (skipped) notices.push(`${skipped} non-image file${skipped > 1 ? 's' : ''} skipped.`);
      if (unreadable) notices.push(`Couldn't open ${unreadable} file${unreadable > 1 ? 's' : ''}.`);
      if (notices.length) setNotice(notices.join(' '));
      for (const it of fresh) detecting.current.add(it.id);
      dispatch({ type: 'add', items: fresh });
      await Promise.all(
        fresh.map(async (it) => {
          try {
            const info = await probe(it.file);
            // Cancelled meanwhile: keep the probe, so Retry works, but don't start.
            if (!detecting.current.delete(it.id)) {
              dispatch({ type: 'patch', id: it.id, patch: { probe: info, inputFormat: info.format } });
              return;
            }
            dispatch({ type: 'patch', id: it.id, patch: { status: 'queued', probe: info, inputFormat: info.format } });
            await process({ ...it, probe: info });
          } catch (e) {
            detecting.current.delete(it.id);
            dispatch({ type: 'patch', id: it.id, patch: { status: 'rejected', error: e instanceof Error ? e.message : String(e) } });
          }
        }),
      );
    },
    [process, setNotice],
  );

  // Re-run every processable file when global settings change (debounced). Per-file overrides are cleared.
  const firstRun = useRef(true);
  /** The timer of a settings change that hasn't reached the files yet. */
  const rerun = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    settingsRef.current = settings;
    if (firstRun.current) {
      firstRun.current = false;
      return;
    }
    rerun.current = setTimeout(() => {
      rerun.current = undefined;
      dispatch({ type: 'patchAll', patch: (it) => (it.override !== undefined ? { override: undefined } : null) });
      for (const it of itemsRef.current) if (it.probe && it.status !== 'rejected') process({ ...it, override: undefined });
    }, 350);
    return () => clearTimeout(rerun.current);
  }, [settings, process]);

  // Unmounting (a web component removed from the page or remounted) must also release the outputs held by blob URLs.
  useEffect(
    () => () => {
      optimizer.current?.dispose();
      detecting.current.clear();
      for (const it of itemsRef.current) revoke(it);
    },
    [],
  );

  /** Built-in presets by id. `values` replaces the preset's own: saved presets, which `getPreset` doesn't know, and a kept quality choice. */
  const selectPreset = useCallback((id: string, values?: Settings) => {
    setPresetId(id);
    setSettingsState((s) => applyPreset(values ?? getPreset(id).settings, s, pinned));
  }, [pinned]);

  /**
   * Editing a field turns the selection into Custom, keeping the edited values. The smart quality level is a choice on
   * top of a built-in preset, so it keeps the selection; a saved preset includes its own level, so there it's an edit.
   */
  const updateSettings = useCallback((patch: Partial<Settings>) => {
    const edited = Object.keys(patch).filter((k) => !NOT_IN_PRESETS.has(k));
    if (edited.length) setPresetId((id) => (edited.every((k) => k === 'ssimTarget') && !id.startsWith('saved:') ? id : 'custom'));
    setSettingsState((s) => mergeSettings(s, patch));
  }, []);

  const setOverride = useCallback(
    (id: string, quality: number | undefined) => {
      const it = itemsRef.current.find((x) => x.id === id);
      if (!it) return;
      dispatch({ type: 'patch', id, patch: { override: quality } });
      process({ ...it, override: quality });
    },
    [process],
  );

  const retry = useCallback(
    (id: string) => {
      const it = itemsRef.current.find((x) => x.id === id);
      if (it?.probe) process(it);
    },
    [process],
  );

  const cancelAll = useCallback(() => {
    for (const id of detecting.current) dispatch({ type: 'patch', id, patch: { status: 'error', error: 'Cancelled.', cancelled: true } });
    detecting.current.clear();
    // A settings change still waiting would start everything again. Cancel it as if it had just started: every result
    // it was about to replace goes, because it doesn't match the settings any more. Files that failed keep their reason.
    const unapplied = rerun.current !== undefined;
    clearTimeout(rerun.current);
    rerun.current = undefined;
    for (const it of itemsRef.current) {
      const stale = unapplied && it.status === 'done';
      if (it.status === 'queued' || it.status === 'processing' || stale) {
        runs.current.get(it.id)?.abort();
        runs.current.delete(it.id);
        dispatch({ type: 'patch', id: it.id, patch: { status: 'error', error: 'Cancelled.', cancelled: true, ...(stale && { override: undefined }) } });
      }
    }
  }, []);

  const remove = useCallback((id: string) => {
    const it = itemsRef.current.find((x) => x.id === id);
    if (it) reserved.current.delete(nameKey(it));
    detecting.current.delete(id);
    runs.current.get(id)?.abort();
    runs.current.delete(id);
    dispatch({ type: 'remove', id });
  }, []);

  const clear = useCallback(() => {
    for (const c of runs.current.values()) c.abort();
    runs.current.clear();
    reserved.current.clear();
    detecting.current.clear();
    dispatch({ type: 'clear' });
    setNotice(null);
  }, [setNotice]);

  /** Resized, unencoded original for the compare view. Caller closes the bitmap. */
  const reference = useCallback((it: Item) => {
    optimizer.current ??= createOptimizer();
    return optimizer.current.reference(it.file, settingsRef.current, { probe: it.probe });
  }, []);

  return {
    items, presetId, setPresetId, settings, notice, setNotice,
    addFiles, selectPreset, updateSettings, setOverride, retry, cancelAll, remove, clear, reference,
  };
}

export type OptimizerStore = ReturnType<typeof useOptimizer>;

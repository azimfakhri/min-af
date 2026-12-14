import { useCallback, useEffect, useRef, useState } from 'react';
import { MAX_SAVED_PRESETS, makePreset, mergePresets, parsePresetFile, parseStoredPresets, serializePresets, withoutNames, type StoredPresets } from './lib/savedPresets';
import type { Preset, Settings } from './lib/presets';
import type { OptimizerStore } from './store';

const KEY = 'af-image-optimizer:presets';

const EMPTY: StoredPresets = { presets: [], unreadable: [], newer: false };

function read(): StoredPresets {
  try {
    return parseStoredPresets(localStorage.getItem(KEY) ?? '');
  } catch {
    return EMPTY;
  }
}

function readForChange(): StoredPresets {
  const stored = read();
  if (stored.newer) throw new Error('Your saved presets were last changed by a newer version of this app. Reload the page to use them.');
  return stored;
}

function write(presets: Preset[], unreadable: unknown[]): void {
  try {
    if (presets.length || unreadable.length) localStorage.setItem(KEY, serializePresets(presets, unreadable));
    else localStorage.removeItem(KEY);
  } catch {
    throw new Error("Couldn't update your saved presets: this browser is blocking or out of site storage.");
  }
}

/**
 * Presets saved in this browser. Site only: pass `enabled = false` in embeds, where `localStorage` belongs to the host
 * page (web component) or may be partitioned (iframe), and nothing is read or written.
 */
export function useSavedPresets(enabled: boolean) {
  const [presets, setPresets] = useState<Preset[]>(() => (enabled ? read().presets : []));

  useEffect(() => {
    if (!enabled) return;
    const onStorage = (e: StorageEvent) => {
      if (e.key === KEY || e.key === null) setPresets(read().presets);
    };
    addEventListener('storage', onStorage);
    return () => removeEventListener('storage', onStorage);
  }, [enabled]);

  // Each change starts from storage, so it can't undo a change made in another tab.
  const add = useCallback((added: Preset[]) => {
    const stored = readForChange();
    const merged = mergePresets(stored.presets, added);
    if (merged.presets.length > MAX_SAVED_PRESETS) throw new Error(`You can keep up to ${MAX_SAVED_PRESETS} presets. Delete some first.`);
    write(merged.presets, withoutNames(stored.unreadable, added));
    setPresets(merged.presets);
    return merged.replaced;
  }, []);

  const save = useCallback(
    (name: string, settings: Settings) => {
      const preset = makePreset(name, settings);
      add([preset]);
      return preset;
    },
    [add],
  );

  const importText = useCallback(
    (text: string) => {
      const added = parsePresetFile(text);
      return { added: added.length, replaced: add(added) };
    },
    [add],
  );

  const remove = useCallback((id: string) => {
    const stored = readForChange();
    const left = stored.presets.filter((p) => p.id !== id);
    write(left, stored.unreadable);
    setPresets(left);
  }, []);

  return { presets, save, importText, remove };
}

export type SavedPresets = ReturnType<typeof useSavedPresets>;

/** An import or another tab can change or delete the selected preset: its chip must keep matching what's in use. */
export function useSelectedPresetSync(presets: Preset[], { presetId, setPresetId, selectPreset }: Pick<OptimizerStore, 'presetId' | 'setPresetId' | 'selectPreset'>) {
  const selected = useRef({ id: presetId, json: '' });
  useEffect(() => {
    const active = presetId.startsWith('saved:') ? presets.find((p) => p.id === presetId) : undefined;
    const json = active ? JSON.stringify(active.settings) : '';
    const changed = selected.current.id === presetId && selected.current.json !== json;
    selected.current = { id: presetId, json };
    if (presetId.startsWith('saved:') && !active) setPresetId('custom');
    else if (active && changed) selectPreset(active.id, active.settings);
  }, [presetId, presets, setPresetId, selectPreset]);
}

import { useRef, useState, type FormEvent } from 'react';
import type { Preset, Settings } from '../lib/presets';
import { MAX_NAME_LENGTH, checkNewName, serializePresets } from '../lib/savedPresets';
import { download } from '../lib/zip';
import { useNotice } from '../useNotice';
import type { SavedPresets } from '../useSavedPresets';

const MAX_IMPORT_BYTES = 1024 * 1024;

interface Props {
  saved: SavedPresets;
  settings: Settings;
  /** The selected saved preset, if any. */
  active?: Preset;
  onSaved: (preset: Preset) => void;
  onDeleted: () => void;
  /** URL that opens the site with the current settings. */
  link: () => string;
}

const count = (n: number) => `${n} preset${n === 1 ? '' : 's'}`;

/** Save, delete, export and import, and a link to the settings. Rendered on the site only, never in an embed. */
export function SavedPresetControls({ saved, settings, active, onSaved, onDeleted, link }: Props) {
  // Shown here, not with the file notices below the drop zone, which can be off-screen.
  const [message, notify] = useNotice();
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  /** For controls about to go away. Not to a button or the name field, which a second Enter would press or submit. */
  const keepFocus = () => controls.current?.focus();

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const checked = checkNewName(name);
    if ('error' in checked) return notify(checked.error);
    const taken = saved.presets.some((p) => p.label.toLowerCase() === checked.name.toLowerCase());
    if (taken && !window.confirm(`Replace the preset "${checked.name}"?`)) return;
    try {
      onSaved(saved.save(checked.name, settings));
      keepFocus();
      setNaming(false);
      setName('');
      notify(`Saved "${checked.name}" in this browser.`);
    } catch (err) {
      notify((err as Error).message);
    }
  };

  const deleteActive = () => {
    if (!active || !window.confirm(`Delete the preset "${active.label}"?`)) return;
    try {
      saved.remove(active.id);
      keepFocus();
      onDeleted();
      notify(`Deleted "${active.label}".`);
    } catch (err) {
      notify((err as Error).message);
    }
  };

  const importFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      if (file.size > MAX_IMPORT_BYTES) throw new Error('This file is too large to be a presets file.');
      const { added, replaced } = saved.importText(await file.text());
      notify(`Imported ${count(added)}${replaced ? `, replacing ${replaced} with the same name` : ''}.`);
    } catch (err) {
      notify(`Nothing imported. ${(err as Error).message}`);
    }
  };

  const copyLink = async () => {
    const url = link();
    try {
      await navigator.clipboard.writeText(url);
      notify('Link copied. It opens MinAF with these settings, without any images.');
    } catch {
      notify(`Couldn't copy the link. Here it is: ${url}`);
    }
  };

  return (
    <div ref={controls} tabIndex={-1} role="group" aria-label="Saved presets" className="mt-2 flex flex-wrap items-center gap-2 rounded-lg text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
      {naming ? (
        <form className="flex flex-wrap items-center gap-2" onSubmit={submit}>
          <input
            aria-label="Preset name"
            autoFocus
            className="input w-48"
            maxLength={MAX_NAME_LENGTH}
            placeholder="Preset name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button type="submit" className="btn">
            Save
          </button>
          <button type="button" className="btn-ghost" onClick={() => {
              keepFocus();
              setNaming(false);
            }}>
            Cancel
          </button>
        </form>
      ) : (
        <button type="button" className="btn" onClick={() => setNaming(true)}>
          Save as preset
        </button>
      )}
      {active && (
        <button type="button" className="btn-ghost" onClick={deleteActive}>
          Delete preset
        </button>
      )}
      <button
        type="button"
        className="btn-ghost"
        disabled={saved.presets.length === 0}
        onClick={() => download(new Blob([serializePresets(saved.presets)], { type: 'application/json' }), 'image-optimizer-presets.json')}
      >
        Export presets
      </button>
      <button type="button" className="btn-ghost" onClick={() => fileInput.current?.click()}>
        Import presets
      </button>
      <button type="button" className="btn-ghost" onClick={copyLink}>
        Copy link to settings
      </button>
      <input
        ref={fileInput}
        aria-label="Presets file"
        type="file"
        accept=".json,application/json"
        hidden
        onChange={(e) => {
          void importFile(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      {/* Always rendered: a live region that appears together with its text is often not read out. */}
      <div role="status" className={message ? 'w-full' : 'sr-only'}>
        {message && (
          <p key={message.id} className="flex items-center justify-between gap-2 rounded-lg bg-sunken px-3 py-2 wrap-anywhere">
            {message.text}
            <button
              type="button"
              className="btn-ghost"
              onClick={() => {
                keepFocus();
                notify(null);
              }}
              aria-label="Dismiss message"
            >
              ✕
            </button>
          </p>
        )}
      </div>
    </div>
  );
}

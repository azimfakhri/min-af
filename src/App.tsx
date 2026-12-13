import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Announcer } from './components/Announcer';
import { ChipRadios } from './components/ChipRadios';
import { CompareModal } from './components/CompareModal';
import { DropZone } from './components/DropZone';
import { FileRow } from './components/FileRow';
import { PresetBar } from './components/PresetBar';
import { ReportMenu } from './components/ReportMenu';
import { SavedPresetControls } from './components/SavedPresetControls';
import { SettingsPanel } from './components/SettingsPanel';
import { SimpleSettings } from './components/SimpleSettings';
import { InstallApp } from './components/InstallApp';
import { OfflineStatus } from './components/OfflineStatus';
import { ThemeToggle } from './components/ThemeToggle';
import type { takeOpenedFiles } from './fileLaunch';
import { canSaveToFolder, saveToFolder } from './lib/folderOutput';
import { formatBytes, formatChange } from './lib/format';
import { formatAspect } from './lib/geometry';
import { getPreset, type Settings } from './lib/presets';
import { canShareFiles, shareFiles } from './lib/share';
import { withQualityChoice, type SettingsView } from './lib/simpleView';
import { buildZip, download } from './lib/zip';
import { resultFiles, useOptimizer, type Item } from './store';
import { useFocusFallback } from './useFocusFallback';
import { useNotice } from './useNotice';
import { useSavedPresets } from './useSavedPresets';
import { useSettingsView } from './useSettingsView';

export interface AppProps {
  initialPreset?: string;
  /** Settings pinned by the embedder; kept when the user switches presets. */
  settings?: Partial<Settings>;
  /** Hide chrome that doesn't belong in an embed (theme toggle). */
  embedded?: boolean;
  /** Initial `sizes` for the srcset HTML (`srcset-sizes` attribute / URL parameter). Default `100vw`. */
  initialSizes?: string;
  /**
   * Called with finished results when the user clicks "Use these images" (embed / web component), and the `sizes`
   * the user settled on for the srcset HTML.
   */
  onUse?: (items: Item[], sizes: string) => void;
  /** Who receives the files from `onUse`, for the privacy note. Default "this site". */
  useTarget?: string;
  /** Starting settings view in an embed. The site remembers the user's choice instead. */
  initialView?: SettingsView;
  /** Where files opened with the installed app come from. Site only. */
  takeOpenedFiles?: typeof takeOpenedFiles;
}

const VIEWS: { value: SettingsView; label: string }[] = [
  { value: 'simple', label: 'Simple' },
  { value: 'advanced', label: 'Advanced' },
];

/** A held Enter isn't a second press: the focus may have moved to another control since the first. */
function ignoreHeldEnter(e: KeyboardEvent) {
  if (e.key === 'Enter' && e.repeat && !(e.target instanceof HTMLTextAreaElement)) e.preventDefault();
}

/** Longer than most double-clicks. */
const CLEAR_GUARD_MS = 500;

const wideScreen = typeof matchMedia === 'undefined' || matchMedia('(min-width: 640px)').matches;

function confirmReplace(names: string[]): boolean {
  const shown = names.slice(0, 5).join(', ') + (names.length > 5 ? `, and ${names.length - 5} more` : '');
  return window.confirm(`${names.length} file${names.length === 1 ? '' : 's'} already in this folder will be replaced, including any originals with the same name: ${shown}. Replace?`);
}

function summarize(s: Settings): string {
  const size = s.maxWidth && s.maxHeight ? `${s.maxWidth}×${s.maxHeight}${s.fit === 'cover' ? ' crop' : ''}` : s.maxWidth ? `${s.maxWidth} px wide` : s.maxHeight ? `${s.maxHeight} px tall` : 'original size';
  const fmt = s.format === 'auto' ? `Auto (${s.opaqueFormat === 'jpeg' ? 'JPEG' : 'WebP'})` : s.format.toUpperCase();
  const q = s.mode === 'smart' ? 'smart quality' : s.mode === 'fixed' ? `quality ${s.quality}` : `under ${s.targetKB} KB`;
  const crop =
    s.fit !== 'cover' && (s.minAspect || s.maxAspect)
      ? ` · crop ${[s.minAspect && `taller than ${formatAspect(s.minAspect)}`, s.maxAspect && `wider than ${formatAspect(s.maxAspect)}`].filter(Boolean).join(', ')}`
      : '';
  return `${size}${crop} · ${fmt} · ${q}${s.srcset ? ` · srcset ${s.srcset.join('/')}${s.srcsetFallback ? ' + JPEG' : ''}` : ''}`;
}

/** "Never uploaded" isn't ours to promise once the files are handed to the embedding site. */
function privacyNote(handsOff: boolean, target = 'this site'): string {
  return handsOff ? `Processed on your device. When you click Use, the images go to ${target}.` : 'Processed on your device. Your images are never uploaded.';
}

export default function App({ initialPreset, settings, initialSizes, embedded, onUse, useTarget, initialView, takeOpenedFiles }: AppProps) {
  const o = useOptimizer(initialPreset, settings);
  const [view, setView] = useSettingsView(embedded, initialView);
  const saved = useSavedPresets(!embedded);
  const savedPresets = useMemo(() => saved.presets.map((p) => ({ ...p, hint: summarize(p.settings) })), [saved.presets]);
  const { presetId, setPresetId, selectPreset } = o;
  // An import or another tab can change or delete the selected preset: its chip must keep matching what's in use.
  const selected = useRef({ id: presetId, json: '' });
  useEffect(() => {
    const active = presetId.startsWith('saved:') ? saved.presets.find((p) => p.id === presetId) : undefined;
    const json = active ? JSON.stringify(active.settings) : '';
    const changed = selected.current.id === presetId && selected.current.json !== json;
    selected.current = { id: presetId, json };
    if (presetId.startsWith('saved:') && !active) setPresetId('custom');
    else if (active && changed) selectPreset(active.id, active.settings);
  }, [presetId, saved.presets, setPresetId, selectPreset]);
  const { addFiles, remove, setNotice, clear } = o;
  useEffect(() => takeOpenedFiles?.(addFiles), [takeOpenedFiles, addFiles]);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  /** For screen readers: the browser shows a download, but nothing on the page says it's ready. */
  const [outcome, setOutcome] = useNotice();
  const [comparing, setComparing] = useState<string | null>(null);
  /** `sizes` for the srcset HTML snippet; UI-only, so editing it doesn't re-encode. */
  const [sizes, setSizes] = useState(initialSizes ?? '100vw');

  const done = useMemo(() => o.items.filter((i) => i.status === 'done' && i.result), [o.items]);
  const working = o.items.some((i) => i.status === 'detecting' || i.status === 'queued' || i.status === 'processing');
  const totals = useMemo(
    () => ({ before: done.reduce((n, i) => n + i.file.size, 0), after: done.reduce((n, i) => n + i.result!.blob.size, 0) }),
    [done],
  );
  const failed = o.items.filter((i) => (i.status === 'error' && !i.cancelled) || i.status === 'rejected').length;
  const progress = o.items.length
    ? `${done.length} of ${o.items.length} done${failed ? `, ${failed} failed` : ''}${done.length ? `. ${formatBytes(totals.before)} reduced to ${formatBytes(totals.after)}` : ''}`
    : '';

  const viewSwitch = useRef<HTMLDivElement>(null);
  const dropZone = useRef<HTMLDivElement>(null);
  const header = useRef<HTMLDivElement>(null);
  const batchBar = useRef<HTMLDivElement>(null);
  const cancelOrClear = useFocusFallback(working, batchBar);
  /** When Clear last took Cancel's place. */
  const clearShown = useRef(0);
  useLayoutEffect(() => {
    if (!working) clearShown.current = performance.now();
  }, [working]);
  const fileList = useRef<HTMLUListElement>(null);
  /** Removing the focused control would send keyboard users back to the top of the page, so move the focus first. */
  const removeRow = useCallback(
    (id: string, row: HTMLElement) => {
      // The row, not its Remove button: a second or held Enter would remove that file too.
      const neighbour = (row.nextElementSibling ?? row.previousElementSibling) as HTMLElement | null;
      (neighbour ?? dropZone.current)?.focus({ preventScroll: !neighbour });
      remove(id);
    },
    [remove],
  );
  const outputs = () => done.flatMap((i) => resultFiles(i.result!));
  /** Every output for the share sheet, which is worth a button of its own from two images on. */
  const shareable = useMemo(() => {
    const files = embedded || done.length < 2 ? [] : done.flatMap((i) => resultFiles(i.result!).map((f) => f.blob as File));
    return canShareFiles(files) ? files : [];
  }, [embedded, done]);
  const showReport = !embedded && view === 'advanced' && !working && (done.length > 0 || failed > 0);
  const extras = useFocusFallback(`${showReport} ${shareable.length > 0}`, batchBar);
  const comparedItem = comparing ? o.items.find((i) => i.id === comparing) : undefined;

  /** Both views choose presets the same way, so quality doesn't reset in one of them. */
  const choosePreset = (id: string) => o.selectPreset(id, savedPresets.find((p) => p.id === id)?.settings ?? withQualityChoice(getPreset(id).settings, o.settings));

  // While one runs, or nothing is done, these buttons are aria-disabled, not disabled, which would drop the focus.
  const zipAll = async () => {
    if (busyAction || !done.length) return;
    setOutcome(null);
    setBusyAction('Zipping…');
    try {
      download(await buildZip(outputs()), 'optimized-images.zip');
      setOutcome('ZIP ready.');
    } catch (e) {
      o.setNotice(`Couldn't create the ZIP: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusyAction(null);
    }
  };

  const saveAll = async () => {
    if (busyAction || !done.length) return;
    setOutcome(null);
    setBusyAction('Saving…');
    try {
      const files = outputs();
      const n = await saveToFolder(files, (k) => setBusyAction(`Saving ${k}/${files.length}…`), confirmReplace);
      if (n !== null) o.setNotice(`Saved ${n} file${n === 1 ? '' : 's'} to the chosen folder.`);
    } catch (e) {
      o.setNotice(`Couldn't save: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusyAction(null);
    }
  };

  const shareAll = async () => {
    if (busyAction) return;
    setOutcome(null);
    setBusyAction('Sharing…');
    try {
      await shareFiles(shareable);
    } catch (e) {
      o.setNotice(`Couldn't share ${shareable.length} files at once: ${e instanceof Error ? e.message : String(e)} Download the ZIP instead, or share them one by one.`);
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div onKeyDownCapture={ignoreHeldEnter} className="mx-auto max-w-5xl space-y-5 px-4 py-6 sm:py-8">
      <section aria-label="Settings" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div ref={viewSwitch}>
            <ChipRadios label="Settings view" options={VIEWS} value={view} onChange={setView} />
          </div>
          {!embedded && (
            <div ref={header} tabIndex={-1} role="group" aria-label="App" className="relative flex flex-wrap items-center gap-3 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
              <OfflineStatus />
              <InstallApp fallback={header} />
              <ThemeToggle />
            </div>
          )}
        </div>
        {view === 'simple' && (
          <SimpleSettings
            settings={o.settings}
            presetId={o.presetId}
            saved={savedPresets}
            pinned={settings}
            summary={summarize(o.settings)}
            onPreset={choosePreset}
            onQuality={(ssimTarget) => o.updateSettings({ ssimTarget })}
            onAdvanced={() => {
              // This link is part of the view being left.
              viewSwitch.current?.querySelector<HTMLElement>('[role=radio]:last-child')?.focus();
              setView('advanced');
            }}
          />
        )}
        {/* Hidden, not unmounted, so a half-typed name or an open section survives switching view. */}
        <div hidden={view === 'simple'} className="space-y-3">
          <PresetBar value={o.presetId} saved={savedPresets} onChange={choosePreset} />
          {!embedded && (
            <SavedPresetControls
              saved={saved}
              settings={o.settings}
              active={savedPresets.find((p) => p.id === o.presetId)}
              onSaved={(preset) => o.setPresetId(preset.id)}
              onDeleted={() => o.setPresetId('custom')}
            />
          )}
          <details className="group" open={wideScreen}>
            <summary className="cursor-pointer list-none text-sm text-muted select-none [&::-webkit-details-marker]:hidden">
              <span className="inline-block transition-transform group-open:rotate-90">▸</span> Settings:{' '}
              {summarize(o.settings)}
            </summary>
            <div className="mt-2">
              <SettingsPanel s={o.settings} onChange={o.updateSettings} sizes={sizes} onSizes={setSizes} />
            </div>
          </details>
        </div>
      </section>

      <DropZone onFiles={o.addFiles} compact={o.items.length > 0} note={privacyNote(!!onUse, useTarget)} zone={dropZone} />

      <Announcer progress={progress} working={working} action={busyAction} outcome={outcome} notice={o.notice} />

      {o.notice && (
        <p className="flex items-center justify-between gap-2 rounded-lg bg-sunken px-3 py-2 text-sm">
          {o.notice.text}
          <button
            type="button"
            className="btn-ghost"
            onClick={() => {
              dropZone.current?.focus({ preventScroll: true });
              setNotice(null);
            }}
            aria-label="Dismiss message"
          >
            ✕
          </button>
        </p>
      )}

      {o.items.length > 0 && (
        <>
          <ul ref={fileList} className="space-y-2" aria-label="Files">
            {o.items.map((it) => (
              <FileRow key={it.id} item={it} simple={view === 'simple'} sizes={sizes} onRemove={removeRow} onCompare={setComparing} onRetry={o.retry} onNotice={o.setNotice} onSay={embedded ? undefined : setOutcome} />
            ))}
          </ul>
          <div ref={batchBar} tabIndex={-1} role="group" aria-label="All files" className="sticky bottom-3 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface/95 p-3 shadow-lg backdrop-blur focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">
            <p className="text-sm">
              {done.length}/{o.items.length} done
              {failed > 0 && <span className="text-danger"> · {failed} failed</span>}
              {done.length > 0 && (
                <>
                  {' · '}
                  {formatBytes(totals.before)} → <strong>{formatBytes(totals.after)}</strong> ({formatChange(totals.before, totals.after)})
                </>
              )}
              {working && ' · working…'}
              {busyAction && ` · ${busyAction}`}
            </p>
            <div className="flex flex-wrap gap-2">
              {working ? (
                // The keys keep Cancel from turning into Clear while it has the focus: a second Enter would remove every file.
                <button key="cancel" type="button" className="btn" {...cancelOrClear} onClick={o.cancelAll}>
                  Cancel
                </button>
              ) : (
                <button
                  key="clear"
                  type="button"
                  className="btn"
                  {...cancelOrClear}
                  onClick={(e) => {
                    // The second half of a double-click on Cancel, or a click on Cancel just as the batch ended. Not for
                    // the keyboard (detail 0), where the focus has to be moved to Clear first.
                    if (e.detail > 1 || (e.detail === 1 && performance.now() - clearShown.current < CLEAR_GUARD_MS)) return;
                    dropZone.current?.focus();
                    clear();
                  }}
                >
                  Clear
                </button>
              )}
              {(showReport || shareable.length > 0) && (
                <div className="flex flex-wrap gap-2" {...extras}>
                  {showReport && <ReportMenu items={o.items} onSay={setOutcome} />}
                  {shareable.length > 0 && (
                    <button type="button" className="btn" aria-disabled={!!busyAction} onClick={shareAll}>
                      Share all
                    </button>
                  )}
                </div>
              )}
              {onUse ? (
                <button type="button" className="btn-primary" title={`Sends the images to ${useTarget ?? 'this site'}`} aria-disabled={!done.length || working} onClick={() => done.length && !working && onUse(done, sizes)}>
                  Use {done.length} image{done.length === 1 ? '' : 's'}
                </button>
              ) : (
                <>
                  {canSaveToFolder() && (
                    <button type="button" className="btn" aria-disabled={!done.length || !!busyAction} onClick={saveAll}>
                      Save to folder…
                    </button>
                  )}
                  <button type="button" className="btn-primary" aria-disabled={!done.length || !!busyAction} onClick={zipAll}>
                    Download all (ZIP)
                  </button>
                </>
              )}
            </div>
          </div>
        </>
      )}

      {comparedItem?.result && (
        <CompareModal
          key={comparedItem.id}
          item={comparedItem}
          defaultQuality={o.settings.quality}
          loadReference={o.reference}
          actions={!embedded}
          onQuality={(q) => o.setOverride(comparedItem.id, q)}
          onClose={() => {
            // Changing the quality replaces the Compare button that opened the dialog, so the browser can't return to it.
            const row = fileList.current?.children[o.items.indexOf(comparedItem)] as HTMLElement | undefined;
            (row?.querySelector<HTMLElement>('[data-compare]') ?? row)?.focus();
            setComparing(null);
          }}
        />
      )}
    </div>
  );
}

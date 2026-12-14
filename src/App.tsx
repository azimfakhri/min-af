import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Announcer } from './components/Announcer';
import { BatchBar } from './components/BatchBar';
import { ChipRadios } from './components/ChipRadios';
import { CompareModal } from './components/CompareModal';
import { DropZone } from './components/DropZone';
import { FileRow } from './components/FileRow';
import { PresetBar } from './components/PresetBar';
import { SavedPresetControls } from './components/SavedPresetControls';
import { SettingsPanel } from './components/SettingsPanel';
import { SimpleSettings } from './components/SimpleSettings';
import { InstallApp } from './components/InstallApp';
import { OfflineStatus } from './components/OfflineStatus';
import { ThemeToggle } from './components/ThemeToggle';
import type { takeOpenedFiles } from './fileLaunch';
import { formatBytes } from './lib/format';
import { formatAspect } from './lib/geometry';
import { getPreset, type Settings } from './lib/presets';
import { settingsQuery, type LinkedSettings } from './lib/settingsLink';
import { withQualityChoice, type SettingsView } from './lib/simpleView';
import { useOptimizer, type Item } from './store';
import { useBatchExport } from './useBatchExport';
import { useNotice } from './useNotice';
import { useSavedPresets, useSelectedPresetSync } from './useSavedPresets';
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
  /** Settings from the link this tab was opened with. Site only. */
  link?: LinkedSettings | null;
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

const wideScreen = typeof matchMedia === 'undefined' || matchMedia('(min-width: 640px)').matches;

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

export default function App({ initialPreset, settings, initialSizes, embedded, onUse, useTarget, initialView, link, takeOpenedFiles }: AppProps) {
  const o = useOptimizer(link?.presetId ?? initialPreset, settings, link?.settings);
  const [view, setView] = useSettingsView(embedded, initialView);
  const saved = useSavedPresets(!embedded);
  const savedPresets = useMemo(() => saved.presets.map((p) => ({ ...p, hint: summarize(p.settings) })), [saved.presets]);
  useSelectedPresetSync(saved.presets, o);
  const { addFiles, remove, setNotice, clear } = o;
  useEffect(() => takeOpenedFiles?.(addFiles), [takeOpenedFiles, addFiles]);
  /** Parameters of the link that were ignored, until dismissed. With the settings, as the notices below can be off-screen. */
  const [ignored, setIgnored] = useState(link?.ignored ?? []);
  /** For screen readers: the browser shows a download, but nothing on the page says it's ready. */
  const [outcome, setOutcome] = useNotice();
  const [comparing, setComparing] = useState<string | null>(null);
  /** `sizes` for the srcset HTML snippet; UI-only, so editing it doesn't re-encode. */
  const [sizes, setSizes] = useState(link?.sizes ?? initialSizes ?? '100vw');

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
  const batch = useBatchExport(done, { canShare: !embedded, onNotice: setNotice, onOutcome: setOutcome });
  const comparedItem = comparing ? o.items.find((i) => i.id === comparing) : undefined;
  /** Files the compare view can move to: also ones it has given another quality, while that's encoding or if it failed. */
  const comparable = comparedItem ? o.items.filter((i) => i === comparedItem || (i.result && (i.status === 'done' || i.status === 'processing' || i.override !== undefined))) : [];

  /** Both views choose presets the same way, so quality doesn't reset in one of them. */
  const choosePreset = (id: string) => o.selectPreset(id, savedPresets.find((p) => p.id === id)?.settings ?? withQualityChoice(getPreset(id).settings, o.settings));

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
        {ignored.length > 0 && (
          <p className="flex items-center justify-between gap-2 rounded-lg bg-sunken px-3 py-2 text-sm">
            Some settings in this link can't be used: {ignored.join(', ')}.
            <button
              type="button"
              className="btn-ghost"
              onClick={() => {
                header.current?.focus();
                setIgnored([]);
              }}
              aria-label="Dismiss message"
            >
              ✕
            </button>
          </p>
        )}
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
              link={() => location.origin + location.pathname + settingsQuery(o.presetId, o.settings, sizes)}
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

      <Announcer progress={progress} working={working} action={batch.busy} outcome={outcome} notice={o.notice} />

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
          <BatchBar
            items={o.items}
            done={done.length}
            failed={failed}
            working={working}
            totals={totals}
            batch={batch}
            report={!embedded && view === 'advanced'}
            onUse={onUse && (() => onUse(done, sizes))}
            useTarget={useTarget}
            onCancel={o.cancelAll}
            onClear={() => {
              dropZone.current?.focus();
              clear();
            }}
            onSay={setOutcome}
          />
        </>
      )}

      {comparedItem?.result && (
        <CompareModal
          item={comparedItem}
          files={comparable}
          onChoose={setComparing}
          defaultQuality={o.settings.quality}
          loadReference={o.reference}
          actions={!embedded}
          onQuality={o.setOverride}
          onClose={(encoding) => {
            // Changing the quality replaces the Compare button that opened the dialog, so the browser can't return to it. While
            // it's encoding, there's none.
            const row = fileList.current?.children[o.items.indexOf(comparedItem)] as HTMLElement | undefined;
            ((!encoding && row?.querySelector<HTMLElement>('[data-compare]')) || row)?.focus();
            setComparing(null);
          }}
        />
      )}
    </div>
  );
}

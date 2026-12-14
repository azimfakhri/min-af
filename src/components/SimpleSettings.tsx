import type { Preset, Settings } from '../lib/presets';
import { SIMPLE_PRESETS, SIMPLE_QUALITY, hasCustomSettings, labelSaved } from '../lib/simpleView';
import { PresetBar } from './PresetBar';

interface Props {
  settings: Settings;
  presetId: string;
  saved: Preset[];
  pinned?: Partial<Settings>;
  /** Plain description of the current settings, for when they're more than this view can show. */
  summary: string;
  onPreset: (id: string) => void;
  onQuality: (ssimTarget: number) => void;
  onAdvanced: () => void;
}

export function SimpleSettings({ settings, presetId, saved, pinned, summary, onPreset, onQuality, onAdvanced }: Props) {
  const custom = hasCustomSettings(settings, presetId, pinned);
  const canChooseQuality = !custom && settings.mode === 'smart' && pinned?.ssimTarget === undefined && !presetId.startsWith('saved:');
  return (
    <div className="space-y-3">
      <div className="space-y-2">
        <p className="font-medium">What are these images for?</p>
        <PresetBar value={presetId} presets={SIMPLE_PRESETS} saved={labelSaved(saved)} onChange={onPreset} />
      </div>
      {canChooseQuality && (
        <div role="radiogroup" aria-label="File size or quality" className="flex flex-wrap items-center gap-3 text-sm">
          {SIMPLE_QUALITY.map((q) => (
            <label key={q.ssimTarget} className="flex items-center gap-1">
              <input type="radio" name="simple-quality" checked={settings.ssimTarget === q.ssimTarget} onChange={() => onQuality(q.ssimTarget)} />
              {q.label}
            </label>
          ))}
        </div>
      )}
      {custom && (
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
          <span>Custom settings: {summary}.</span>
          <button type="button" className="underline hover:text-text" onClick={onAdvanced}>
            Change in Advanced
          </button>
        </p>
      )}
    </div>
  );
}

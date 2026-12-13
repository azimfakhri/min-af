import { useId, useState } from 'react';
import { formatAspect, parseAspect, type CropPosition } from '../lib/geometry';
import { qualityRange, type FormatChoice, type QualityMode, type Settings } from '../lib/presets';
import { BAD_SUFFIX_CHARS, MAX_DIMENSION, MAX_SUFFIX_LENGTH, MAX_TARGET_KB } from '../lib/settingsSchema';
import { MAX_SRCSET_WIDTHS, MIN_SRCSET_WIDTH, parseWidths, SRCSET_WIDTHS } from '../lib/srcset';
import { ChipRadios } from './ChipRadios';

const TALLER = ['16:9', '3:2', '4:3', '1:1', '4:5', '3:4', '2:3'];
const WIDER = ['1:1', '4:3', '3:2', '16:9', '2:1', '3:1'];
const POSITIONS: [CropPosition, string][] = [
  ['center', 'Centre'],
  ['top', 'Top'],
  ['bottom', 'Bottom'],
  ['left', 'Left'],
  ['right', 'Right'],
];

/** Ratio <select>: "Off" plus presets; a pinned custom value (e.g. from an attribute) is shown too. */
function AspectSelect({ label, aria, value, choices, disabled, onChange }: {
  label: string;
  aria: string;
  value?: number;
  choices: string[];
  disabled: boolean;
  onChange: (v: number | undefined) => void;
}) {
  const current = value ? choices.find((c) => Math.abs(parseAspect(c) - value) < 0.001) ?? formatAspect(value) : '';
  const opts = current && !choices.includes(current) ? [...choices, current] : choices;
  return (
    <label className="flex items-center justify-between gap-2 text-sm">
      {label}
      <select
        aria-label={aria}
        className="input w-24"
        value={current}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value ? parseAspect(e.target.value) : undefined)}
      >
        <option value="">Off</option>
        {opts.map((c) => (
          <option key={c} value={c}>
            {c}
          </option>
        ))}
      </select>
    </label>
  );
}

const MODES: { value: QualityMode; label: string }[] = [
  { value: 'smart', label: 'Smart (per image)' },
  { value: 'fixed', label: 'Fixed' },
  { value: 'target', label: 'Target size' },
];

const SSIM_LEVELS = [
  { v: 0.97, label: 'Smaller' },
  { v: 0.98, label: 'Balanced' },
  { v: 0.99, label: 'Max fidelity' },
];

function num(v: string, max: number): number | undefined {
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, max) : undefined;
}

/** Responsive export: extra widths, JPEG fallback and the `sizes` used in the HTML snippet. */
function SrcsetFields({ s, onChange, sizes, onSizes }: Props) {
  const [text, setText] = useState((s.srcset ?? SRCSET_WIDTHS).join(', '));
  const errorId = useId();
  const error = `Enter up to ${MAX_SRCSET_WIDTHS} widths like 600, 1200 (at least ${MIN_SRCSET_WIDTH}).`;
  /** Read out when the field is left, not while typing: "600, 1" is only wrong until it's 1200. */
  const [spokenError, setSpokenError] = useState('');
  const parsed = parseWidths(text);
  // Applied on blur or Enter, not per keystroke: typing 1200 would otherwise re-encode at 1, 12 and 120 px.
  const apply = () => {
    if (!parsed) setSpokenError(error);
    else if (s.srcset && parsed.join() !== s.srcset.join()) onChange({ srcset: parsed });
  };
  return (
    <fieldset className="space-y-2 sm:col-span-full">
      <legend className="label">Responsive sizes</legend>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={!!s.srcset} onChange={(e) => onChange({ srcset: e.target.checked ? (parsed ?? SRCSET_WIDTHS) : undefined })} />
        Also export smaller widths, plus srcset HTML
      </label>
      {s.srcset && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          <label className="flex items-center gap-2">
            Widths
            <input
              aria-label="Srcset widths"
              aria-invalid={!parsed}
              aria-describedby={parsed ? undefined : errorId}
              className="input w-44"
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setSpokenError('');
              }}
              onBlur={apply}
              onKeyDown={(e) => e.key === 'Enter' && apply()}
            />
            px
          </label>
          <label className="flex items-center gap-2">
            sizes
            <input aria-label="Sizes attribute" className="input w-44" value={sizes} onChange={(e) => onSizes(e.target.value)} />
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={!!s.srcsetFallback} onChange={(e) => onChange({ srcsetFallback: e.target.checked })} />
            JPEG fallback (&lt;picture&gt;)
          </label>
          {!parsed && <p id={errorId} className="basis-full text-xs text-danger">{error}</p>}
          <p role="alert" className="sr-only">{spokenError}</p>
        </div>
      )}
    </fieldset>
  );
}

interface Props {
  s: Settings;
  onChange: (p: Partial<Settings>) => void;
  /** `sizes` attribute for the srcset snippet (UI-only). */
  sizes: string;
  onSizes: (v: string) => void;
}

export function SettingsPanel({ s, onChange, sizes, onSizes }: Props) {
  return (
    <div className="grid gap-4 rounded-2xl border border-line bg-surface p-4 sm:grid-cols-2 lg:grid-cols-4">
      <fieldset className="space-y-2">
        <legend className="label">Size</legend>
        <div className="flex items-center gap-2">
          <input
            aria-label="Max width"
            className="input w-24"
            inputMode="numeric"
            placeholder="Width"
            value={s.maxWidth ?? ''}
            onChange={(e) => onChange({ maxWidth: num(e.target.value, MAX_DIMENSION) })}
          />
          <span className="text-muted">×</span>
          <input
            aria-label="Max height"
            className="input w-24"
            inputMode="numeric"
            placeholder="Height"
            value={s.maxHeight ?? ''}
            onChange={(e) => onChange({ maxHeight: num(e.target.value, MAX_DIMENSION) })}
          />
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={s.fit === 'cover'}
            disabled={!s.maxWidth || !s.maxHeight}
            onChange={(e) => onChange({ fit: e.target.checked ? 'cover' : 'inside' })}
          />
          Crop to exact size
        </label>
        <p className="pt-1 text-xs text-muted">Crop images that are…</p>
        <AspectSelect
          label="Taller than"
          aria="Crop if taller than"
          value={s.minAspect}
          choices={TALLER}
          disabled={s.fit === 'cover'}
          onChange={(v) => onChange({ minAspect: v, ...(v && s.maxAspect && v > s.maxAspect && { maxAspect: undefined }) })}
        />
        <AspectSelect
          label="Wider than"
          aria="Crop if wider than"
          value={s.maxAspect}
          choices={WIDER}
          disabled={s.fit === 'cover'}
          onChange={(v) => onChange({ maxAspect: v, ...(v && s.minAspect && v < s.minAspect && { minAspect: undefined }) })}
        />
        {(s.fit === 'cover' || s.minAspect || s.maxAspect) && (
          <label className="flex items-center justify-between gap-2 text-sm">
            Keep
            <select
              aria-label="Part to keep when cropping"
              className="input w-24"
              value={s.cropPosition ?? 'center'}
              onChange={(e) => onChange({ cropPosition: e.target.value as CropPosition })}
            >
              {POSITIONS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
        )}
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="label">Format</legend>
        <select aria-label="Output format" className="input w-full" value={s.format} onChange={(e) => onChange({ format: e.target.value as FormatChoice })}>
          <option value="auto">Auto ({s.opaqueFormat === 'jpeg' ? 'JPEG' : 'WebP'}, PNG/WebP if transparent)</option>
          <option value="jpeg">JPEG</option>
          <option value="webp">WebP</option>
          <option value="avif">AVIF (smallest, slower)</option>
          <option value="png">PNG (lossless)</option>
        </select>
        <input
          aria-label="File name suffix"
          className="input w-full"
          placeholder="Name suffix, e.g. -1600w"
          value={s.suffix}
          maxLength={MAX_SUFFIX_LENGTH}
          onChange={(e) => onChange({ suffix: e.target.value.replace(BAD_SUFFIX_CHARS, '') })}
        />
      </fieldset>

      <fieldset className="space-y-2 lg:col-span-2">
        <legend className="label">Quality</legend>
        <ChipRadios manual label="Quality mode" options={MODES} value={s.mode} onChange={(mode) => onChange({ mode })} />
        {s.mode === 'smart' && (
          <div role="radiogroup" aria-label="Smart quality level" className="flex flex-wrap items-center gap-2 text-sm">
            {SSIM_LEVELS.map((l) => (
              <label key={l.v} className="flex items-center gap-1">
                <input type="radio" name="ssim" checked={s.ssimTarget === l.v} onChange={() => onChange({ ssimTarget: l.v })} />
                {l.label}
              </label>
            ))}
            <span className="text-muted">Picks the lowest quality that still looks identical.</span>
          </div>
        )}
        {s.mode === 'fixed' && (
          <label className="flex flex-wrap items-center gap-3 text-sm">
            <input
              type="range"
              aria-label="Quality"
              min={qualityRange(s.format)[0]}
              max={qualityRange(s.format)[1]}
              value={s.quality}
              onChange={(e) => onChange({ quality: +e.target.value })}
              className="w-48 accent-[var(--accent)]"
            />
            <span className="tabular-nums">{s.quality}</span>
            {s.format === 'avif' && <span className="text-muted">AVIF's scale runs lower: 50–60 is typical.</span>}
          </label>
        )}
        {s.mode === 'target' && (
          <label className="flex items-center gap-2 text-sm">
            Under
            <input
              aria-label="Target size in KB"
              className="input w-24"
              inputMode="numeric"
              value={s.targetKB}
              onChange={(e) => onChange({ targetKB: num(e.target.value, MAX_TARGET_KB) ?? 1 })}
            />
            KB
          </label>
        )}
      </fieldset>

      <SrcsetFields s={s} onChange={onChange} sizes={sizes} onSizes={onSizes} />
    </div>
  );
}

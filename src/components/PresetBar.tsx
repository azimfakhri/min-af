import { PRESETS, type Preset } from '../lib/presets';
import { ChipRadios } from './ChipRadios';

export function PresetBar({ value, onChange, presets = PRESETS, saved = [] }: { value: string; onChange: (id: string) => void; presets?: Preset[]; saved?: Preset[] }) {
  return <ChipRadios manual label="Preset" options={[...presets, ...saved].map((p) => ({ value: p.id, label: p.label, title: p.hint }))} value={value} onChange={onChange} />;
}

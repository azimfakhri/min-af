import { useState, type KeyboardEvent } from 'react';

interface Option<T> {
  value: T;
  label: string;
  title?: string;
}

interface Props<T> {
  /** Name of the group for screen readers. */
  label: string;
  options: readonly Option<T>[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
  /**
   * Arrow keys only move the focus; Enter or Space selects. For choices that replace settings or re-encode, which
   * shouldn't happen to every chip passed on the way.
   */
  manual?: boolean;
}

/** Chips that work like radio buttons: one Tab stop, then arrow keys, Home and End move, and select unless `manual`. */
export function ChipRadios<T extends string | number>({ label, options, value, onChange, className = 'flex flex-wrap gap-2', manual }: Props<T>) {
  const selected = options.findIndex((o) => o.value === value);
  /** The chip with the focus, which isn't always the selected one when `manual`. */
  const [focused, setFocused] = useState<number | null>(null);
  // Nothing is selected when the settings match no chip: the first one is then the way in.
  const tabStop = focused ?? Math.max(0, selected);

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const last = options.length - 1;
    const moves: Record<string, number> = {
      ArrowRight: index === last ? 0 : index + 1,
      ArrowDown: index === last ? 0 : index + 1,
      ArrowLeft: index === 0 ? last : index - 1,
      ArrowUp: index === 0 ? last : index - 1,
      Home: 0,
      End: last,
    };
    const next = moves[e.key];
    if (next === undefined) return;
    e.preventDefault();
    (e.currentTarget.parentElement!.children[next] as HTMLElement).focus();
    if (!manual && options[next].value !== value) onChange(options[next].value);
  };

  return (
    <div role="radiogroup" aria-label={label} className={className}>
      {options.map((o, i) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={i === selected}
          tabIndex={i === tabStop ? 0 : -1}
          title={o.title}
          onFocus={() => setFocused(i)}
          onBlur={() => setFocused(null)}
          onClick={() => onChange(o.value)}
          onKeyDown={(e) => onKeyDown(e, i)}
          className={`chip ${i === selected ? 'chip-on' : ''}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

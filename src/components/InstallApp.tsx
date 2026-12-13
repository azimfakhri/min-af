import { useEffect, useState, type RefObject } from 'react';
import { installHelp } from '../lib/install';
import { isInstalled, onInstallChange, promptInstall, canPromptInstall } from '../pwa';
import { useFocusFallback } from '../useFocusFallback';

/**
 * The browser's own prompt where there is one; otherwise short steps, since many people never find the install option.
 * The steps panel is positioned against the header group, not the summary, which can sit too far right on a phone.
 */
export function InstallApp({ fallback }: { fallback: RefObject<HTMLElement | null> }) {
  const [, refresh] = useState(0);
  useEffect(() => onInstallChange(() => refresh((n) => n + 1)), []);
  // Each can replace the other by itself: the browser offers its prompt late and only once, and installing ends both.
  const shown = isInstalled() ? 'nothing' : canPromptInstall() ? 'prompt' : 'steps';
  const focus = useFocusFallback(shown, fallback);
  if (shown === 'nothing') return null;
  if (shown === 'prompt') {
    return (
      <button type="button" className="btn" {...focus} onClick={() => void promptInstall()}>
        Install app
      </button>
    );
  }
  const { steps, note } = installHelp(navigator.userAgent, navigator.maxTouchPoints);
  return (
    <details className="text-sm" {...focus}>
      <summary className="cursor-pointer text-muted underline select-none">Install app</summary>
      <div className="absolute top-full left-0 z-10 mt-1 w-72 max-w-[calc(100vw-2rem)] space-y-2 rounded-lg border border-line bg-surface p-3 shadow-lg">
        <p>Open it like any other app, even with no internet.</p>
        {steps.length > 0 && (
          <ol className="list-decimal space-y-1 pl-5">
            {steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        )}
        {note && <p className="text-muted">{note}</p>}
      </div>
    </details>
  );
}

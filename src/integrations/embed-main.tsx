import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from '../App';
import '../index.css';
import { settingsFromParams } from '../lib/params';
import { parseView } from '../lib/simpleView';

/**
 * Iframe embed: /embed.html?preset=og&origin=https://your-site.com&theme=dark
 * Optional settings (kept across preset changes), all listed in lib/params.ts — e.g. &max-width=1600&min-aspect=4:3
 * Responsive export: srcset-widths=600,1200 (also export those widths), srcset-fallback=true (JPEG copies for a
 * <picture>), srcset-sizes (the HTML's `sizes`, default 100vw). `files` then holds every variant, and each result has
 * `variants` (file names) and `html`.
 * "Use N images" posts { type: 'af-image-optimizer:files', files: File[], results } to the parent,
 * but only when `origin` is given (postMessage enforces that the parent really has that origin).
 */
const params = new URLSearchParams(location.search);
const origin = params.get('origin');
const theme = params.get('theme');
if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;

const { settings, errors } = settingsFromParams((n) => params.get(n));
const { view, error: viewError } = parseView(params.get('view'));
for (const e of viewError ? [...errors, viewError] : errors) console.warn(`image optimizer embed: ignored ${e}`);

/** The `origin` parameter as a real origin, or null. A bad value would otherwise throw in postMessage. */
function parentOrigin(value: string | null): string | null {
  if (window.parent === window || !value || !/^https?:\/\/[^/]+$/.test(value)) return null;
  try {
    return new URL(value).origin;
  } catch {
    return null;
  }
}
const target = parentOrigin(origin);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App
      initialPreset={params.get('preset') ?? undefined}
      settings={settings}
      initialSizes={params.get('srcset-sizes') ?? undefined}
      embedded
      initialView={view}
      // Safe to display: postMessage only delivers if the parent really has this origin.
      useTarget={target ? new URL(target).host : undefined}
      onUse={
        target
          ? (items, sizes) =>
              window.parent.postMessage(
                {
                  type: 'af-image-optimizer:files',
                  files: items.flatMap((it) => it.result!.variants ?? [it.result!.blob]),
                  results: items.map((it) => ({
                    name: it.result!.blob.name,
                    path: it.result!.path,
                    originalName: it.file.name,
                    originalSize: it.file.size,
                    size: it.result!.blob.size,
                    width: it.result!.width,
                    height: it.result!.height,
                    format: it.result!.format,
                    ...(it.result!.variants && { variants: it.result!.variants.map((f) => f.name), html: it.result!.html!(sizes, true) }),
                  })),
                },
                target,
              )
          : undefined
      }
    />
  </StrictMode>,
);

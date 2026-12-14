import type { CallOptions, OptimizeOptions, Optimizer, OptimizeResult, SrcsetResult } from '.';

export interface ExportedImage {
  /** The full-size output. */
  main: OptimizeResult;
  /** Every file to deliver: `main` alone, or all widths and then the JPEG fallback. */
  files: File[];
  /** With `srcset` only. */
  set: SrcsetResult | null;
}

/** One image as the settings ask for it: a single file or, with `srcset`, all its widths. Not part of the public API. */
export async function exportImage(optimizer: Optimizer, file: Blob, options: OptimizeOptions, call?: CallOptions): Promise<ExportedImage> {
  if (!options.srcset) {
    const main = await optimizer.optimize(file, options, call);
    return { main, files: [main.file], set: null };
  }
  const set = await optimizer.srcset(file, options, call);
  return { main: set.variants[set.variants.length - 1], files: [...set.variants, ...(set.fallback ?? [])].map((v) => v.file), set };
}

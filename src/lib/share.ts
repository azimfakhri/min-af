import { uniquePath } from './naming';

/** Browsers only copy images as PNG, so that's what every image is copied as. */
export const canCopyImage = () => typeof ClipboardItem !== 'undefined' && !!navigator.clipboard?.write;

async function toPng(image: Blob): Promise<Blob> {
  if (image.type === 'image/png') return image;
  const bitmap = await createImageBitmap(image);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0);
  bitmap.close();
  return canvas.convertToBlob({ type: 'image/png' });
}

/** Call it straight from the click. Safari only allows that, so it gets the promise of a PNG, not a finished one. */
export const copyImage = async (image: Blob) => navigator.clipboard.write([new ClipboardItem({ 'image/png': toPng(image) })]);

/** False where the browser can't share files, or not this type. */
export function canShareFiles(files: File[]): boolean {
  try {
    return files.length > 0 && !!navigator.canShare?.({ files });
  } catch {
    return false;
  }
}

/** Shared files have no folders, so two photos of the same name from different folders get different names. */
export function shareNames(files: File[]): File[] {
  const taken = new Set<string>();
  return files.map((f) => {
    const name = uniquePath(f.name, taken);
    return name === f.name ? f : new File([f], name, { type: f.type });
  });
}

/**
 * Opens the device's share sheet. Call it straight from the click. Closing the sheet isn't an error, and neither is a
 * second tap while it's opening. Some devices never say when the sheet is done, so don't make anything wait for this.
 */
export async function shareFiles(files: File[]): Promise<void> {
  try {
    await navigator.share({ files: shareNames(files) });
  } catch (e) {
    if (!(e instanceof DOMException && (e.name === 'AbortError' || e.name === 'InvalidStateError'))) throw e;
  }
}

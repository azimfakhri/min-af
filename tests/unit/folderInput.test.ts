import { describe, expect, it } from 'vitest';
import { filesFromDataTransfer, filesFromInput, isAcceptedImage } from '../../src/lib/folderInput';

const file = (name: string) => new File(['x'], name);
const fileEntry = (name: string) => ({ isFile: true, isDirectory: false, name, file: (done: (f: File) => void) => done(file(name)) });
/** Gives its children two at a time, as browsers give a large folder in batches. */
const dirEntry = (name: string, children: object[]) => ({
  isFile: false,
  isDirectory: true,
  name,
  createReader() {
    const left = [...children];
    return { readEntries: (done: (batch: object[]) => void) => done(left.splice(0, 2)) };
  },
});
const drop = (...items: object[]) => filesFromDataTransfer({ items } as unknown as DataTransfer);
const entry = (e: object) => ({ kind: 'file', webkitGetAsEntry: () => e });
const paths = async (p: ReturnType<typeof drop>) => (await p).map((x) => x.relativePath);

describe('filesFromDataTransfer', () => {
  it('reads nested folders, however many batches they come in', async () => {
    const inner = dirEntry('day 1', [fileEntry('d.jpg')]);
    const trip = dirEntry('trip', [fileEntry('a.jpg'), fileEntry('b.jpg'), fileEntry('c.jpg'), inner]);
    expect(await paths(drop(entry(trip), entry(fileEntry('loose.jpg'))))).toEqual(['trip/a.jpg', 'trip/b.jpg', 'trip/c.jpg', 'trip/day 1/d.jpg', 'loose.jpg']);
  });
  it('takes plain files where there are no entries, and ignores dropped text', async () => {
    const plain = { kind: 'file', webkitGetAsEntry: () => null, getAsFile: () => file('a.jpg') };
    const old = { kind: 'file', getAsFile: () => file('b.jpg') };
    const nothing = { kind: 'file', getAsFile: () => null };
    expect(await paths(drop(plain, { kind: 'string' }, old, nothing))).toEqual(['a.jpg', 'b.jpg']);
  });
  it('reads the items before returning: they are gone once the drop event ends', async () => {
    const items = [entry(fileEntry('a.jpg'))];
    const picked = filesFromDataTransfer({ items } as unknown as DataTransfer);
    items.length = 0;
    expect(await paths(picked)).toEqual(['a.jpg']);
  });
});

it('filesFromInput keeps the folders of a picked folder', () => {
  const nested = Object.assign(file('a.jpg'), { webkitRelativePath: 'trip/a.jpg' });
  expect(filesFromInput([nested, file('b.jpg')]).map((p) => p.relativePath)).toEqual(['trip/a.jpg', 'b.jpg']);
});

describe('isAcceptedImage', () => {
  it('matches by extension or MIME type, HEIC included', () => {
    expect(isAcceptedImage({ name: 'IMG_0001.HEIC', type: '' })).toBe(true);
    expect(isAcceptedImage({ name: 'photo', type: 'image/heif' })).toBe(true);
    expect(isAcceptedImage({ name: 'scan.jfif', type: 'application/octet-stream' })).toBe(true);
    expect(isAcceptedImage({ name: 'notes.txt', type: 'text/plain' })).toBe(false);
    expect(isAcceptedImage({ name: 'anim.gif', type: 'image/gif' })).toBe(false);
  });
});

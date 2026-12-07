// Data assets: bytes a game loads as they are, such as levels and tables. The
// Builder lists them with the other assets; here they are imported from a
// file, replaced, renamed, shown and deleted.
import { newId } from '../domain/assets.js';
import { SYMBOL_NAME, canRename, nameTaken } from '../domain/names.js';
import { ProjectHistory } from '../history.js';
import { builderSettings, data, setData } from '../state.js';
import { setStatus } from '../status.js';
import { bu } from './model.js';

/** The most a data asset holds: the largest slot a project can declare. */
export const MAX_DATA_BYTES = 507904;

/** edit(label, fn) runs `fn` as one undoable edit of the data and the build settings. */
const { edit } = ProjectHistory.editor({
  parts: ['data', 'builder'],
  after: () => {
    bu.lastInput = '';
    bu.render();
  },
});

/** Base64 for a data asset's `bytes`. */
function base64(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}
/** A data asset's bytes. */
export function dataBytes(item) {
  const text = atob(item.bytes);
  return Uint8Array.from(text, (c) => c.charCodeAt(0));
}
/** Opens a file chooser; calls done(fileName, bytes) with the file picked. */
function pickFile(done) {
  const input = document.createElement('input');
  input.type = 'file';
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!bytes.length || bytes.length > MAX_DATA_BYTES) {
      setStatus(`A data file holds 1 to ${MAX_DATA_BYTES.toLocaleString()} bytes.`);
      return;
    }
    done(file.name, bytes);
  };
  input.click();
}
/** A file's name as a data asset's: an assembly name no other data asset uses. */
function nameFor(file) {
  const base =
    file
      .replace(/\.[^.]*$/, '')
      .replace(/[^A-Za-z0-9_]+/g, '_')
      .replace(/^[^A-Za-z]+/, '')
      .slice(0, 28) || 'Data';
  let name = base;
  for (let n = 2; nameTaken(data, name); n++) name = `${base}_${n}`;
  return name;
}
/** Adds a data asset from a file and selects it. */
export function importData() {
  pickFile((file, bytes) => {
    const item = { id: newId(), name: nameFor(file), bytes: base64(bytes) };
    bu.selection = { asset: 'data:' + item.id };
    edit(`Import ${item.name}`, () => data.push(item));
  });
}
/** Replaces a data asset's bytes with a file's. */
export function replaceData(id) {
  pickFile((file, bytes) =>
    edit(`Replace ${data.find((d) => d.id === id)?.name ?? 'data'}`, () => {
      const item = data.find((d) => d.id === id);
      if (item) item.bytes = base64(bytes);
    }),
  );
}
/** Renames a data asset; its name is an assembly name, unique among data. */
export function renameData(id, name) {
  const index = data.findIndex((d) => d.id === id);
  if (index < 0) return;
  if (!canRename(data, index, name, SYMBOL_NAME)) {
    setStatus('A data name is a letter, then letters, digits or _, up to 32, and unique.');
    bu.render();
    return;
  }
  edit('Rename data', () => (data[index].name = name));
}
/** Deletes a data asset and takes it out of the build. */
export function deleteData(id) {
  const item = data.find((d) => d.id === id);
  if (!item) return;
  bu.selection = null;
  edit(`Delete ${item.name}`, () => {
    setData(data.filter((d) => d.id !== id));
    builderSettings.include = builderSettings.include.filter(
      (e) => !(e.kind === 'data' && e.id === id),
    );
  });
}
/** The first `rows` lines of a hex dump: offset, 16 bytes, and their text. */
export function hexDump(bytes, rows = 8) {
  const lines = [];
  for (let at = 0; at < Math.min(bytes.length, rows * 16); at += 16) {
    const row = [...bytes.subarray(at, at + 16)];
    lines.push(
      at.toString(16).toUpperCase().padStart(5, '0') +
        '  ' +
        row
          .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
          .join(' ')
          .padEnd(47) +
        '  ' +
        row.map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '.')).join(''),
    );
  }
  if (bytes.length > rows * 16) lines.push('…');
  return lines.join('\n');
}

// The project Studio had open when it last closed, kept in userData so the
// next start opens it again where the user left off.
import { readFile, writeFile, unlink, access } from 'node:fs/promises';

export type LastProjectEntry = { path: string; kind: 'studio' | 'portable' };

export class LastProject {
  constructor(private readonly file: string) {}

  /** Records the project now open. */
  async remember(path: string, kind: 'studio' | 'portable') {
    try {
      await writeFile(this.file, JSON.stringify({ path, kind }) + '\n');
    } catch {
      // Not remembering is only a convenience lost.
    }
  }

  /** File > New: nothing to reopen next time. */
  async forget() {
    await unlink(this.file).catch(() => {});
  }

  /** The project to reopen, when it is still where it was. */
  async read(): Promise<LastProjectEntry | null> {
    try {
      const entry = JSON.parse(await readFile(this.file, 'utf8'));
      if (typeof entry?.path !== 'string' || !['studio', 'portable'].includes(entry.kind))
        return null;
      await access(entry.path);
      return entry;
    } catch {
      return null;
    }
  }
}

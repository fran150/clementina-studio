// Watches the open project's files on disk, so Studio notices when an agent,
// the CLI or another editor changes them while the project is open, instead
// of saving its older copy over the new one. Studio's own saves are ignored.
import { watch, type FSWatcher } from 'node:fs';
import path from 'node:path';
import type { BrowserWindow } from 'electron';

/** How long changes settle before the page hears about them. */
const SETTLE_MS = 400;
/** How long after Studio's own save its writes are ignored. */
const QUIET_MS = 1500;

/** Whether a changed file can change the project: an asset or the manifest. */
export function isProjectFile(relative: string): boolean {
  const parts = relative.split(/[\\/]/);
  if (parts.some((p) => p === 'build' || p === 'node_modules' || p.startsWith('.'))) return false;
  const base = parts.at(-1) ?? '';
  return base === 'clementina.yaml' || base.endsWith('.json') || base.endsWith('.cstudio');
}

/** Watches one project at a time and tells `win`'s page what changed. */
export class ProjectWatch {
  private watcher: FSWatcher | undefined;
  private changed = new Set<string>();
  private timer: NodeJS.Timeout | undefined;
  private quietUntil = 0;

  constructor(private readonly win: BrowserWindow) {}

  /** Watches a portable project's folder, or a .cstudio file; none stops watching. */
  start(target: { root?: string; file?: string }) {
    this.stop();
    const where = target.root ?? target.file;
    if (!where) return;
    try {
      this.watcher = watch(
        where,
        { recursive: !!target.root, persistent: false },
        (_event, name) => {
          const relative = target.root ? String(name ?? '') : path.basename(where);
          if (!relative || !isProjectFile(relative)) return;
          if (Date.now() < this.quietUntil) return;
          this.changed.add(relative);
          clearTimeout(this.timer);
          this.timer = setTimeout(() => this.flush(), SETTLE_MS);
        },
      );
      this.watcher.on('error', () => this.stop());
    } catch {
      this.watcher = undefined;
    }
  }

  /** Stops watching. */
  stop() {
    this.watcher?.close();
    this.watcher = undefined;
    clearTimeout(this.timer);
    this.changed.clear();
  }

  /** Studio is about to write the project, or just did: ignore those writes. */
  quiet() {
    this.quietUntil = Date.now() + QUIET_MS;
    this.changed.clear();
    clearTimeout(this.timer);
  }

  private flush() {
    if (!this.changed.size || this.win.isDestroyed()) return;
    const files = [...this.changed].sort();
    this.changed.clear();
    this.win.webContents.send('project:changed', files);
  }
}

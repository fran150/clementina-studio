// The main process: opens Studio's window and wires it to the parts that run
// outside the page: the application menu (app-menu.ts), project files and
// imports (project-files.ts), the Builder (builder-ipc.ts) and crash recovery
// (recovery-session.ts).
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, dialog } from 'electron';
import type { StudioProject } from '../../packages/assets/index.js';
import { installAppMenu } from './app-menu.js';
import { installAssist } from './assist-ipc.js';
import { installBuilder } from './builder-ipc.js';
import { installCloseGuard } from './close-guard.js';
import { adoptLoginShellPath } from './login-path.js';
import { pageBridge } from './page-bridge.js';
import { LastProject } from './last-project.js';
import {
  installProjectFiles,
  ProjectLocation,
  readSelectedProject,
  saveProject,
} from './project-files.js';
import { RecoveryStore } from './recovery.js';
import { RecoverySession } from './recovery-session.js';

const here = path.dirname(fileURLToPath(import.meta.url));

adoptLoginShellPath();

/** Opens Studio's window, sandboxed: the page reaches the system only through preload.cts. */
function createWindow() {
  return new BrowserWindow({
    width: 1440,
    height: 960,
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
}

/** Asks what to do with unsaved changes before the window closes. */
async function askToSave(win: BrowserWindow) {
  const result = await dialog.showMessageBox(win, {
    type: 'question',
    message: 'Save changes before closing?',
    detail: 'Unsaved changes will be lost if you discard them.',
    buttons: ['Save', 'Discard', 'Cancel'],
    defaultId: 0,
    cancelId: 2,
    noLink: true,
  });
  return (['save', 'discard', 'cancel'] as const)[result.response];
}

app.whenReady().then(() => {
  const win = createWindow();
  const askPage = pageBridge(win);
  const location = new ProjectLocation();
  location.last = new LastProject(path.join(app.getPath('userData'), 'last-project.json'));
  const recovery = new RecoverySession(
    win,
    RecoveryStore.forProcess(path.join(app.getPath('userData'), 'recovery')),
    askPage,
  );

  installCloseGuard<StudioProject>(win, {
    snapshot: () => askPage('snapshot'),
    decide: () => askToSave(win),
    save: async (p) => (await saveProject(win, location, p)) !== null,
    unchanged: async (p) => JSON.stringify(p) === (await askPage('projectJson')),
    beforeClose: () => recovery.stop(),
    error: (error) => {
      void dialog.showMessageBox(win, {
        type: 'error',
        message: 'Could not close safely',
        detail: String(error),
      });
    },
  });
  installAppMenu(win);
  installProjectFiles(win, location);
  const stopEmulator = installBuilder(win, location);
  installAssist(win, askPage);

  // Ctrl/Cmd+Q closes through the close guard on every platform, even while
  // the page has focus.
  win.webContents.on('before-input-event', (event, input) => {
    if (
      input.type === 'keyDown' &&
      input.key.toLowerCase() === 'q' &&
      (input.control || input.meta)
    ) {
      event.preventDefault();
      win.close();
    }
  });
  // The page never opens other windows or navigates away from itself.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());

  void win.loadFile(path.resolve(here, '../../../apps/desktop/editor.html'));
  // A recovered snapshot comes first; otherwise the project open when Studio
  // last closed opens again.
  win.webContents.once('did-finish-load', async () => {
    if (await recovery.start()) return;
    const last = await location.last?.read();
    if (!last) return;
    try {
      const file = await readSelectedProject(last.path);
      await askPage('reopen', file);
      location.opened(file.path, file.kind);
    } catch (error) {
      void askPage('status', `Could not reopen ${last.path}: ${String(error)}`);
    }
  });
  win.on('closed', stopEmulator);
});
app.on('window-all-closed', () => app.quit());

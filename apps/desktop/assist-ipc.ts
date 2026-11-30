// Assist in the main process: runs the MCP server for the user's agent for as
// long as the project window is open, and passes each tool call to the page,
// which carries it out (assist/tools.js). The page asks for the server's
// address and token on assist:* channels (preload.cts).
import path from 'node:path';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { app, ipcMain, type BrowserWindow } from 'electron';
import { AssistMcpServer, newToken, type CallTool } from './assist-mcp.js';
import type { AssistResult } from './assist-tools.js';
import type { AskPage } from './page-bridge.js';
import { validateStudioProject, type StudioProject } from '../../packages/assets/index.js';

export function installAssist(win: BrowserWindow, askPage: AskPage) {
  const userData = app.getPath('userData');
  // The token stays the same across launches so an agent's saved
  // configuration keeps working; New token replaces it.
  const tokenFile = path.join(userData, 'assist-mcp-token');
  let token = existsSync(tokenFile) ? readFileSync(tokenFile, 'utf8').trim() : '';
  const saveToken = () => writeFileSync(tokenFile, token, { mode: 0o600 });
  if (!token) {
    token = newToken();
    saveToken();
  }

  // A drawing tool changes the project in the page, as one undo step; the
  // page's files watcher hears nothing until the user saves.
  const callTool: CallTool = async (name, args) =>
    (await askPage('assistTool', { name, args })) as AssistResult;

  const server = new AssistMcpServer(callTool, () => token, app.getVersion());
  const agentInfo = () => ({
    running: !!server.url,
    url: server.url,
    token,
    lastCall: server.lastCall,
  });
  // The server listens while the project window is open, so an agent can
  // always reach the open project; it stops with the window.
  const started = server.start().catch(() => undefined);
  ipcMain.handle('assist:agent-info', async () => {
    await started;
    return agentInfo();
  });
  ipcMain.handle('assist:new-token', () => {
    token = newToken();
    saveToken();
    return agentInfo();
  });

  // An agent's change is checked here, with the SDK's rules for the whole
  // project, before the page applies it.
  ipcMain.handle('assist:validate', (_event, project: StudioProject) => {
    try {
      validateStudioProject(project);
      return '';
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  });
  win.on('closed', () => {
    server.stop();
    ipcMain.removeHandler('assist:validate');
  });
}

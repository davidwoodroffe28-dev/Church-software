// Wires electron-updater to GitHub Releases (see package.json's build.publish) so a bug fix or
// feature reaches a church's booth laptop without a volunteer ever having to notice a new version
// exists, find the installer, and run it themselves — that manual step simply won't happen in
// practice. Checks once automatically shortly after launch, downloads in the background, and
// prompts to restart once ready; Settings > About also exposes a manual "Check for updates" for
// troubleshooting ("is this the latest version?").
import { app, dialog, type BrowserWindow } from 'electron';
import { autoUpdater } from 'electron-updater';
import { Channels } from './ipcChannels';
import type { UpdateStatus } from '@shared/api';

let lastStatus: UpdateStatus = { state: 'idle' };
let getControlWindow: () => BrowserWindow | null = () => null;
let initialized = false;

function push(status: UpdateStatus) {
  lastStatus = status;
  getControlWindow()?.webContents.send(Channels.UpdateStatus, status);
}

export function getLastUpdateStatus(): UpdateStatus {
  return lastStatus;
}

/** Call once at startup. No-ops in dev (there's no packaged installer/update feed to check
 *  against) — electron-updater itself throws if run unpackaged, so this guard isn't optional. */
export function initAutoUpdater(windowGetter: () => BrowserWindow | null) {
  getControlWindow = windowGetter;
  if (initialized || !app.isPackaged) return;
  initialized = true;

  autoUpdater.autoDownload = true;
  // Installing happens on explicit confirmation (the dialog below) or naturally on the next
  // launch, never silently mid-service — true even on a quit that wasn't through that dialog.
  autoUpdater.autoInstallOnAppQuit = true;

  autoUpdater.on('checking-for-update', () => push({ state: 'checking' }));
  autoUpdater.on('update-available', (info) => push({ state: 'available', version: info.version }));
  autoUpdater.on('update-not-available', () => push({ state: 'not-available' }));
  autoUpdater.on('download-progress', (p) => push({ state: 'downloading', percent: Math.round(p.percent) }));
  autoUpdater.on('error', (err) => push({ state: 'error', message: err.message }));
  autoUpdater.on('update-downloaded', (info) => {
    push({ state: 'downloaded', version: info.version });
    const win = getControlWindow();
    const showPrompt = win
      ? dialog.showMessageBox(win, buildRestartPromptOptions(info.version))
      : dialog.showMessageBox(buildRestartPromptOptions(info.version));
    showPrompt.then((result) => {
      if (result.response === 0) autoUpdater.quitAndInstall();
    });
  });

  // Delayed, not immediate — so this never competes with the control/output windows' own startup
  // for network/CPU during the highest-friction moment (a volunteer opening the app right before
  // the service starts).
  setTimeout(() => void checkForUpdates(), 10_000);
}

function buildRestartPromptOptions(version: string): Electron.MessageBoxOptions {
  return {
    type: 'info',
    title: 'Sanctuary update ready',
    message: `Sanctuary ${version} has been downloaded.`,
    detail:
      'It will install automatically the next time Sanctuary starts. You can also restart now — ' +
      'nothing you were doing is unsaved, since the library saves as you go.',
    buttons: ['Restart now', 'Later'],
    defaultId: 0,
    cancelId: 1,
  };
}

export async function checkForUpdates(): Promise<UpdateStatus> {
  if (!app.isPackaged) {
    push({ state: 'error', message: 'Updates only apply to an installed build, not this development copy.' });
    return lastStatus;
  }
  try {
    await autoUpdater.checkForUpdates();
  } catch (err) {
    push({ state: 'error', message: err instanceof Error ? err.message : String(err) });
  }
  return lastStatus;
}

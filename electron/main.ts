import { app, BrowserWindow, ipcMain, dialog, screen } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Channels } from './ipcChannels';
import { getLibrary, store } from './store';
import { importPresentation } from './presentations';
import { importSongFile, importSongsFromFolder } from './songImport';
import { importEasyWorshipDatabase } from './easyworshipImport';
import { exportLibrary, importLibrary } from './backup';
import { initAutoUpdater, checkForUpdates } from './autoUpdate';
import { TRANSLATIONS, getBooks, getChapterCount, getChapterVerses, searchVerses } from './bible';
import { startRemoteServer, stopRemoteServer, getRemoteStatusWithQr, updateRemoteState, updateRemoteQueue, type RemoteActionType } from './remoteServer';
import { startStreamEmbedServer } from './streamEmbedServer';
import { startNdiSender, stopNdiSender } from './ndiSender';
import type { RemoteQueueItem } from '@shared/api';
import { probeVideoStreams, needsTranscode, transcodeToH264 } from './mediaTranscode';
import type { MediaItem, OutputConfig, ProgramState } from '@shared/types';

const isDev = process.env.NODE_ENV === 'development';

// build-assets ships alongside dist-electron in both dev (repo root) and packaged (files entry in
// package.json's build config) layouts, so the same relative path resolves in both.
const appIconPath = path.join(
  __dirname,
  '..',
  '..',
  'build-assets',
  process.platform === 'win32' ? 'icon.ico' : 'icon.png'
);

// A plain text file next to the library database — not electron-store, since that's for structured
// data this app reads back; this is append-only diagnostics for whoever ends up debugging a report
// of "it crashed during the service". Logged to, not surfaced in the UI, on purpose: a volunteer
// mid-service needs "keep going", not a stack trace.
const crashLogPath = path.join(app.getPath('userData'), 'crash.log');

function logFatal(label: string, err: unknown) {
  const detail = err instanceof Error ? (err.stack ?? err.message) : String(err);
  const line = `[${new Date().toISOString()}] ${label}: ${detail}\n`;
  console.error(line);
  try {
    fs.appendFileSync(crashLogPath, line);
  } catch {
    // Logging failed too (e.g. disk full) — nothing more can be safely done here.
  }
}

// Node's default behaviour for an uncaught exception is to crash the whole process — the worst
// possible outcome for software driving a live output mid-service, when the alternative (a bug
// that corrupted only one part of the UI) is very likely recoverable. Attaching a listener here
// suppresses that default and keeps the app running; electron-store writes happen independently of
// whatever threw, so the saved library isn't at risk from this. The dialog is deliberately
// non-blocking-feeling but still synchronous (Electron's dialog.showErrorBox is simple/blocking by
// design) — acceptable for a rare-path error, not something that fires during normal operation.
process.on('uncaughtException', (err) => {
  logFatal('uncaughtException', err);
  dialog.showErrorBox(
    'Sanctuary — unexpected error',
    'Something went wrong and was logged, but the app is still running.\n\n' +
      'Your library and service data are saved separately and were not affected.\n\n' +
      `Details: ${err instanceof Error ? err.message : String(err)}\n\nLog file: ${crashLogPath}`
  );
});
process.on('unhandledRejection', (reason) => {
  // Rejections are logged only, not dialog'd — these are far more commonly a benign "a fetch/IPC
  // call failed" than a crash-grade problem, and a dialog on every one would be constant noise.
  logFatal('unhandledRejection', reason);
});

let controlWindow: BrowserWindow | null = null;
const outputWindows = new Map<string, BrowserWindow>();
/** windowTargetKey() for each open output window, so syncOutputWindows can tell "still correct"
 *  apart from "needs to move or change visibility". */
const outputWindowTargets = new Map<string, string>();
let lastProgramState: ProgramState = { current: { kind: 'blank' } };

function loadRendererPage(win: BrowserWindow, page: 'index' | 'output', query = '') {
  if (isDev) {
    win.loadURL(`http://localhost:5173/${page === 'index' ? '' : 'output.html'}${query}`);
  } else {
    win.loadFile(path.join(__dirname, '..', '..', 'dist', page === 'index' ? 'index.html' : 'output.html'), {
      search: query.replace(/^\?/, ''),
    });
  }
}

function createControlWindow() {
  controlWindow = new BrowserWindow({
    width: 1480,
    height: 900,
    // The renderer's layout floor is 1420x780 (DESIGN-SPEC.md — panels never compress below it);
    // the previous default (1360x860) was narrower than that, so the window opened already
    // horizontally clipped/scrolled on a fresh install.
    minWidth: 1420,
    minHeight: 800,
    title: 'Sanctuary',
    icon: appIconPath,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // The default sandboxed preload context can only require() Node built-ins/'electron', not
      // local project files (our preload imports ./ipcChannels) — disable it for the preload only;
      // contextIsolation (the actual renderer/main isolation boundary) stays on.
      sandbox: false,
      // Chromium normally blocks unmuted <video autoplay> without a prior user gesture in that
      // frame — but slide changes here are driven by IPC, not a click inside the video's own
      // document, so without this a full-frame media item with real audio would silently fail to
      // play sound. Background-layer video (behind lyrics/scripture) stays explicitly muted in
      // SlideView regardless of this policy — this only affects videos that opt in by not muting.
      autoplayPolicy: 'no-user-gesture-required',
      // In dev, this page loads from http://localhost:5173 (Vite) rather than file:// — Chromium's
      // same-origin policy then blocks *any* file:// media the page references ("Not allowed to
      // load local resource"), independent of codec, which is exactly the "video won't play"
      // reports this was chased down from. Doesn't apply to the packaged app, which loads its own
      // index.html via file:// too (matching origin), so this only relaxes anything during dev.
      webSecurity: !isDev,
    },
  });
  loadRendererPage(controlWindow, 'index');
  if (isDev) {
    controlWindow.webContents.openDevTools({ mode: 'detach' });
    // Renderer console.* calls only show in that window's own DevTools by default — forward them
    // to this process's stdout too, so they show up alongside the main-process logs during dev.
    controlWindow.webContents.on('console-message', (_e, level, message, line, sourceId) => {
      console.log(`[renderer:${level}] ${message} (${sourceId}:${line})`);
    });
  }
  controlWindow.on('closed', () => {
    controlWindow = null;
  });
  // A GPU/renderer-process crash (OOM, driver fault, etc.) leaves the window alive but blank and
  // unresponsive — unlike a JS exception (caught by the ErrorBoundary in React), nothing in the
  // page itself can recover from this. Rebuilding the window is the only way back, and it's worth
  // doing automatically: the control window going dark mid-service with no recovery is exactly the
  // failure this whole crash-handling pass exists to avoid.
  controlWindow.webContents.on('render-process-gone', (_e, details) => {
    logFatal('control window render-process-gone', details.reason);
    if (controlWindow && !controlWindow.isDestroyed()) controlWindow.destroy();
    controlWindow = null;
    dialog.showErrorBox(
      'Sanctuary — control window restarting',
      `The control window stopped responding (${details.reason}) and is restarting now. ` +
        'Your library and service data are saved separately and were not lost.'
    );
    createControlWindow();
  });
}

function computeOutputStatuses() {
  return store.get('outputConfigs').map((c) => ({ id: c.id, open: outputWindows.has(c.id) }));
}

function notifyOutputStatus() {
  controlWindow?.webContents.send(Channels.OutputWindowStatus, computeOutputStatuses());
}

/** Works out where each enabled output config should actually appear, in one pass so that
 *  'program' and 'stage' auto-assigning to "the next external display" don't both claim the same
 *  screen. displayId null means "pinned to a specific display" wasn't chosen:
 *   - program/stage (physical outputs): auto-claim the next not-yet-claimed non-primary display,
 *     in config order; no display available means no window at all (matches EasyWorship — the
 *     in-app Live preview is the only "output" until a projector/monitor is actually connected).
 *   - stream (OBS/vMix capture or NDI source): stays a plain window regardless of displays, since
 *     that's the deliberate capture target, not a projector feed.
 *  An explicit displayId that's since been unplugged resolves to undefined (window stays closed
 *  until that display comes back) rather than falling back to a stray window on the main screen. */
function resolveOutputTargets(configs: OutputConfig[]): Map<string, Electron.Display | 'windowed'> {
  const displays = screen.getAllDisplays();
  const primaryId = screen.getPrimaryDisplay().id;
  const claimed = new Set<number>();
  const targets = new Map<string, Electron.Display | 'windowed'>();

  for (const config of configs) {
    if (!config.enabled) continue;
    if (config.displayId != null) {
      const explicit = displays.find((d) => d.id === config.displayId);
      if (explicit) {
        claimed.add(explicit.id);
        targets.set(config.id, explicit);
      }
      continue;
    }
    if (config.role === 'stream') {
      targets.set(config.id, 'windowed');
      continue;
    }
    const next = displays.find((d) => d.id !== primaryId && !claimed.has(d.id));
    if (next) {
      claimed.add(next.id);
      targets.set(config.id, next);
    }
  }
  return targets;
}

function createOutputWindow(config: OutputConfig, target: Electron.Display | 'windowed') {
  const display = target === 'windowed' ? undefined : target;
  // Stream/lower-thirds sent purely over NDI has no reason to show a window on screen at all — NDI
  // reads the rendered frames straight off webContents. A visible window here is only needed for
  // the OBS/vMix Window Capture workflow, which has to find an actual on-screen window to grab.
  const hidden = config.role === 'stream' && !display && !!config.ndiEnabled;
  // A window pinned to a display is a projector/stage feed, so it covers that screen edge to edge.
  // Dev keeps it framed and windowed by default so a single-monitor dev machine isn't taken over
  // by it; SANCTUARY_FULLSCREEN_OUTPUTS=1 opts back in for testing the real projector behaviour.
  const wantsFullScreen = !!display && (!isDev || process.env.SANCTUARY_FULLSCREEN_OUTPUTS === '1');

  const win = new BrowserWindow({
    // Exactly the target display's bounds, with no inset — the old +40 offset pushed the window
    // off the bottom-right of the screen it was meant to fill, which is what showed through as a
    // "windowed" audience output whenever the fullscreen flag below didn't take effect.
    x: display ? display.bounds.x : undefined,
    y: display ? display.bounds.y : undefined,
    width: display ? display.bounds.width : 960,
    height: display ? display.bounds.height : 540,
    frame: !wantsFullScreen,
    show: !hidden,
    skipTaskbar: hidden,
    autoHideMenuBar: true,
    backgroundColor: config.role === 'stream' ? undefined : '#000000',
    transparent: config.role === 'stream',
    title: `Sanctuary — ${config.name}`,
    icon: appIconPath,
    webPreferences: {
      preload: path.join(__dirname, 'outputPreload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      autoplayPolicy: 'no-user-gesture-required',
      // Keeps rendering (animations, lyric transitions) at full rate while hidden — a backgrounded
      // renderer is throttled by default, which would make the NDI-only feed above stutter.
      backgroundThrottling: false,
      // See createControlWindow's webSecurity comment — output windows load output.html from the
      // same Vite dev server in dev, so they need the same relaxation to play file:// media there.
      webSecurity: !isDev,
    },
  });

  if (wantsFullScreen && display) {
    // Windows doesn't reliably honour `fullscreen: true` passed to the BrowserWindow constructor
    // when the window is also being positioned onto another display: it lands windowed, or
    // fullscreens the primary screen instead. Re-asserting the bounds and then the flag on the
    // live window is the order that actually sticks, and doing it again once the page is ready
    // covers the case where Chromium resizes the window back during its first layout.
    const goFullScreen = () => {
      if (win.isDestroyed() || win.isFullScreen()) return;
      win.setBounds(display.bounds);
      win.setFullScreen(true);
    };
    goFullScreen();
    win.once('ready-to-show', goFullScreen);
  }

  const query = `?role=${config.role}&outputId=${encodeURIComponent(config.id)}&chroma=${encodeURIComponent(config.chromaKey)}`;
  loadRendererPage(win, 'output', query);

  win.on('closed', () => {
    // Guard against a stale close: if a reassignment already replaced this map entry with a newer
    // window for the same config.id (see syncOutputWindows), this late 'closed' must not delete it.
    if (outputWindows.get(config.id) === win) {
      outputWindows.delete(config.id);
      outputWindowTargets.delete(config.id);
    }
    notifyOutputStatus();
  });
  win.webContents.on('did-finish-load', () => {
    win.webContents.send(Channels.ProgramStateUpdate, lastProgramState);
    notifyOutputStatus();
  });
  // Same reasoning as the control window's handler above — a GPU/renderer crash on an output
  // window leaves a blank/frozen projector or stream feed with nothing able to recover it from
  // inside the page. Destroying and letting the next syncOutputWindows() pass recreate it on the
  // same target is the only real fix, and is exactly what already happens for a manually closed
  // window, so no new code path is needed beyond triggering that pass.
  win.webContents.on('render-process-gone', (_e, details) => {
    logFatal(`output window ${config.id} (${config.name}) render-process-gone`, details.reason);
    if (outputWindows.get(config.id) === win) {
      if (!win.isDestroyed()) win.destroy();
      outputWindows.delete(config.id);
      outputWindowTargets.delete(config.id);
      syncOutputWindows();
    }
  });

  outputWindows.set(config.id, win);
  outputWindowTargets.set(config.id, windowTargetKey(config, target));
}

/** Identifies "what this window should currently be" — which display (or 'windowed'), plus
 *  whether it should be hidden — so syncOutputWindows can tell a real change (move to a different
 *  display, or an NDI toggle that flips visibility) apart from "nothing to do". */
function windowTargetKey(config: OutputConfig, target: Electron.Display | 'windowed'): string {
  const base = target === 'windowed' ? 'windowed' : String(target.id);
  const hidden = config.role === 'stream' && target === 'windowed' && !!config.ndiEnabled;
  return hidden ? `${base}:hidden` : base;
}

/** Reconciles running output windows against the persisted OutputConfig list and the currently
 *  connected displays: opens/closes/moves as needed. Called on config changes AND on every
 *  display-added/display-removed, so plugging in a projector sends output there automatically and
 *  unplugging it closes that window, with no manual re-assignment required. */
function syncOutputWindows() {
  const configs = store.get('outputConfigs');
  const configById = new Map(configs.map((c) => [c.id, c]));
  const targets = resolveOutputTargets(configs);

  for (const [id, win] of outputWindows) {
    const config = configById.get(id);
    const target = targets.get(id);
    const current = outputWindowTargets.get(id);
    const wantedKey = target !== undefined && config ? windowTargetKey(config, target) : undefined;
    // No longer wanted, moved to a different display, or an NDI toggle flipped its visibility.
    // win.close() is async, so the map is updated here too — otherwise the create pass below would
    // still see this (closing) window as "already open" and skip reopening it on the new target.
    if (wantedKey !== current) {
      win.close();
      outputWindows.delete(id);
      outputWindowTargets.delete(id);
    }
  }
  for (const config of configs) {
    const target = targets.get(config.id);
    if (target !== undefined && !outputWindows.has(config.id)) {
      createOutputWindow(config, target);
    }
  }
  notifyOutputStatus();
  void syncNdiSender();
}

/** Starts/stops the NDI sender to track the 'stream' output's own enabled/ndiEnabled flags and the
 *  existence of its window — called after every syncOutputWindows so it always reflects current
 *  settings, whether they changed via Settings → Outputs or the output window itself just closed. */
function syncNdiSender() {
  const configs = store.get('outputConfigs');
  const streamConfig = configs.find((c) => c.role === 'stream');
  const win = streamConfig ? outputWindows.get(streamConfig.id) : undefined;
  if (streamConfig?.enabled && streamConfig.ndiEnabled && win) {
    return startNdiSender(win, `Sanctuary — ${streamConfig.name}`);
  }
  return stopNdiSender();
}

app.whenReady().then(() => {
  createControlWindow();
  syncOutputWindows();
  startStreamEmbedServer();
  initAutoUpdater(() => controlWindow);

  // Projector/monitor plugged or unplugged — re-run the same reconciliation Settings → Outputs
  // triggers, so program/stage outputs auto-claim a newly connected display (or let go of one
  // that just disappeared) without the user touching anything.
  screen.on('display-added', syncOutputWindows);
  screen.on('display-removed', syncOutputWindows);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createControlWindow();
      syncOutputWindows();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  void stopNdiSender();
});

// ---- IPC handlers ----

ipcMain.handle(Channels.GetLibrary, () => getLibrary());

ipcMain.handle(Channels.SaveSongs, (_e, songs) => {
  store.set('songs', songs);
  return true;
});
ipcMain.handle(Channels.SaveMedia, (_e, media) => {
  store.set('media', media);
  return true;
});
ipcMain.handle(Channels.SavePlaylists, (_e, playlists) => {
  store.set('playlists', playlists);
  return true;
});
ipcMain.handle(Channels.SaveTemplates, (_e, templates) => {
  store.set('templates', templates);
  return true;
});
ipcMain.handle(Channels.SavePresentations, (_e, presentations) => {
  store.set('presentations', presentations);
  return true;
});
ipcMain.handle(Channels.SaveOutputConfigs, (_e, outputConfigs: OutputConfig[]) => {
  store.set('outputConfigs', outputConfigs);
  syncOutputWindows();
  return true;
});
ipcMain.handle(Channels.SaveLogoMediaId, (_e, logoMediaId: string | null) => {
  store.set('logoMediaId', logoMediaId);
  return true;
});
ipcMain.handle(Channels.SaveStreamPreviewSource, (_e, source: string | null) => {
  store.set('streamPreviewSource', source);
  return true;
});

ipcMain.handle(Channels.ExportLibrary, async () => {
  if (!controlWindow) return { ok: false, error: 'No control window' };
  const result = await dialog.showSaveDialog(controlWindow, {
    title: 'Export library backup',
    defaultPath: `sanctuary-backup-${new Date().toISOString().slice(0, 10)}.sanctuarybackup`,
    filters: [{ name: 'Sanctuary backup', extensions: ['sanctuarybackup'] }],
  });
  if (result.canceled || !result.filePath) return { ok: false };
  try {
    const { warnings } = await exportLibrary(result.filePath, getLibrary());
    return { ok: true, path: result.filePath, warnings };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
});

ipcMain.handle(Channels.ImportLibrary, async () => {
  if (!controlWindow) return { ok: false, error: 'No control window' };
  const result = await dialog.showOpenDialog(controlWindow, {
    title: 'Import library backup',
    properties: ['openFile'],
    filters: [
      { name: 'Sanctuary backup', extensions: ['sanctuarybackup'] },
      { name: 'All files', extensions: ['*'] },
    ],
  });
  if (result.canceled || !result.filePaths.length) return { ok: false };
  const { library, warnings, error } = await importLibrary(result.filePaths[0]);
  if (error || !library) return { ok: false, error };
  store.store = library;
  // The restored outputConfigs may differ from what's currently running (different roles/displays
  // enabled) — reconcile output windows against the newly-stored config immediately rather than
  // waiting for the next unrelated change to trigger it.
  syncOutputWindows();
  return { ok: true, library, warnings };
});

ipcMain.handle(Channels.GetAppVersion, () => app.getVersion());

ipcMain.handle(Channels.CheckForUpdates, () => checkForUpdates());

ipcMain.handle(Channels.PickMediaFiles, async () => {
  if (!controlWindow) return { items: [], warnings: [] };
  const result = await dialog.showOpenDialog(controlWindow, {
    title: 'Add media',
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] },
      { name: 'Videos', extensions: ['mp4', 'webm', 'mov', 'mkv'] },
    ],
  });
  if (result.canceled) return { items: [], warnings: [] };

  const items: MediaItem[] = [];
  const warnings: string[] = [];

  for (const filePath of result.filePaths) {
    const ext = path.extname(filePath).toLowerCase();
    const isVideo = ['.mp4', '.webm', '.mov', '.mkv'].includes(ext);
    const name = path.basename(filePath);
    let resolvedPath = filePath;

    if (isVideo) {
      // Electron/Chromium only decodes h264/vp8/vp9/av1 — anything else (HEVC above all, the
      // default on iPhone recordings) renders blank with no visual signal. Transcode proactively
      // so a volunteer never has to know or care what codec their phone used.
      const probe = await probeVideoStreams(filePath);
      const mustConvert = needsTranscode(probe);
      console.log(
        `[media-transcode] ${name}: video=${probe.videoCodec ?? '(null)'} profile=${probe.videoProfile ?? '(none)'} pix_fmt=${probe.pixFmt ?? '(none)'} audio=${probe.audioCodec ?? '(none)'} needsTranscode=${mustConvert}`
      );
      if (mustConvert) {
        try {
          resolvedPath = await transcodeToH264(filePath);
          console.log(`[media-transcode] ${name}: converted -> ${resolvedPath}`);
        } catch (err) {
          console.error(`[media-transcode] ${name}: FAILED`, err);
          warnings.push(`${name}: couldn't convert (${probe.videoCodec ?? 'unreadable'}) — ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }

    items.push({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name,
      type: isVideo ? 'video' : 'image',
      filePath: pathToFileURL(resolvedPath).href,
      addedAt: Date.now(),
    });
  }

  return { items, warnings };
});

ipcMain.handle(Channels.ImportSongsFiles, async () => {
  if (!controlWindow) return { songs: [], errors: ['No control window'] };
  const result = await dialog.showOpenDialog(controlWindow, {
    title: 'Import songs',
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'Song files', extensions: ['xml', 'csv', 'txt', 'cho', 'chordpro', 'usr'] },
      { name: 'All files', extensions: ['*'] },
    ],
  });
  if (result.canceled) return { songs: [], errors: [] };
  const songs = [];
  const errors: string[] = [];
  for (const filePath of result.filePaths) {
    const r = importSongFile(filePath);
    songs.push(...r.songs);
    errors.push(...r.errors);
  }
  return { songs, errors };
});

ipcMain.handle(Channels.ImportSongsFolder, async () => {
  if (!controlWindow) return { songs: [], errors: ['No control window'] };
  const result = await dialog.showOpenDialog(controlWindow, {
    title: 'Import songs from folder',
    properties: ['openDirectory'],
  });
  if (result.canceled || result.filePaths.length === 0) return { songs: [], errors: [] };
  return importSongsFromFolder(result.filePaths[0]);
});

ipcMain.handle(Channels.ImportEasyWorshipDatabase, async () => {
  if (!controlWindow) return { songs: [], errors: ['No control window'] };
  const result = await dialog.showOpenDialog(controlWindow, {
    title: 'Import EasyWorship song database',
    properties: ['openFile'],
    filters: [
      { name: 'EasyWorship database', extensions: ['db', 'sdf', 'ewdb'] },
      { name: 'All files', extensions: ['*'] },
    ],
  });
  if (result.canceled || result.filePaths.length === 0) return { songs: [], errors: [] };
  return importEasyWorshipDatabase(result.filePaths[0]);
});

ipcMain.handle(Channels.ImportPresentation, async () => {
  if (!controlWindow) return { error: 'No control window' };
  const result = await dialog.showOpenDialog(controlWindow, {
    title: 'Import PowerPoint presentation',
    properties: ['openFile'],
    filters: [{ name: 'PowerPoint', extensions: ['pptx', 'ppt'] }],
  });
  if (result.canceled || result.filePaths.length === 0) return {};
  return importPresentation(result.filePaths[0]);
});

ipcMain.handle(Channels.GoLive, (_e, state: ProgramState) => {
  lastProgramState = state;
  for (const win of outputWindows.values()) {
    win.webContents.send(Channels.ProgramStateUpdate, state);
  }
  updateRemoteState(state);
  return true;
});

ipcMain.handle(Channels.ClearLive, () => {
  lastProgramState = { current: { kind: 'blank' } };
  for (const win of outputWindows.values()) {
    win.webContents.send(Channels.ProgramStateUpdate, lastProgramState);
  }
  updateRemoteState(lastProgramState);
  return true;
});

ipcMain.handle(Channels.RemoteStart, async () => {
  await startRemoteServer((type: RemoteActionType, itemId?: string) => {
    controlWindow?.webContents.send(Channels.RemoteAction, type, itemId);
  });
  updateRemoteState(lastProgramState);
  return getRemoteStatusWithQr();
});

ipcMain.handle(Channels.RemoteStop, () => {
  stopRemoteServer();
  return true;
});

ipcMain.handle(Channels.RemoteGetStatus, () => getRemoteStatusWithQr());

ipcMain.handle(Channels.RemoteQueueUpdate, (_e, items: RemoteQueueItem[]) => {
  updateRemoteQueue(items);
  return true;
});

ipcMain.handle(Channels.ListDisplays, () => {
  const primaryId = screen.getPrimaryDisplay().id;
  return screen.getAllDisplays().map((d) => ({
    id: d.id,
    label: `${d.size.width}x${d.size.height}${d.id === primaryId ? ' (Primary)' : ''}`,
    isPrimary: d.id === primaryId,
  }));
});

ipcMain.handle(Channels.SyncOutputWindows, () => {
  syncOutputWindows();
  return true;
});

ipcMain.handle(Channels.GetOutputStatus, () => computeOutputStatuses());

ipcMain.handle(Channels.BibleGetTranslations, () => TRANSLATIONS);

ipcMain.handle(Channels.BibleGetBooks, (_e, translationCode: string) => getBooks(translationCode));

ipcMain.handle(Channels.BibleGetChapterCount, (_e, translationCode: string, book: string) =>
  getChapterCount(translationCode, book)
);

ipcMain.handle(Channels.BibleGetChapterVerses, (_e, translationCode: string, book: string, chapter: number) =>
  getChapterVerses(translationCode, book, chapter)
);

ipcMain.handle(Channels.BibleSearch, (_e, translationCode: string, query: string) =>
  searchVerses(translationCode, query)
);

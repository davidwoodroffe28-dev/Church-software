// Type contract for window.api (control window) and window.outputApi (output windows).
// Defined independently of the electron module so the renderer (Vite/browser TS project) can
// import these types without pulling in the electron-targeted tsconfig.
import type {
  BibleVerse,
  LibraryData,
  MediaItem,
  OutputConfig,
  Playlist,
  Presentation,
  ProgramState,
  Song,
  Template,
} from './types';

export interface DisplayInfo {
  id: number;
  label: string;
  isPrimary: boolean;
}

export interface OutputStatus {
  id: string;
  open: boolean;
}

export interface RemoteStatus {
  running: boolean;
  url: string | null;
  qrDataUrl: string | null;
}

export type RemoteActionType = 'next' | 'prev' | 'black' | 'clear' | 'stage' | 'goLive';

/** One row in the remote page's queue list — deliberately just enough to render and tap, not a
 *  full PlaylistItem (media refs, Bible references, etc. mean nothing to the phone). */
export interface RemoteQueueItem {
  id: string;
  label: string;
  type: string;
  isLive: boolean;
  isStaged: boolean;
}

export interface ImportResult {
  presentation?: Presentation;
  error?: string;
  warning?: string;
}

export interface SongImportResult {
  songs: Song[];
  errors: string[];
}

export interface EasyWorshipImportResult {
  songs: Song[];
  errors: string[];
  warning?: string;
}

export interface BackupExportResult {
  ok: boolean;
  path?: string;
  warnings?: string[];
  error?: string;
}

export interface BackupImportResult {
  ok: boolean;
  library?: LibraryData;
  warnings?: string[];
  error?: string;
}

/** Mirrors electron-updater's own event sequence (see electron/autoUpdate.ts) so the renderer can
 *  show real progress without importing electron-updater's own types into the browser-targeted
 *  renderer build. */
export type UpdateStatus =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'available'; version: string }
  | { state: 'not-available' }
  | { state: 'downloading'; percent: number }
  | { state: 'downloaded'; version: string }
  | { state: 'error'; message: string };

export interface ControlApi {
  library: {
    get: () => Promise<LibraryData>;
    saveSongs: (songs: Song[]) => Promise<boolean>;
    saveMedia: (media: MediaItem[]) => Promise<boolean>;
    savePlaylists: (playlists: Playlist[]) => Promise<boolean>;
    saveTemplates: (templates: Template[]) => Promise<boolean>;
    savePresentations: (presentations: Presentation[]) => Promise<boolean>;
    saveOutputConfigs: (configs: OutputConfig[]) => Promise<boolean>;
    saveLogoMediaId: (mediaId: string | null) => Promise<boolean>;
    saveStreamPreviewSource: (source: string | null) => Promise<boolean>;
  };
  backup: {
    /** Opens a save dialog and writes the whole library (plus bundled copies of every local
     *  media/PDF file it references) to a single .sanctuarybackup file. */
    export: () => Promise<BackupExportResult>;
    /** Opens an open-file dialog and, if confirmed, replaces the current library wholesale with
     *  the backup's contents. Destructive — the caller must confirm with the person first. */
    import: () => Promise<BackupImportResult>;
  };
  app: {
    getVersion: () => Promise<string>;
    /** Manually triggers an update check (a no-op outside a packaged build) — the same check also
     *  runs automatically shortly after launch. */
    checkForUpdates: () => Promise<UpdateStatus>;
    onUpdateStatus: (cb: (status: UpdateStatus) => void) => () => void;
  };
  dialogs: {
    pickMediaFiles: () => Promise<{ items: MediaItem[]; warnings: string[] }>;
  };
  songs: {
    importFiles: () => Promise<SongImportResult>;
    importFolder: () => Promise<SongImportResult>;
    importEasyWorship: () => Promise<EasyWorshipImportResult>;
  };
  presentations: {
    import: () => Promise<ImportResult>;
  };
  live: {
    goLive: (state: ProgramState) => Promise<boolean>;
    clear: () => Promise<boolean>;
  };
  displays: {
    list: () => Promise<DisplayInfo[]>;
    sync: () => Promise<boolean>;
    getStatus: () => Promise<OutputStatus[]>;
    onStatus: (cb: (statuses: OutputStatus[]) => void) => () => void;
  };
  bible: {
    getTranslations: () => Promise<{ code: string; name: string }[]>;
    getBooks: (translationCode: string) => Promise<string[]>;
    getChapterCount: (translationCode: string, book: string) => Promise<number>;
    getChapterVerses: (translationCode: string, book: string, chapter: number) => Promise<BibleVerse[]>;
    search: (translationCode: string, query: string) => Promise<BibleVerse[]>;
  };
  remote: {
    start: () => Promise<RemoteStatus>;
    stop: () => Promise<boolean>;
    getStatus: () => Promise<RemoteStatus>;
    onAction: (cb: (type: RemoteActionType, itemId?: string) => void) => () => void;
    /** Pushes the current schedule to the remote page's queue list — called whenever the service
     *  list, staged item, or live item changes, not just when the audience output changes. */
    pushQueue: (items: RemoteQueueItem[]) => Promise<boolean>;
  };
}

export interface OutputApi {
  onProgramState: (cb: (state: ProgramState) => void) => () => void;
}

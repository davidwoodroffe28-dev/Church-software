// Library backup/export-import. Everything this app persists lives in one electron-store JSON
// file on one machine (see store.ts) — if that laptop's disk dies or gets wiped, the church loses
// its whole song/media library with no recovery path. This gives Settings → Backup an "export to a
// single file" / "restore from a file" pair, so the library can live on a USB stick, cloud-synced
// folder, or email attachment instead of only ever existing on the booth laptop.
//
// A backup isn't just the JSON: MediaItem.filePath (and Template.background.value for an
// image/video theme background, and Presentation.pdfPath for a LibreOffice-converted deck) are
// file:// URLs that can point anywhere on disk — including a USB stick or Downloads folder outside
// this app's own control, since PickMediaFiles never copies the originals in. A JSON-only export
// would silently break every one of those references the moment the original file moves or the
// backup is restored onto a different machine. So export bundles the actual file bytes into the
// zip, and import copies them back out into a durable folder under userData, rewriting every
// reference to point there — the same "own a durable copy, don't just remember a path" approach
// mediaTranscode.ts and presentations.ts already use for converted video/PDF output.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { app } from 'electron';
import JSZip from 'jszip';
import type { LibraryData, MediaItem, Presentation, Template } from '@shared/types';

const BACKUP_FORMAT_VERSION = 1;

interface BackupManifest {
  formatVersion: number;
  exportedAt: number;
  appVersion: string;
}

function isFileUrl(value: string | undefined | null): value is string {
  return !!value && value.startsWith('file://');
}

export interface ExportResult {
  warnings: string[];
}

/** Builds the backup zip and writes it to destPath. Takes the library explicitly (rather than
 *  reading electron-store itself) so this module has no dependency on the live store singleton —
 *  callers pass getLibrary() in, which also keeps this testable with plain data, no Electron
 *  runtime beyond app.getPath/app.getVersion required. */
export async function exportLibrary(destPath: string, library: LibraryData): Promise<ExportResult> {
  const warnings: string[] = [];
  const zip = new JSZip();
  const assetsFolder = zip.folder('assets')!;

  // Original absolute filesystem path -> assigned zip-relative path ("assets/0007-name.ext"). A
  // Map keyed by the resolved fs path (not the raw file:// string) so two references that happen
  // to spell the same URL differently still dedupe, and a file is only ever read/zipped once even
  // if several songs/themes point at it.
  const assetMap = new Map<string, string>();
  let counter = 0;

  function registerAsset(fileUrl: string): string | null {
    let absPath: string;
    try {
      absPath = fileURLToPath(fileUrl);
    } catch {
      warnings.push(`Skipped a reference that isn't a local file path: ${fileUrl}`);
      return null;
    }
    const existing = assetMap.get(absPath);
    if (existing) return existing;
    if (!fs.existsSync(absPath)) {
      warnings.push(`File no longer exists on disk, skipped: ${absPath}`);
      return null;
    }
    counter += 1;
    const safeName = `${String(counter).padStart(4, '0')}-${path.basename(absPath)}`;
    const relPath = `assets/${safeName}`;
    assetMap.set(absPath, relPath);
    assetsFolder.file(safeName, fs.readFileSync(absPath));
    return relPath;
  }

  // Leaves the original string in place when a file can't be bundled (missing, or not a local
  // path) rather than dropping the field — a dangling reference here is no worse than what the
  // library already has today, and keeping the string preserves context for troubleshooting.
  function rewrite(fileUrl: string | undefined): string | undefined {
    if (!isFileUrl(fileUrl)) return fileUrl;
    return registerAsset(fileUrl) ?? fileUrl;
  }

  const media: MediaItem[] = library.media.map((m) => ({ ...m, filePath: rewrite(m.filePath) ?? m.filePath }));
  const presentations: Presentation[] = library.presentations.map((p) =>
    p.mode === 'pdf' && p.pdfPath ? { ...p, pdfPath: rewrite(p.pdfPath) } : p
  );
  // Template.background.value for an 'image'/'video' background is literally a MediaItem.filePath
  // copied at theme-creation time (see ThemeEditor.tsx) — same rewrite, applied independently in
  // case the theme has since outlived the media item it was pointed at.
  const templates: Template[] = library.templates.map((t) => {
    if (t.background.type === 'color') return t;
    const rel = rewrite(t.background.value);
    return rel ? { ...t, background: { ...t.background, value: rel } } : t;
  });

  const payload: LibraryData = { ...library, media, presentations, templates };
  const manifest: BackupManifest = {
    formatVersion: BACKUP_FORMAT_VERSION,
    exportedAt: Date.now(),
    appVersion: app.getVersion(),
  };

  zip.file('manifest.json', JSON.stringify(manifest, null, 2));
  zip.file('library.json', JSON.stringify(payload, null, 2));

  const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  fs.writeFileSync(destPath, buffer);
  return { warnings };
}

function restoreDir(): string {
  const dir = path.join(app.getPath('userData'), 'restored-assets', String(Date.now()));
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** Loose structural check before anything touches the live store — a corrupt or unrelated file
 *  shouldn't be able to wipe out a working library just because it unzipped and parsed as JSON. */
function isPlausibleLibrary(value: unknown): value is LibraryData {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    Array.isArray(v.songs) &&
    Array.isArray(v.media) &&
    Array.isArray(v.playlists) &&
    Array.isArray(v.templates) &&
    Array.isArray(v.presentations) &&
    Array.isArray(v.outputConfigs)
  );
}

export interface ImportResult {
  library?: LibraryData;
  warnings: string[];
  error?: string;
}

/** Reads a backup produced by exportLibrary() and extracts its bundled assets into a durable local
 *  folder under userData, rewriting every reference to point there. Returns the resolved library
 *  rather than writing it to electron-store itself (same reasoning as exportLibrary above) — the
 *  caller (main.ts) does `store.store = result.library`, since actually replacing the live library
 *  is a one-line, very deliberately destructive action worth keeping visible at the call site
 *  rather than buried in here. */
export async function importLibrary(srcPath: string): Promise<ImportResult> {
  const warnings: string[] = [];
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(fs.readFileSync(srcPath));
  } catch (err) {
    return { warnings, error: `Couldn't read this as a Sanctuary backup: ${err instanceof Error ? err.message : String(err)}` };
  }

  const libraryEntry = zip.file('library.json');
  if (!libraryEntry) {
    return { warnings, error: 'This file is not a Sanctuary backup (missing library.json).' };
  }

  let library: LibraryData;
  try {
    const parsed: unknown = JSON.parse(await libraryEntry.async('text'));
    if (!isPlausibleLibrary(parsed)) {
      return { warnings, error: "This backup's library.json is missing expected data — nothing was changed." };
    }
    library = parsed;
  } catch (err) {
    return { warnings, error: `Backup's library.json is corrupt: ${err instanceof Error ? err.message : String(err)}` };
  }

  const outDir = restoreDir();
  // zip-relative path -> restored file:// URL, so an asset referenced by several library entries
  // (e.g. a media item and the theme built from it) is only extracted to disk once.
  const resolvedAssets = new Map<string, string>();

  async function resolveAsset(relPath: string | undefined): Promise<string | undefined> {
    if (!relPath || !relPath.startsWith('assets/')) return relPath;
    const cached = resolvedAssets.get(relPath);
    if (cached) return cached;
    const entry = zip.file(relPath);
    if (!entry) {
      warnings.push(`Backup referenced a missing file: ${relPath}`);
      return relPath;
    }
    const destFile = path.join(outDir, path.basename(relPath));
    fs.writeFileSync(destFile, await entry.async('nodebuffer'));
    const url = pathToFileURL(destFile).href;
    resolvedAssets.set(relPath, url);
    return url;
  }

  for (const m of library.media) {
    m.filePath = (await resolveAsset(m.filePath)) ?? m.filePath;
  }
  for (const p of library.presentations) {
    if (p.mode === 'pdf' && p.pdfPath) p.pdfPath = await resolveAsset(p.pdfPath);
  }
  for (const t of library.templates) {
    if (t.background.type !== 'color') {
      const resolved = await resolveAsset(t.background.value);
      if (resolved) t.background.value = resolved;
    }
  }

  return { library, warnings };
}

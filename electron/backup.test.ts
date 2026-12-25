import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { LibraryData } from '@shared/types';
import { exportLibrary, importLibrary } from './backup';

// backup.ts only touches Electron via app.getPath('userData') (for importLibrary's restore
// folder) and app.getVersion() (for the manifest) — everything else is plain fs/JSZip, so a
// minimal mock is enough to run it as ordinary Node code, with no real Electron runtime involved.
// vi.mock calls are hoisted above all imports by vitest's transform, so this takes effect for the
// `import './backup'` above despite appearing after it in source order.
let userDataDir: string;
vi.mock('electron', () => ({
  app: {
    getPath: (_name: string) => userDataDir,
    getVersion: () => '9.9.9-test',
  },
}));

function emptyLibrary(): LibraryData {
  return {
    songs: [],
    media: [],
    playlists: [],
    templates: [],
    presentations: [],
    outputConfigs: [],
    logoMediaId: null,
    streamPreviewSource: null,
  };
}

describe('exportLibrary / importLibrary', () => {
  let workDir: string;

  beforeEach(() => {
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sanctuary-backup-test-'));
    userDataDir = path.join(workDir, 'userData');
    fs.mkdirSync(userDataDir, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(workDir, { recursive: true, force: true });
  });

  it('round-trips a library with no local file references', async () => {
    const library = emptyLibrary();
    library.songs.push({
      id: 's1',
      title: 'Amazing Grace',
      sections: [{ id: 'sec1', label: 'Verse 1', text: 'Amazing grace' }],
      sequence: ['sec1'],
      createdAt: 1,
      updatedAt: 1,
    });

    const zipPath = path.join(workDir, 'backup.sanctuarybackup');
    const exportResult = await exportLibrary(zipPath, library);
    expect(exportResult.warnings).toEqual([]);
    expect(fs.existsSync(zipPath)).toBe(true);

    const importResult = await importLibrary(zipPath);
    expect(importResult.error).toBeUndefined();
    expect(importResult.library?.songs).toEqual(library.songs);
  });

  it('bundles a referenced media file into the zip and restores it to a real, readable local copy', async () => {
    const sourceDir = path.join(workDir, 'originals');
    fs.mkdirSync(sourceDir);
    const imagePath = path.join(sourceDir, 'background.png');
    fs.writeFileSync(imagePath, Buffer.from('fake-png-bytes'));

    const library = emptyLibrary();
    library.media.push({
      id: 'm1',
      name: 'background.png',
      type: 'image',
      filePath: pathToFileURL(imagePath).href,
      addedAt: 1,
    });

    const zipPath = path.join(workDir, 'backup.sanctuarybackup');
    await exportLibrary(zipPath, library);

    // Prove the backup is self-contained: delete the original file before importing, so the only
    // way the restored reference can work is if the bytes were actually copied into the zip.
    fs.rmSync(imagePath);

    const importResult = await importLibrary(zipPath);
    expect(importResult.warnings).toEqual([]);
    const restoredUrl = importResult.library!.media[0].filePath;
    expect(restoredUrl).toMatch(/^file:\/\//);
    expect(fs.readFileSync(fileURLToPath(restoredUrl), 'utf-8')).toBe('fake-png-bytes');
  });

  it('dedupes a file referenced by both a media item and a theme background', async () => {
    const sourceDir = path.join(workDir, 'originals');
    fs.mkdirSync(sourceDir);
    const imagePath = path.join(sourceDir, 'shared.jpg');
    fs.writeFileSync(imagePath, 'shared-bytes');
    const fileUrl = pathToFileURL(imagePath).href;

    const library = emptyLibrary();
    library.media.push({ id: 'm1', name: 'shared.jpg', type: 'image', filePath: fileUrl, addedAt: 1 });
    library.templates.push({
      id: 't1',
      name: 'Theme with shared bg',
      background: { type: 'image', value: fileUrl },
      fontFamily: 'serif',
      fontSize: 48,
      textColor: '#fff',
      textAlign: 'center',
      lowerThird: false,
    });

    const zipPath = path.join(workDir, 'backup.sanctuarybackup');
    await exportLibrary(zipPath, library);

    const importResult = await importLibrary(zipPath);
    // Both references should resolve to the exact same restored file, not two separate copies.
    expect(importResult.library!.templates[0].background.value).toBe(importResult.library!.media[0].filePath);
  });

  it("skips (with a warning) a referenced file that no longer exists, instead of throwing", async () => {
    const library = emptyLibrary();
    library.media.push({
      id: 'm1',
      name: 'missing.png',
      type: 'image',
      filePath: pathToFileURL(path.join(workDir, 'does-not-exist.png')).href,
      addedAt: 1,
    });

    const zipPath = path.join(workDir, 'backup.sanctuarybackup');
    const exportResult = await exportLibrary(zipPath, library);
    expect(exportResult.warnings.length).toBe(1);

    const importResult = await importLibrary(zipPath);
    // The original (now-dangling) file:// string is left in place rather than dropped.
    expect(importResult.library!.media[0].filePath).toBe(library.media[0].filePath);
  });

  it('rejects a file that is not a Sanctuary backup instead of corrupting the current library', async () => {
    const notABackup = path.join(workDir, 'not-a-backup.sanctuarybackup');
    fs.writeFileSync(notABackup, 'this is not a zip file at all');
    const result = await importLibrary(notABackup);
    expect(result.library).toBeUndefined();
    expect(result.error).toBeTruthy();
  });

  it('rejects a zip whose library.json is missing expected arrays', async () => {
    const JSZip = (await import('jszip')).default;
    const zip = new JSZip();
    zip.file('library.json', JSON.stringify({ songs: 'not-an-array' }));
    const buffer = await zip.generateAsync({ type: 'nodebuffer' });
    const badPath = path.join(workDir, 'bad.sanctuarybackup');
    fs.writeFileSync(badPath, buffer);

    const result = await importLibrary(badPath);
    expect(result.library).toBeUndefined();
    expect(result.error).toMatch(/missing expected data/i);
  });
});

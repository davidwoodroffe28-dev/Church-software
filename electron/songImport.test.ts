import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  parsePlainTextSong,
  parseOpenSongXml,
  parseOpenLyricsXml,
  parseCsvSongs,
  importSongFile,
  importSongsFromFolder,
} from './songImport';

describe('parsePlainTextSong', () => {
  it('splits on [Verse]/[Chorus]-style headers', () => {
    const song = parsePlainTextSong('[Verse 1]\nAmazing grace\n\n[Chorus]\nHow sweet the sound', 'Amazing Grace');
    expect(song.sections.map((s) => s.label)).toEqual(['Verse 1', 'Chorus']);
    expect(song.sections[0].text).toBe('Amazing grace');
    expect(song.sections[1].text).toBe('How sweet the sound');
  });

  it('falls back to blank-line-separated blocks, numbered, when there are no headers', () => {
    const song = parsePlainTextSong('Line one\nLine two\n\nLine three', 'Untitled');
    expect(song.sections.map((s) => s.label)).toEqual(['Verse 1', 'Verse 2']);
    expect(song.sections[1].text).toBe('Line three');
  });

  it('strips CCLI/copyright metadata lines', () => {
    const song = parsePlainTextSong('CCLI Song # 123456\n© 2020 Someone\nUsed by permission.\n\nReal lyric line', 'Song');
    const allText = song.sections.map((s) => s.text).join('\n');
    expect(allText).not.toMatch(/CCLI|©|permission/i);
    expect(allText).toContain('Real lyric line');
  });

  it('strips inline chord tokens like [G] but keeps section-header tokens', () => {
    const song = parsePlainTextSong('[Verse 1]\n[G]Amazing [D]grace', 'Song');
    expect(song.sections[0].label).toBe('Verse 1');
    expect(song.sections[0].text).toBe('Amazing grace');
  });

  it('falls back to a single empty Verse 1 section for blank input rather than no sections', () => {
    const song = parsePlainTextSong('   \n\n  ', 'Empty');
    expect(song.sections).toHaveLength(1);
    expect(song.sections[0].label).toBe('Verse 1');
    expect(song.sections[0].text).toBe('');
  });

  it('numbers repeated header words (Verse 1, Verse 2) from the explicit digit, not just order', () => {
    const song = parsePlainTextSong('[V1]\nfirst\n[V2]\nsecond', 'Song');
    expect(song.sections.map((s) => s.label)).toEqual(['Verse 1', 'Verse 2']);
  });
});

describe('parseCsvSongs', () => {
  it('parses title,author,lyrics columns', () => {
    const csv = 'title,author,lyrics\n"My Song","Jane Doe","Verse one text"';
    const songs = parseCsvSongs(csv);
    expect(songs).toHaveLength(1);
    expect(songs[0].title).toBe('My Song');
    expect(songs[0].author).toBe('Jane Doe');
    expect(songs[0].sections[0].text).toBe('Verse one text');
  });

  it('handles quoted fields with embedded commas and escaped quotes', () => {
    const csv = 'title,lyrics\n"Song, Title","He said ""hello"" to me"';
    const songs = parseCsvSongs(csv);
    expect(songs[0].title).toBe('Song, Title');
    expect(songs[0].sections[0].text).toBe('He said "hello" to me');
  });

  it('returns empty when required columns are missing', () => {
    expect(parseCsvSongs('name,words\nfoo,bar')).toEqual([]);
  });

  it('skips rows with no title', () => {
    const csv = 'title,lyrics\n,"some lyrics"\nReal Title,"more lyrics"';
    const songs = parseCsvSongs(csv);
    expect(songs).toHaveLength(1);
    expect(songs[0].title).toBe('Real Title');
  });
});

describe('parseOpenSongXml', () => {
  it('parses a genuine OpenSong-style <song><lyrics> file and strips chord lines', () => {
    const xml = `<song><title>Amazing Grace</title><author>John Newton</author><lyrics>[V1]\n.G       D\nAmazing grace</lyrics></song>`;
    const song = parseOpenSongXml(xml, 'fallback');
    expect(song).not.toBeNull();
    expect(song!.title).toBe('Amazing Grace');
    expect(song!.author).toBe('John Newton');
    expect(song!.sections[0].label).toBe('Verse 1');
    expect(song!.sections[0].text).toBe('Amazing grace');
  });

  it('returns null when there is no top-level <lyrics> (not OpenSong-shaped)', () => {
    expect(parseOpenSongXml('<song><title>x</title></song>', 'fallback')).toBeNull();
  });

  it('uses the fallback title when <title> is absent', () => {
    const xml = `<song><lyrics>just some words</lyrics></song>`;
    const song = parseOpenSongXml(xml, 'Fallback Title');
    expect(song!.title).toBe('Fallback Title');
  });
});

describe('parseOpenLyricsXml', () => {
  const openLyrics = `<song>
    <properties>
      <titles><title>How Great Thou Art</title></titles>
      <authors><author>Stuart K. Hine</author></authors>
    </properties>
    <lyrics>
      <verse name="v1"><lines>O Lord my God</lines></verse>
      <verse name="c1"><lines>Then sings my soul</lines></verse>
    </lyrics>
  </song>`;

  it('parses title/author from <properties> and verses with name-derived labels', () => {
    const song = parseOpenLyricsXml(openLyrics, 'fallback');
    expect(song).not.toBeNull();
    expect(song!.title).toBe('How Great Thou Art');
    expect(song!.author).toBe('Stuart K. Hine');
    expect(song!.sections.map((s) => s.text)).toEqual(['O Lord my God', 'Then sings my soul']);
  });

  it('returns null for a file with no <properties> wrapper (OpenSong-shaped instead)', () => {
    expect(parseOpenLyricsXml('<song><title>x</title><lyrics>y</lyrics></song>', 'fallback')).toBeNull();
  });
});

describe('importSongFile / importSongsFromFolder', () => {
  let tmpDir: string;

  afterEach(() => {
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function makeTmpDir(): string {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'song-import-test-'));
    return tmpDir;
  }

  it('derives a title from the filename for a plain-text import, replacing - and _ with spaces', () => {
    const dir = makeTmpDir();
    const filePath = path.join(dir, 'amazing_grace-song.txt');
    fs.writeFileSync(filePath, 'Amazing grace, how sweet the sound');
    const { songs, errors } = importSongFile(filePath);
    expect(errors).toEqual([]);
    expect(songs[0].title).toBe('amazing grace song');
  });

  it('errors clearly on a CSV with no valid rows instead of silently returning nothing', () => {
    const dir = makeTmpDir();
    const filePath = path.join(dir, 'bad.csv');
    fs.writeFileSync(filePath, 'name,words\nfoo,bar');
    const { songs, errors } = importSongFile(filePath);
    expect(songs).toEqual([]);
    expect(errors[0]).toMatch(/no valid rows/i);
  });

  it('tries OpenLyrics then OpenSong for a no-extension file that looks like XML', () => {
    const dir = makeTmpDir();
    const filePath = path.join(dir, 'Closing Song');
    fs.writeFileSync(filePath, '<song><lyrics>[V1]\nGo now in peace</lyrics></song>');
    const { songs, errors } = importSongFile(filePath);
    expect(errors).toEqual([]);
    expect(songs[0].sections[0].text).toBe('Go now in peace');
  });

  it('errors on a .xml file that matches neither OpenLyrics nor OpenSong', () => {
    const dir = makeTmpDir();
    const filePath = path.join(dir, 'notasong.xml');
    fs.writeFileSync(filePath, '<root><foo>bar</foo></root>');
    const { songs, errors } = importSongFile(filePath);
    expect(songs).toEqual([]);
    expect(errors[0]).toMatch(/not a recognized/i);
  });

  it('importSongsFromFolder reads every file in a folder and skips anything over 2MB', () => {
    const dir = makeTmpDir();
    fs.writeFileSync(path.join(dir, 'song-a.txt'), 'Lyrics A');
    fs.writeFileSync(path.join(dir, 'song-b.txt'), 'Lyrics B');
    fs.writeFileSync(path.join(dir, 'huge.txt'), 'x'.repeat(2_000_001));
    const { songs, errors } = importSongsFromFolder(dir);
    expect(errors).toEqual([]);
    expect(songs.map((s) => s.title).sort()).toEqual(['song a', 'song b']);
  });

  it('importSongsFromFolder reports a clear error for a missing folder instead of throwing', () => {
    const { songs, errors } = importSongsFromFolder(path.join(os.tmpdir(), 'definitely-does-not-exist-xyz'));
    expect(songs).toEqual([]);
    expect(errors).toHaveLength(1);
  });
});

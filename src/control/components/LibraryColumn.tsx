import { useEffect, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import type { BibleVerse, Presentation, PlaylistItem, Song, Template } from '@shared/types';
import { useStore, newSong, newTemplate, sortSongsForQuickAccess } from '../store';
import { buildLiveSlide } from '../slideBuilder';
import { SlideView } from '../../shared-ui/SlideView';
import { SongEditor } from './SongEditor';
import { ThemeEditor } from './ThemeEditor';
import { SafeVideo } from '../../shared-ui/SafeVideo';

function StarIcon({ filled }: { filled: boolean }) {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill={filled ? 'var(--type-scripture)' : 'none'} stroke={filled ? 'var(--type-scripture)' : 'currentColor'} strokeWidth="2" strokeLinejoin="round">
      <polygon points="12 2.5 15.1 9 22.2 10 17.1 15 18.3 22.1 12 18.8 5.7 22.1 6.9 15 1.8 10 8.9 9 12 2.5" />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" /></svg>
  );
}

function PencilIcon() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17 3a2.83 2.83 0 0 1 4 4L7 21l-4 1 1-4Z" />
    </svg>
  );
}

type Filter = 'songs' | 'scripture' | 'media' | 'slides' | 'themes';

const FILTERS: { id: Filter; label: string; color: string }[] = [
  { id: 'songs', label: 'Songs', color: 'var(--type-song)' },
  { id: 'scripture', label: 'Scripture', color: 'var(--type-scripture)' },
  { id: 'media', label: 'Media', color: 'var(--type-media)' },
  { id: 'slides', label: 'Slides', color: 'var(--type-slides)' },
  { id: 'themes', label: 'Themes', color: 'var(--type-slides)' },
];

export function LibraryColumn() {
  const [filter, setFilter] = useState<Filter>('songs');
  const [query, setQuery] = useState('');
  // Shared by every filter tab's scroll container — only the (potentially very large) Songs list
  // actually virtualizes against it; see SongsFilter. A callback ref (state), not a plain useRef:
  // useVirtualizer reads the scroll element during its own first render, which is always before a
  // plain ref gets attached — a state-backed ref makes element-attachment itself trigger the
  // re-render the virtualizer needs to pick it up, instead of relying on some unrelated effect
  // elsewhere to incidentally cause a second render.
  const [listEl, setListEl] = useState<HTMLDivElement | null>(null);

  return (
    <div className="library-column">
      <div className="library-header">
        <div className="filter-pills">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              className={'filter-pill' + (filter === f.id ? ' filter-pill-active' : '')}
              style={filter === f.id ? { borderColor: f.color } : undefined}
              onClick={() => setFilter(f.id)}
            >
              {f.label.toUpperCase()}
            </button>
          ))}
        </div>

        {(filter === 'songs' || filter === 'media' || filter === 'slides' || filter === 'themes') && (
          <input
            className="library-search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${filter}…`}
          />
        )}
      </div>

      <div className="library-list" ref={setListEl}>
        {filter === 'songs' && <SongsFilter query={query} scrollElement={listEl} />}
        {filter === 'scripture' && <ScriptureFilter />}
        {filter === 'media' && <MediaFilter query={query} />}
        {filter === 'slides' && <SlidesFilter query={query} />}
        {filter === 'themes' && <ThemesFilter query={query} />}
      </div>
    </div>
  );
}

function LibraryRow({
  color,
  title,
  meta,
  onAdd,
  onClick,
  extra,
}: {
  color: string;
  title: string;
  meta: string;
  onAdd: () => void;
  onClick?: () => void;
  extra?: React.ReactNode;
}) {
  return (
    <div className="library-row" onClick={onClick}>
      <span className="type-stripe" style={{ background: color }} />
      <div className="library-row-body">
        <div className="library-row-title">{title}</div>
        <div className="mono library-row-meta">{meta}</div>
      </div>
      {extra}
      <button
        className="row-add"
        onClick={(e) => {
          e.stopPropagation();
          onAdd();
        }}
        title="Add to service"
      >
        +
      </button>
    </div>
  );
}

function SongsFilter({ query, scrollElement }: { query: string; scrollElement: HTMLDivElement | null }) {
  const library = useStore((s) => s.library);
  const upsertSong = useStore((s) => s.upsertSong);
  const deleteSong = useStore((s) => s.deleteSong);
  const toggleSongFavorite = useStore((s) => s.toggleSongFavorite);
  const addSongToService = useStore((s) => s.addSongToService);
  const importSongsFiles = useStore((s) => s.importSongsFiles);
  const importSongsFolder = useStore((s) => s.importSongsFolder);
  const importEasyWorship = useStore((s) => s.importEasyWorship);
  const [editing, setEditing] = useState<Song | null>(null);
  const [importStatus, setImportStatus] = useState<string | null>(null);

  function reportImport(result: { imported: number; errors: string[]; warning?: string }) {
    const parts = [`Imported ${result.imported} song(s).`];
    if (result.warning) parts.push(result.warning);
    if (result.errors.length) parts.push(`${result.errors.length} file(s) failed: ${result.errors.slice(0, 3).join('; ')}`);
    setImportStatus(parts.join(' '));
  }

  const songs = sortSongsForQuickAccess(
    (library?.songs ?? []).filter((s) => s.title.toLowerCase().includes(query.toLowerCase()))
  );

  // A real church song library can run into the thousands — mounting one row per song made
  // switching to this tab take 1-2+ seconds. Only visible rows (plus a little overscan) are
  // actually rendered; the sizer div below reproduces the full scroll height so scrollbar/scroll
  // position behave exactly as if every row were there.
  const virtualizer = useVirtualizer({
    count: songs.length,
    getScrollElement: () => scrollElement,
    estimateSize: () => 46,
    overscan: 12,
  });

  return (
    <div className="library-tab-body">
      <div className="import-row">
        <button onClick={() => setEditing(newSong('New Song'))}>+ New song</button>
        <button onClick={() => importSongsFiles().then(reportImport)} title="OpenLyrics XML, ChordPro, OpenSong-style text, or CSV (title,author,lyrics)">
          Import…
        </button>
        <button onClick={() => importSongsFolder().then(reportImport)} title="Import every song file in a folder">
          Import folder…
        </button>
        <button onClick={() => importEasyWorship().then(reportImport)} title="Best-effort import from an EasyWorship 7 (SQLite) song database">
          From EasyWorship…
        </button>
      </div>
      {importStatus && <p className="hint">{importStatus}</p>}
      <div style={{ position: 'relative', height: virtualizer.getTotalSize(), width: '100%' }}>
        {virtualizer.getVirtualItems().map((row) => {
          const song = songs[row.index];
          return (
            <div
              key={song.id}
              ref={virtualizer.measureElement}
              data-index={row.index}
              style={{ position: 'absolute', top: 0, left: 0, width: '100%', paddingBottom: 2, transform: `translateY(${row.start}px)` }}
            >
              <LibraryRow
                color="var(--type-song)"
                title={song.title}
                meta={`SONG · ${song.sections.length} SECTION${song.sections.length === 1 ? '' : 'S'}`}
                onClick={() => setEditing(song)}
                onAdd={() => addSongToService(song)}
                extra={
                  <>
                    <button
                      className="row-icon-btn"
                      onClick={(e) => { e.stopPropagation(); toggleSongFavorite(song.id); }}
                      title={song.favorite ? 'Remove from favorites' : 'Add to favorites'}
                    >
                      <StarIcon filled={!!song.favorite} />
                    </button>
                    <button className="row-icon-btn" onClick={(e) => { e.stopPropagation(); deleteSong(song.id); }} title="Delete">
                      <TrashIcon />
                    </button>
                  </>
                }
              />
            </div>
          );
        })}
      </div>
      {editing && (
        <SongEditor
          song={editing}
          onCancel={() => setEditing(null)}
          onSave={(song) => {
            upsertSong(song);
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}

/** Flat keyword search (quick add during a service), plus a compact translation/book/chapter
 *  browser for finding a passage you don't already have the reference for. Both modes add single
 *  verses via the same "+" action the rest of the Library panel uses — multi-verse range selection
 *  stays in the Preview/Live flow (stage, then extend via the schedule) rather than duplicating it
 *  here. */
function ScriptureFilter() {
  const [mode, setMode] = useState<'search' | 'browse'>('search');
  const [translations, setTranslations] = useState<{ code: string; name: string }[]>([]);
  const [translation, setTranslation] = useState('kjv');
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<BibleVerse[]>([]);
  const [books, setBooks] = useState<string[]>([]);
  const [book, setBook] = useState<string | null>(null);
  const [chapterCount, setChapterCount] = useState(0);
  const [chapter, setChapter] = useState<number | null>(null);
  const [chapterVerses, setChapterVerses] = useState<BibleVerse[]>([]);
  const addPlaylistItem = useStore((s) => s.addPlaylistItem);

  useEffect(() => {
    window.api.bible.getTranslations().then((t) => {
      setTranslations(t);
      if (t[0]) setTranslation((prev) => prev || t[0].code);
    });
  }, []);

  useEffect(() => {
    if (mode !== 'browse' || !translation) return;
    window.api.bible.getBooks(translation).then((b) => {
      setBooks(b);
      setBook((prev) => prev ?? b[0] ?? null);
    });
  }, [mode, translation]);

  useEffect(() => {
    if (mode !== 'browse' || !translation || !book) return;
    window.api.bible.getChapterCount(translation, book).then((count) => {
      setChapterCount(count);
      setChapter(1);
    });
  }, [mode, translation, book]);

  useEffect(() => {
    if (mode !== 'browse' || !translation || !book || !chapter) return;
    window.api.bible.getChapterVerses(translation, book, chapter).then(setChapterVerses);
  }, [mode, translation, book, chapter]);

  async function search() {
    const verses = await window.api.bible.search(translation, query);
    setResults(verses);
  }

  const translationName = translations.find((t) => t.code === translation)?.name ?? translation.toUpperCase();

  function addVerse(v: BibleVerse) {
    addPlaylistItem({
      type: 'verse',
      label: `${v.book} ${v.chapter}:${v.verse}`,
      bible: {
        translation: translationName,
        book: v.book,
        chapter: v.chapter,
        verseStart: v.verse,
        text: v.text,
      },
    });
  }

  return (
    <div className="library-tab-body">
      <div className="import-row">
        <select value={translation} onChange={(e) => setTranslation(e.target.value)}>
          {translations.map((t) => (
            <option key={t.code} value={t.code}>{t.name}</option>
          ))}
        </select>
        <button className={mode === 'search' ? 'toolbar-btn-active' : ''} onClick={() => setMode('search')}>Search</button>
        <button className={mode === 'browse' ? 'toolbar-btn-active' : ''} onClick={() => setMode('browse')}>Browse</button>
      </div>

      {mode === 'search' ? (
        <>
          <div className="search-row">
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && search()}
              placeholder="John 3:16, Psalms 23, or a keyword"
            />
            <button onClick={search}>Search</button>
          </div>
          {results.map((v) => (
            <LibraryRow
              key={`${v.book}-${v.chapter}-${v.verse}`}
              color="var(--type-scripture)"
              title={`${v.book} ${v.chapter}:${v.verse}`}
              meta={`SCRIPTURE · ${v.text.slice(0, 46)}${v.text.length > 46 ? '…' : ''}`}
              onAdd={() => addVerse(v)}
            />
          ))}
        </>
      ) : (
        <>
          <div className="import-row">
            <select value={book ?? ''} onChange={(e) => setBook(e.target.value)}>
              {books.map((b) => (
                <option key={b} value={b}>{b}</option>
              ))}
            </select>
            <select value={chapter ?? ''} onChange={(e) => setChapter(Number(e.target.value))}>
              {Array.from({ length: chapterCount }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>Chapter {n}</option>
              ))}
            </select>
          </div>
          {chapterVerses.map((v) => (
            <LibraryRow
              key={v.verse}
              color="var(--type-scripture)"
              title={`${v.book} ${v.chapter}:${v.verse}`}
              meta={`${v.text.slice(0, 60)}${v.text.length > 60 ? '…' : ''}`}
              onAdd={() => addVerse(v)}
            />
          ))}
        </>
      )}
    </div>
  );
}

function MediaFilter({ query }: { query: string }) {
  const library = useStore((s) => s.library);
  const importMediaFiles = useStore((s) => s.importMediaFiles);
  const deleteMedia = useStore((s) => s.deleteMedia);
  const addPlaylistItem = useStore((s) => s.addPlaylistItem);
  const backgroundOverride = useStore((s) => s.backgroundOverride);
  const setBackgroundOverride = useStore((s) => s.setBackgroundOverride);
  const clearBackgroundOverride = useStore((s) => s.clearBackgroundOverride);
  const [importing, setImporting] = useState(false);
  const [importStatus, setImportStatus] = useState<string | null>(null);

  const media = (library?.media ?? []).filter((m) => m.name.toLowerCase().includes(query.toLowerCase()));

  async function handleImport() {
    setImporting(true);
    setImportStatus(null);
    const { warnings } = await importMediaFiles();
    setImporting(false);
    if (warnings.length) setImportStatus(warnings.join(' '));
  }

  return (
    <div className="library-tab-body">
      <div className="import-row">
        <button onClick={handleImport} disabled={importing}>{importing ? 'Converting…' : '+ Add media…'}</button>
      </div>
      {importStatus && <p className="hint">{importStatus}</p>}
      <div className="hint">Click a tile to add it to the service, or use BG to apply it live behind whatever song/scripture is on air.</div>
      <div className="media-grid">
        {media.map((m) => {
          const isBg = backgroundOverride?.value === m.filePath;
          return (
            <div key={m.id} className={'media-tile' + (isBg ? ' media-tile-active' : '')}>
              <button
                className="media-tile-frame"
                style={{ width: '100%', border: 'none', padding: 0 }}
                onClick={() => addPlaylistItem({ type: 'media', refId: m.id, label: m.name })}
                title="Add to service"
              >
                {m.type === 'image' ? <img src={m.filePath} alt="" /> : <SafeVideo src={m.filePath} muted preload="metadata" />}
                {m.type === 'video' && (
                  <span className="media-tile-play">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="white"><polygon points="5 3 19 12 5 21 5 3"></polygon></svg>
                  </span>
                )}
                {isBg && <span className="media-tile-applied mono">BACKGROUND</span>}
              </button>
              <div className="media-tile-row">
                <span className="media-tile-label">{m.name}</span>
                <button
                  className="row-icon-btn"
                  onClick={() => (isBg ? clearBackgroundOverride() : setBackgroundOverride({ type: m.type, value: m.filePath }))}
                  title={isBg ? 'Stop using as live background' : 'Apply as live background'}
                >
                  BG
                </button>
                <button className="row-icon-btn" onClick={() => deleteMedia(m.id)} title="Delete">
                  <TrashIcon />
                </button>
              </div>
            </div>
          );
        })}
      </div>
      {media.length === 0 && <div className="empty-hint">No media yet. Click + Add media to import images or video loops.</div>}
    </div>
  );
}

function previewItemFor(p: Presentation): PlaylistItem {
  return { id: `preview-${p.id}`, type: 'presentation', presentationId: p.id, label: p.name, slideIndex: 0 };
}

function SlidesFilter({ query }: { query: string }) {
  const library = useStore((s) => s.library);
  const importPresentation = useStore((s) => s.importPresentation);
  const deletePresentation = useStore((s) => s.deletePresentation);
  const addPlaylistItem = useStore((s) => s.addPlaylistItem);
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);

  async function handleImport() {
    setError(null);
    setWarning(null);
    const result = await importPresentation();
    if (result.error) setError(result.error);
    if (result.warning) setWarning(result.warning);
  }

  const presentations = (library?.presentations ?? []).filter((p) => p.name.toLowerCase().includes(query.toLowerCase()));

  return (
    <div className="library-tab-body">
      <div className="import-row">
        <button onClick={handleImport}>+ Import PowerPoint…</button>
      </div>
      {error && <p className="error-text">{error}</p>}
      {warning && <p className="hint">{warning}</p>}
      {presentations.length === 0 ? (
        <div className="empty-hint">No presentations yet. Click + Import PowerPoint to bring in a .pptx/.ppt file.</div>
      ) : (
        <div className="media-grid">
          {presentations.map((p) => {
            const thumbSlide = library ? buildLiveSlide(previewItemFor(p), 0, library) : { kind: 'blank' as const };
            return (
              <div key={p.id} className="media-tile">
                <button
                  className="media-tile-frame"
                  style={{ width: '100%', border: 'none', padding: 0 }}
                  onClick={() => addPlaylistItem({ type: 'presentation', presentationId: p.id, label: p.name, slideIndex: 0 })}
                  title="Add to service"
                >
                  <SlideView slide={thumbSlide} mode="full" />
                </button>
                <div className="media-tile-row">
                  <span className="media-tile-label">
                    {p.name}
                    {p.mode === 'native' && <span className="role-badge">approx.</span>}
                  </span>
                  <button className="row-icon-btn" onClick={() => deletePresentation(p.id)} title="Delete">
                    <TrashIcon />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function ThemesFilter({ query }: { query: string }) {
  const library = useStore((s) => s.library);
  const upsertTemplate = useStore((s) => s.upsertTemplate);
  const deleteTemplate = useStore((s) => s.deleteTemplate);
  const templateOverride = useStore((s) => s.templateOverride);
  const setTemplateOverride = useStore((s) => s.setTemplateOverride);
  const clearTemplateOverride = useStore((s) => s.clearTemplateOverride);
  const [editing, setEditing] = useState<Template | null>(null);

  const templates = (library?.templates ?? []).filter((t) => t.name.toLowerCase().includes(query.toLowerCase()));

  return (
    <div className="library-tab-body">
      <div className="import-row">
        <button onClick={() => setEditing(newTemplate(`Theme ${(library?.templates.length ?? 0) + 1}`))}>+ New theme</button>
      </div>
      <div className="hint">Click a theme to apply it live over whatever's on air; click again to clear it. Use the pencil to edit its look.</div>
      {templates.map((t) => {
        const isApplied = templateOverride?.id === t.id;
        return (
          <div
            key={t.id}
            className={'library-row' + (isApplied ? ' songs-row-active' : '')}
            onClick={() => (isApplied ? clearTemplateOverride() : setTemplateOverride(t))}
          >
            <span className="type-stripe" style={{ background: t.background.type === 'color' ? t.background.value : 'var(--type-slides)' }} />
            <div className="library-row-body">
              <div className="library-row-title">{t.name}</div>
              <div className="mono library-row-meta">
                {isApplied ? 'APPLIED · ' : ''}
                {t.lowerThird ? 'LOWER THIRD' : t.textAlign.toUpperCase()}
              </div>
            </div>
            <button className="row-icon-btn" onClick={(e) => { e.stopPropagation(); setEditing(t); }} title="Edit">
              <PencilIcon />
            </button>
            <button className="row-icon-btn" onClick={(e) => { e.stopPropagation(); deleteTemplate(t.id); }} title="Delete">
              <TrashIcon />
            </button>
          </div>
        );
      })}
      {editing && (
        <ThemeEditor
          theme={editing}
          onCancel={() => setEditing(null)}
          onSave={(t) => {
            upsertTemplate(t);
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}

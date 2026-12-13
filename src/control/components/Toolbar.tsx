import { useState } from 'react';
import { useStore, useActivePlaylist } from '../store';
import { StageScreen } from './StageScreen';
import { SettingsScreen } from './SettingsScreen';

function formatUpdated(ts: number): string {
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function NewIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}
function OpenIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
    </svg>
  );
}
function RemoteIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="7" y="2" width="10" height="20" rx="2" /><line x1="11" y1="18" x2="13" y2="18" />
    </svg>
  );
}
function WebIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="4" width="20" height="13" rx="2" /><path d="M8 21h8" /><path d="M12 17v4" />
    </svg>
  );
}
function StageIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="3" width="20" height="14" rx="2" /><path d="M8 21h8M12 17v4" /><circle cx="12" cy="10" r="2" />
    </svg>
  );
}
function SettingsIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  );
}

type Popover = 'open' | 'stage' | 'settings' | null;

export function Toolbar() {
  const theme = useStore((s) => s.theme);
  const toggleTheme = useStore((s) => s.toggleTheme);
  const liveItemId = useStore((s) => s.liveItemId);
  const library = useStore((s) => s.library);
  const activePlaylistId = useStore((s) => s.activePlaylistId);
  const setActivePlaylistId = useStore((s) => s.setActivePlaylistId);
  const createPlaylist = useStore((s) => s.createPlaylist);
  const streamPreviewOpen = useStore((s) => s.streamPreviewOpen);
  const toggleStreamPreview = useStore((s) => s.toggleStreamPreview);
  const liveTextVisible = useStore((s) => s.liveTextVisible);
  const liveBackgroundVisible = useStore((s) => s.liveBackgroundVisible);
  const toggleBlack = useStore((s) => s.toggleBlack);
  const clearText = useStore((s) => s.clearText);
  const restoreText = useStore((s) => s.restoreText);
  const logoActive = useStore((s) => s.logoActive);
  const toggleLogo = useStore((s) => s.toggleLogo);
  const logoMediaId = useStore((s) => s.library?.logoMediaId ?? null);
  const playlist = useActivePlaylist();

  const [popover, setPopover] = useState<Popover>(null);
  const [settingsCategory, setSettingsCategory] = useState<'outputs' | 'remote' | 'appearance' | 'stream'>('outputs');

  const isBlack = !liveTextVisible && !liveBackgroundVisible;
  const isTextCleared = !liveTextVisible;

  function openSettings(category: typeof settingsCategory) {
    setSettingsCategory(category);
    setPopover('settings');
  }

  const otherPlaylists = (library?.playlists ?? [])
    .filter((p) => p.id !== activePlaylistId)
    .sort((a, b) => b.updatedAt - a.updatedAt);

  return (
    <div className="toolbar">
      <div className="toolbar-left">
        <span className="title-bar-app">Sanctuary</span>
        <span className="title-bar-sep">·</span>
        <span className="title-bar-service">{playlist?.name ?? 'Untitled service'}</span>
        <span className="title-bar-sep">·</span>
        <span className="title-bar-saved">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="20 6 9 17 4 12"></polyline>
          </svg>
          Saved
        </span>

        <span className="toolbar-divider" />

        <button className="toolbar-btn" onClick={() => createPlaylist('New Service')} title="Start a new, empty service">
          <NewIcon /> New
        </button>
        <div className="toolbar-popover-anchor">
          <button className="toolbar-btn" onClick={() => setPopover(popover === 'open' ? null : 'open')} title="Open a recent service">
            <OpenIcon /> Open ▾
          </button>
          {popover === 'open' && (
            <div className="toolbar-dropdown">
              {otherPlaylists.length === 0 ? (
                <div className="hint" style={{ padding: 'var(--sp-3)' }}>No other services yet.</div>
              ) : (
                otherPlaylists.map((p) => (
                  <button
                    key={p.id}
                    className="toolbar-dropdown-row"
                    onClick={() => {
                      setActivePlaylistId(p.id);
                      setPopover(null);
                    }}
                  >
                    <span className="toolbar-dropdown-name">{p.name}</span>
                    <span className="mono toolbar-dropdown-meta">
                      {p.items.length} ITEMS · {formatUpdated(p.updatedAt)}
                    </span>
                  </button>
                ))
              )}
            </div>
          )}
        </div>
        <button
          className={'toolbar-btn' + (streamPreviewOpen ? ' toolbar-btn-active' : '')}
          onClick={toggleStreamPreview}
          disabled={!library?.streamPreviewSource}
          title={library?.streamPreviewSource ? 'Show/hide the livestream preview' : 'Set a stream source first — Settings → Stream'}
        >
          <WebIcon /> Web
        </button>
        <button className="toolbar-btn" onClick={() => openSettings('remote')} title="Let phones on this network control Live">
          <RemoteIcon /> Remote
        </button>
      </div>

      <div className="toolbar-right">
        {liveItemId && <span className="on-air-chip">ON AIR</span>}
        <button className={'toolbar-btn' + (isBlack ? ' toolbar-btn-active' : '')} onClick={toggleBlack} disabled={!liveItemId}>
          Black
        </button>
        <button
          className={'toolbar-btn' + (isTextCleared ? ' toolbar-btn-active' : '')}
          onClick={() => (liveTextVisible ? clearText() : restoreText())}
          disabled={!liveItemId}
        >
          Clear
        </button>
        <button
          className={'toolbar-btn' + (logoActive ? ' toolbar-btn-active' : '')}
          onClick={toggleLogo}
          disabled={!logoMediaId}
          title={logoMediaId ? 'Show/hide the logo full-screen on Program, over whatever is live' : 'Set a logo image first — Settings → Appearance'}
        >
          Logo
        </button>

        <span className="toolbar-divider" />

        <button className="toolbar-btn toolbar-btn-icon" onClick={() => setPopover(popover === 'stage' ? null : 'stage')} title="Stage display message, clock, and countdown">
          <StageIcon />
        </button>
        <button className="toolbar-btn toolbar-btn-icon" onClick={() => openSettings('outputs')} title="Settings">
          <SettingsIcon />
        </button>
        <button
          className="theme-toggle"
          onClick={toggleTheme}
          title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
        >
          {theme === 'dark' ? (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 12.8A9 9 0 1 1 11.2 3 7 7 0 0 0 21 12.8z"></path>
            </svg>
          ) : (
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="4"></circle>
              <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"></path>
            </svg>
          )}
        </button>
      </div>

      {popover === 'open' && <div className="toolbar-click-catcher" onClick={() => setPopover(null)} />}

      {popover === 'stage' && (
        <div className="modal-backdrop" onClick={() => setPopover(null)}>
          <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
            <StageScreen />
          </div>
        </div>
      )}
      {popover === 'settings' && (
        <div className="modal-backdrop" onClick={() => setPopover(null)}>
          <div className="modal modal-wide" onClick={(e) => e.stopPropagation()}>
            <SettingsScreen initialCategory={settingsCategory} />
          </div>
        </div>
      )}
    </div>
  );
}

# Sanctuary

Church media presentation software (EasyWorship-style): song lyrics, media backgrounds, Bible verses,
PowerPoint slides, and lower-thirds — driven from a control window, displayed on one or more output
windows (Program/Audience, Stage Display, Stream/Lower-Thirds).

## Stack

Electron + React + TypeScript, built with Vite. Local data (songs, media, playlists, templates,
presentations, output configuration) is persisted with `electron-store` under the OS's app-data
directory — no server, no account, fully offline.

## Getting started

```bash
npm install
npm run dev      # starts Vite + Electron with hot reload
```

```bash
npm run build    # builds the renderer (Vite) and main process (tsc) into dist/ and dist-electron/
npm start        # runs the built app
```

`npm run typecheck` runs `tsc --noEmit` for both the renderer and the Electron main process.

## Packaging an installer

Built with `electron-builder`:

```bash
npm run dist:win     # -> release/*.exe (NSIS installer), local build only
npm run dist:mac     # -> release/*.dmg
npm run dist:linux   # -> release/*.AppImage, *.deb
```

`npm run dist` builds for whichever platform you're running it on. The Windows NSIS installer
defaults to a per-user install (no admin rights required) — the common case for a volunteer-operated
church booth machine.

### Publishing an update

```bash
GH_TOKEN=ghp_xxx npm run release:win   # builds AND uploads the installer + update feed to GitHub Releases
```

`npm run release:win` is the same Windows build as `dist:win`, plus `--publish=always` — it uploads
the installer and the `latest.yml` update manifest electron-builder generates to a GitHub Release on
this repo (`build.publish` in `package.json`), using a token with `repo` scope
(https://github.com/settings/tokens). Every already-installed copy checks that feed automatically
(see **Auto-update** below) — this is the step that actually gets a fix out to a church running the
app, as opposed to `dist:win`, which only builds a local installer.

**Primary target platform: Windows.** This was developed and its automated checks run in a Linux
sandbox with no Windows machine available, so nothing here has been run on actual Windows — treat a
first real run on a Windows machine as the real test, not the build succeeding. Two real
cross-platform bugs were found and fixed by reasoning through the code rather than by testing on
Windows directly: local file paths (imported media, PDF-converted PowerPoint slides) are now turned
into `file://` URLs with Node's `pathToFileURL()` instead of raw string concatenation — the old code
happened to produce valid URLs on Linux/Mac (POSIX paths already start with `/`) but would have
produced broken URLs on Windows (backslash separators, missing the drive-letter slash, unescaped
spaces in paths like `C:\Users\John Smith\My Documents\`). If you hit an issue specific to Windows,
it's likely a similar path/URL assumption elsewhere — file an issue with the exact error and the file
path involved.

## Layout

Three panels, matching the standard broadcast Preview/Program split:

- **Left — Schedule**: the order of service, drag-and-drop reorderable. An **+ Add Items** tab
  switches the same panel to the Library (Songs/Media/Bible/Slides) to bring items into the schedule.
- **Center — Slide Preview & Grid**: an enlarged preview of the selected slide plus a thumbnail grid of
  every sub-slide in the selected item (song sections, presentation pages) for quick jumping.
- **Right — Live Output**: the actual on-air monitor, **GO LIVE**, and independent **Clear Text** /
  **Clear Background** / **Clear All** controls — e.g. clear the lyric text while a video background
  keeps looping, or vice versa — plus stage message/clock controls and output status.

## Features

- **Song lyrics** — sectioned editor (verse/chorus/bridge/…), click-through presentation.
- **Media backgrounds** — image or looping video behind lyrics/scripture, or as a full-screen media
  playlist item.
- **Bible** — full offline search across 9 public-domain/free English translations (KJV, KJV-PCE, ASV,
  WEB, Geneva, Bishops', Coverdale, Tyndale, NET), by reference (`John 3:16`, `Psalms 23`, `1 John 2:1-3`)
  or keyword. See **Bible data license** below.
- **PowerPoint import** — two-tier, no required install:
  1. If a local LibreOffice is found, converts `.pptx`/`.ppt` to PDF (`soffice --headless
     --convert-to pdf`) and renders pages with `pdf.js` — pixel-accurate.
  2. Otherwise, falls back automatically to a built-in, dependency-free reader that unzips the
     `.pptx` (it's just a zip of XML) and reconstructs each slide's text, position, font size/color,
     and background image directly from the OOXML. This is **approximate** — it doesn't resolve
     slide-layout/master inheritance or effects/animations, so text size and position may not match
     the original exactly, and only very simple shapes/pictures are read (no grouped shapes, tables,
     or charts). The library flags which mode was used (a warning on import, an "approx." badge in
     the Slides tab) so you always know when to expect a mismatch. Install LibreOffice (free,
     https://www.libreoffice.org/) for exact fidelity.
- **Song import** — bulk-import an existing song library:
  - OpenLyrics XML (the standard interchange format used by OpenLP, VideoPsalm, etc.)
  - OpenSong libraries — genuine OpenSong per-song XML exports (one no-extension file per song,
    auto-detected from its content) as well as OpenSong-style/ChordPro/plain CCLI-pasted text;
    chord lines and section tags like `[Verse 1]` are detected and stripped/parsed automatically
    either way
  - CSV with `title,author,lyrics` columns
  - **EasyWorship** — best-effort reader for an EasyWorship 7 (SQLite-based) song database. EasyWorship's
    database schema isn't officially documented, so this scans the database for a plausible songs table
    rather than assuming exact column/table names, and handles both shapes such a schema plausibly takes:
    lyrics stored directly on the song row (a "words"/"lyrics" column), or a separate per-slide table
    referencing the song by id (using its order column, when present, to sequence slides correctly).
    Verified against synthetic SQLite databases built to mimic each shape — not a real EasyWorship file,
    since none was available to test against, so treat it as best-effort rather than a verified port.
    Titles-only import is possible if neither shape is detected. **EasyWorship 6 and earlier** store
    songs in a SQL Server Compact `.sdf` file (a proprietary binary format) which this cannot read at
    all; export to CCLI text or use OpenLP's EasyWorship importer to convert to OpenLyrics XML first in
    that case.
- **Multiple simultaneous outputs**, each independently assigned to a physical display (or left
  windowed, e.g. for capture):
  - **Program** — the full audience/projector feed (background + text, or full-frame media/slides).
  - **Stage Display** — a confidence monitor for performers/speakers: current text (no background
    video), an "up next" preview, an optional operator message, and a clock.
  - **Stream** — a dedicated lower-thirds overlay window (chroma-key or your own color) for OBS/vMix
    Window Capture during a livestream. Full-frame content (media loops, PowerPoint slides) is expected
    to be cut to directly from the Program output in your video switcher; this window only ever shows
    text (lyrics/scripture/announcements) as a lower-third bar over the key color.

For a hardware switcher (ATEM, etc.) instead of OBS/vMix: assign the Stream output to the physical
display connected to the switcher's HDMI input, set its chroma key, and key it out on the switcher —
no in-app streaming/encoding involved, this app only ever produces the graphics layer.

Alternatively, enable **NDI** on the Stream output (Settings → Outputs) to broadcast it as a named
NDI source on the local network — no capture card, physical HDMI output, or OBS/vMix Window Capture
required. Works with OBS (via its NDI plugin) or an ATEM switcher (via ATEM Software Control's NDI
input support, added in late 2023 — check your unit's firmware/software version). Windows only, and
adds real CPU cost (continuous screen capture of the output window at 25fps) — leave it off if you're
not using it.

Configure outputs from **Settings → Outputs** (display assignment, chroma key color, NDI, enable/disable
per role).

- **Mobile remote control** — a Wi-Fi-only local web page (Settings → Remote Control, connect by
  scanning the shown QR code) lets a phone or tablet advance/back, Black, and Clear without touching
  the booth laptop. Runs a small local HTTP+SSE server on the machine only; nothing goes over the
  internet, and a random per-session token gates every request.

- **Library backup** — Settings → Backup exports the whole library (songs, media, playlists,
  themes, presentations, output config) plus copies of every local background image/video and
  converted PowerPoint file into a single `.sanctuarybackup` file, so the whole thing can live on a
  USB stick or cloud-synced folder instead of only ever existing on the booth laptop. Import
  restores from that file — this replaces the current library entirely, so it asks for confirmation
  first and is meant for moving to a new machine or recovering from a lost one, not routine syncing.

- **Auto-update** — a packaged install checks GitHub Releases for a newer version shortly after
  launch, downloads it in the background, and prompts to restart once it's ready (or installs on
  the next normal launch if "Later" is chosen). A manual "Check for updates" is also in Settings →
  About. See **Publishing an update** above for how a new version actually gets published.

- **Stream preview** — a floating panel (toggle from the bottom status bar once a source is set in
  Settings → Stream) embeds your actual public livestream, so whoever's running slides can confirm
  the lower thirds look right on the real feed without a second screen. Currently YouTube only (a
  video link, or a channel link to always follow whatever's live). Routed through a tiny loopback-only
  wrapper page (see `electron/streamEmbedServer.ts`) because YouTube's embed player refuses to load
  from this window's own `file://` origin otherwise.

## Bible data license

The bundled translations in `resources/bible/` come from a Bible SuperSearch export. Per
`resources/bible/SOURCE-README.txt`, they are "legally shareable and reshareable for non-commercial
purposes" — check the license terms for the specific translation(s) you ship with (the NET Bible in
particular has its own attribution/usage terms) before distributing this app commercially.

## Third-party licenses

- **FFmpeg** — bundled via `ffmpeg-static`/`ffprobe-static` to auto-convert imported video loops
  that use a codec Electron/Chromium can't decode (e.g. HEVC/H.265) into browser-safe H.264/AAC
  MP4. FFmpeg is GPL-licensed; it's invoked here as a standalone external binary via
  `child_process.execFile` (never linked into this app's own code), the standard "mere
  aggregation" pattern GPL explicitly permits and the same one already used for LibreOffice above.
  Source: https://ffmpeg.org/.
- **LibreOffice** — an optional, separately-installed external program (not bundled) invoked the
  same way (`soffice --headless`) for pixel-accurate PowerPoint conversion. See **PowerPoint
  import** above.
- **NDI SDK** — bundled via `grandi`/`@grandi/win32-x64` for the optional NDI output on the Stream
  role (see **Multiple simultaneous outputs** above). Unlike FFmpeg/LibreOffice, this is a compiled
  native Node addon linked directly into the app (not a standalone external process), under Vizrt/
  NewTek's own NDI SDK license (https://ndi.link/ndisdk_license) — a separate license from every
  other dependency here, and one to review before distributing this app commercially.

## Known limitations / possible follow-ups

- The no-LibreOffice PowerPoint fallback doesn't resolve slide-layout/master inheritance, grouped
  shapes, tables, charts, or effects/animations — install LibreOffice for exact fidelity.
- The EasyWorship importer is schema-sniffing/best-effort (verified against synthetic databases, not a
  real EasyWorship file), not a verified 1:1 port.
- App icon: `build-assets/icon.ico` (Windows) and `build-assets/icon.png` (Linux) are in place —
  no `icon.icns` yet, so a Mac build still falls back to the default Electron icon.
- The packaging config has been verified with a real Linux build (AppImage + deb) in this environment,
  including confirming the bundled Bible data is readable from inside the packaged `app.asar`; the
  Windows/Mac builds are unverified since no such machine was available here.
- No live preview of an external video switcher's (e.g. ATEM) program feed inside the app yet — only
  the graphics/lower-thirds output is produced; camera mixing stays on the switcher.
- Crash safety net: an uncaught exception in the main process, or a renderer/GPU crash on the
  control or an output window, is logged to `crash.log` (next to the library database, in the OS
  app-data directory) and the window is rebuilt automatically rather than taking the whole app
  down. A React error boundary covers render errors in the control and output UIs the same way.
  This reduces how badly a bug can disrupt a live service; it doesn't replace actually fixing bugs.
- No automated tests yet beyond `npm run typecheck`. The riskiest code to regress silently is the
  import/parsing paths (`electron/songImport.ts`, `electron/pptxNative.ts`,
  `electron/easyworshipImport.ts`) and any file-path handling (see the Windows path note above) —
  worth prioritizing test coverage there first if adding any.

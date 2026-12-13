# Piano Teacher

An interactive way to learn piano using a visual piano interface. Load a preset piece or a MIDI file, then watch autoplay light up the keys to show you exactly how it's played.

## Demo

https://github.com/user-attachments/assets/e3545791-7b0c-4742-944d-777b0df4bf59

## Download

Piano Teacher is available across desktop, mobile, and the web:

| Platform | Where to get it |
| --- | --- |
| Android (Google Play) | https://play.google.com/store/apps/details?id=io.github.callumop.pianoteacher |
| Windows (Microsoft Store) | https://apps.microsoft.com/detail/9ngq60108m5s?hl=en-GB&gl=GB |
| Web (Itch.io) | https://callum-op.itch.io/piano-teacher |
| Web (development build) | https://callum-op.github.io/Piano-Teacher/ |

> The version number can be found in `android/app/build.gradle` and `package.json`.

## Features

- **Visual autoplay** — press **Choose music** on the stage, pick a preset, a saved piece or a MIDI file, then **Load and play** to watch the notes fall onto the keys that play them. The stage shows what's loaded, with a **Change** button to pick something else.
- **One-screen layout** — a slim top bar (Settings, Help), the stage and piano, then a playback bar (play, timeline, tempo, volume) and a practice bar (hands, loop, keyboard size).
- **Keyboard sizes** — show 25, 37, 49, 61, 76 or all 88 keys, to match your own keyboard; the smaller sizes move up and down by an octave, and your choice is remembered.
- **Layout options** (Settings → Display) — *Lower Piano* lets the notes and piano fill the screen with the controls a scroll below; *Classic Play Controls* puts the play buttons above the timeline, with tempo and volume either side.
- **On-screen piano** — on a large touchscreen device you can play the piano directly on screen.
- **Choose music** — one pop-up with four tabs: **Presets** and **Saved** (each with a search box that filters by title or composer; press **Enter** to pick the first match, double-click a piece to load and play it), **Import & export** (open a MIDI file, export what's loaded as MIDI, back up your saved list) and **Write notes** (type notes for each hand).
- **Limit notes to piano size** — enable *Limit Notes to Piano Size* in settings to automatically discard notes outside the current piano's range when loading a preset, saved piece, or MIDI file (useful on a smaller piano).
- **Hand isolation** — use the Left/Right hand toggle buttons to silence a hand during autoplay so you can focus on one hand at a time, then re-enable it when ready.
- **Playback control** — press the **spacebar** to play/pause autoplay (it won't trigger while you're typing in a field). Click the tempo value (e.g. `1x`) to reset the tempo. Dragging the tempo slider lands exactly where you release it; only a click/tap near the middle snaps to `1x`.
- **Loop a section** — while a piece plays, press **A** where a tricky part starts and **B** where it ends; it repeats until you turn the loop off, and the looped part is highlighted on the timeline. Turn on **Speed up each repeat** to start slow and go 5% faster each time, up to 1x. Stopping or loading another piece clears the loop.
- **Export as MIDI** — click **Export MIDI** (in Choose music, under *Import & export*) to download whatever is currently loaded — a preset, saved piece, MIDI upload, or your editor changes — as a standard `.mid` file you can open in other music apps.
- **Help & shortcuts** — click **Help** (next to Settings) or press **?** for a getting-started guide, a list of shortcuts and tips. It opens by itself the first time the app is launched.
- **Themes & accessibility** — Settings open in a pop-up with four tabs (Music, Display, Accessibility, Editor); every setting has a short explanation, and each tab has its own **Reset**. Choose a **Dark** or **Light** theme, turn on **High Contrast Mode** or **Reduce Motion** (which also follows your device's reduce-motion setting), and use the **−** / **+** buttons to scale text and buttons up to 140%.
- **Back up & share your saved list** — use **Export list** / **Import list** in Choose music (on the *Import & export* tab) to save your whole custom list to a JSON file and merge it back in on another device. Importing only adds pieces you don't already have, so it never overwrites your existing music.

### Music Editor (beta)

Enable *Show Music Editor* in settings to reveal the **Editor Mode** button (top-right, above the stage). In the editor, the area above the real piano becomes an editable note grid aligned to the keys:

- Pick a **Tool** — *Left*/*Right* places a note above a key (or tap an existing note to move it to that hand), *Erase* removes a note; set a note **Length** too.
- **Drag** a note to move it, drag its **top edge** to change its length, and **scroll** to scrub/preview (time runs upward, the start nearest the keys). It's touch-friendly.
- Use **Load music** to pull in the current inputs, the piano's normal **Play** button to apply your edits and hear them, and **Done editing** to finish.

Alternatively, enter notes directly into the input in letter format (`A1`, `Fs3`, etc.), using `_` for rests and `+` to play several notes at once.

## Getting started

Assuming you have [Node.js](https://nodejs.org/) installed, set up dependencies with:

```bash
npm install
```

### Run in the browser

Serve the app locally on `localhost:3000` with either:

```bash
npx http-server .
# or
python -m http.server 3000
```

### Run as a desktop app (Tauri)

Requires the [Rust toolchain](https://www.rust-lang.org/tools/install).

```bash
npm run tauri:dev
```

May want to clear src-tauri/target folder once finished to clear space.

### Build for the Microsoft Store (MSIX)


Build and package the desktop app for the Microsoft Store as MSIX (both arm64 and x64) in one command:

```bash
npm run build-store
```

This outputs `dist/PianoTeacher_<version>.msixbundle` — a single multi-architecture bundle (arm64 + x64). The individual per-architecture MSIX files are in `dist/packages/`. See [`src-tauri/msix/README.md`](src-tauri/msix/README.md) for details.

> The command runs: clean `dist`, build arm64, build x64, pack each into an MSIX, then combine them into one `.msixbundle`.

### Build for Android

You'll need something like [Android Studio](https://developer.android.com/studio). Sync changes with:

```bash
npx cap sync android
```

### Run tests

```bash
npm test
```

## Finding MIDI files

Sites with MIDI files you can upload include:

- https://onlinesequencer.net/
- https://flat.io/search/
- https://midifind.com/
- https://www.midiworld.com/
- https://bitmidi.com/
- https://musescore.com/

## Roadmap

Planned features and known issues, in order of priority (highest first).

### Top features to consider

**Expand Music Editor**
- Make it easier to use and understand.

**UI improvements**
- Shrink the play buttons if the screen width gets too cramped so they stay on the same level, or reduce padding/margin.
- Make the piano bigger — a piano scale bar setting, or just have the piano be the max possible size with no blank space.
- Give the autoplay editor and buttons a faded look if no music has been started.
- Reduce the distance between the piano and playback controls, so there's more space on screen when you want both visible during autoplay.

### Features to consider

**Bigger preset list**
- Add more classical music pieces to the preset list.

**Automatic saved-music sync**
- Manual export/import of the saved list is now supported (see Features). Syncing saved music across devices *automatically* would require somewhere to host and store the data (or another sync mechanism) and likely a login — more hassle than it's worth for now.

**Save current music & progress**
- If you exit the app with a piece open/paused, save which piece was last open and exactly where you were in the timeline, so you can resume exactly where you left off.

**Customisation**
- Light/dark mode and colour theme selection.

**Save tempo**
- When saving a piece, save the last tempo setting used for it and restore it on load — for example, via a preferred-tempo option when saving.

**Select specific MIDI tracks**
- Let users see all the tracks within an uploaded MIDI file and choose which ones play, since some contain unnecessary background noise or instruments. This would likely need a new section giving the user full control over the uploaded MIDI file.

**Piano audio options**
- Different piano types each sound slightly different; offering a choice in settings would let users pick one they're familiar with. Requires collecting the necessary audio files.

### Top issues

None at the moment.

### Minor issues

**Sort Notes feature**
- Resorting notes isn't always perfect — some notes would suit the closer hand better than the chosen one. This is fundamentally a hard problem; the current sort works well so far, but making it perfect may require a complete rewrite of the sort logic, at the risk of making it worse.
- Another limitation: when pieces have more notes and are wider than can physically be played, it may be worth sorting a third hand of background notes so the rest can still be shown accurately.

**Note rests**
- When playing several notes at once in autoplay, the underscores aren't considered separately for each note, so notes pressed together are all held for the same length. Allowing one note to last longer than another isn't a quick fix — it's a fundamental limitation of the note format the app uses.

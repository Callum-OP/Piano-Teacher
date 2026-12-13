// Custom Music Editor — a piano-roll view over the app's note-string format.
// The pure model/serialisation/edit ops are DOM-free and unit-tested; the
// rendering and wiring below only run in the browser (guarded with null checks).
//
// Model: notes carry an absolute onset time (in underscore "units", 1 unit = 75ms):
//   grid = { notes: [ { time, note, hand } ], totalUnits }
// Playback aligns the two hands by absolute time (cumulative underscores), so an
// absolute-time model round-trips note onsets exactly — unlike pairing by token index.

// In Node (tests) pull helpers from utils; in the browser they are already globals.
if (typeof module !== "undefined" && typeof require === "function") {
    var { normalise, parseEntry, formatEntry, translateNote, transformNote, noteToPitch, pitchToNoteName } = require("./utils.js");
}

// =====================================================================
// Pure model
// =====================================================================

// Canonical note name from a raw token (handles ^v octaves, #, case): "c#4" -> "Cs4"
function canonicalNote(tok) {
    return transformNote(translateNote(tok.replace(/_/g, "")));
}

// Order a chord's notes low -> high
function sortNotes(arr) {
    return arr.sort((a, b) => (noteToPitch(a) || 0) - (noteToPitch(b) || 0));
}

// Parse one hand's note string into onsets. `units` (underscores, min 1) advances time.
function parseHandToNotes(str, hand) {
    let T = 0;
    const notes = [];
    const entries = normalise(str || "").split(",").map(e => e.trim()).filter(Boolean);
    for (const entry of entries) {
        const parsed = parseEntry(entry);
        const units = Math.max(1, parsed.step);
        parsed.notes.forEach(n => notes.push({ time: T, note: canonicalNote(n.token), hand, len: Math.max(1, n.hold) }));
        T += units;
    }
    return { notes, endsAt: T };
}

// Build the grid from the two hand strings
function musicToGrid(left, right) {
    const L = parseHandToNotes(left, "left");
    const R = parseHandToNotes(right, "right");
    return { notes: L.notes.concat(R.notes), totalUnits: Math.max(L.endsAt, R.endsAt, 1) };
}

// Serialise one hand's onsets back to a string. Notes starting together share an
// entry; each keeps its own length (written per note when they differ, see
// formatEntry), and any silence before the next onset becomes a rest.
function handString(handNotes) {
    if (!handNotes.length) return "";
    const byTime = new Map();
    handNotes.forEach(n => {
        if (!byTime.has(n.time)) byTime.set(n.time, new Map());
        const chord = byTime.get(n.time);
        const len = Math.max(1, n.len || 1);
        chord.set(n.note, Math.max(chord.get(n.note) || 0, len)); // the same key twice is one note
    });
    const times = [...byTime.keys()].sort((a, b) => a - b);
    let str = "";
    if (times[0] > 0) str += "_".repeat(times[0]); // leading rest (the next entry adds its comma)
    for (let i = 0; i < times.length; i++) {
        const t = times[i];
        const chord = byTime.get(t);
        const members = sortNotes([...chord.keys()]).map(note => ({ token: note, hold: chord.get(note) }));
        const longest = Math.max(...members.map(m => m.hold));
        const gap = (i + 1 < times.length) ? times[i + 1] - t : Infinity;
        // Wait for the longest note if the next onset is later (then rest), else just until the next onset
        const step = gap === Infinity ? longest : Math.min(longest, gap);
        str += (str ? "," : "") + formatEntry(members, step);
        if (gap !== Infinity && gap > step) str += "," + "_".repeat(gap - step); // a rest
    }
    return str;
}

function gridTotalUnits(grid) {
    return grid.notes.reduce((m, n) => Math.max(m, n.time + (n.len || 1)), 1);
}

// Serialise the grid back to { left, right } (compatible with autoPlay())
function gridToMusic(grid) {
    return {
        left: handString(grid.notes.filter(n => n.hand === "left")),
        right: handString(grid.notes.filter(n => n.hand === "right"))
    };
}

// --- Edit operations (mutate and return the grid; no DOM) ---
function hasNote(grid, time, note, hand) {
    return grid.notes.some(n => n.time === time && n.note === note && n.hand === hand);
}

function toggleNote(grid, time, note, hand, len = 2) {
    const h = (hand === "left" || hand === "Left") ? "left" : "right";
    const i = grid.notes.findIndex(n => n.time === time && n.note === note && n.hand === h);
    if (i >= 0) grid.notes.splice(i, 1);
    else grid.notes.push({ time, note, hand: h, len: Math.max(1, len | 0) });
    grid.totalUnits = gridTotalUnits(grid);
    return grid;
}

// Find a note in the given hand on the given key whose span [time, time+len) covers `time`
function noteAt(grid, time, note, hand) {
    return grid.notes.find(n =>
        n.note === note && n.hand === hand && time >= n.time && time < n.time + (n.len || 1));
}

// Set a note's length (units, >= 1). For a note that has later notes in its hand,
// "length" is the spacing to the next one, so we ripple the rest of that hand by
// the change (which is what turns into underscores in the output). The last note
// in a hand just stores its trailing length.
function setNoteLen(grid, note, len) {
    if (!note) return grid;
    // Any length: notes may overlap others, in either hand; nothing else moves
    note.len = Math.max(1, Math.min(999, len | 0));
    grid.totalUnits = gridTotalUnits(grid);
    return grid;
}

// Scale every note's onset time and length by `factor` (>0), rounding to whole
// units (min 1 for length, min 0 for time). Used to speed up / slow down the
// whole piece: since 1 underscore = a fixed playback duration, compressing the
// time axis (factor < 1) plays the piece faster; stretching it (factor > 1)
// plays it slower. Relative spacing between notes is preserved.
function scaleGrid(grid, factor) {
    if (!grid || !(factor > 0)) return grid;
    grid.notes.forEach(n => {
        n.time = Math.max(0, Math.round(n.time * factor));
        n.len = Math.max(1, Math.round((n.len || 1) * factor));
    });
    grid.totalUnits = gridTotalUnits(grid);
    return grid;
}

// Move a note to a new time / key / hand (mutates the note object in place)
function moveNote(grid, note, time, name, hand) {
    if (!note) return grid;
    note.time = Math.max(0, time | 0);
    if (name) note.note = name;
    if (hand) note.hand = (hand === "left" || hand === "Left") ? "left" : "right";
    grid.totalUnits = gridTotalUnits(grid);
    return grid;
}

// Flip a note (at a given time) to the other hand
function changeNoteHand(grid, time, note) {
    grid.notes.forEach(n => {
        if (n.time === time && n.note === note) n.hand = (n.hand === "left" ? "right" : "left");
    });
    return grid;
}

// Insert empty time before atTime (shifts later notes right)
function insertColumn(grid, atTime, count = 1) {
    grid.notes.forEach(n => { if (n.time >= atTime) n.time += count; });
    grid.totalUnits = gridTotalUnits(grid);
    return grid;
}

// Remove the time slice at atTime (drops notes there, pulls later notes left)
function deleteColumn(grid, atTime) {
    grid.notes = grid.notes.filter(n => n.time !== atTime);
    grid.notes.forEach(n => { if (n.time > atTime) n.time -= 1; });
    grid.totalUnits = gridTotalUnits(grid);
    return grid;
}

// Remove notes from `hand` that duplicate a note (same time + pitch) also
// present in the other hand — e.g. clean up a piece that has the same note
// played by both hands at once. The other hand is left untouched.
function deleteDuplicateNotes(grid, hand) {
    const targetHand = (hand === "left" || hand === "Left") ? "left" : "right";
    const otherHand = targetHand === "left" ? "right" : "left";
    const otherKeys = new Set(
        grid.notes.filter(n => n.hand === otherHand).map(n => n.time + ":" + n.note)
    );
    grid.notes = grid.notes.filter(n => !(n.hand === targetHand && otherKeys.has(n.time + ":" + n.note)));
    grid.totalUnits = gridTotalUnits(grid);
    return grid;
}

// Ordered note names for grid rows, highest pitch first (top row)
function pitchRangeToRows(minPitch, maxPitch) {
    const rows = [];
    for (let p = maxPitch; p >= minPitch; p--) rows.push(pitchToNoteName(p));
    return rows;
}

function isBlackPitch(p) {
    const s = ((p % 12) + 12) % 12;
    return s === 1 || s === 3 || s === 6 || s === 8 || s === 10;
}

// Build the app's piano keyboard geometry for a pitch range. White keys are
// `whiteW` wide and laid out left-to-right; black keys are narrower and centred
// on the boundary between their two white neighbours — matching the #piano SVG
// (whiteW 30 reproduces its exact x positions: C2=0, Cs2=21, D2=30, ...).
function pianoLayout(minPitch, maxPitch, whiteW = 30) {
    const blackW = Math.round(whiteW * 0.6);
    const whiteX = {};
    const keys = [];
    let wi = 0;
    for (let p = minPitch; p <= maxPitch; p++) {
        if (!isBlackPitch(p)) {
            whiteX[p] = wi * whiteW;
            keys.push({ pitch: p, note: pitchToNoteName(p), x: wi * whiteW, width: whiteW, black: false });
            wi++;
        }
    }
    const width = wi * whiteW;
    for (let p = minPitch; p <= maxPitch; p++) {
        if (isBlackPitch(p)) {
            const lx = whiteX[p - 1] != null ? whiteX[p - 1] : -whiteW; // left white neighbour
            keys.push({ pitch: p, note: pitchToNoteName(p), x: lx + whiteW - blackW / 2, width: blackW, black: true });
        }
    }
    return { keys, width, whiteW, blackW };
}

// Which key is at an x position? Black keys sit on top, so test them first.
function keyAtX(layout, x) {
    for (const k of layout.keys) if (k.black && x >= k.x && x < k.x + k.width) return k;
    for (const k of layout.keys) if (!k.black && x >= k.x && x < k.x + k.width) return k;
    return null;
}

// --- Time and undo helpers (pure) ---
const UNIT_MS = 75; // one grid step = one underscore = 75 ms at normal speed

// "0:03.2" style position for a time in steps
function stepsToClock(units) {
    const tenths = Math.max(0, Math.round(units * UNIT_MS / 100));
    const secs = Math.floor(tenths / 10);
    return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}.${tenths % 10}`;
}

// Each note's length as it plays: the gap to the next note in its hand (that's what
// the underscores mean), or its own length for the last note of a hand
function effectiveLengths(grid) {
    const lens = new Map();
    grid.notes.forEach(n => {
        lens.set(n, Math.max(1, n.len || 1)); // every note keeps its own length
    });
    return lens;
}

// Replace one hand's notes with those written in `str` (the other hand is untouched)
function replaceHandFromText(grid, hand, str) {
    const parsed = parseHandToNotes(str, hand).notes;
    grid.notes = grid.notes.filter(n => n.hand !== hand).concat(parsed);
    grid.totalUnits = gridTotalUnits(grid);
    return grid;
}

// The bits of typed note text that can't be read as notes (they're skipped when playing)
function unreadableNoteText(str) {
    if (!str) return [];
    const upper = String(str).replace(/ /g, "_").toUpperCase();
    const leftover = upper.replace(/([\^v]*[A-G](?:#|S)?\d*_*(?:\+[\^v]*[A-G](?:#|S)?\d*_*)*|_+)/g, " ");
    return leftover.split(/[\s,+]+/).filter(Boolean);
}

// Notes starting after `from` and up to and including `to` (for playing a span)
function notesStartingIn(grid, from, to) {
    return grid.notes.filter(n => n.time > from && n.time <= to);
}

// Notes whose key isn't on the keyboard shown (pitch outside [min, max])
function countNotesOutside(grid, minPitch, maxPitch) {
    return grid.notes.filter(n => {
        const p = noteToPitch(n.note);
        return p == null || p < minPitch || p > maxPitch;
    }).length;
}

function cloneGrid(grid) {
    return { notes: grid.notes.map(n => ({ ...n })), totalUnits: grid.totalUnits };
}

// Undo history: snapshots of the grid from before each change
const HISTORY_LIMIT = 200;
function createHistory() {
    return { past: [], future: [] };
}
// Call before changing the grid
function recordHistory(history, grid) {
    history.past.push(cloneGrid(grid));
    if (history.past.length > HISTORY_LIMIT) history.past.shift();
    history.future.length = 0;
}
// Return the grid to show after undo/redo, or null when there's nothing to undo/redo
function undoHistory(history, grid) {
    if (!history.past.length) return null;
    history.future.push(cloneGrid(grid));
    return history.past.pop();
}
function redoHistory(history, grid) {
    if (!history.future.length) return null;
    history.past.push(cloneGrid(grid));
    return history.future.pop();
}

// =====================================================================
// In the page: the note editor (only runs in the browser)
// =====================================================================
const EDITOR = {
    grid: { notes: [], totalUnits: 1 },
    hand: "right",          // hand new notes go to
    erase: false,           // Erase tool on
    defaultLen: 2,          // length of new notes, in steps (follows the last length set)
    selected: null,         // the selected note (an object in grid.notes)
    editing: false,
    drag: null,
    history: createHistory(),
    original: null,         // the piece as it was on opening, for "Discard changes"
    speedPercent: 100,
    zoom: 3,                // index into ZOOM_LEVELS
    preview: null,          // set while listening inside the editor
    contentH: 0,            // height of the drawn grid, px
    drawnPx: 0,             // px per step it was drawn at
    rendered: null          // the slice of the grid that has notes drawn
};
const ZOOM_LEVELS = [6, 8, 11, 15, 20, 28]; // px per step
const PAD_UNITS = 16;                        // blank steps above the last note, to add more
const EDITOR_TIP_KEY = "pianoTeacherEditorTipHidden";

function editorIsOpen() { return EDITOR.editing; }
function editorHost() { return document.getElementById("editor-overlay"); }
function editorContent() { const h = editorHost(); return h && h.querySelector(".editor-content"); }
function unitPx() { return ZOOM_LEVELS[EDITOR.zoom] || 15; }
function displayNote(name) { return String(name).replace("s", "♯"); }

function getEditorRange() {
    if (typeof getPianoPitchRange === "function") {
        const r = getPianoPitchRange();
        if (r) return r;
    }
    return { min: 24, max: 72 }; // fallback: C2..C6
}

// Live key geometry from the REAL piano, relative to `hostRect`, so the grid lines up with the keys
function liveKeyLayout(hostRect) {
    const keys = [];
    const piano = (typeof activePiano !== "undefined" && activePiano)
        ? activePiano : document.getElementById("piano-keys");
    if (!piano) return { keys };
    piano.querySelectorAll("[data-note]").forEach(el => {
        const r = el.getBoundingClientRect();
        keys.push({
            note: el.dataset.note, x: r.left - hostRect.left, width: r.width,
            black: el.classList.contains("black-key")
        });
    });
    return { keys };
}

// --- Position: the line by the keys is "now" ---
function playheadTime() {
    const host = editorHost();
    if (!host || !EDITOR.drawnPx) return 0;
    return Math.max(0, (EDITOR.contentH - (host.scrollTop + host.clientHeight)) / EDITOR.drawnPx);
}
function setPlayheadTime(t) {
    const host = editorHost();
    if (!host || !EDITOR.drawnPx) return;
    host.scrollTop = EDITOR.contentH - host.clientHeight - Math.max(0, t) * EDITOR.drawnPx;
}
function editorEndTime() {
    return EDITOR.grid.notes.length ? gridTotalUnits(EDITOR.grid) : 0;
}

// --- Loading in and out ---
function loadCurrentIntoEditor() {
    const leftEl = document.getElementById("noteInputLeft");
    const rightEl = document.getElementById("noteInputRight");
    EDITOR.grid = musicToGrid(leftEl ? leftEl.value : "", rightEl ? rightEl.value : "");
    EDITOR.original = cloneGrid(EDITOR.grid);
    EDITOR.history = createHistory();
    EDITOR.selected = null;
    EDITOR.speedPercent = 100;
    editorStopPreview();
    renderEditor(false);
    setPlayheadTime(0);
    updateEditorToolbar();
}

// Called by anything OUTSIDE the editor that writes to the note inputs while it's
// open (loading a piece, importing MIDI, Sort Notes, clearing), so the editor
// shows that instead of writing its own stale copy back over it later.
function syncEditorFromInputsIfActive() {
    if (EDITOR.editing) loadCurrentIntoEditor();
}

function applyEditorToInputs() {
    const { left, right } = gridToMusic(EDITOR.grid);
    const leftEl = document.getElementById("noteInputLeft");
    const rightEl = document.getElementById("noteInputRight");
    if (leftEl) leftEl.value = left;
    if (rightEl) rightEl.value = right;
    const musicSelect = document.getElementById("musicSelect");
    if (musicSelect) musicSelect.selectedIndex = 0;
}

function editorHasChanges() {
    if (!EDITOR.original) return false;
    const a = gridToMusic(EDITOR.original), b = gridToMusic(EDITOR.grid);
    return a.left !== b.left || a.right !== b.right;
}

// Make one change to the piece, so it can be undone
function editorChange(mutate) {
    recordHistory(EDITOR.history, EDITOR.grid);
    mutate();
    EDITOR.grid.totalUnits = gridTotalUnits(EDITOR.grid);
    renderEditor(true);
    updateEditorToolbar();
}

function editorUndo() { editorApplyHistory(undoHistory(EDITOR.history, EDITOR.grid)); }
function editorRedo() { editorApplyHistory(redoHistory(EDITOR.history, EDITOR.grid)); }
function editorApplyHistory(grid) {
    if (!grid) return;
    EDITOR.grid = grid;
    EDITOR.selected = null;
    renderEditor(true);
    updateEditorToolbar();
}

// --- Drawing ---
function contentUnits(host, px) {
    return Math.max(EDITOR.grid.totalUnits + PAD_UNITS, Math.ceil(host.clientHeight / px) + 1);
}

// Size the grid (keeping the same moment at the keys) and draw what's in view
function renderEditor(keepPosition) {
    const host = editorHost();
    if (!host) return;
    if (!EDITOR.editing) { host.replaceChildren(); EDITOR.rendered = null; EDITOR.contentH = 0; return; }
    const keepT = keepPosition && EDITOR.contentH ? playheadTime() : 0;
    const px = unitPx();
    let content = editorContent();
    if (!content) {
        content = document.createElement("div");
        content.className = "editor-content";
        host.appendChild(content);
    }
    EDITOR.drawnPx = px;
    EDITOR.contentH = contentUnits(host, px) * px;
    content.style.height = EDITOR.contentH + "px";
    content.style.setProperty("--step", px + "px");
    content.classList.toggle("fine", px >= 10);
    setPlayheadTime(keepT);
    drawEditorWindow(true);
    updateEditorReadout();
}

// Build the visible slice: black-key lanes, the seconds ruler and the notes.
// Only notes near the view get elements, so long pieces stay quick.
function drawEditorWindow(force) {
    const host = editorHost();
    const content = editorContent();
    if (!host || !content) return;
    const px = EDITOR.drawnPx, H = EDITOR.contentH;
    const viewTop = host.scrollTop, viewBottom = viewTop + host.clientHeight;
    const r = EDITOR.rendered;
    if (!force && r && viewTop >= r.top && viewBottom <= r.bottom) return;
    const slack = Math.max(host.clientHeight, 300);
    const winTop = Math.max(0, viewTop - slack), winBottom = Math.min(H, viewBottom + slack);
    EDITOR.rendered = { top: winTop === 0 ? -Infinity : winTop, bottom: winBottom === H ? Infinity : winBottom };

    const contentRect = content.getBoundingClientRect();
    const keys = liveKeyLayout(contentRect).keys;
    const keyByNote = new Map(keys.map(k => [k.note, k]));
    const frag = document.createDocumentFragment();

    // Lanes: black keys a little darker, a line at each C
    keys.forEach(k => {
        if (k.black) {
            const lane = document.createElement("div");
            lane.className = "editor-lane";
            lane.style.left = k.x + "px";
            lane.style.width = k.width + "px";
            frag.appendChild(lane);
        } else if (/^C\d/.test(k.note)) {
            const line = document.createElement("div");
            line.className = "editor-octave";
            line.style.left = k.x + "px";
            frag.appendChild(line);
        }
    });

    // Ruler: a mark every second
    const stepsPerSec = 1000 / UNIT_MS;
    const firstSec = Math.max(0, Math.floor((H - winBottom) / px / stepsPerSec));
    const lastSec = Math.ceil((H - winTop) / px / stepsPerSec);
    for (let sec = firstSec; sec <= lastSec; sec++) {
        const y = H - sec * stepsPerSec * px;
        if (y < 8 || y > H - 14) continue; // none at 0:00, so nothing hangs below the start
        const mark = document.createElement("div");
        mark.className = "editor-sec";
        mark.style.top = y + "px";
        mark.textContent = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
        frag.appendChild(mark);
    }

    // Notes (white-key notes first so black-key notes sit on top)
    const lens = effectiveLengths(EDITOR.grid);
    const ordered = EDITOR.grid.notes.map((n, i) => ({ n, i }))
        .sort((a, b) => (/s/.test(a.n.note) ? 1 : 0) - (/s/.test(b.n.note) ? 1 : 0));
    ordered.forEach(({ n, i }) => {
        const len = lens.get(n);
        const top = H - (n.time + len) * px;
        const height = Math.max(4, len * px - 2);
        if (top + height < winTop || top > winBottom) return;
        const key = keyByNote.get(n.note);
        if (!key) return; // not on the keyboard shown
        const el = document.createElement("div");
        el.className = "editor-note " + n.hand + (EDITOR.selected === n ? " selected" : "");
        el.style.left = key.x + "px";
        el.style.width = key.width + "px";
        el.style.top = top + "px";
        el.style.height = height + "px";
        el.dataset.i = i;
        el.title = `${displayNote(n.note)} · ${n.hand} hand · ${len} step${len === 1 ? "" : "s"}`;
        if (key.width >= 20 && height >= 14) {
            const label = document.createElement("span");
            label.className = "editor-note-label";
            label.textContent = displayNote(n.note);
            el.appendChild(label);
        }
        frag.appendChild(el);
    });

    if (!EDITOR.grid.notes.length) {
        const empty = document.createElement("div");
        empty.className = "editor-empty";
        empty.innerHTML = '<i class="bi bi-hand-index"></i><span>Tap above a key to add a note</span>';
        empty.style.top = Math.max(0, H - host.clientHeight * 0.4) + "px"; // centred a little low, clear of the tip
        empty.classList.toggle("compact", host.clientHeight < 200);
        frag.appendChild(empty);
    }
    content.replaceChildren(frag);
}

function findNoteByEl(el) {
    if (!el) return null;
    return EDITOR.grid.notes[parseInt(el.dataset.i, 10)] || null;
}

// The playback bar's clock and timeline follow the editor's position
function updateEditorReadout() {
    if (!EDITOR.editing) return;
    const end = editorEndTime();
    const t = playheadTime();
    const cur = document.getElementById("currentTime");
    const tot = document.getElementById("totalTime");
    const fmt = (units) => (typeof formatTime === "function" ? formatTime(units * UNIT_MS) : stepsToClock(units));
    if (cur) cur.textContent = fmt(Math.min(t, end));
    if (tot) tot.textContent = fmt(end);
    const range = document.getElementById("timeline");
    if (range) {
        range.value = end > 0 ? Math.min(100, (t / end) * 100) : 0;
        if (typeof updateRangeFill === "function") updateRangeFill(range);
    }
}

// --- Toolbar ---
function updateEditorToolbar() {
    if (!EDITOR.editing) return;
    const sel = EDITOR.selected;
    const hand = sel ? sel.hand : EDITOR.hand;
    ["left", "right"].forEach(h => {
        const b = document.getElementById("editor-hand-" + h);
        if (!b) return;
        b.classList.toggle("active", hand === h && !EDITOR.erase);
        b.setAttribute("aria-pressed", String(hand === h && !EDITOR.erase));
    });
    const erase = document.getElementById("editor-erase");
    if (erase) {
        erase.classList.toggle("active", EDITOR.erase);
        erase.setAttribute("aria-pressed", String(EDITOR.erase));
    }
    const host = editorHost();
    if (host) host.classList.toggle("erasing", EDITOR.erase);

    const lenLabel = document.getElementById("editor-len-label");
    const lenVal = document.getElementById("editor-len-val");
    const len = sel ? effectiveLengths(EDITOR.grid).get(sel) : EDITOR.defaultLen;
    if (lenLabel) {
        lenLabel.textContent = sel ? displayNote(sel.note) : "Length";
        lenLabel.classList.toggle("is-selected", !!sel);
    }
    if (lenVal) lenVal.textContent = len;
    const lenGroup = document.getElementById("editor-length");
    if (lenGroup) lenGroup.setAttribute("aria-label", sel ? `Length of the selected note, ${displayNote(sel.note)}` : "Length of new notes");
    const del = document.getElementById("editor-delete");
    if (del) del.hidden = !sel;

    const undo = document.getElementById("editor-undo");
    const redo = document.getElementById("editor-redo");
    if (undo) undo.disabled = !EDITOR.history.past.length;
    if (redo) redo.disabled = !EDITOR.history.future.length;

    const zoomOut = document.getElementById("editor-zoom-out");
    const zoomIn = document.getElementById("editor-zoom-in");
    if (zoomOut) zoomOut.disabled = EDITOR.zoom <= 0;
    if (zoomIn) zoomIn.disabled = EDITOR.zoom >= ZOOM_LEVELS.length - 1;

    const range = getEditorRange();
    const off = countNotesOutside(EDITOR.grid, range.min, range.max);
    const warn = document.getElementById("editor-off-keys");
    if (warn) {
        warn.hidden = off === 0;
        const text = warn.querySelector(".editor-off-keys-text");
        if (text) text.textContent = `${off} note${off === 1 ? "" : "s"} off the keys`;
        const count = warn.querySelector(".editor-off-keys-count");
        if (count) count.textContent = off;
        warn.setAttribute("aria-label", `${off} note${off === 1 ? " is" : "s are"} off the keys shown: choose more keys`);
    }
    refreshEditorText();
    const doubled = document.getElementById("editor-menu-doubled");
    if (doubled) doubled.querySelector("span").textContent = `Remove notes doubled in the ${EDITOR.hand} hand`;
}

function setEditorHandTool(hand) {
    const h = hand === "left" ? "left" : "right";
    EDITOR.hand = h;
    EDITOR.erase = false;
    if (EDITOR.selected && EDITOR.selected.hand !== h) {
        const note = EDITOR.selected;
        editorChange(() => { note.hand = h; });
        return;
    }
    renderEditor(true);
    updateEditorToolbar();
}
function toggleEraseTool() {
    EDITOR.erase = !EDITOR.erase;
    if (EDITOR.erase) EDITOR.selected = null;
    renderEditor(true);
    updateEditorToolbar();
}
// Back-compat names
function setEditorTool(tool) { if (tool === "erase") { if (!EDITOR.erase) toggleEraseTool(); } else setEditorHandTool(tool); }
function setEditorHand(hand) { setEditorHandTool(String(hand).toLowerCase()); }

// Length: of the selected note, or of new notes when nothing is selected
function editorChangeLength(delta) {
    const sel = EDITOR.selected;
    if (sel) {
        const cur = effectiveLengths(EDITOR.grid).get(sel);
        const next = Math.max(1, Math.min(999, cur + delta));
        if (next === cur) return;
        editorChange(() => setNoteLen(EDITOR.grid, sel, next));
        EDITOR.defaultLen = next;
    } else {
        EDITOR.defaultLen = Math.max(1, Math.min(64, EDITOR.defaultLen + delta));
    }
    updateEditorToolbar();
}
function changeDefaultLen(delta) { editorChangeLength(delta); }

function editorSelect(note) {
    EDITOR.selected = note;
    if (note) EDITOR.hand = note.hand;
    drawEditorWindow(true);
    updateEditorToolbar();
}
function editorDeleteSelected() {
    const sel = EDITOR.selected;
    if (!sel) return;
    EDITOR.selected = null;
    editorChange(() => { EDITOR.grid.notes.splice(EDITOR.grid.notes.indexOf(sel), 1); });
}
// Move the selected note by steps (time) and semitones (pitch)
function editorNudgeSelected(steps, semitones) {
    const sel = EDITOR.selected;
    if (!sel) return;
    const pitch = noteToPitch(sel.note) + semitones;
    const range = getEditorRange();
    if (pitch < range.min || pitch > range.max) return;
    const time = Math.max(0, sel.time + steps);
    if (time === sel.time && semitones === 0) return;
    editorChange(() => moveNote(EDITOR.grid, sel, time, pitchToNoteName(pitch), sel.hand));
    if (semitones) editorSoundNote(sel.note, sel.hand);
    keepNoteInView(sel);
}
function keepNoteInView(note) {
    const host = editorHost();
    if (!host || !EDITOR.drawnPx) return;
    const t = playheadTime(), visible = host.clientHeight / EDITOR.drawnPx;
    if (note.time < t) setPlayheadTime(note.time);
    else if (note.time > t + visible - 2) setPlayheadTime(note.time - visible + 4);
}

function editorZoom(delta) {
    const next = Math.max(0, Math.min(ZOOM_LEVELS.length - 1, EDITOR.zoom + delta));
    if (next === EDITOR.zoom) return;
    EDITOR.zoom = next;
    renderEditor(true);
    updateEditorToolbar();
}

function clearEditor() {
    if (!EDITOR.grid.notes.length) return;
    EDITOR.selected = null;
    editorChange(() => { EDITOR.grid.notes = []; });
    setPlayheadTime(0);
    editorStatus("Cleared. Undo brings it back.");
}
function editorDiscardChanges() {
    if (!EDITOR.original || !editorHasChanges()) { editorStatus("No changes to discard."); return; }
    EDITOR.selected = null;
    editorChange(() => { EDITOR.grid = cloneGrid(EDITOR.original); });
    editorStatus("Back to how it was. Undo brings your changes back.");
}
function removeDuplicateNotes() {
    const before = EDITOR.grid.notes.length;
    recordHistory(EDITOR.history, EDITOR.grid);
    deleteDuplicateNotes(EDITOR.grid, EDITOR.hand);
    const removed = before - EDITOR.grid.notes.length;
    if (!removed) { EDITOR.history.past.pop(); editorStatus("No doubled notes found."); return; }
    EDITOR.selected = null;
    renderEditor(true);
    updateEditorToolbar();
    editorStatus(`Removed ${removed} doubled note${removed === 1 ? "" : "s"}.`);
}
// Sort into hands (separate-hands.js): the whole piece, or from the keys line on
// (so parts already put right by hand stay as they are). Undoable.
function editorSortHands(fromHere) {
    if (!EDITOR.grid.notes.length) { editorStatus("Add some notes first."); return; }
    const from = fromHere ? Math.round(playheadTime()) : 0;
    recordHistory(EDITOR.history, EDITOR.grid);
    const moved = sortGridIntoHands(EDITOR.grid, from);
    if (!moved) { EDITOR.history.past.pop(); editorStatus("Every note is already in the hand it would go to."); return; }
    EDITOR.selected = null;
    renderEditor(true);
    updateEditorToolbar();
    editorStatus(`Moved ${moved} note${moved === 1 ? "" : "s"} to the other hand. Undo puts them back.`);
}
// Speed up / slow down the whole piece (whole-piece rescale; undoable)
function changeSpeed(delta) {
    const oldPercent = EDITOR.speedPercent || 100;
    const newPercent = Math.max(25, Math.min(400, oldPercent + delta));
    if (newPercent === oldPercent || !EDITOR.grid.notes.length) return;
    EDITOR.selected = null;
    editorChange(() => scaleGrid(EDITOR.grid, oldPercent / newPercent));
    EDITOR.speedPercent = newPercent;
    editorStatus(delta > 0 ? "Whole piece a little faster." : "Whole piece a little slower.");
}
// Space at the line by the keys: push everything after it later, or pull it back
function editorInsertSpace() {
    const t = Math.round(playheadTime());
    if (!EDITOR.grid.notes.some(n => n.time >= t)) { editorStatus("Nothing after this point to move."); return; }
    editorChange(() => insertColumn(EDITOR.grid, t, 1));
}
function editorRemoveSpace() {
    const t = Math.round(playheadTime());
    if (EDITOR.grid.notes.some(n => n.time === t)) { editorStatus("A note starts on this line: move or delete it first."); return; }
    if (!EDITOR.grid.notes.some(n => n.time > t)) { editorStatus("Nothing after this point to move."); return; }
    editorChange(() => deleteColumn(EDITOR.grid, t));
}
function editorSave() {
    applyEditorToInputs();
    if (typeof openLibrary === "function") {
        openLibrary("saved");
        const title = document.getElementById("customMusicTitle");
        if (title) setTimeout(() => title.focus(), 50);
    }
}

let editorStatusTimer = null;
function editorStatus(text) {
    const el = document.getElementById("editor-status");
    if (!el) return;
    el.textContent = text;
    el.hidden = false;
    clearTimeout(editorStatusTimer);
    editorStatusTimer = setTimeout(() => { el.hidden = true; }, 3500);
}

// --- The ⋯ menu ---
function toggleEditorMenu(open) {
    const menu = document.getElementById("editor-menu");
    const btn = document.getElementById("editor-menu-btn");
    if (!menu || !btn) return;
    const show = typeof open === "boolean" ? open : menu.hidden;
    menu.hidden = !show;
    btn.setAttribute("aria-expanded", String(show));
    if (show) {
        // Keep it on screen: shift it right if it runs off the left, and scroll it if the screen is short
        menu.style.right = "";
        menu.style.maxHeight = "";
        const r = menu.getBoundingClientRect();
        if (r.left < 8) menu.style.right = (r.left - 8) + "px";
        const room = window.innerHeight - r.top - 8;
        if (r.height > room) menu.style.maxHeight = Math.max(160, room) + "px";
        const first = menu.querySelector("button:not([disabled])");
        if (first) first.focus();
    }
}
function editorMenuAction(fn) {
    toggleEditorMenu(false);
    fn();
}

function hideEditorTip() {
    const tip = document.getElementById("editor-tip");
    if (tip) tip.hidden = true;
    try { localStorage.setItem(EDITOR_TIP_KEY, "1"); } catch (e) { /* not remembered */ }
    refreshEditorLayout();
}
function showEditorTipIfNew() {
    const tip = document.getElementById("editor-tip");
    if (!tip) return;
    let hidden = false;
    try { hidden = localStorage.getItem(EDITOR_TIP_KEY) === "1"; } catch (e) { /* show it */ }
    tip.hidden = hidden;
}

// Notes off the keyboard: open More at the keyboard size picker
function editorShowKeySizes() {
    if (typeof toggleMoreControls === "function" && !document.body.classList.contains("controls-open")) toggleMoreControls(true);
    const pick = document.getElementById("keyboard-size");
    if (pick) { pick.scrollIntoView({ block: "nearest" }); pick.focus(); }
}

// --- Sound ---
function editorSoundNote(noteName, hand) {
    if (typeof playNoteFor === "function") playNoteFor(noteName, 400);
    if (typeof highlightKey === "function") highlightKey(noteName, 250, hand === "left" ? "Left" : "Right");
}

// --- Listening inside the editor: the grid scrolls into the keys, like playback ---
function editorTogglePreview() {
    if (EDITOR.preview) editorStopPreview();
    else editorStartPreview();
}
function editorStartPreview() {
    const end = editorEndTime();
    if (!end) { editorStatus("Add some notes first, then press play to hear them."); return; }
    let t0 = playheadTime();
    if (t0 >= end - 0.5) { t0 = 0; setPlayheadTime(0); }
    const lens = effectiveLengths(EDITOR.grid);
    const speed = (typeof tempoScale === "number" && tempoScale > 0) ? tempoScale : 1;
    // With the sustain pedal down, notes ring on to the next pedal change, as in playback
    const pedal = typeof sustainPedal !== "undefined" && sustainPedal && typeof pedalChanges === "function"
        ? pedalChanges(EDITOR.grid.notes.map(n => ({ time: n.time * UNIT_MS, hand: n.hand === "left" ? "Left" : "Right", pitch: noteToPitch(n.note) })))
        : null;
    const p = { t0, from: t0 - 0.001, start: performance.now(), end, timers: [], raf: 0 };
    EDITOR.preview = p;
    const host = editorHost();
    if (host) host.classList.add("previewing");
    if (typeof setButtonToPause === "function") setButtonToPause();
    const handOn = (h) => typeof isHandEnabled !== "function" || typeof handState === "undefined"
        || isHandEnabled(handState, h === "left" ? "Left" : "Right");
    const frame = (now) => {
        if (EDITOR.preview !== p) return;
        const t = p.t0 + (now - p.start) / UNIT_MS * speed;
        notesStartingIn(EDITOR.grid, p.from, Math.min(t, p.end)).forEach(n => {
            if (!handOn(n.hand)) return;
            const ms = (lens.get(n) || 1) * UNIT_MS / speed;
            const ringMs = pedal ? (pedalReleaseTime((n.time + (lens.get(n) || 1)) * UNIT_MS, pedal) - n.time * UNIT_MS) / speed : ms;
            if (typeof playNoteFor === "function") p.timers.push(playNoteFor(n.note, ringMs).timer);
            if (typeof highlightKey === "function") highlightKey(n.note, ms, n.hand === "left" ? "Left" : "Right");
        });
        p.from = t;
        setPlayheadTime(Math.min(t, p.end));
        if (t >= p.end) { editorStopPreview(true); return; }
        p.raf = requestAnimationFrame(frame);
    };
    p.raf = requestAnimationFrame(frame);
}
// finished: let the last notes ring out instead of cutting them
function editorStopPreview(finished) {
    const p = EDITOR.preview;
    if (!p) return;
    cancelAnimationFrame(p.raf);
    if (!finished) {
        p.timers.forEach(clearTimeout);
        if (typeof stopAllNotes === "function") stopAllNotes();
    }
    EDITOR.preview = null;
    const host = editorHost();
    if (host) host.classList.remove("previewing");
    if (typeof setButtonToPlay === "function") setButtonToPlay();
}
// Back / forward (the playback bar's buttons), in ms of the piece
function editorNudge(ms) {
    const playing = !!EDITOR.preview;
    editorStopPreview();
    const end = editorEndTime();
    setPlayheadTime(Math.max(0, Math.min(end, playheadTime() + ms / UNIT_MS)));
    updateEditorReadout();
    if (playing) editorStartPreview();
}
function editorStopToStart() {
    editorStopPreview();
    setPlayheadTime(0);
}
// The timeline, dragged while the editor is open: returns true if it handled it
function editorHandleTimelineInput(percent) {
    if (!EDITOR.editing) return false;
    editorStopPreview();
    setPlayheadTime(editorEndTime() * Math.max(0, Math.min(100, Number(percent))) / 100);
    updateEditorReadout();
    return true;
}

// --- Pointer: tap to add or select, drag to move or lengthen, Erase to delete ---
function editorPointToNote(e) {
    const content = editorContent();
    const rect = content.getBoundingClientRect();
    const key = keyAtX(liveKeyLayout(rect), e.clientX - rect.left);
    const time = Math.floor((EDITOR.contentH - (e.clientY - rect.top)) / EDITOR.drawnPx);
    return { key, time };
}
function editorEraseAt(e, drag) {
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const noteEl = el && el.closest ? el.closest(".editor-note") : null;
    const note = findNoteByEl(noteEl);
    if (!note) return;
    if (!drag.recorded) { recordHistory(EDITOR.history, EDITOR.grid); drag.recorded = true; }
    EDITOR.grid.notes.splice(EDITOR.grid.notes.indexOf(note), 1);
    EDITOR.grid.totalUnits = gridTotalUnits(EDITOR.grid);
    renderEditor(true);
    updateEditorToolbar();
}

function onEditorPointerDown(e) {
    if (!EDITOR.editing || (e.button && e.button !== 0)) return;
    editorStopPreview();
    toggleEditorMenu(false);
    const noteEl = e.target && e.target.closest ? e.target.closest(".editor-note") : null;
    const note = findNoteByEl(noteEl);
    const drag = { note, startX: e.clientX, startY: e.clientY, moved: false, recorded: false, pointerType: e.pointerType };
    if (EDITOR.erase) {
        drag.mode = "erase";
        if (note) editorEraseAt(e, drag);
    } else if (note) {
        const rect = noteEl.getBoundingClientRect();
        // The top edge lengthens the note: an easier target when it's selected or on touch
        const edge = Math.min(rect.height / 2, (EDITOR.selected === note || e.pointerType !== "mouse") ? 14 : 8);
        drag.mode = (e.clientY - rect.top) <= edge ? "resize" : "move";
        drag.origTime = note.time;
        drag.origLen = effectiveLengths(EDITOR.grid).get(note);
        drag.wasSelected = EDITOR.selected === note;
        if (!drag.wasSelected) editorSelect(note);
    } else {
        drag.mode = "add";
    }
    EDITOR.drag = drag;
    document.addEventListener("pointermove", onEditorPointerMove);
    document.addEventListener("pointerup", onEditorPointerUp);
    document.addEventListener("pointercancel", onEditorPointerCancel);
}

function onEditorPointerMove(e) {
    const d = EDITOR.drag;
    if (!d) return;
    if (!d.moved && Math.abs(e.clientX - d.startX) < 4 && Math.abs(e.clientY - d.startY) < 4) return;
    d.moved = true;
    const px = EDITOR.drawnPx;
    const steps = Math.round((d.startY - e.clientY) / px); // up = later
    if (d.mode === "erase") {
        if (d.pointerType === "mouse" || d.pointerType === "pen") editorEraseAt(e, d);
        return;
    }
    if (d.mode === "add") {
        // With a mouse, dragging up from empty space draws a longer note
        if (d.pointerType !== "mouse" || steps < 1) return;
        const { key, time } = editorPointToNote({ clientX: d.startX, clientY: d.startY });
        if (!key || time < 0) { d.mode = "none"; return; }
        recordHistory(EDITOR.history, EDITOR.grid);
        d.recorded = true;
        toggleNote(EDITOR.grid, time, key.note, EDITOR.hand, 1);
        d.note = EDITOR.grid.notes[EDITOR.grid.notes.length - 1];
        d.origLen = 1;
        d.mode = "resize";
        EDITOR.selected = d.note;
        editorSoundNote(key.note, EDITOR.hand);
    }
    if (!d.note) return;
    if (!d.recorded) { recordHistory(EDITOR.history, EDITOR.grid); d.recorded = true; }
    if (d.mode === "move") {
        const content = editorContent();
        const rect = content.getBoundingClientRect();
        const key = keyAtX(liveKeyLayout(rect), e.clientX - rect.left);
        const before = d.note.note;
        moveNote(EDITOR.grid, d.note, Math.max(0, d.origTime + steps), key ? key.note : d.note.note, d.note.hand);
        if (d.note.note !== before) editorSoundNote(d.note.note, d.note.hand);
    } else if (d.mode === "resize") {
        const len = Math.max(1, d.origLen + steps);
        setNoteLen(EDITOR.grid, d.note, len);
        EDITOR.defaultLen = len;
    }
    EDITOR.grid.totalUnits = gridTotalUnits(EDITOR.grid);
    scheduleEditorRender();
}

function onEditorPointerUp(e) {
    editorEndPointer();
    const d = EDITOR.drag;
    EDITOR.drag = null;
    if (!d) return;
    if (d.moved) { renderEditor(true); updateEditorToolbar(); return; }
    // A tap
    if (d.mode === "move" || d.mode === "resize") {
        if (d.wasSelected) editorSelect(null);  // tap a selected note again to let it go
        else editorSoundNote(d.note.note, d.note.hand);
        return;
    }
    if (d.mode === "add") {
        const { key, time } = editorPointToNote(e);
        if (!key || time < 0) return;
        const existing = noteAt(EDITOR.grid, time, key.note, EDITOR.hand);
        if (existing) { editorSelect(existing); return; }
        EDITOR.selected = null;
        editorChange(() => toggleNote(EDITOR.grid, time, key.note, EDITOR.hand, EDITOR.defaultLen));
        editorSoundNote(key.note, EDITOR.hand);
        // Got the hang of it: the tip goes away for good after a few notes
        EDITOR.added = (EDITOR.added || 0) + 1;
        if (EDITOR.added >= 3) {
            const tip = document.getElementById("editor-tip");
            if (tip && !tip.hidden) hideEditorTip();
        }
    }
}
// A touch that turns into a scroll: forget it, nothing was meant to change
function onEditorPointerCancel() {
    editorEndPointer();
    const d = EDITOR.drag;
    EDITOR.drag = null;
    if (d && d.moved) { renderEditor(true); updateEditorToolbar(); }
}
function editorEndPointer() {
    document.removeEventListener("pointermove", onEditorPointerMove);
    document.removeEventListener("pointerup", onEditorPointerUp);
    document.removeEventListener("pointercancel", onEditorPointerCancel);
}

// Right-click a note to swap its hand (desktop shortcut)
function onEditorContextMenu(e) {
    if (!EDITOR.editing) return;
    const note = findNoteByEl(e.target && e.target.closest ? e.target.closest(".editor-note") : null);
    if (!note) return;
    e.preventDefault();
    editorChange(() => { note.hand = note.hand === "left" ? "right" : "left"; });
}

// Collapse bursts (drags, fast scrolling) into one redraw per frame
let editorRenderQueued = false;
function scheduleEditorRender() {
    if (editorRenderQueued) return;
    editorRenderQueued = true;
    requestAnimationFrame(() => {
        editorRenderQueued = false;
        renderEditor(true);
    });
}

function onEditorScroll() {
    if (!EDITOR.editing) return;
    drawEditorWindow(false);
    updateEditorReadout();
}
function onEditorWheel(e) {
    if (!EDITOR.editing) return;
    if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        editorZoom(e.deltaY < 0 ? 1 : -1);
        return;
    }
    if (EDITOR.preview) editorStopPreview();
}

// Keyboard shortcuts while editing
function onEditorKeyDown(e) {
    if (!EDITOR.editing) return;
    if (typeof isAnyDialogOpen === "function" && isAnyDialogOpen()) return;
    const el = document.activeElement;
    if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) && el.type !== "range" && el.type !== "checkbox") return;
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key;
    let handled = true;
    if (ctrl && (k === "z" || k === "Z")) { if (e.shiftKey) editorRedo(); else editorUndo(); }
    else if (ctrl && (k === "y" || k === "Y")) editorRedo();
    else if (ctrl || e.altKey) handled = false;
    else if (k === "Delete" || k === "Backspace") editorDeleteSelected();
    else if (k === "Escape") {
        const menu = document.getElementById("editor-menu");
        if (menu && !menu.hidden) toggleEditorMenu(false);
        else if (EDITOR.selected) editorSelect(null);
        else if (EDITOR.erase) toggleEraseTool();
        else handled = false;
    }
    else if (EDITOR.selected && k === "ArrowUp") editorNudgeSelected(e.shiftKey ? 4 : 1, 0);
    else if (EDITOR.selected && k === "ArrowDown") editorNudgeSelected(e.shiftKey ? -4 : -1, 0);
    else if (EDITOR.selected && k === "ArrowRight") editorNudgeSelected(0, e.shiftKey ? 12 : 1);
    else if (EDITOR.selected && k === "ArrowLeft") editorNudgeSelected(0, e.shiftKey ? -12 : -1);
    else if (k === "l" || k === "L") setEditorHandTool("left");
    else if (k === "r" || k === "R") setEditorHandTool("right");
    else if (k === "e" || k === "E") toggleEraseTool();
    else if (k === "+" || k === "=") editorChangeLength(1);
    else if (k === "-" || k === "_") editorChangeLength(-1);
    else handled = false;
    if (handled) e.preventDefault();
}

// --- The notes as text (two boxes under the controls) ---
const EDITOR_TEXT_KEY = "pianoTeacherEditorText";
EDITOR.textRecorded = { left: false, right: false }; // one undo step per visit to a box
EDITOR.textTimer = null;
EDITOR.textPending = null;

function editorTextPreferred() {
    let saved = null;
    try { saved = localStorage.getItem(EDITOR_TEXT_KEY); } catch (e) { /* use the default */ }
    if (saved === "1") return true;
    if (saved === "0") return false;
    return window.innerHeight >= 700; // shown by default where there's room for it
}
function setEditorTextVisible(on, remember) {
    document.body.classList.toggle("editor-text-open", !!on);
    const btn = document.getElementById("editor-text-btn");
    if (btn) {
        btn.setAttribute("aria-pressed", String(!!on));
        btn.classList.toggle("active", !!on);
    }
    if (remember) {
        try { localStorage.setItem(EDITOR_TEXT_KEY, on ? "1" : "0"); } catch (e) { /* not remembered */ }
    }
    if (on) refreshEditorText(true);
    window.dispatchEvent(new Event("resize")); // the grid gives it room
}
function toggleEditorText() {
    const on = !document.body.classList.contains("editor-text-open");
    setEditorTextVisible(on, true);
    if (on) {
        const box = document.getElementById("editor-text-right");
        if (box) box.focus({ preventScroll: true });
        const card = document.getElementById("editor-text");
        if (card && card.scrollIntoView) card.scrollIntoView({ block: "nearest" });
    }
}

// Write the grid into the boxes, except one being typed in (so it never jumps under the cursor)
function refreshEditorText(force) {
    if (!EDITOR.editing || !document.body.classList.contains("editor-text-open")) return;
    const music = gridToMusic(EDITOR.grid);
    ["left", "right"].forEach(hand => {
        const box = document.getElementById("editor-text-" + hand);
        if (!box || (!force && document.activeElement === box)) return;
        if (box.value !== music[hand]) box.value = music[hand];
        showEditorTextProblem(hand, []);
    });
}

function showEditorTextProblem(hand, bad) {
    const el = document.getElementById(`editor-text-${hand}-problem`);
    const box = document.getElementById("editor-text-" + hand);
    if (!el) return;
    el.hidden = !bad.length;
    if (bad.length) {
        const shown = bad.slice(0, 3).map(b => `"${b}"`).join(", ") + (bad.length > 3 ? ` and ${bad.length - 3} more` : "");
        el.textContent = `Can't read ${shown}, so it's skipped.`;
    }
    if (box) box.setAttribute("aria-invalid", String(!!bad.length));
}

// Typing: the grid follows shortly after each change
function onEditorTextInput(hand) {
    if (!EDITOR.editing) return;
    if (!EDITOR.textRecorded[hand]) {
        recordHistory(EDITOR.history, EDITOR.grid);
        EDITOR.textRecorded[hand] = true;
    }
    EDITOR.textPending = hand;
    clearTimeout(EDITOR.textTimer);
    EDITOR.textTimer = setTimeout(flushEditorText, 200);
}
function flushEditorText() {
    clearTimeout(EDITOR.textTimer);
    const hand = EDITOR.textPending;
    EDITOR.textPending = null;
    if (!hand || !EDITOR.editing) return;
    const box = document.getElementById("editor-text-" + hand);
    if (!box) return;
    editorStopPreview();
    if (EDITOR.selected && EDITOR.selected.hand === hand) EDITOR.selected = null;
    replaceHandFromText(EDITOR.grid, hand, box.value);
    showEditorTextProblem(hand, unreadableNoteText(box.value));
    renderEditor(true);
    updateEditorToolbar();
}

// --- Where "Edit notes" sits on wide screens ---
// Beside Keys (Hands | Loop ... Edit notes | Keys) when all of it fits on one row,
// otherwise centred underneath. Tried in place on every resize, so it follows the
// real widths (text size included) without any flicker. Phones have their own layout.
const WIDE_PRACTICE_BAR = "(min-width: 901px)";
const PHONE_LANDSCAPE = "(orientation: landscape) and (max-height: 500px), (orientation: landscape) and (max-height: 600px) and (max-width: 900px)";
function placeEditorButton() {
    const bar = document.querySelector(".practice-bar");
    const editor = document.querySelector(".practice-group.practice-editor");
    const keys = document.querySelector(".practice-keyboard");
    const hands = document.querySelector(".practice-bar .practice-group");
    if (!bar || !editor || !keys || !hands) return;
    const allowed = window.matchMedia(WIDE_PRACTICE_BAR).matches && !window.matchMedia(PHONE_LANDSCAPE).matches;
    bar.classList.toggle("editor-inline", allowed);
    if (!allowed || !bar.offsetParent) return;
    const top = (el) => Math.round(el.getBoundingClientRect().top);
    const oneRow = Math.abs(top(editor) - top(hands)) <= 4 && Math.abs(top(keys) - top(hands)) <= 4;
    // ...with some room to breathe after Loop, or it looks cramped rather than tidier
    const loop = document.querySelector(".loop-group");
    const room = loop ? editor.getBoundingClientRect().left - loop.getBoundingClientRect().right : 0;
    if (!oneRow || room < 32) bar.classList.remove("editor-inline");
}

// --- Opening and closing ---
function setEditMode(on) {
    on = !!on;
    if (on === EDITOR.editing) return;
    if (!on) flushEditorText(); // keep typing that hasn't reached the grid yet
    editorStopPreview();
    toggleEditorMenu(false);
    EDITOR.editing = on;
    document.body.classList.toggle("editor-mode", on);
    const openBtn = document.getElementById("editor-open-btn");
    if (openBtn) {
        openBtn.setAttribute("aria-pressed", String(on));
        const text = openBtn.querySelector(".editor-open-text");
        if (text) text.textContent = on ? "Close editor" : "Edit notes";
    }
    if (on) {
        if (typeof stopAll === "function") stopAll(); // stop playback and clear falling notes first
        if (typeof setButtonToPlay === "function") setButtonToPlay();
        // Phones: the grid needs the room, so fold More away and go back to the top
        if (!document.body.classList.contains("lower-piano") && document.body.classList.contains("controls-open")
            && typeof toggleMoreControls === "function") toggleMoreControls(false);
        const main = document.querySelector(".app-main");
        if (main) main.scrollTop = 0;
        const card = document.getElementById("piano-section");
        if (card && card.scrollIntoView && card.getBoundingClientRect().top < 0) card.scrollIntoView({ block: "start" });
        showEditorTipIfNew();
        setEditorTextVisible(editorTextPreferred(), false);
        loadCurrentIntoEditor();
        const done = document.getElementById("editor-done");
        if (done) done.focus({ preventScroll: true });
    } else {
        document.body.classList.remove("editor-text-open");
        const changed = editorHasChanges();
        applyEditorToInputs();
        EDITOR.selected = null;
        EDITOR.erase = false;
        renderEditor(false);
        // The now-playing card says what's loaded now
        if (changed && typeof setNowPlaying === "function") {
            const was = (typeof nowPlaying !== "undefined" && nowPlaying) ? nowPlaying.title : "";
            if (!EDITOR.grid.notes.length) setNowPlaying(null);
            else if (was && was !== "Your notes") setNowPlaying({ title: /\(edited\)$/.test(was) ? was : was + " (edited)", sub: "Changed in the note editor" });
            else setNowPlaying({ title: "Your notes", sub: "Written in the note editor" });
        }
        const cur = document.getElementById("currentTime");
        if (cur) cur.textContent = "0:00";
        const tot = document.getElementById("totalTime");
        if (tot) tot.textContent = "0:00";
        const range = document.getElementById("timeline");
        if (range) { range.value = 0; if (typeof updateRangeFill === "function") updateRangeFill(range); }
        if (openBtn && document.activeElement && document.activeElement.closest && document.activeElement.closest(".editor-bar")) {
            openBtn.focus({ preventScroll: true });
        }
    }
    window.dispatchEvent(new Event("resize"));
}
function toggleEditMode() { setEditMode(!EDITOR.editing); }

// Re-line the grid up with the keys after the piano changes (size, keys, resize)
function refreshEditorLayout() {
    if (EDITOR.editing) { renderEditor(true); updateEditorToolbar(); }
}

// Apply edits and close the editor (before starting playback of the piece)
function applyAndExitEditMode() {
    if (EDITOR.editing) setEditMode(false);
}

// Place or remove a note at a cell (kept for scripts and tests)
function editorToggleCell(time, noteName) {
    if (!noteName || time < 0) return;
    const existing = noteAt(EDITOR.grid, time, noteName, EDITOR.hand);
    editorChange(() => {
        if (existing) EDITOR.grid.notes.splice(EDITOR.grid.notes.indexOf(existing), 1);
        else toggleNote(EDITOR.grid, time, noteName, EDITOR.hand, EDITOR.defaultLen);
    });
}

if (typeof document !== "undefined") {
    document.addEventListener("DOMContentLoaded", () => {
        const host = editorHost();
        if (host) {
            host.addEventListener("pointerdown", onEditorPointerDown);
            host.addEventListener("contextmenu", onEditorContextMenu);
            host.addEventListener("scroll", onEditorScroll, { passive: true });
            host.addEventListener("wheel", onEditorWheel, { passive: false });
        }
        document.addEventListener("keydown", onEditorKeyDown);
        placeEditorButton();
        const bar = document.querySelector(".practice-bar");
        if (bar && typeof ResizeObserver === "function") {
            let lastWidth = -1;
            new ResizeObserver(entries => {
                const w = Math.round(entries[0].contentRect.width);
                if (w === lastWidth) return; // only width decides it (and placing it changes the height)
                lastWidth = w;
                placeEditorButton();
            }).observe(bar);
        }
        window.addEventListener("resize", placeEditorButton);
        // Text size changes widths without resizing the bar
        new MutationObserver(placeEditorButton).observe(document.documentElement, { attributes: true, attributeFilter: ["style", "class"] });
        ["left", "right"].forEach(hand => {
            const box = document.getElementById("editor-text-" + hand);
            if (!box) return;
            box.addEventListener("focus", () => { EDITOR.textRecorded[hand] = false; });
            box.addEventListener("input", () => onEditorTextInput(hand));
            box.addEventListener("blur", () => flushEditorText());
        });
        // Close the ⋯ menu on a click anywhere else
        document.addEventListener("pointerdown", (e) => {
            const menu = document.getElementById("editor-menu");
            if (!menu || menu.hidden) return;
            if (e.target.closest && (e.target.closest("#editor-menu") || e.target.closest("#editor-menu-btn"))) return;
            toggleEditorMenu(false);
        });
    });
}

// Export pure functions for tests
if (typeof module !== "undefined") {
    module.exports = {
        parseHandToNotes, musicToGrid, gridToMusic, gridTotalUnits,
        hasNote, toggleNote, noteAt, setNoteLen, moveNote, changeNoteHand,
        replaceHandFromText, unreadableNoteText,
        insertColumn, deleteColumn, pitchRangeToRows, isBlackPitch, pianoLayout, keyAtX,
        scaleGrid, deleteDuplicateNotes,
        UNIT_MS, stepsToClock, effectiveLengths, notesStartingIn, countNotesOutside, cloneGrid,
        createHistory, recordHistory, undoHistory, redoHistory
    };
}
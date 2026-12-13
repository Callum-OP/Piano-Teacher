// --- Input normalisation & translation ---
// Ensure that input is what is expected
function normalise(input) {
    if (!input) return "";
    let normalised = input.replace(/ /g, "_").toUpperCase(); // Change spaces into underscores and change to uppercase
    // A note or chord (a "+" may be followed by just underscores: the wait, see parseEntry), or a rest
    const tokens = normalised.match(/([\^v]*[A-G](?:#|S)?\d*_*(?:\+(?:[\^v]*[A-G](?:#|S)?\d*_*|_+))*|_+)/g); // Ensure notes match expected values
    return tokens ? tokens.join(",") : ""; // Add comma before letter if not already there
}

// Read one entry (between commas): which notes start together, how long each is held,
// and how long until the next entry ("step"), all in underscores.
//   C4__          C4 held 2, next entry after 2 (as it always was)
//   C4+E4__       both held 2, next after 2 (as it always was)
//   C3________+E4__   each note has its own underscores: C3 held 8, E4 held 2; the
//                 underscores at the very end (E4's) are the wait: next after 2
//   C3________+__ a "+" with just underscores sets the wait on its own: C3 held 8, next after 2
//   ___           a rest of 3
// A note with no underscores of its own is held for the wait.
function parseEntry(entry) {
    const members = String(entry || "").split("+").map(m => ({
        token: m.replace(/_/g, ""),
        units: (m.match(/_/g) || []).length
    }));
    let step = members[members.length - 1].units;
    const total = members.reduce((sum, m) => sum + m.units, 0);
    let ownHolds = true;
    if (step === 0 && total > 0) { step = total; ownHolds = false; } // "C4__+E4": older text, all held for the lot
    const notes = members.filter(m => m.token).map(m => ({
        token: m.token,
        hold: ownHolds && m.units > 0 ? m.units : step
    }));
    return { notes, step };
}

// Write one entry back: the plain form when every note is held for the wait,
// otherwise each note with its own underscores (and "+__" for the wait if needed)
function formatEntry(notes, step) {
    if (!notes.length) return step > 0 ? "_".repeat(step) : "";
    if (notes.every(n => n.hold === step)) return notes.map(n => n.token).join("+") + "_".repeat(step);
    // End on a note held for exactly the wait if there is one, so no separate "+__" is needed
    const fits = notes.findIndex(n => n.hold === step);
    if (fits !== -1 && notes[notes.length - 1].hold !== step) notes = notes.filter((_, i) => i !== fits).concat(notes[fits]);
    let str = notes.map(n => n.token + "_".repeat(n.hold)).join("+");
    if (notes[notes.length - 1].hold !== step) str += "+" + "_".repeat(step);
    return str;
}

// Translate notes into the expected format I need
function translateNote(input) {
    let baseOctave = 4;
    let note = input.toUpperCase();
    // Count ^ and v symbols
    let upCount = (note.match(/\^/g) || []).length;
    let downCount = (note.match(/V/g) || []).length;
    // Remove these symbols from note name
    note = note.replace(/\^/g, "");
    note = note.replace(/V/g, "");
    note = note.replace(/_/g, "");
    note = note.replace("#", "s");
    note = note.replace("S", "s");
    const finalOctave = baseOctave + upCount - downCount;
    return /\d/.test(note) ? note : note + finalOctave;
}

// Translate into notes by making all letters uppercase apart from s
// Removes case sensitivity issues when entering sheet music
function transformNote(str) {
    return str.split("").map(c => (c.toLowerCase() === "s" ? "s" : c.toUpperCase())).join("");
}

// Ensure the input is a valid music note in letter notation
function isValidMusicInput(left, right) {
    if (!left && !right) return false;
    const hasValidNote = /[A-Ga-g]/.test(left) || /[A-Ga-g]/.test(right);
    return hasValidNote;
}

// --- Music search / filtering ---
// True if a music piece matches a search query (by title or composer).
// An empty query matches everything.
function musicMatchesQuery(music, query) {
    const q = (query || "").trim().toLowerCase();
    if (!q) return true;
    if (!music) return false;
    const title = (music.title || "").toLowerCase();
    const composer = (music.composer || "").toLowerCase();
    return title.includes(q) || composer.includes(q);
}

// Filter a list of music pieces by a search query.
function filterMusic(list, query) {
    return (list || []).filter(m => musicMatchesQuery(m, query));
}

// --- Limit notes to piano size ---
// Convert an absolute note name (e.g. "C4", "Cs4", "C#4") to a pitch number
// using octave*12 + semitone offset (matches sort-notes' parseNote: C4 = 48).
function noteToPitch(name) {
    if (name == null) return null;
    const m = String(name).trim().match(/^([A-G])(s|#)?(\d+)$/i);
    if (!m) return null;
    const offsets = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
    let semitone = offsets[m[1].toUpperCase()];
    if (m[2]) semitone += 1; // sharp
    return parseInt(m[3], 10) * 12 + semitone;
}

// Inverse of noteToPitch: pitch number -> canonical note name (e.g. 48 -> "C4").
function pitchToNoteName(pitch) {
    if (pitch == null || Number.isNaN(pitch)) return null;
    const names = ["C", "Cs", "D", "Ds", "E", "F", "Fs", "G", "Gs", "A", "As", "B"];
    const octave = Math.floor(pitch / 12);
    const semitone = ((pitch % 12) + 12) % 12;
    return names[semitone] + octave;
}

// Remove notes that fall outside [minPitch, maxPitch] from a note-input string,
// keeping timing/rests. Notes in a chord are filtered individually; if a whole
// chord is dropped but it had a duration, it becomes a rest of the same length.
function limitNotesToRange(input, minPitch, maxPitch) {
    if (!input) return "";
    const entries = normalise(input).split(",").map(e => e.trim()).filter(Boolean);
    const out = [];
    for (const entry of entries) {
        if (/^_+$/.test(entry)) { out.push(entry); continue; }     // pure rest
        const { notes, step } = parseEntry(entry);
        const kept = notes
            .filter(n => {
                const p = noteToPitch(translateNote(n.token));
                return p != null && p >= minPitch && p <= maxPitch;
            })
            .map(n => ({ token: transformNote(n.token), hold: n.hold })); // canonical form (e.g. AS5 -> As5)

        if (kept.length > 0) {
            out.push(formatEntry(kept, step));
        } else if (step > 0) {
            out.push("_".repeat(step)); // all notes dropped, but preserve the beat as a rest
        }
        // all dropped with no duration -> remove the entry entirely
    }
    return out.join(",");
}

// Lowest and highest pitch played in any of the given note inputs, or null if none
function musicPitchRange(...inputs) {
    let low = Infinity, high = -Infinity;
    for (const input of inputs) {
        if (!input) continue;
        for (const entry of normalise(input).split(",")) {
            if (!entry || /^_+$/.test(entry)) continue;
            for (const n of parseEntry(entry).notes) {
                const p = noteToPitch(translateNote(n.token));
                if (p == null) continue;
                if (p < low) low = p;
                if (p > high) high = p;
            }
        }
    }
    return low <= high ? { low, high } : null;
}

// --- Sound ---
// The natural sound's settings (script.js). Times in seconds unless named Ms.
const SOUND = {
    trim: 1.3,          // level into the limiter, set so a single note is as loud as before
    reverbWet: 0.12,    // how much room
    reverbSeconds: 1.8, // how long the room rings
    heldFloor: 0.5,     // a held note eases down towards half its level...
    heldFade: 2.5,      // ...this slowly (the recordings' tails were made louder)
    minHoldMs: 120,     // the shortest a note rings before the damper comes down
    // Sustain Pedal (Settings > Music): see pedalChanges
    pedalBassBelow: 48, // a left-hand note below C4 is a new bass note...
    pedalMinMs: 500,    // ...and the pedal changes on it, if held this long already
    pedalMaxMs: 2000,   // with no new bass note, it changes after this anyway
    pedalCapMs: 4000    // and no note rings on more than this past its own length
};
// When the sustain pedal is lifted and pressed again. The music has no pedal marks,
// so this does what pianists usually do: change it on each new bass note (so the
// harmony changes cleanly), and every couple of seconds at most (so melodies and
// runs don't blur). onsets: [{ time (ms), hand: "Left"/"Right", pitch }].
// Returns the change times in order.
function pedalChanges(onsets) {
    const byTime = new Map();
    for (const o of onsets) {
        const bass = o.hand === "Left" && o.pitch != null && o.pitch < SOUND.pedalBassBelow;
        byTime.set(o.time, byTime.get(o.time) || bass);
    }
    const times = [...byTime.keys()].sort((a, b) => a - b);
    const changes = [];
    let last = times.length ? times[0] : 0;
    for (const t of times) {
        const since = t - last;
        if ((byTime.get(t) && since >= SOUND.pedalMinMs) || since >= SOUND.pedalMaxMs) {
            changes.push(t);
            last = t;
        }
    }
    return changes;
}
// With the pedal down, a note let go of at fingerUp keeps ringing until the next
// pedal change (or the cap). A change while the key is still held doesn't stop it,
// as the pedal catches it again.
function pedalReleaseTime(fingerUp, changes) {
    const cap = fingerUp + SOUND.pedalCapMs;
    for (const c of changes) {
        if (c >= fingerUp) return Math.min(c, cap);
    }
    return cap;
}
// How quickly a note dies away once let go of. Bass strings ring on a little under
// the damper; the top notes of a piano have no dampers, so they ring out.
function noteRelease(pitch) {
    if (pitch == null) return 0.25;
    if (pitch >= 78) return 0.6;  // F#6 and up: no dampers
    if (pitch < 36) return 0.35;  // below C3: heavy strings
    return 0.22;
}
// Where a note sits left to right (-1 left, 1 right): low notes a little left,
// high notes a little right, as heard sitting at the piano. Kept gentle.
function notePan(pitch) {
    if (pitch == null) return 0;
    return Math.max(-1, Math.min(1, (pitch - 52) / 44)) * 0.35;
}

// --- Audio voice management ---
// Pick the oldest voices to evict so that, after adding one new voice, the total
// stays within maxVoices. Bounds polyphony so dense passages don't overload/crackle.
function selectVoicesToEvict(voices, maxVoices) {
    const list = voices || [];
    const overflow = (list.length + 1) - maxVoices;
    if (overflow <= 0) return [];
    return list.slice().sort((a, b) => (a.startedAt || 0) - (b.startedAt || 0)).slice(0, overflow);
}

// --- Keyboard shortcuts ---
// True if the element is something the user is typing into or operating, so global
// shortcuts (e.g. spacebar to play/pause) should not hijack the key press.
function isInteractiveElement(el) {
    if (!el) return false;
    if (el.isContentEditable) return true;
    return ["INPUT", "TEXTAREA", "SELECT", "BUTTON", "A"].includes(el.tagName);
}

// --- Tempo control ---
// Snap a tempo value to the target (1x) when it's within threshold, so the
// slider "sticks" to 1x near the middle and you must drag further to leave it.
function snapTempo(value, target = 1, threshold = 0.15) {
    const v = Number(value);
    if (Number.isNaN(v)) return target;
    return Math.abs(v - target) <= threshold ? target : v;
}

// True if the pointer moved far enough to count as a drag rather than a tap/click.
// Used so the tempo slider only snaps to 1x on a tap, never on a drag-release.
function isPointerDrag(startX, currentX, threshold = 4) {
    if (startX == null || currentX == null) return false;
    return Math.abs(currentX - startX) > threshold;
}

// --- Timeline bar feature ---
// Format time
function formatTime(ms) {
    const seconds = Math.floor(ms / 1000);
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
}

// --- MIDI uploading ---
// Translate note holds into underscores
function durationToUnderscores(ticks, tpq, uspq) {
    const msPerQuarter = uspq / 1000;
    const msPerUnderscore = 75;
    const scale = msPerQuarter / msPerUnderscore;
    const quarters = ticks / tpq;
    return "_".repeat(Math.max(1, Math.round(quarters * scale)));
}

// Translate midi notes to the expected note name (A1, Fs3, etc)
function midiToNoteName(midi) {
    const names = ["C","Cs","D","Ds","E","F","Fs","G","Gs","A","As","B"];
    const name = names[midi % 12];
    const octave = Math.floor(midi / 12) - 1;
    return name + octave;
}


// Export code for tests
if (typeof module !== 'undefined') {
    module.exports = { normalise, parseEntry, formatEntry, translateNote, transformNote, formatTime, durationToUnderscores, midiToNoteName, isValidMusicInput, snapTempo, isInteractiveElement, isPointerDrag, musicMatchesQuery, filterMusic, noteToPitch, pitchToNoteName, limitNotesToRange, musicPitchRange, selectVoicesToEvict, SOUND, noteRelease, notePan, pedalChanges, pedalReleaseTime };
}
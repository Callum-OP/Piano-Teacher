// --- On-screen keyboard ---
// Draws the piano for any size, so the keys always fill the width of their frame.
// Sizes match real keyboards, so someone practising on, say, a 61-key keyboard can
// see exactly the keys they have. The smaller sizes can be moved up and down by an
// octave; 76 and 88 keys are fixed, as on a real keyboard.

if (typeof module !== "undefined" && module.exports) {
    // In Node (Jest): pull in the note helpers. In the browser they're already global.
    var { noteToPitch, pitchToNoteName, musicPitchRange } = require("./utils.js");
}

const KEYBOARD_SIZES = {
    25: { octaves: 2, start: 3 },          // C3 to C5
    37: { octaves: 3, start: 3 },          // C3 to C6
    49: { octaves: 4, start: 2 },          // C2 to C6
    61: { octaves: 5, start: 2 },          // C2 to C7
    76: { low: "E1", high: "G7" },
    88: { low: "A0", high: "C8" },
};
const KEYBOARD_DEFAULT = 49;
const KEYBOARD_STORE = "pianoTeacherKeyboard";
// The sounds run from A0 to C8, so a C-to-C keyboard can start from C1 and end at C8
const LOWEST_START_OCTAVE = 1;
const HIGHEST_END_OCTAVE = 8;

// Key drawing, in SVG units: white keys are 30 wide, and at full height 90 tall
const WHITE_W = 30;
const BLACK_W = 18;
const BLACK_OFFSET = 21;       // from the left of the white key before it
const FULL_WHITE_H = 90;
const BLACK_RATIO = 46 / 90;   // black keys are about half as long as white ones
const LABEL_RATIO = 60 / 90;   // labels sit two thirds of the way down
const FULL_HEIGHT_WIDTH = 840; // narrower keyboards get proportionally shorter keys,
                               // so the piano stays the same height on screen

function normaliseKeyboardSize(size) {
    const n = parseInt(size, 10);
    return KEYBOARD_SIZES[n] ? n : KEYBOARD_DEFAULT;
}
function canMoveKeyboard(size) {
    return !!KEYBOARD_SIZES[normaliseKeyboardSize(size)].octaves;
}
// The start octave, kept so the keyboard stays within the sounds there are
function clampKeyboardStart(size, start) {
    const spec = KEYBOARD_SIZES[normaliseKeyboardSize(size)];
    if (!spec.octaves) return null;
    let s = parseInt(start, 10);
    if (Number.isNaN(s)) s = spec.start;
    return Math.max(LOWEST_START_OCTAVE, Math.min(HIGHEST_END_OCTAVE - spec.octaves, s));
}
// Lowest and highest pitch (utils.js numbering: C0 = 0)
function keyboardRange(size, start) {
    size = normaliseKeyboardSize(size);
    const spec = KEYBOARD_SIZES[size];
    if (!spec.octaves) return { low: noteToPitch(spec.low), high: noteToPitch(spec.high) };
    const s = clampKeyboardStart(size, start);
    return { low: s * 12, high: (s + spec.octaves) * 12 };
}
// On changing size: each size's usual range, moved by as many octaves as the
// keyboard had been moved from its own usual range (so switching sizes back and
// forth never drifts, and a keyboard moved up stays up)
function startForSize(size, previousSize, previousStart) {
    size = normaliseKeyboardSize(size);
    const spec = KEYBOARD_SIZES[size];
    if (!spec.octaves) return null;
    const previous = KEYBOARD_SIZES[normaliseKeyboardSize(previousSize)];
    const moved = previous && previous.octaves && previousStart != null ? previousStart - previous.start : 0;
    return clampKeyboardStart(size, spec.start + moved);
}
// "C2–C6"
function keyboardRangeText(range) {
    return pitchToNoteName(range.low) + "–" + pitchToNoteName(range.high);
}

// Every key from low to high: its note, whether it's black, and its x position
function buildKeyLayout(low, high) {
    const keys = [];
    let whites = 0;
    for (let p = low; p <= high; p++) {
        const note = pitchToNoteName(p);
        const black = note.includes("s");
        if (black) {
            keys.push({ note, pitch: p, black: true, x: (whites - 1) * WHITE_W + BLACK_OFFSET });
        } else {
            keys.push({ note, pitch: p, black: false, x: whites * WHITE_W });
            whites++;
        }
    }
    return { keys, whites, width: whites * WHITE_W };
}

// Labels: each C gets its name (C4), and one octave also gets its letters (D to B)
// to help beginners: the second octave from the left, as the piano always had.
function buildKeyLabels(layout) {
    const whites = layout.keys.filter(k => !k.black);
    const cs = whites.filter(k => k.note.startsWith("C"));
    const labels = cs.map(k => ({ text: k.note, x: k.x + WHITE_W / 2, isC: true }));
    const lettersFrom = cs.find((c, i) => i === 1 && c.pitch + 11 <= layout.keys[layout.keys.length - 1].pitch) || cs[0];
    if (lettersFrom) {
        whites.filter(k => k.pitch > lettersFrom.pitch && k.pitch < lettersFrom.pitch + 12)
            .forEach(k => labels.push({ text: k.note.replace(/\d+$/, ""), x: k.x + WHITE_W / 2, isC: false }));
    }
    return labels;
}

// Fit Piano to Music: the smallest keyboard size that has every note from low to
// high, moved to the octave that puts the music nearest its middle. Returns
// { size, start } (start is null for 76 and 88 keys, which don't move).
function fitKeyboardToRange(low, high) {
    const sizes = Object.keys(KEYBOARD_SIZES).map(Number).sort((a, b) => a - b);
    for (const size of sizes) {
        const spec = KEYBOARD_SIZES[size];
        if (!spec.octaves) {
            if (noteToPitch(spec.low) <= low && high <= noteToPitch(spec.high)) return { size, start: null };
            continue;
        }
        const lowest = Math.max(LOWEST_START_OCTAVE, Math.ceil(high / 12) - spec.octaves);
        const highest = Math.min(HIGHEST_END_OCTAVE - spec.octaves, Math.floor(low / 12));
        if (lowest > highest) continue;
        const middle = (low + high) / 2;
        let best = lowest;
        for (let s = lowest; s <= highest; s++) {
            if (Math.abs((s + spec.octaves / 2) * 12 - middle) < Math.abs((best + spec.octaves / 2) * 12 - middle)) best = s;
        }
        return { size, start: best };
    }
    return { size: 88, start: null };
}

// White key height for a keyboard this wide (in SVG units), before fitting to the screen
function naturalWhiteHeight(width) {
    return FULL_WHITE_H * Math.min(1, width / FULL_HEIGHT_WIDTH);
}

if (typeof module !== "undefined" && module.exports) {
    module.exports = { KEYBOARD_SIZES, KEYBOARD_DEFAULT, normaliseKeyboardSize, canMoveKeyboard, clampKeyboardStart, keyboardRange, startForSize, keyboardRangeText, buildKeyLayout, buildKeyLabels, naturalWhiteHeight, fitKeyboardToRange };
}

// --- In the page ---
if (typeof document !== "undefined") {
    const SVG_NS = "http://www.w3.org/2000/svg";
    const keyboardState = { size: KEYBOARD_DEFAULT, start: KEYBOARD_SIZES[KEYBOARD_DEFAULT].start, width: 0 };

    try {
        const saved = JSON.parse(localStorage.getItem(KEYBOARD_STORE) || "{}");
        keyboardState.size = normaliseKeyboardSize(saved.size);
        keyboardState.start = clampKeyboardStart(keyboardState.size, saved.start);
    } catch (e) { /* private mode or bad data: use the default */ }

    // The size the user picked (saved). Fit Piano to Music changes the keyboard shown
    // without saving it, so turning that setting off brings the user's own size back.
    function savedKeyboard() {
        try {
            const saved = JSON.parse(localStorage.getItem(KEYBOARD_STORE) || "{}");
            const size = normaliseKeyboardSize(saved.size);
            return { size, start: clampKeyboardStart(size, saved.start) };
        } catch (e) {
            return { size: KEYBOARD_DEFAULT, start: KEYBOARD_SIZES[KEYBOARD_DEFAULT].start };
        }
    }
    function saveKeyboard() {
        try {
            localStorage.setItem(KEYBOARD_STORE, JSON.stringify({ size: keyboardState.size, start: keyboardState.start }));
        } catch (e) { /* not saved, still works */ }
    }

    // Draw the keys into the piano (replaces what was there)
    function renderKeyboard() {
        const group = document.getElementById("piano-keys");
        if (!group) return;
        const range = keyboardRange(keyboardState.size, keyboardState.start);
        const layout = buildKeyLayout(range.low, range.high);
        keyboardState.width = layout.width;
        // Fewer keys are drawn wider: shrink the labels to match, so they look the
        // same on screen as on the usual 49 keys (29 white keys)
        const svg = document.getElementById("piano");
        if (svg) svg.style.setProperty("--key-label-scale", Math.min(1, layout.whites / 29).toFixed(3));

        const frag = document.createDocumentFragment();
        const rect = (k) => {
            const r = document.createElementNS(SVG_NS, "rect");
            r.setAttribute("x", k.x);
            r.setAttribute("y", 0);
            r.setAttribute("width", k.black ? BLACK_W : WHITE_W);
            if (k.black) r.setAttribute("rx", 4);
            r.setAttribute("class", k.black ? "black-key" : "white-key");
            r.dataset.note = k.note;
            return r;
        };
        // White keys first, then labels, then black keys on top (as they're drawn on a real piano)
        layout.keys.filter(k => !k.black).forEach(k => frag.appendChild(rect(k)));
        buildKeyLabels(layout).forEach(l => {
            const t = document.createElementNS(SVG_NS, "text");
            t.setAttribute("x", l.x);
            t.setAttribute("text-anchor", "middle");
            t.setAttribute("class", l.isC ? "label c" : "label");
            t.textContent = l.text;
            frag.appendChild(t);
        });
        layout.keys.filter(k => k.black).forEach(k => frag.appendChild(rect(k)));
        group.replaceChildren(frag);

        fitKeyboardHeight();
        updateKeyboardControls(range);
    }

    // Key height: normally in proportion, but never so tall that the piano hits its
    // height limit, which would leave empty space at the sides instead of filling the width
    function fitKeyboardHeight() {
        const svg = document.getElementById("piano");
        const group = document.getElementById("piano-keys");
        if (!svg || !group || !keyboardState.width) return;
        const width = keyboardState.width;
        let whiteH = naturalWhiteHeight(width);
        const maxPx = parseFloat(getComputedStyle(svg).maxHeight);
        const widthPx = svg.parentElement ? svg.parentElement.clientWidth : 0;
        if (maxPx > 0 && widthPx > 0) {
            const maxUnits = maxPx * width / widthPx - 1; // the height that fits, in SVG units
            whiteH = Math.max(24, Math.min(whiteH, maxUnits));
        }
        whiteH = Math.round(whiteH * 10) / 10;
        const blackH = Math.round(whiteH * BLACK_RATIO * 10) / 10;
        const labelY = Math.round(whiteH * LABEL_RATIO * 10) / 10;
        group.querySelectorAll(".white-key").forEach(r => r.setAttribute("height", whiteH));
        group.querySelectorAll(".black-key").forEach(r => r.setAttribute("height", blackH));
        group.querySelectorAll(".label").forEach(t => t.setAttribute("y", labelY));
        svg.setAttribute("viewBox", `0 0 ${width} ${whiteH + 1}`);
    }

    function updateKeyboardControls(range) {
        const select = document.getElementById("keyboard-size");
        if (select) select.value = String(keyboardState.size);
        const movable = canMoveKeyboard(keyboardState.size);
        const oc = document.getElementById("octave-controls");
        if (oc) oc.classList.toggle("d-none", !movable);
        const text = document.getElementById("keyboard-range");
        if (text) text.textContent = keyboardRangeText(range);
        const spec = KEYBOARD_SIZES[keyboardState.size];
        const down = document.getElementById("decreaseOctave");
        const up = document.getElementById("increaseOctave");
        if (movable && down && up) {
            down.disabled = keyboardState.start <= LOWEST_START_OCTAVE;
            up.disabled = keyboardState.start >= HIGHEST_END_OCTAVE - spec.octaves;
        }
    }

    function setKeyboardSize(size) {
        const previousSize = keyboardState.size, previousStart = keyboardState.start;
        keyboardState.size = normaliseKeyboardSize(size);
        keyboardState.start = startForSize(keyboardState.size, previousSize, previousStart);
        saveKeyboard();
        if (typeof updatePiano === "function") updatePiano(); else renderKeyboard();
    }
    function moveKeyboard(octaves) {
        if (!canMoveKeyboard(keyboardState.size)) return;
        const next = clampKeyboardStart(keyboardState.size, keyboardState.start + octaves);
        if (next === keyboardState.start) return;
        keyboardState.start = next;
        saveKeyboard();
        if (typeof updatePiano === "function") updatePiano(); else renderKeyboard();
    }
    // Show a keyboard without saving it (Fit Piano to Music). Redraws only on a change.
    function showKeyboard(size, start) {
        size = normaliseKeyboardSize(size);
        start = clampKeyboardStart(size, start);
        if (size === keyboardState.size && start === keyboardState.start) return false;
        keyboardState.size = size;
        keyboardState.start = start;
        if (typeof updatePiano === "function") updatePiano(); else renderKeyboard();
        return true;
    }
    // Size the piano to the notes in these inputs; false if there are none
    function fitKeyboardToMusic(...inputs) {
        const range = musicPitchRange(...inputs);
        if (!range) return false;
        const fit = fitKeyboardToRange(range.low, range.high);
        showKeyboard(fit.size, fit.start);
        return true;
    }
    function restoreSavedKeyboard() {
        const saved = savedKeyboard();
        showKeyboard(saved.size, saved.start);
    }

    // The octave buttons in the More panel
    function increaseOctave() { moveKeyboard(1); }
    function decreaseOctave() { moveKeyboard(-1); }

    window.renderKeyboard = renderKeyboard;
    window.fitKeyboardHeight = fitKeyboardHeight;
    window.setKeyboardSize = setKeyboardSize;
    window.increaseOctave = increaseOctave;
    window.decreaseOctave = decreaseOctave;
    window.fitKeyboardToMusic = fitKeyboardToMusic;
    window.restoreSavedKeyboard = restoreSavedKeyboard;

    // Draw straight away so the piano is never empty, then wire up the size picker
    renderKeyboard();
    const sizeSelect = document.getElementById("keyboard-size");
    if (sizeSelect) sizeSelect.addEventListener("change", () => setKeyboardSize(sizeSelect.value));
}

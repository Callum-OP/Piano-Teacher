// Loop a section: mark a start (A) and an end (B) while a piece plays, and playback
// jumps from B back to A until the loop is turned off. Optionally the tempo rises a
// little on every repeat (up to 1x), so a hard passage can be learnt slowly, then sped up.
//
// Times are in the same milliseconds as globalTime in script.js. The pure functions at
// the top hold the rules and are tested; the rest wires them to the buttons and the timeline.

const LOOP_MIN_LENGTH = 500;     // ms; shorter loops would just stutter
const LOOP_SPEEDUP_STEP = 0.05;  // tempo added per repeat when "speed up" is on
const LOOP_SPEEDUP_TARGET = 1;   // ...until it reaches normal speed

function createLoopState() {
    return { start: null, end: null, enabled: false, speedUp: false, repeats: 0 };
}

function clampTime(time, total) {
    const t = Number(time);
    if (!Number.isFinite(t)) return 0;
    return Math.max(0, Math.min(t, Math.max(0, total)));
}

// Set A. If B is now too close or before it, B is dropped (and the loop turns off).
function setLoopStart(state, time, total) {
    state.start = clampTime(time, total);
    if (state.end !== null && state.end - state.start < LOOP_MIN_LENGTH) {
        state.end = null;
        state.enabled = false;
    }
    state.repeats = 0;
    return state;
}

// Set B and turn the loop on. Without an A the loop starts at the beginning.
// Returns false (changing nothing) if B would be before A or too close to it.
function setLoopEnd(state, time, total) {
    const end = clampTime(time, total);
    const start = state.start === null ? 0 : state.start;
    if (end - start < LOOP_MIN_LENGTH) return false;
    state.start = start;
    state.end = end;
    state.enabled = true;
    state.repeats = 0;
    return true;
}

// Forget A and B. The speed-up choice is a preference, so it is kept.
function clearLoop(state) {
    state.start = null;
    state.end = null;
    state.enabled = false;
    state.repeats = 0;
    return state;
}

function hasLoopRange(state) {
    return state.start !== null && state.end !== null;
}

// True when playback at `time` has reached the end of an active loop
function shouldWrap(state, time) {
    return state.enabled && hasLoopRange(state) && time >= state.end;
}

// The tempo for the next repeat: a step faster, never past the target, never slower
function nextLoopTempo(current, step = LOOP_SPEEDUP_STEP, target = LOOP_SPEEDUP_TARGET) {
    const c = Number(current);
    if (!Number.isFinite(c) || c >= target) return c;
    return Math.min(target, Math.round((c + step) * 100) / 100);
}

// Where A and B sit along the timeline, as percentages (for the highlighted band)
function loopRangePercent(state, total) {
    if (!hasLoopRange(state) || !(total > 0)) return null;
    return { start: (state.start / total) * 100, end: (state.end / total) * 100 };
}

// --- Page wiring (only in the browser; these use script.js globals) ---

const loopState = createLoopState();

function setLoopStartHere() {
    if (typeof scheduledNotes === "undefined" || scheduledNotes.length === 0) return;
    setLoopStart(loopState, globalTime, totalDuration);
    updateLoopUI();
}

function setLoopEndHere() {
    if (typeof scheduledNotes === "undefined" || scheduledNotes.length === 0) return;
    if (!setLoopEnd(loopState, globalTime, totalDuration)) {
        showLoopMessage("Set the end a little after the start: play on further, then press B.");
        return;
    }
    // Start practising straight away from A
    seekTo(loopState.start);
    updateLoopUI();
}

// The Loop button: on/off once A and B are set
function toggleLoop() {
    if (!hasLoopRange(loopState)) {
        showLoopMessage("Press A where the part starts, then B where it ends.");
        return;
    }
    loopState.enabled = !loopState.enabled;
    loopState.repeats = 0;
    if (loopState.enabled && (globalTime < loopState.start || globalTime >= loopState.end)) {
        seekTo(loopState.start);
    }
    updateLoopUI();
}

function clearLoopPoints() {
    clearLoop(loopState);
    updateLoopUI();
}

function setLoopSpeedUp(on) {
    loopState.speedUp = !!on;
    updateLoopUI();
}

// Called by tick() in script.js every frame while playing
function checkLoopWrap() {
    if (!shouldWrap(loopState, globalTime)) return false;
    loopState.repeats++;
    if (loopState.speedUp && typeof tempo !== "undefined" && tempo) {
        const next = nextLoopTempo(tempoScale);
        if (next !== tempoScale) {
            tempo.value = next;
            applyTempoFromSlider(false);
        }
    }
    seekTo(loopState.start);
    updateLoopUI();
    return true;
}

let loopMessageTimer = null;
function showLoopMessage(text) {
    const msg = document.getElementById("loop-message");
    if (!msg) return;
    msg.textContent = text;
    msg.hidden = false;
    clearTimeout(loopMessageTimer);
    loopMessageTimer = setTimeout(() => { msg.hidden = true; }, 4000);
}

function updateLoopUI() {
    const startBtn = document.getElementById("loop-start");
    const endBtn = document.getElementById("loop-end");
    const toggleBtn = document.getElementById("loop-toggle");
    const clearBtn = document.getElementById("loop-clear");
    const speedUp = document.getElementById("loop-speedup");
    const band = document.getElementById("loop-band");
    const repeats = document.getElementById("loop-repeats");
    if (!startBtn) return;

    const fmt = (t) => (typeof formatTime === "function" ? formatTime(t) : String(Math.round(t / 1000)));
    startBtn.querySelector(".loop-time").textContent = loopState.start === null ? "Set start" : fmt(loopState.start);
    endBtn.querySelector(".loop-time").textContent = loopState.end === null ? "Set end" : fmt(loopState.end);
    startBtn.classList.toggle("is-set", loopState.start !== null);
    endBtn.classList.toggle("is-set", loopState.end !== null);

    const ready = hasLoopRange(loopState);
    toggleBtn.classList.toggle("active", loopState.enabled);
    toggleBtn.setAttribute("aria-pressed", String(loopState.enabled));
    toggleBtn.querySelector(".loop-toggle-text").textContent = loopState.enabled ? "Loop on" : "Loop off";
    toggleBtn.disabled = !ready;
    clearBtn.disabled = loopState.start === null && loopState.end === null;
    if (speedUp) speedUp.checked = loopState.speedUp;

    if (repeats) {
        repeats.textContent = loopState.enabled && loopState.repeats > 0
            ? `Repeat ${loopState.repeats}${loopState.speedUp ? ` · ${tempoScale}x` : ""}`
            : "";
    }

    // Highlight the looped part of the timeline
    const range = loopRangePercent(loopState, totalDuration);
    if (band) {
        band.hidden = !range;
        if (range) {
            // As 0–1 fractions: the CSS places the band along the slider's track with them
            band.style.setProperty("--loop-a", String(range.start / 100));
            band.style.setProperty("--loop-b", String(range.end / 100));
        }
        band.classList.toggle("is-off", !loopState.enabled);
    }
}

function initLoop() {
    const speedUp = document.getElementById("loop-speedup");
    if (speedUp) speedUp.addEventListener("change", () => setLoopSpeedUp(speedUp.checked));
    updateLoopUI();
}

if (typeof document !== "undefined") {
    document.addEventListener("DOMContentLoaded", initLoop);
}

if (typeof module !== "undefined") {
    module.exports = {
        createLoopState, setLoopStart, setLoopEnd, clearLoop, hasLoopRange, shouldWrap,
        nextLoopTempo, loopRangePercent, LOOP_MIN_LENGTH, LOOP_SPEEDUP_STEP
    };
}

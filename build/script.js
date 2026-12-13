// This is the main script for the piano, buttons and autoplay functionality

// Audio setup
const audioContext = new (window.AudioContext || window.webkitAudioContext)();
const audioBuffers = {};
const voices = [];      // currently sounding voices: { noteName, src, gain, startedAt }
const MAX_VOICES = 32;  // polyphony cap â€” bounds runaway/orphaned voices without cutting normal playing short
const masterGain = audioContext.createGain(); // the volume slider

// Two ways out to the speakers. Settings > Music > Original Sound picks between them.
//  - Natural (default): each note to its own spot left to right, a little room
//    reverb, and a limiter that only catches peaks, so chords stay fuller than
//    single notes, as on a real piano.
//  - Original: the earlier sound, through the browser's default compressor.
const soundOut = (function buildSoundOutput(ctx) {
    const bus = ctx.createGain();
    bus.gain.value = SOUND.trim;
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -6;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.15;
    // The browser's compressor always adds its own make-up gain; this takes it back
    // so even the biggest chords stay just under full scale (no distortion)
    const afterLimiter = ctx.createGain();
    afterLimiter.gain.value = 0.85;
    bus.connect(limiter);
    limiter.connect(afterLimiter);
    afterLimiter.connect(ctx.destination);

    const reverb = ctx.createConvolver();
    reverb.buffer = makeRoomImpulse(ctx, SOUND.reverbSeconds);
    const wet = ctx.createGain();
    wet.gain.value = SOUND.reverbWet;
    reverb.connect(wet);
    wet.connect(bus);

    const compressor = ctx.createDynamicsCompressor(); // the original sound's

    let original = null;
    function setOriginal(on) {
        on = !!on;
        if (on === original) return;
        original = on;
        masterGain.disconnect();
        if (on) {
            masterGain.connect(compressor);
            compressor.connect(ctx.destination);
        } else {
            try { compressor.disconnect(); } catch (e) {}
            masterGain.connect(bus);
            masterGain.connect(reverb);
        }
    }
    setOriginal(false);
    return { setOriginal, isOriginal: () => original };
})(audioContext);

// A small, soft room: stereo noise fading away, darkened so it doesn't hiss
function makeRoomImpulse(ctx, seconds) {
    const length = Math.round(ctx.sampleRate * seconds);
    const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
    const preDelay = Math.round(ctx.sampleRate * 0.012);
    for (let c = 0; c < 2; c++) {
        const d = impulse.getChannelData(c);
        let smooth = 0;
        for (let i = preDelay; i < length; i++) {
            const t = (i - preDelay) / ctx.sampleRate;
            smooth += 0.35 * ((Math.random() * 2 - 1) - smooth); // one-pole low-pass
            d[i] = smooth * Math.exp(-t / (seconds / 6.9)); // -60dB by the end
        }
    }
    return impulse;
}

// Sustain Pedal (Settings > Music): notes ring on after their key is let go, until
// the pedal changes (see pedalChanges in utils.js). Natural sound only.
let sustainPedal = true;
function setSustainPedal(on) {
    if (sustainPedal === !!on) return;
    sustainPedal = !!on;
    if (scheduledNotes.length) applySustainPedal(scheduledNotes); // takes effect from the next note
}

// Switch between the natural and original sound (Settings > Music)
function setOriginalSound(on) {
    if (soundOut.isOriginal() === !!on) return;
    stopAllNotes();
    soundOut.setOriginal(on);
}

// Set initial volume from slider (the live input listener is wired up later via the `volume` const)
masterGain.gain.value = Number(document.getElementById("volume").value);

// Preset music
let musicLibrary = [];
const musicSelect = document.getElementById("musicSelect");

// Timeline set up
let totalDuration = 0;
let isScrubbingTimeline = false;
let rewindInterval, forwardInterval;

// Range inputs
const timeline = document.getElementById("timeline");
const tempo = document.getElementById("tempo");
const tempoVal = document.getElementById("tempoVal");
const volume = document.getElementById("volume");
document.addEventListener("DOMContentLoaded", () => {
    const uiScale = document.getElementById("ui-scale");
    if (uiScale) {
        const settings = loadSettings();
        uiScale.value = settings.uiScale || 1;
        updateRangeFill(uiScale);
        uiScale.addEventListener("input", () => updateRangeFill(uiScale));
    }
});

// Falling notes
let isPaused = false, tempoScale = 1, lastFrameTime = null, globalTime = 0;
let activeNotes = [];
let scheduledNotes = []; // Full schedule for lookahead spawning
const LOOKAHEAD = 3000; // Window to spawn upcoming notes
const previewLayer = document.getElementById("note-overlay");

// Animation loop handle. The loop only runs while notes are actively playing, then
// stops itself — so we don't burn CPU/battery rendering nothing 60 times a second.
let rafId = null;
function startLoop() {
    if (rafId === null) {
        lastFrameTime = null;
        rafId = requestAnimationFrame(tick);
    }
}

// Which hands are enabled (lets the user focus on one hand at a time)
const handState = createHandState();

// Countdown
let countdownSeconds = 0;
let countdownInterval = null;
let countdownPaused = false;

// The keys on screen (drawn by keyboard.js, for the size chosen in More)
let activePiano = document.getElementById("piano-keys");

// Wakelock
let wakeLock = null;
let pauseWakeLockTimer = null;
const PAUSE_WAKELOCK_TIMEOUT = 2 * 60 * 1000; // 2 minutes

// --- Wake lock helpers ---
// Only returns true if music is actively playing
function isPlaying() {
    return scheduledNotes.length > 0 && !isPaused && globalTime < totalDuration;
}

async function enableWakeLock() {
    if (!isPlaying()) {
        console.log('[WakeLock] enableWakeLock skipped, not playing');
        return;
    }
    try {
        if (!wakeLock || wakeLock.released) {
            wakeLock = await navigator.wakeLock.request("screen");
            console.log('[WakeLock] Acquired');
        } else {
            console.log('[WakeLock] Already active, skipped');
        }
    } catch (err) {
        console.error("Wake Lock error:", err);
    }
}

function disableWakeLock() {
    clearTimeout(pauseWakeLockTimer);
    pauseWakeLockTimer = null;
    if (wakeLock && !wakeLock.released) {
        wakeLock.release();
        wakeLock = null;
        console.log('[WakeLock] Released');
    }
}

function startPauseWakeLockTimer() {
    // Only start timer if music is mid-piece (not finished)
    if (scheduledNotes.length === 0 || globalTime >= totalDuration) {
        console.log('[WakeLock] No timer started — music not mid-piece');
        return;
    }
    clearTimeout(pauseWakeLockTimer);
    pauseWakeLockTimer = setTimeout(() => {
        console.log('[WakeLock] Pause timer fired — releasing');
        disableWakeLock();
    }, PAUSE_WAKELOCK_TIMEOUT);
    console.log('[WakeLock] Pause timer started');
}

// Handle returning to app
document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
        if (isPlaying()) {
            enableWakeLock();
        } else if (isPaused && scheduledNotes.length > 0 && globalTime < totalDuration) {
            // Only restart timer if wake lock is still active
            // If 2 minute timer already fired, leave wake lock off
            if (wakeLock && !wakeLock.released) {
                startPauseWakeLockTimer();
            } else {
                console.log('[WakeLock] Returned while paused but wake lock already released — leaving off');
            }
        } else {
            disableWakeLock();
        }
    } else {
        clearTimeout(pauseWakeLockTimer);
        pauseWakeLockTimer = null;
        console.log('[WakeLock] App hidden — pause timer cleared');
    }
});

// --- Music library select ---
// Set up default music to choose from
fetch('./music.json')
    .then(r => r.json())
    .then(data => { musicLibrary = data; initMusicSelect(); })
    .catch(err => console.error("Error loading music:", err));

// Set up the preset dropdown: render all options, then wire the change handler
// and the search box (both attached once).
function initMusicSelect() {
    renderMusicOptions(""); // Full dropdown stays available for browsing
    if (typeof renderLibraryLists === "function") renderLibraryLists(); // Choose music pop-up

    // Populate the note inputs when a preset is chosen from the dropdown
    musicSelect.addEventListener("change", (e) => {
        const selected = musicLibrary[e.target.value];
        if (selected) loadPresetIntoInputs(selected);
    });

    // Live search: show a clickable results list as the user types
    const search = document.getElementById("presetSearch");
    const results = document.getElementById("presetResults");
    if (search && results) {
        search.addEventListener("input", () => renderPresetResults(search.value));
        // Enter selects the first match
        search.addEventListener("keydown", (e) => {
            if (e.key === "Enter") {
                e.preventDefault();
                const first = results.querySelector(".search-result");
                if (first) first.click();
            }
        });
        // Hide the list when clicking elsewhere
        document.addEventListener("click", (e) => {
            if (e.target !== search && !results.contains(e.target)) results.hidden = true;
        });
    }
}

// Load a preset's notes into the input fields
function loadPresetIntoInputs(piece) {
    document.getElementById("noteInputLeft").value = piece.left || "";
    document.getElementById("noteInputRight").value = piece.right || "";
    maybeLimitToPianoSize();
    if (typeof syncEditorFromInputsIfActive === "function") syncEditorFromInputsIfActive();
}

// --- Limit notes to piano size ---
// Pitch range of the piano that is currently shown (accounts for extended mode
// and octave shifts, since both are reflected in each key's data-note).
function getPianoPitchRange() {
    if (!activePiano) return null;
    const pitches = [...activePiano.querySelectorAll('[data-note]')]
        .map(k => noteToPitch(k.dataset.note))
        .filter(p => p != null);
    if (!pitches.length) return null;
    return { min: Math.min(...pitches), max: Math.max(...pitches) };
}

// Trim both hands' inputs to the current piano range
function applyPianoLimit() {
    const range = getPianoPitchRange();
    if (!range) return;
    const leftEl = document.getElementById("noteInputLeft");
    const rightEl = document.getElementById("noteInputRight");
    if (leftEl) leftEl.value = limitNotesToRange(leftEl.value, range.min, range.max);
    if (rightEl) rightEl.value = limitNotesToRange(rightEl.value, range.min, range.max);
}

// After music is loaded: size the piano to it (Fit Piano to Music), then drop any
// notes still off the keys (Limit Notes to Piano Size), each only if turned on
function maybeLimitToPianoSize() {
    maybeFitPianoToMusic();
    const toggle = document.getElementById("limit-piano");
    if (toggle && toggle.checked) applyPianoLimit();
}

// Fit Piano to Music: show the smallest keyboard that has every note of the piece
function maybeFitPianoToMusic() {
    const toggle = document.getElementById("fit-piano");
    if (!toggle || !toggle.checked || typeof fitKeyboardToMusic !== "function") return;
    fitKeyboardToMusic(document.getElementById("noteInputLeft").value, document.getElementById("noteInputRight").value);
}


// Return the title to display for a preset, honouring the "Use Formal Titles" setting.
// Falls back to the normal title if no formal title is available.
function getDisplayTitle(music) {
    if (!music) return "";
    const settings = (typeof loadSettings === "function") ? loadSettings() : {};
    if (settings.useFormalTitles && music.formalTitle) return music.formalTitle;
    return music.title || "";
}

// Re-render whatever preset title lists are currently on screen (dropdown + live
// search results). Called whenever the "Use Formal Titles" setting changes.
function refreshMusicTitles() {
    if (!musicLibrary.length) return;
    const search = document.getElementById("presetSearch");
    renderMusicOptions(search ? search.value : "");
    const results = document.getElementById("presetResults");
    if (search && results && !results.hidden) renderPresetResults(search.value);
    if (typeof renderLibraryLists === "function") renderLibraryLists();
}

// Render the live search results for the preset list
function renderPresetResults(query) {
    const results = document.getElementById("presetResults");
    if (!results) return;
    const q = (query || "").trim();
    results.innerHTML = "";

    if (!q) { results.hidden = true; return; }

    // Keep the original library index so selection loads the right piece
    const matches = [];
    musicLibrary.forEach((music, index) => {
        if (musicMatchesQuery(music, q)) matches.push({ music, index });
    });

    if (matches.length === 0) {
        const none = document.createElement("div");
        none.className = "no-results";
        none.textContent = "No matches";
        results.appendChild(none);
        results.hidden = false;
        return;
    }

    matches.slice(0, 50).forEach(({ music, index }) => {
        const item = makeSearchResultItem(getDisplayTitle(music), music.composer);
        item.addEventListener("click", () => {
            loadPresetIntoInputs(music);
            musicSelect.value = index;
            results.hidden = true;
        });
        results.appendChild(item);
    });
    results.hidden = false;
}

// Build one result row (title + composer) using textContent to avoid HTML injection
function makeSearchResultItem(title, composer) {
    const item = document.createElement("div");
    item.className = "search-result";
    item.setAttribute("role", "option");
    const titleSpan = document.createElement("span");
    titleSpan.textContent = title || "(untitled)";
    item.appendChild(titleSpan);
    if (composer) {
        const comp = document.createElement("span");
        comp.className = "composer";
        comp.textContent = " — " + composer;
        item.appendChild(comp);
    }
    return item;
}

// Rebuild the preset options, optionally filtered by a search query.
// Option values stay as the original musicLibrary index so the change handler keeps working.
function renderMusicOptions(query) {
    musicSelect.innerHTML = '<option value="">-- Select music --</option>';

    // Group matching pieces by composer
    const grouped = {};
    musicLibrary.forEach((music, index) => {
        if (!musicMatchesQuery(music, query)) return;
        if (!grouped[music.composer]) grouped[music.composer] = [];
        grouped[music.composer].push({ music, index });
    });

    Object.entries(grouped).forEach(([composer, pieces]) => {
        const group = document.createElement("optgroup");
        group.label = composer;
        pieces.forEach(({ music, index }) => {
            const option = document.createElement("option");
            option.value = index;
            option.textContent = getDisplayTitle(music);
            group.appendChild(option);
        });
        musicSelect.appendChild(group);
    });
}

// --- Audio play/stop ---
// Play an audio file
// Remove a voice from the active pool
function removeVoice(v) {
    const i = voices.indexOf(v);
    if (i >= 0) voices.splice(i, 1);
}
// Quickly fade out and stop a set of voices, freeing them immediately.
// Used for retriggers, voice-stealing and full stops — keeps audio bounded.
function cutVoices(list, fade) {
    const now = audioContext.currentTime;
    const t = fade || 0.03;
    list.forEach(v => {
        try {
            v.gain.gain.cancelScheduledValues(now);
            v.gain.gain.setValueAtTime(v.gain.gain.value, now);
            v.gain.gain.linearRampToValueAtTime(0, now + t);
            v.src.stop(now + t + 0.02);
        } catch (e) {}
        removeVoice(v);
    });
}
// Stop every sounding voice (used on stop/clear/piano change/scrub)
function stopAllNotes() {
    heldNotes.length = 0;
    cutVoices(voices.slice(), 0.05);
}

// Notes with no recording of their own borrow a neighbour's, played higher or lower
const SOUND_STAND_INS = { as0: { from: "a0", semitones: 1 } };
function soundFor(noteName) {
    const key = String(noteName).toLowerCase();
    const standIn = SOUND_STAND_INS[key];
    return standIn ? { key: standIn.from, rate: Math.pow(2, standIn.semitones / 12) } : { key, rate: 1 };
}

// Fetch + decode a note's sound into the cache (once). Returns a promise so callers
// can await it; de-duplicates concurrent loads of the same note.
const loadingBuffers = {};
function preloadNote(noteName) {
    const key = soundFor(noteName).key;
    if (audioBuffers[key]) return Promise.resolve();
    if (loadingBuffers[key]) return loadingBuffers[key];
    loadingBuffers[key] = (async () => {
        try {
            const res = await fetch(`./sounds/${key}.ogg`);
            const buf = await res.arrayBuffer();
            audioBuffers[key] = await audioContext.decodeAudioData(buf);
        } catch (e) {
            console.error("Could not load sound:", key, e);
        } finally {
            delete loadingBuffers[key];
        }
    })();
    return loadingBuffers[key];
}

// Warm the cache for a piece's notes BEFORE they need to sound, so playback has no
// fetch/decode lag. Loads them one at a time with a small gap (never a batch decode,
// which can spike), and is cancellable so restarting a piece doesn't pile up.
let preloadGen = 0;
function preloadNotes(noteNames) {
    const gen = ++preloadGen;
    const queue = [...new Set((noteNames || []).map(n => soundFor(n).key))]
        .filter(k => !audioBuffers[k]);
    let i = 0;
    function next() {
        if (gen !== preloadGen || i >= queue.length) return; // cancelled or done
        preloadNote(queue[i++]).finally(() => setTimeout(next, 40));
    }
    next();
}

async function playNote(filePath, noteName) {
    const { key, rate } = soundFor(noteName);

    // Make sure the sound is loaded (instant if it was preloaded)
    if (!audioBuffers[key]) {
        await preloadNote(noteName);
        if (!audioBuffers[key]) return null; // load failed â€” skip silently
    }

    const now = audioContext.currentTime;

    // Retrigger: quickly cut existing voices for the same key so rapid repeats don't stack
    cutVoices(voices.filter(v => v.noteName === noteName));
    // Polyphony cap: steal the oldest voices if adding this one would exceed the limit
    cutVoices(selectVoicesToEvict(voices, MAX_VOICES));

    const original = soundOut.isOriginal();
    const src = audioContext.createBufferSource();
    const gain = audioContext.createGain();
    src.buffer = audioBuffers[key];
    if (rate !== 1) src.playbackRate.value = rate;
    src.connect(gain);
    if (original || !audioContext.createStereoPanner) {
        gain.connect(masterGain);
    } else {
        // Low notes a little to the left, high notes to the right, as heard at the piano
        const pan = audioContext.createStereoPanner();
        pan.pan.value = notePan(noteToPitch(transformNote(noteName)));
        gain.connect(pan);
        pan.connect(masterGain);
    }
    gain.gain.setValueAtTime(1, now);
    // The recordings were made louder as they fade (for a long tail), so while a key
    // is held the sound eases down a little, as a real piano's would
    if (!original) gain.gain.setTargetAtTime(SOUND.heldFloor, now + 0.05, SOUND.heldFade);
    src.start(now);

    const voice = { noteName, src, gain, startedAt: now, original };
    voices.push(voice);
    src.onended = () => removeVoice(voice);
    return voice;
}
// Let go of one voice: the damper comes down and the note dies away. The voice stays
// in the pool until it actually ends (onended) so a same-key retrigger can still cut
// it cleanly and the polyphony cap can still steal it if things get busy.
function releaseVoice(v) {
    if (!v || v.released) return;
    v.released = true;
    const now = audioContext.currentTime;
    const fade = v.original ? 0.7 : noteRelease(noteToPitch(transformNote(v.noteName)));
    try {
        v.gain.gain.cancelScheduledValues(now);
        v.gain.gain.setValueAtTime(v.gain.gain.value, now);
        v.gain.gain.setTargetAtTime(0, now, fade);
        v.src.stop(now + (v.original ? 2 : fade * 7)); // then free via onended
    } catch (e) {}
}
// Note-off for a key (the user letting go of it): releases every voice of that note
function stopNote(noteName) {
    voices.filter(v => v.noteName === noteName).forEach(releaseVoice);
}
// Play a note and let go of it after ms (real time). The original sound always lets
// go after 0.4s, as it used to; the natural sound holds the note for its length.
function playNoteFor(noteName, ms) {
    const voiceReady = playNote(`./sounds/${String(noteName).toLowerCase()}.ogg`, noteName);
    const holdMs = soundOut.isOriginal() ? 400 : Math.max(SOUND.minHoldMs, ms);
    const timer = setTimeout(() => voiceReady.then(releaseVoice), holdMs);
    return { voiceReady, timer };
}

// Autoplay's held notes, let go in music time, so tempo, pause and seeking all
// follow the music: { voiceReady, startAt, releaseAt } (ms of music)
const heldNotes = [];
function holdNoteUntil(noteName, startAt, holdMs) {
    const voiceReady = playNote(`./sounds/${String(noteName).toLowerCase()}.ogg`, noteName);
    const original = soundOut.isOriginal();
    if (original) {
        setTimeout(() => voiceReady.then(releaseVoice), 400);
        return;
    }
    heldNotes.push({ voiceReady, startAt, releaseAt: startAt + Math.max(SOUND.minHoldMs * tempoScale, holdMs) });
}
// Work out how long each note rings with the pedal down (ringFor, ms of music), or
// clear it when the pedal is off
function applySustainPedal(notes) {
    if (!sustainPedal) { notes.forEach(n => { n.ringFor = null; }); return; }
    const changes = pedalChanges(notes.map(n => ({
        time: n.scheduledStart, hand: n.hand, pitch: noteToPitch(transformNote(n.noteName))
    })));
    notes.forEach(n => {
        n.ringFor = pedalReleaseTime(n.scheduledStart + n.delay, changes) - n.scheduledStart;
    });
}

// Each frame: let go of notes whose time is up, or all of them (paused, moved back)
function releaseHeldNotes(all) {
    for (let i = heldNotes.length - 1; i >= 0; i--) {
        const h = heldNotes[i];
        if (all || globalTime >= h.releaseAt || globalTime < h.startAt) {
            h.voiceReady.then(releaseVoice);
            heldNotes.splice(i, 1);
        }
    }
}

// Store active highlight timeouts per key
const highlightTimeouts = {};

// Highlight keys on the html keyboard piano
function highlightKey(noteName, duration, hand) {
    const key = getKeyElement(noteName);
    if (!key) return;

    // Clear any existing timeout for this key so it doesn't remove the new highlight
    if (highlightTimeouts[noteName]) {
        clearTimeout(highlightTimeouts[noteName]);
        delete highlightTimeouts[noteName];
    }

    // A key can only be highlighted by one hand at a time, so always drop any
    // stale hand class before applying the new one. Without this, overlapping
    // hits on the same key from different hands (e.g. a fast right-hand run
    // with a left-hand note in the middle) can pre-empt each other's removal
    // timeout and leave a hand class permanently stuck on the key, causing it
    // to show the wrong colour for every future press until the page reloads.
    key.classList.remove("right-hand", "left-hand");
    key.classList.add("active");
    const handClass = hand === "Right" ? "right-hand" : "left-hand";
    key.classList.add(handClass);

    highlightTimeouts[noteName] = setTimeout(() => {
        key.classList.remove("active", "right-hand", "left-hand");
        delete highlightTimeouts[noteName];
    }, duration);
}

// --- Falling note animation ---
// Get html items for piano keys
function getRects(noteName) {
    const key = getKeyElement(noteName);
    if (!key || !previewLayer) return null;
    return {
        keyRect: key.getBoundingClientRect(),
        previewRect: previewLayer.getBoundingClientRect()
    };
}
// Build + append a falling-note element from already-measured geometry.
// Write-only (no layout reads), so the spawn loop can batch all its reads first.
function buildNoteEl(leftOffset, width, delay, hand) {
    const noteDiv = document.createElement("div");
    noteDiv.className = "falling-note"; // This is for css to detect the class
    noteDiv.style.width = `${width}px`; // Set width to width of key
    noteDiv.style.left = `${leftOffset}px`;
    noteDiv.style.height = `${delay / 8}px`; // Set height to length of note
    noteDiv.style.top = "0"; // Vertical position is driven by the transform below
    noteDiv.style.background = (hand == "Right") ? "var(--highlight)" : "var(--highlightAlt)"; // Gold right / blue left
    previewLayer.appendChild(noteDiv);
    noteDiv.style.transform = "translateY(-100%)"; // Shift note upward by its full height (tick adds the fall)
    return noteDiv;
}
// Calculate where falling notes end
function calcTargetTop(noteName) {
    const rects = getRects(noteName);
    if (!rects) return 0;
    const { keyRect, previewRect } = rects;
    return keyRect.top - previewRect.top;
}
// Get key from note
function getKeyElement(noteName) {
  if (!activePiano) return null;
  return activePiano.querySelector(`[data-note="${transformNote(noteName)}"]`);
}

// --- Play notes from input ---
// Play sheet music automatically
function playNotesFromInput(rawInput, hand) {
    // Notes are about to fall: tuck the now-playing card out of their way
    document.body.classList.add('notes-falling');
    // Don't play if there is no input
    if (!rawInput || typeof rawInput !== "string" || rawInput.trim() === "") {
        document.body.classList.remove('notes-falling'); // Nothing to play after all
        return;
    }
    // Count down from 5 seconds
    startCountdown();
    // Normalise input and split by commas
    const entries = normalise(rawInput).split(",").map(n => n.trim()).filter(Boolean);
    let timeOffset = 0;
    const BASEDURATION = 9000;
    // Entries could be several notes at same time, eg: A1+B2+C2
    for (const entry of entries) {
        // The wait until the next entry, and how long each note is held (see parseEntry)
        const { notes, step } = parseEntry(entry);
        const delay = step > 0 ? 75 * step : 50;
        if (!notes.length) { timeOffset += delay; continue; } // If entry is just underscores, treat as delay

        // Notes are the note letter and octave, eg: A1
        for (const n of notes) {
            const noteName = translateNote(n.token);
            const held = n.hold > 0 ? 75 * n.hold : delay;
            // Push into full schedule; "delay" is how long it's held (falling bar and key light)
            scheduledNotes.push({
                el: null, scheduledStart: timeOffset, duration: BASEDURATION,
                startTop: -window.innerHeight, targetTop: null, noteHeight: 20,
                noteName, audioTriggered: false, spawned: false, delay: held, hand
            });
        }
        timeOffset += delay;
    }
    isPaused = false; lastFrameTime = null; globalTime = 0; // Reset everything
    startLoop(); // Begin animation and audio playing
}

// --- Animation loop ---
function tick(ts) {
    if (!lastFrameTime) lastFrameTime = ts;
    const delta = ts - lastFrameTime;
    lastFrameTime = ts;

    if (!isPaused) {
        globalTime += delta * tempoScale;

        // Looping a section: past its end, jump back to its start (see loop.js)
        if (typeof checkLoopWrap === "function" && !isScrubbingTimeline) checkLoopWrap();

        // Stop updating if reached the end of music piece
        if (globalTime >= totalDuration && totalDuration > 0) {
            globalTime = totalDuration;
            isPaused = true; // Stop timeline from continuing
        }
    }

    releaseHeldNotes(isPaused); // let go of notes whose length is up (all of them once paused)
    updateTimelineDisplay(); // Update the timeline bar

    // Lookahead: spawn upcoming notes. Batched to avoid layout thrashing — when a
    // dense chord spawns many notes at once, we read every key rect FIRST, then do
    // all the DOM writes, so the browser reflows once instead of once per note.
    let toSpawn = null;
    for (let i = 0; i < scheduledNotes.length; i++) {
        const sn = scheduledNotes[i];
        // Skip notes whose hand is currently disabled (stays unspawned so it can return if re-enabled)
        if (!sn.spawned && isHandEnabled(handState, sn.hand) && sn.scheduledStart <= globalTime + LOOKAHEAD) {
            (toSpawn || (toSpawn = [])).push(sn);
        }
    }
    if (toSpawn) {
        // Phase 1 — read all geometry up front (one overlay rect for the whole batch)
        const previewRect = previewLayer.getBoundingClientRect();
        const measured = [];
        for (const sn of toSpawn) {
            const key = getKeyElement(sn.noteName);
            if (!key) continue; // no key on the current piano -> retry next frame
            measured.push({ sn, rect: key.getBoundingClientRect() });
        }
        // Phase 2 — create + append all elements (writes only, no reads)
        for (const { sn, rect } of measured) {
            sn.el = buildNoteEl(rect.left - previewRect.left, rect.width, sn.delay, sn.hand);
            sn.targetTop = rect.top - previewRect.top;
            sn.audioTriggered = false;
            sn.spawned = true;
            activeNotes.push(sn);
        }
    }
    for (let i = 0; i < activeNotes.length; i++) {
        const n = activeNotes[i];
        const elapsed = globalTime - n.scheduledStart;
        // Skip until note's time
        if (elapsed < 0) {
            n.audioTriggered = false;
            if (n.el && n.el.parentNode !== previewLayer) previewLayer.appendChild(n.el);
            continue;
        }
        // Play note
        if (!n.audioTriggered && elapsed >= n.duration) {
            holdNoteUntil(n.noteName, n.scheduledStart + n.duration, n.ringFor || n.delay);
            highlightKey(n.noteName, n.delay, n.hand);
            n.audioTriggered = true;
        }
        // Remove note when unneeded
        if (elapsed >= n.duration) {
            if (n.el) n.el.remove(); // Null check
            activeNotes.splice(i, 1);
            i--; // keep index aligned so the note shifted into this slot isn't skipped
            continue;
        }
        
        // Move the note with a GPU transform (compositor only — no layout/paint per frame)
        if (n.el) {
            const progress = elapsed / n.duration;
            const y = n.startTop + (n.targetTop - n.startTop) * progress;
            n.el.style.transform = `translate3d(0, ${y}px, 0) translateY(-100%)`;
        }
    }

    checkIfFinished();

    // Keep looping only while notes are actively playing; otherwise stop until the
    // next play/resume/scrub restarts it (saves CPU/battery when idle or paused).
    if (!isPaused && scheduledNotes.length > 0 && globalTime < totalDuration) {
        rafId = requestAnimationFrame(tick);
    } else {
        rafId = null;
    }
}

// --- Button controls ---

// Play button state helpers
function setButtonToRestart() {
    const btn = document.querySelector("#pause");
    const btnIcon = document.querySelector("#pause i");
    if (!btnIcon || !btn) return;
    btnIcon.classList.remove("bi-pause-fill", "bi-play-fill");
    btnIcon.classList.add("bi-arrow-counterclockwise"); // Show restart symbol
    btn.setAttribute("onclick", "restartPlay()");
}
function setButtonToPlay() {
    const btn = document.querySelector("#pause");
    const btnIcon = document.querySelector("#pause i");
    if (!btnIcon || !btn) return;
    btnIcon.classList.remove("bi-pause-fill", "bi-arrow-counterclockwise");
    btnIcon.classList.add("bi-play-fill"); // Show play symbol
    btn.setAttribute("onclick", "togglePause()");
}
function setButtonToPause() {
    const btn = document.querySelector("#pause");
    const btnIcon = document.querySelector("#pause i");
    if (!btnIcon || !btn) return;
    btnIcon.classList.remove("bi-play-fill", "bi-arrow-counterclockwise");
    btnIcon.classList.add("bi-pause-fill"); // Show pause symbol
    btn.setAttribute("onclick", "togglePause()");
}
// Restart autoplay from beginning
function restartPlay() {
    autoPlay();
}

// Mute
let isMuted = false;
let volumeBeforeMute = 1;
function toggleMute() {
    const muteBtn = document.getElementById("mute");
    const muteIcon = document.querySelector("#mute i");
    const volumeSlider = document.getElementById("volume");
    if (!isMuted) {
        // Mute
        volumeBeforeMute = masterGain.gain.value;
        masterGain.gain.value = 0;
        volumeSlider.value = 0;
        updateRangeFill(volumeSlider);
        muteIcon.classList.remove("bi-volume-up");
        muteIcon.classList.add("bi-volume-mute");
        if (muteBtn) muteBtn.setAttribute("aria-label", "Unmute");
        isMuted = true;
    } else {
        // Unmute
        masterGain.gain.value = volumeBeforeMute;
        volumeSlider.value = volumeBeforeMute;
        updateRangeFill(volumeSlider);
        muteIcon.classList.remove("bi-volume-mute");
        muteIcon.classList.add("bi-volume-up");
        if (muteBtn) muteBtn.setAttribute("aria-label", "Mute");
        isMuted = false;
    }
}

// --- "No music loaded" message ---
let noMusicMsgTimer = null;
// Briefly show a toast telling the user to load some music first
function showNoMusicMessage() {
    const msg = document.getElementById("no-music-msg");
    if (!msg) return;
    msg.classList.add("show");
    clearTimeout(noMusicMsgTimer);
    noMusicMsgTimer = setTimeout(() => msg.classList.remove("show"), 3000);
}

// Entry point for the "Start autoplay" button: validate first, warn if empty,
// and only jump to the autoplay view when there is actually music to play.
function startAutoplay() {
    // If the music editor is open, apply its edits and close it first
    if (typeof applyAndExitEditMode === "function") applyAndExitEditMode();
    const left = document.getElementById("noteInputLeft").value.trim();
    const right = document.getElementById("noteInputRight").value.trim();
    if (!isValidMusicInput(left, right)) {
        showNoMusicMessage();
        return;
    }
    autoPlay();
    // Bring the stage and piano into view (matters on phones and short windows)
    const section = document.getElementById("piano-section");
    if (section && section.scrollIntoView) {
        const still = document.body.classList.contains("reduce-motion") ||
            (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
        section.scrollIntoView({ block: "start", behavior: still ? "auto" : "smooth" });
    }
}

// --- More controls (phones) ---
// On narrow screens tempo, volume and the practice bar are folded away behind a
// More button so the notes get more room. Opening or closing it moves the piano,
// so the resize handler re-aims any notes already falling.
function toggleMoreControls(open) {
    const show = typeof open === "boolean" ? open : !document.body.classList.contains("controls-open");
    document.body.classList.toggle("controls-open", show);
    const btn = document.getElementById("controls-toggle");
    if (btn) {
        btn.setAttribute("aria-expanded", String(show));
        const text = btn.querySelector(".controls-toggle-text");
        if (text) text.textContent = show ? "Less" : "More";
    }
    window.dispatchEvent(new Event("resize"));
    // Sideways on a phone the panel opens below the screen: glide down just enough to show it
    if (show) {
        const panel = document.getElementById("practice-bar");
        if (panel && panel.scrollIntoView) {
            const still = document.body.classList.contains("reduce-motion") ||
                (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
            requestAnimationFrame(() => panel.scrollIntoView({ block: "nearest", behavior: still ? "auto" : "smooth" }));
        }
    }
}

// --- Disable / enable a hand during autoplay ---
// Toggle a hand on or off. Works live: turning a hand off silences it and clears
// its falling notes immediately; turning it back on lets upcoming notes return.
function toggleHand(hand) {
    if (hand !== "Left" && hand !== "Right") return;
    toggleHandState(handState, hand);

    // If the hand was just disabled, clear its currently falling/sounding notes
    if (!isHandEnabled(handState, hand)) {
        for (let i = activeNotes.length - 1; i >= 0; i--) {
            const n = activeNotes[i];
            if (n.hand === hand) {
                if (n.el) n.el.remove();
                // Reset so the note can re-spawn if the hand is turned back on while it's still upcoming
                n.spawned = false;
                n.el = null;
                n.audioTriggered = false;
                stopNote(n.noteName);
                activeNotes.splice(i, 1);
            }
        }
    }
    updateHandButtonUI(hand);
}

// Keep a hand toggle button's label and styling in sync with the state
function updateHandButtonUI(hand) {
    const btn = document.getElementById(hand === "Left" ? "toggle-left-hand" : "toggle-right-hand");
    if (!btn) return;
    const enabled = isHandEnabled(handState, hand);
    btn.classList.toggle("active", enabled);
    btn.setAttribute("aria-pressed", enabled ? "true" : "false");
    const text = btn.querySelector(".hand-toggle-text");
    if (text) text.textContent = `${hand} hand ${enabled ? "on" : "off"}`;
}

// Pause falling notes as well as countdown
function togglePause() {
    // In the note editor, play/pause listens to what's being written, without leaving it
    if (typeof editorIsOpen === "function" && editorIsOpen()) { editorTogglePreview(); return; }
    // If nothing is playing, start autoplay
    if (scheduledNotes.length === 0) {
        const left = document.getElementById("noteInputLeft").value.trim();
        const right = document.getElementById("noteInputRight").value.trim();
        if (!isValidMusicInput(left, right)) { showNoMusicMessage(); return; } // Warn if no music loaded
        autoPlay();
        return;
    }

    // Prevent toggling if music has finished
    if (globalTime >= totalDuration) return;

    isPaused = !isPaused; // Pause autoplay
    togglePauseCountdown(); // Pause countdown

    if (isPaused) {
        releaseHeldNotes(true); // lift the hands off the keys
        // Start timer to release wake lock after 2 minutes of being paused
        startPauseWakeLockTimer();
        setButtonToPlay();
    } else {
        // Resumed, so cancel timer and re-enable wake lock
        clearTimeout(pauseWakeLockTimer);
        pauseWakeLockTimer = null;
        enableWakeLock();
        setButtonToPause();
        startLoop(); // restart the animation loop (it stops itself while paused)
    }
}
// Change tempo, making autoplay quicker or slower
function setTempo(scale) { tempoScale = Number(scale); }

// Stop button functionality
let holdTimer = null;
let holdDuration = 600; // Time required to hold in milliseconds (0.6 seconds)
let startTime = null;
function startHold() {
    // Prevent duplicate triggers
    if (holdTimer) return; 
    
    startTime = performance.now();
    
    function animateHold(currentTime) {
        if (!startTime) return;
        
        const elapsedTime = currentTime - startTime;
        const progressPercent = Math.min((elapsedTime / holdDuration) * 100, 100);
        
        // Update the progress bar width
        const progressBar = document.getElementById('stop-progress');
        if (progressBar) {
        progressBar.style.width = `${progressPercent}%`;
        }
        
        if (elapsedTime >= holdDuration) {
            executeStop();
            cancelHold();
        } else {
            holdTimer = requestAnimationFrame(animateHold);
        }
    }
  
    holdTimer = requestAnimationFrame(animateHold);
}
function cancelHold() {
    // Cancel the animation frame loop
    if (holdTimer) {
        cancelAnimationFrame(holdTimer);
        holdTimer = null;
    }
    startTime = null;
    
    // Reset the progress bar back to 0 immediately
    const progressBar = document.getElementById('stop-progress');
    if (progressBar) {
        progressBar.style.width = '0%';
    }
}
function executeStop() {
    cancelHold(); // Reset visual bar
    if (typeof editorIsOpen === "function" && editorIsOpen()) { editorStopToStart(); return; }
    stopAll(); // Execute your original stop logic
    console.log("Playback completely stopped via long-press.");
}

// Stop audio and any falling notes as well as countdown, and bring back the now-playing card
function stopAll() {
    document.body.classList.remove("is-playing"); // restore the full visual style when not playing
    document.body.classList.remove("has-piece"); // hides the loop row until a piece is loaded again
    disableWakeLock(); // No longer need to keep screen open
    activeNotes.forEach(n => n.el && n.el.remove());
    activeNotes.length = 0;
    scheduledNotes.length = 0;
    isPaused = false; globalTime = 0; lastFrameTime = null;
    if (typeof clearLoopPoints === "function") clearLoopPoints();
    resetCountdown();
    document.body.classList.remove("notes-falling");

    // Hide timeline
    const timelineContainer = document.querySelector(".timeline-container");
    if (timelineContainer) timelineContainer.style.display = "none";
    
    // Reset timeline values
    const timeline = document.getElementById("timeline");
    if (timeline) {
        timeline.value = 0;
        updateRangeFill(timeline);
    }

    // Reset button to play
    setButtonToPlay();

    updateTimelineDisplay();
}

// Begin autoplay
// Calls the play notes from input functions twice (left hand and right hand)
function autoPlay() {
    // If the music editor is open, apply its edits and close it first
    if (typeof applyAndExitEditMode === "function") applyAndExitEditMode();
    // Check if there is notes entered
    const left = document.getElementById("noteInputLeft").value.trim();
    const right = document.getElementById("noteInputRight").value.trim();

    // Check if there is at least one valid note in the input
    if (!isValidMusicInput(left, right)) return;

    stopAll(); // End previous run
    maybeFitPianoToMusic(); // typed or edited notes may need a different keyboard

    if (audioContext.state === "suspended") audioContext.resume();
    activeNotes = [];
    scheduledNotes = [];
    
    // Play sheet music
    playNotesFromInput(document.getElementById("noteInputLeft").value, "Left");
    playNotesFromInput(document.getElementById("noteInputRight").value, "Right");

    // Warm the sound cache for this piece during the fall, so notes have no load lag
    preloadNotes(scheduledNotes.map(n => n.noteName));
    applySustainPedal(scheduledNotes);

    // Set up timeline
    totalDuration = calculateTotalDuration();
    updateTimelineDisplay();

    enableWakeLock(); // Keep screen open
    
    // Show timeline
    const timelineContainer = document.querySelector(".timeline-container");
    if (timelineContainer) timelineContainer.style.display = "block";

    // Drop the most expensive effects (backdrop blur, shadows, key glows) while
    // playing so the animation stays smooth; stopAll() restores them afterwards.
    document.body.classList.add("is-playing");
    document.body.classList.add("has-piece"); // shows the loop row

    // Change to pause button symbol since music is now playing
    setButtonToPause();
}

// Apply the tempo slider value. Only snaps to 1x when `snap` is true (on release),
// so dragging stays free and the value just sticks to 1x once you let go near the middle.
function applyTempoFromSlider(snap = false) {
    let value = Number(tempo.value);
    if (snap) {
        value = snapTempo(value);
        // Reflect the snap back onto the slider so it visibly settles on 1x
        if (Number(tempo.value) !== value) tempo.value = value;
    }
    setTempo(value);
    tempoVal.textContent = `${value}x`;
    updateRangeFill(tempo);
}

// Reset tempo to 1x (used by clicking the tempo value label)
function resetTempo() {
    tempo.value = 1;
    applyTempoFromSlider(true);
}

// Tempo slider: dragging always lands exactly where you release it. Only a
// click/tap near 1x snaps to 1x ("tap near 1 assumes 1, drag to reach the rest").
let tempoPointerStartX = null;
let tempoWasTap = false;
if (tempo && tempoVal) {
  tempo.addEventListener("pointerdown", (e) => {
      tempoPointerStartX = e.clientX;
      tempoWasTap = true; // assume a tap until the pointer actually moves
  });
  tempo.addEventListener("pointermove", (e) => {
      if (isPointerDrag(tempoPointerStartX, e.clientX)) tempoWasTap = false;
  });
  tempo.addEventListener("input", () => applyTempoFromSlider(false));
  tempo.addEventListener("change", () => {
      applyTempoFromSlider(tempoWasTap); // snap only on a tap/click, never on a drag
      tempoWasTap = false;
      tempoPointerStartX = null;
  });
}
// Volume slider
if (volume) {
    volume.addEventListener("input", (e) => {
        masterGain.gain.value = e.target.value;
        updateRangeFill(volume);
        // If user moves slider while muted, unmute
        if (isMuted && e.target.value > 0) {
            isMuted = false;
            const muteIcon = document.querySelector("#mute i");
            muteIcon.classList.remove("bi-volume-mute");
            muteIcon.classList.add("bi-volume-up");
        }
    });
    updateRangeFill(volume); // Initial fill on page load
}

// Rewind or fast Forward
function rewind() {
    if (typeof editorIsOpen === "function" && editorIsOpen()) { editorNudge(-2000); return; }
    globalTime = Math.max(0, globalTime - 2000); // Jump back 2s
    // Reset audio triggers for notes that are now in the future
    for (let i = 0; i < activeNotes.length; i++) {
        const n = activeNotes[i];
        const elapsed = globalTime - n.scheduledStart;
        if (elapsed < 0) {
            n.audioTriggered = false;
            if (n.el && n.el.parentNode !== previewLayer) previewLayer.appendChild(n.el);
        }
    }
    // Allow re-spawn of notes that were jumped back into by clearing spawned flags
    for (let i = 0; i < scheduledNotes.length; i++) {
        const sn = scheduledNotes[i];
        // If the note should still be visible after rewind, ensure it can spawn again
        if (globalTime < sn.scheduledStart + sn.duration) {
            // If it was removed earlier, mark for re-spawn
            if (!sn.el || !document.body.contains(sn.el)) {
                sn.spawned = false;
                sn.el = null;
            }
            // If it was spawned and still needed, make sure it's in activeNotes
            const isActive = activeNotes.includes(sn);
            const elapsed = globalTime - sn.scheduledStart;
            if (sn.spawned && elapsed < sn.duration && !isActive) {
                activeNotes.push(sn);
                if (sn.el && sn.el.parentNode !== previewLayer) previewLayer.appendChild(sn.el);
                sn.audioTriggered = false;
            }
        }
    }
    startLoop(); // render the new position (loop may be stopped if paused)
}
function fastForward() {
    if (typeof editorIsOpen === "function" && editorIsOpen()) { editorNudge(2000); return; }
    globalTime += 2000; // Jump forward 2s
    // Remove any notes that are now past their window
    for (let i = 0; i < activeNotes.length; i++) {
        const n = activeNotes[i];
        const elapsed = globalTime - n.scheduledStart;
        if (elapsed >= n.duration) {
            if (n.el) n.el.remove();
            activeNotes.splice(i, 1);
            i--;
        }
    }
    // Prevent spawning notes that are entirely behind the new playhead
    for (let i = 0; i < scheduledNotes.length; i++) {
        const sn = scheduledNotes[i];
        if (globalTime >= sn.scheduledStart + sn.duration) {
            // If already spawned, ensure it's cleaned up
            if (sn.el && document.body.contains(sn.el)) {
                sn.el.remove();
            }
            sn.spawned = true; // Mark as spawned so tick won't try to spawn it
        }
    }
    startLoop(); // render the new position (loop may be stopped if paused)
}
function startRewind() {
    rewindInterval = setInterval(() => rewind(), 200);
}
function stopRewind() {
    clearInterval(rewindInterval);
}
function startForward() {
    forwardInterval = setInterval(() => fastForward(), 200);
}
function stopForward() {
    clearInterval(forwardInterval);
}
// --- Connect piano keys to allow for manual playing ---
// One set of listeners on the piano itself, as the keys are redrawn when the size changes
const piano = document.getElementById("piano");
if (piano) {
    const keyFrom = (e) => e.target && e.target.closest ? e.target.closest("[data-note]") : null;
    // Play a note
    const start = (e) => {
        const key = keyFrom(e);
        if (!key) return;
        e.preventDefault();
        key.classList.add("active");
        const noteName = key.dataset.note;
        playNote("./sounds/" + noteName.toLowerCase() + ".ogg", noteName);
        highlightKey(noteName.toLowerCase(), 200, "Right");
    };
    // Stop a note
    const stop = (e) => {
        const key = keyFrom(e);
        if (!key) return;
        // Moving within the same key isn't leaving it
        if (e.type === "mouseout" && e.relatedTarget && key.contains(e.relatedTarget)) return;
        key.classList.remove("active");
        stopNote(key.dataset.note);
    };
    piano.addEventListener("mousedown", start);
    piano.addEventListener("mouseup", stop);
    piano.addEventListener("mouseout", stop);
    piano.addEventListener("touchstart", start, { passive: false });
    piano.addEventListener("touchend", stop);
}

// --- Clear/reset autoplay ---
function clearAutoPlay() {
    // Reset dropdown
    const musicSelect = document.getElementById("musicSelect");
    if (musicSelect) musicSelect.selectedIndex = 0;
    // Reset text inputs
    document.getElementById("noteInputLeft").value = "";
    document.getElementById("noteInputRight").value = "";
    // Reset file input
    const midiFile = document.getElementById("midiFile");
    if (midiFile) midiFile.value = "";   // Clears any chosen filename
    // Keep the music editor's grid (source of truth while editing) in sync,
    // otherwise the next write-back would silently undo this clear.
    if (typeof syncEditorFromInputsIfActive === "function") syncEditorFromInputsIfActive();

    // Remove any preview notes still falling
    if (previewLayer) previewLayer.innerHTML = "";
    // Stop any currently playing audio
    stopAll();
    stopAllNotes();
    activeNotes.length = 0;
    
    // Bring back the now-playing card
    document.body.classList.remove("notes-falling");
    // Reset countdown
    const countdown = document.getElementById("countdown");
    if (countdown) countdown.style.display = "none";

    // Hide timeline
    const timelineContainer = document.querySelector(".timeline-container");
    if (timelineContainer) timelineContainer.style.display = "none";
    
    // Reset timeline values
    const timeline = document.getElementById("timeline");
    if (timeline) {
        timeline.value = 0;
        updateRangeFill(timeline);
    }
    updateTimelineDisplay();
}

// --- Countdown overlay before autoplay ---
// Count down from 5 
function startCountdown() {
    const countdown = document.getElementById("countdown");
    // Kill any old countdown first
    if (countdownInterval) {
        clearInterval(countdownInterval);
        countdownInterval = null;
    }
    countdownSeconds = 5; // Begin countdown
    countdownPaused = false;
    // Update countdown html text
    countdown.style.display = "block";
    showCountdownNumber(countdown, countdownSeconds);

     // Keep counting down until 0
    countdownInterval = setInterval(() => {
        if (countdownPaused) return;
            countdownSeconds--;
        if (countdownSeconds > 0) {
            showCountdownNumber(countdown, countdownSeconds);
        } else {
            clearInterval(countdownInterval);
            countdownInterval = null;
            countdown.style.display = "none";
        }
    }, 1000);
}

// "Starting in 5": a big number in its own span, rebuilt each second so it pops in again
function showCountdownNumber(countdown, seconds) {
    countdown.textContent = "Starting in ";
    const num = document.createElement("span");
    num.className = "countdown-num";
    num.textContent = String(seconds);
    countdown.appendChild(num);
}

// Pause countdown
function togglePauseCountdown() {
    countdownPaused = !countdownPaused;
}
// Reset countdown
function resetCountdown() {
    if (countdownInterval) clearInterval(countdownInterval);
    countdownInterval = null;
    countdownSeconds = 0;
    countdownPaused = false;
    const countdown = document.getElementById("countdown");
    if (countdown) countdown.style.display = "none";
}

// --- Check if autoplay is over ---
function checkIfFinished() {
    // All notes are finished if every note has elapsed past its duration
    const allDone = scheduledNotes.length > 0 && scheduledNotes.every(n => globalTime > n.scheduledStart + n.duration);
    if (allDone && !isPaused) {
        document.body.classList.remove("notes-falling");
        // Change button to restart symbol since music has finished
        setButtonToRestart();
        disableWakeLock(); // No longer need to keep screen open
    }
}

// --- Update ranges live, such as tempo or timeline ---
function updateRangeFill(range) {
    const min = parseFloat(range.min);
    const max = parseFloat(range.max);
    const val = parseFloat(range.value);

    const percent = ((val - min) / (max - min)) * 100;

    range.style.background = `linear-gradient(to right,
        var(--accent-3) 0%,
        var(--accent-3) ${percent}%,
        var(--range-track, #fff) ${percent}%,
        var(--range-track, #fff) 100%)`;
}
updateRangeFill(tempo);

// --- Keyboard size ---
// Redraw the keys (after a size or octave change) and re-aim the falling notes
function updatePiano() {
    if (typeof renderKeyboard === "function") renderKeyboard();
    updateNotePositions();
    updateNoteTargets();

    // Mute audio
    stopAllNotes();

    // Keep the music editor grid aligned to the (now changed) keys
    if (typeof refreshEditorLayout === "function") refreshEditorLayout();
}
// Initial setup
document.addEventListener('DOMContentLoaded', () => {
    updatePiano();
    
    // Handle timeline events
    if (timeline) {
        updateRangeFill(timeline);

        // Computer mouse
        timeline.addEventListener("mousedown", () => {
            isScrubbingTimeline = true;
        });

        // Touch screen
        timeline.addEventListener("touchstart", (e) => {
            if (scheduledNotes.length === 0) return;
            isScrubbingTimeline = true;
        }, { passive: true });
        
        timeline.addEventListener("input", (e) => {
            updateRangeFill(e.target);
            // In the note editor the timeline moves through what's being written
            if (typeof editorHandleTimelineInput === "function" && editorHandleTimelineInput(e.target.value)) return;

            if (isScrubbingTimeline) {
                seekTo((e.target.value / 100) * totalDuration);

                if (globalTime >= totalDuration) {
                    isPaused = true;
                    disableWakeLock();
                    // Change button to restart symbol
                    setButtonToRestart();
                }
            }
        });
        
        // Computer mouse
        timeline.addEventListener("mouseup", () => {
            isScrubbingTimeline = false;
            if (globalTime >= totalDuration) {
                isPaused = true;
                disableWakeLock();
                setButtonToRestart();
                return;
            }
            // Ensure animation loop is running
            startLoop();
        });
        
        timeline.addEventListener("mouseleave", () => {
            isScrubbingTimeline = false;
            // Ensure animation loop is running
            startLoop();
        });

        // Touch screen
        timeline.addEventListener("touchend", () => {
            isScrubbingTimeline = false;
            if (globalTime >= totalDuration) {
                isPaused = true;
                disableWakeLock();
                setButtonToRestart();
                return;
            }
            // Ensure animation loop is running
            startLoop();
        }, { passive: true });
        
        timeline.addEventListener("touchcancel", () => {
            isScrubbingTimeline = false;
            // Ensure animation loop is running
            startLoop();
        }, { passive: true });
    }
});

// Re-measure after the layout changes size (window resize, turning a phone, the
// More button). Only moves things: unlike updatePiano(), which redraws the keys
// for a new keyboard size, it doesn't cut the sound.
function relayoutPiano() {
    if (typeof fitKeyboardHeight === "function") fitKeyboardHeight();
    updateNotePositions();
    updateNoteTargets();
    if (typeof refreshEditorLayout === "function") refreshEditorLayout();
}
let resizeTO;
window.addEventListener('resize', () => {
    clearTimeout(resizeTO);
    resizeTO = setTimeout(relayoutPiano, 100);
});

// --- Update falling notes size ---
// Calculate width for all active notes based on current key rects
function updateNotePositions() {
    activeNotes.forEach(n => {
        if (!n.el) return; // Null check
        const rects = getRects(n.noteName);
        if (!rects) return;
        const { keyRect, previewRect } = rects;
        n.el.style.width = `${keyRect.width}px`;
        n.el.style.left  = `${keyRect.left - previewRect.left}px`;
    });
}
// Calculate targetTop after layout changes
function updateNoteTargets() {
    activeNotes.forEach(n => {
        if (!n.el) return; // Null check
        n.targetTop = calcTargetTop(n.noteName);
    });
}

// --- Jump to a point in the piece ---
// Used by dragging the timeline and by looping a section. Clears every falling note,
// then marks each note as already played (before newTime) or still to come; the tick
// loop respawns the ones to come, drawing any that are mid-fall at the right height.
function seekTo(newTime) {
    globalTime = Math.max(0, Math.min(newTime, totalDuration));

    // If moved back from the end, restore the play/pause button
    if (globalTime < totalDuration) {
        if (isPaused) setButtonToPlay();
        else setButtonToPause();
    }

    stopAllNotes(); // mute audio once, not per note
    previewLayer.querySelectorAll('.falling-note').forEach(div => div.remove());
    activeNotes.length = 0;

    scheduledNotes.forEach(sn => {
        const elapsed = globalTime - sn.scheduledStart;
        sn.el = null;
        if (elapsed >= sn.duration) {
            // Already played: don't spawn or sound it again
            sn.spawned = true;
            sn.audioTriggered = true;
        } else {
            // Still to come (or falling now): let tick spawn it again
            sn.spawned = false;
            sn.audioTriggered = false;
        }
    });

    updateTimelineDisplay();
    startLoop(); // render the new position (the loop is stopped while paused)
}

// --- Timeline bar feature ---
// Calculate total duration
function calculateTotalDuration() {
    if (scheduledNotes.length === 0) return 0;
    const lastEnd = Math.max(...scheduledNotes.map(n => n.scheduledStart + n.duration));
    return lastEnd + 2000; // Add 2000ms buffer to ensure last notes finish playing
}

// Update timeline display. Called every animation frame, so it caches its element
// references and only writes to the DOM when a value actually changes — the slider
// gradient and the m:ss text rarely change, so this avoids 60 needless repaints/sec.
let _tlEls = null;
let _lastTlPercent = -1, _lastCurText = "", _lastTotText = "";
function updateTimelineDisplay() {
    if (!_tlEls) {
        _tlEls = {
            range: document.getElementById("timeline"),
            cur: document.getElementById("currentTime"),
            tot: document.getElementById("totalTime")
        };
    }
    const { range, cur, tot } = _tlEls;
    if (!range || !cur || !tot) return;
    if (typeof editorIsOpen === "function" && editorIsOpen()) return; // the editor drives it then

    if (!isScrubbingTimeline && totalDuration > 0) {
        const percent = (globalTime / totalDuration) * 100;
        const rounded = Math.round(percent * 10) / 10; // 0.1% resolution is smooth enough
        if (rounded !== _lastTlPercent) {
            range.value = percent;
            updateRangeFill(range);
            _lastTlPercent = rounded;
        }
    }

    const curText = formatTime(globalTime);
    if (curText !== _lastCurText) { cur.textContent = curText; _lastCurText = curText; }
    const totText = formatTime(totalDuration);
    if (totText !== _lastTotText) { tot.textContent = totText; _lastTotText = totText; }

    // Check if music has finished
    if (globalTime >= totalDuration && totalDuration > 0) {
        isPaused = true;
        disableWakeLock();
        setButtonToRestart();
    }
}

// --- Keyboard shortcuts ---
// Spacebar plays/pauses (or starts) autoplay, unless the user is typing in a field
document.addEventListener("keydown", (e) => {
    // Not while Settings or Help is open (Space should press the focused control there, not play/pause)
    if (typeof isAnyDialogOpen === "function" && isAnyDialogOpen()) return;
    if (e.code === "Space" && !isInteractiveElement(document.activeElement)) {
        e.preventDefault(); // Stop the page from scrolling
        togglePause();
    }
});

// --- AudioContext resume on first click ---
document.body.addEventListener("click", () => {
    if (audioContext.state === "suspended") {
        audioContext.resume().then(() => {
        console.log("AudioContext resumed");
        });
    }
}, { once: true });
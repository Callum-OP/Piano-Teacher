// Settings management
const SETTINGS_KEY = "pianoTeacherSettings";

const defaultSettings = {
    showLabels: true,
    autoSort: true,
    limitMidi: false,
    limitToPianoSize: false,
    fitPianoToMusic: false,
    originalSound: false,
    sustainPedal: true,
    enableGlow: true,
    uiScale: 1.0,
    highContrast: false,
    performanceMode: false,
    useFormalTitles: false,
    reduceMotion: false,
    lowerPiano: true,
    classicControls: true,
    sideMargins: false,
    topMargin: false,
    theme: "dark"
};

// Which settings each section's Reset button puts back. Show Music Editor has no
// section reset (turning it off would leave editor mode), only "Reset all settings".
const SETTING_GROUPS = {
    music: { label: "music and playback", keys: ["useFormalTitles", "autoSort", "limitMidi", "fitPianoToMusic", "limitToPianoSize", "sustainPedal", "originalSound"] },
    display: { label: "display", keys: ["theme", "lowerPiano", "classicControls", "showLabels", "enableGlow", "performanceMode", "sideMargins", "topMargin"] },
    accessibility: { label: "accessibility", keys: ["highContrast", "reduceMotion", "uiScale"] }
};

// UI scale range (kept in step with the #ui-scale slider's min/max/step)
const UI_SCALE_MIN = 1.0;
const UI_SCALE_MAX = 1.4;
const UI_SCALE_STEP = 0.05;
function clampUiScale(v) {
    const n = Number(v);
    if (!Number.isFinite(n)) return UI_SCALE_MIN;
    // Round to the step so repeated +/- presses don't drift (1.05 + 0.05 = 1.1000000000000001)
    const stepped = Math.round(n / UI_SCALE_STEP) * UI_SCALE_STEP;
    return Math.min(UI_SCALE_MAX, Math.max(UI_SCALE_MIN, Number(stepped.toFixed(2))));
}

// Get and set settings. localStorage can throw (private mode) and stored data can
// be corrupt, so both are guarded and fail safe.
function loadSettings() {
    try {
        const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
        return { ...defaultSettings, ...saved };
    } catch (e) {
        return { ...defaultSettings };
    }
}
function saveSettings(settings) {
    try {
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch (e) {
        // Ignore (private mode / quota exceeded)
    }
}

// Whether Fit Piano to Music was on when settings were last applied
let fitPianoApplied = false;

function applySettings(settings) {
    // Labels
    const piano = document.getElementById("piano");
    const toggleLabels = document.getElementById("toggle-labels");
    if (toggleLabels) toggleLabels.checked = settings.showLabels;
    if (piano) piano.classList.toggle("hide-labels", !settings.showLabels);

    // Use formal titles for preset music
    const toggleFormalTitles = document.getElementById("toggle-formal-titles");
    if (toggleFormalTitles) toggleFormalTitles.checked = settings.useFormalTitles;
    if (typeof refreshMusicTitles === "function") refreshMusicTitles();

    // Auto sort
    const autoSort = document.getElementById("auto-sort");
    if (autoSort) autoSort.checked = settings.autoSort;

    // Limit MIDI
    const limitMidi = document.getElementById("limit-midi");
    if (limitMidi) limitMidi.checked = settings.limitMidi;

    // Limit notes to piano size
    const limitPiano = document.getElementById("limit-piano");
    if (limitPiano) limitPiano.checked = settings.limitToPianoSize;

    // Fit Piano to Music: on, size the piano to what's loaded; off, back to the user's own size
    const fitPiano = document.getElementById("fit-piano");
    if (fitPiano) fitPiano.checked = !!settings.fitPianoToMusic;
    if (!!settings.fitPianoToMusic !== fitPianoApplied) {
        fitPianoApplied = !!settings.fitPianoToMusic;
        if (settings.fitPianoToMusic) {
            if (typeof maybeFitPianoToMusic === "function") maybeFitPianoToMusic();
        } else if (typeof restoreSavedKeyboard === "function") {
            restoreSavedKeyboard();
        }
    }

    // Sustain Pedal: notes ring on until the pedal changes (natural sound only)
    const pedal = document.getElementById("sustain-pedal");
    if (pedal) {
        pedal.checked = !!settings.sustainPedal;
        pedal.disabled = !!settings.originalSound;
    }
    if (typeof setSustainPedal === "function") setSustainPedal(!!settings.sustainPedal);

    // Original Sound: the earlier playback sound instead of the natural one
    const originalSound = document.getElementById("original-sound");
    if (originalSound) originalSound.checked = !!settings.originalSound;
    if (typeof setOriginalSound === "function") setOriginalSound(!!settings.originalSound);

    // Handle UI Scale Application
    applyUiScale(settings.uiScale);

    // Layout: Lower Piano and Classic Play Controls
    applyLayoutSettings(settings);

    // Reduce motion (the OS "reduce motion" preference also applies it, in the CSS)
    const toggleRM = document.getElementById("toggle-reduce-motion");
    if (toggleRM) toggleRM.checked = !!settings.reduceMotion;
    document.body.classList.toggle("reduce-motion", !!settings.reduceMotion);

    // Theme. High contrast follows it: dark or light high contrast.
    const theme = settings.theme === "light" ? "light" : "dark";
    const themeRadio = document.getElementById("theme-" + theme);
    if (themeRadio) themeRadio.checked = true;
    // On <html>, not <body>, because the page background is painted on both.
    document.documentElement.classList.toggle("theme-light", theme === "light");

    // Toggle high contrast mode
    const toggleHC = document.getElementById("toggle-high-contrast");
    if (toggleHC) toggleHC.checked = settings.highContrast;
    document.body.classList.toggle("high-contrast", settings.highContrast);
    // Also on <html>, so light high contrast can repaint the page background there
    document.documentElement.classList.toggle("high-contrast", !!settings.highContrast);

    // Side margins: blank space at both sides, for phones whose camera or buttons cover the edges
    const toggleSide = document.getElementById("toggle-side-margins");
    if (toggleSide) toggleSide.checked = !!settings.sideMargins;
    document.body.classList.toggle("side-margins", !!settings.sideMargins);

    // Top margin: blank space above the top bar, for phones whose status bar or camera covers it
    const toggleTop = document.getElementById("toggle-top-margin");
    if (toggleTop) toggleTop.checked = !!settings.topMargin;
    document.body.classList.toggle("top-margin", !!settings.topMargin);

    // Toggle performance mode
    const togglePerf = document.getElementById("toggle-performance");
    if (togglePerf) togglePerf.checked = settings.performanceMode;
    document.body.classList.toggle("performance-mode", settings.performanceMode);

    // Glow Overrides
    const toggleGlow = document.getElementById("toggle-glow");
    const glowContainer = toggleGlow ? toggleGlow.closest('.form-check') || toggleGlow.parentElement : null;

    if (settings.performanceMode || settings.highContrast) {
        // Force glow off visually
        document.body.classList.add("no-glow");
        if (toggleGlow) toggleGlow.checked = false;
        if (glowContainer) glowContainer.style.display = "none";
    } else {
        // Restore saved glow preference
        if (toggleGlow) toggleGlow.checked = settings.enableGlow;
        document.body.classList.toggle("no-glow", !settings.enableGlow);
        if (glowContainer) glowContainer.style.display = "block";
    }
}

// Show the scale on the slider, its % readout and the -/+/reset buttons, and apply it to the page
function applyUiScale(value) {
    const scale = clampUiScale(value || UI_SCALE_MIN);
    const pct = Math.round(scale * 100) + "%";
    document.documentElement.style.setProperty('--ui-scale-factor', scale);

    const slider = document.getElementById("ui-scale");
    if (slider) {
        slider.value = scale;
        slider.setAttribute("aria-valuetext", pct);
        if (typeof updateRangeFill === "function") updateRangeFill(slider);
    }
    const output = document.getElementById("ui-scale-value");
    if (output) output.textContent = pct;
    const down = document.getElementById("ui-scale-down");
    if (down) down.disabled = scale <= UI_SCALE_MIN;
    const up = document.getElementById("ui-scale-up");
    if (up) up.disabled = scale >= UI_SCALE_MAX;
    const reset = document.getElementById("ui-scale-reset");
    if (reset) reset.disabled = scale === UI_SCALE_MIN;
}

function setUiScale(value) {
    const currentSettings = loadSettings();
    currentSettings.uiScale = clampUiScale(value);
    saveSettings(currentSettings);
    applyUiScale(currentSettings.uiScale);
}

// Change setting to the default that was set when the app first started
function resetSettings() {
    if (!confirm("Reset all settings to defaults?")) return;
    saveSettings(defaultSettings);
    applySettings(defaultSettings);
}

// Put just one section's settings back to their defaults, keeping the rest
function resetSettingsGroup(groupName) {
    const group = SETTING_GROUPS[groupName];
    if (!group) return;
    if (!confirm(`Reset the ${group.label} settings to defaults?`)) return;
    const currentSettings = loadSettings();
    group.keys.forEach((key) => { currentSettings[key] = defaultSettings[key]; });
    saveSettings(currentSettings);
    applySettings(currentSettings);
}

// Settings pop-up (see dialogs.js). tabName is "music", "display" or "accessibility".
function getSettingsDialog() {
    return document.getElementById("settings-dialog");
}
function openSettings(tabName) {
    openDialog(getSettingsDialog(), tabName);
}
function closeSettings() {
    closeDialog(getSettingsDialog());
}
function toggleSettings() {
    const dialog = getSettingsDialog();
    if (isDialogOpen(dialog)) closeSettings();
    else openSettings();
}

// Lower Piano puts every control below the notes, so the More panel is simply
// always open there (and its button hidden). Classic Play Controls only rearranges
// the playback bar. Either way the falling notes are re-aimed at the moved piano.
function applyLayoutSettings(settings) {
    const body = document.body;
    const lower = !!settings.lowerPiano;
    const classic = !!settings.classicControls;
    const wasLower = body.classList.contains("lower-piano");
    const wasClassic = body.classList.contains("classic-controls");

    const lowerToggle = document.getElementById("toggle-lower-piano");
    if (lowerToggle) lowerToggle.checked = lower;
    const classicToggle = document.getElementById("toggle-classic-controls");
    if (classicToggle) classicToggle.checked = classic;

    document.documentElement.classList.toggle("lower-piano", lower);
    body.classList.toggle("lower-piano", lower);
    body.classList.toggle("classic-controls", classic);

    if (lower !== wasLower) {
        body.classList.toggle("controls-open", lower);
        const btn = document.getElementById("controls-toggle");
        if (btn) {
            btn.setAttribute("aria-expanded", String(lower));
            const text = btn.querySelector(".controls-toggle-text");
            if (text) text.textContent = lower ? "Less" : "More";
        }
        const main = document.querySelector(".app-main");
        if (main) main.scrollTop = 0;
    }
    if (lower !== wasLower || classic !== wasClassic) {
        window.dispatchEvent(new Event("resize"));
    }
}

function initSettings() {
    if (typeof initDialog === "function") initDialog(getSettingsDialog());
    const settings = loadSettings();
    applySettings(settings);

    const toggleMap = {
        "toggle-labels": "showLabels",
        "auto-sort": "autoSort",
        "limit-midi": "limitMidi",
        "limit-piano": "limitToPianoSize",
        "fit-piano": "fitPianoToMusic",
        "original-sound": "originalSound",
        "sustain-pedal": "sustainPedal",
        "toggle-glow": "enableGlow",
        "toggle-high-contrast": "highContrast",
        "toggle-performance": "performanceMode",
        "toggle-formal-titles": "useFormalTitles",
        "toggle-reduce-motion": "reduceMotion",
        "toggle-lower-piano": "lowerPiano",
        "toggle-classic-controls": "classicControls",
        "toggle-side-margins": "sideMargins",
        "toggle-top-margin": "topMargin"
    };

    Object.entries(toggleMap).forEach(([id, key]) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.addEventListener("change", () => {
            const currentSettings = loadSettings();
            currentSettings[key] = el.checked;

            if (key === "showLabels") {
                const piano = document.getElementById("piano");
                if (piano) piano.classList.toggle("hide-labels", !el.checked);
            }

            if (key === "enableGlow") {
                document.body.classList.toggle("no-glow", !el.checked);
            }

            if (key === "highContrast") {
                document.body.classList.toggle("high-contrast", el.checked);
            }

            if (key === "performanceMode") {
                document.body.classList.toggle("performance-mode", el.checked);
            }

            // After updating settings, re-apply them
            saveSettings(currentSettings);
            applySettings(currentSettings);
        });
    });

    // Theme radio buttons
    document.querySelectorAll('input[name="theme"]').forEach((radio) => {
        radio.addEventListener("change", () => {
            if (!radio.checked) return;
            const currentSettings = loadSettings();
            currentSettings.theme = radio.value === "light" ? "light" : "dark";
            saveSettings(currentSettings);
            applySettings(currentSettings);
        });
    });

    // UI scale: the slider, plus -, + and back-to-100% buttons
    const uiScaleSlider = document.getElementById("ui-scale");
    if (uiScaleSlider) {
        uiScaleSlider.addEventListener("input", () => setUiScale(uiScaleSlider.value));
    }
    const scaleButtons = {
        "ui-scale-down": () => setUiScale(loadSettings().uiScale - UI_SCALE_STEP),
        "ui-scale-up": () => setUiScale(loadSettings().uiScale + UI_SCALE_STEP),
        "ui-scale-reset": () => setUiScale(UI_SCALE_MIN)
    };
    Object.entries(scaleButtons).forEach(([id, handler]) => {
        const btn = document.getElementById(id);
        if (btn) btn.addEventListener("click", handler);
    });
}

document.addEventListener("DOMContentLoaded", initSettings);

if (typeof module !== "undefined") {
    module.exports = {
        loadSettings, saveSettings, applySettings, resetSettingsGroup, clampUiScale, applyUiScale,
        openSettings, closeSettings, toggleSettings,
        defaultSettings, SETTING_GROUPS
    };
}
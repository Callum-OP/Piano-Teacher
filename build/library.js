// The "Choose music" pop-up: one place to pick a preset or a saved piece, open or
// export a MIDI file, back up the saved list, or type notes in. It also keeps the
// "Now playing" card on the stage in step with whatever is loaded.
//
// The note inputs and the two hidden selects (#musicSelect, #customMusicSelect)
// are still what the rest of the app reads, so loading goes through the existing
// functions in script.js and save-music.js rather than around them.

// --- Pure helpers (unit tested) ---

// Group pieces by composer, keeping the order they came in.
// items: [{ music, ... }] -> [{ composer, items: [...] }]
function groupByComposer(items) {
    const groups = [];
    const byName = {};
    (items || []).forEach((item) => {
        const composer = (item.music && item.music.composer) || "My Music";
        if (!byName[composer]) {
            byName[composer] = { composer, items: [] };
            groups.push(byName[composer]);
        }
        byName[composer].items.push(item);
    });
    return groups;
}

// Does a piece match the search? Checks the title shown, the other title and the composer.
function libraryMatches(music, query, shownTitle) {
    const q = (query || "").trim().toLowerCase();
    if (!q) return true;
    if (!music) return false;
    return [shownTitle, music.title, music.formalTitle, music.composer]
        .some((text) => typeof text === "string" && text.toLowerCase().includes(q));
}

// The key the saved-music select uses for a piece: "composer|title"
function savedKey(music) {
    return `${(music && music.composer) || "My Music"}|${(music && music.title) || ""}`;
}

// --- Browser wiring ---

let librarySelection = null; // { kind: "preset" | "saved", index, key, title, composer }
let nowPlaying = null;       // { title, sub } for the card on the stage

function getLibraryDialog() {
    return document.getElementById("library-dialog");
}

function getActiveLibraryTab() {
    const dialog = getLibraryDialog();
    const tab = dialog && dialog.querySelector(".dialog-tab.active");
    return tab ? tab.dataset.tab : "presets";
}

// Open the pop-up, on the tab asked for, or where the current selection is
function openLibrary(tab) {
    const dialog = getLibraryDialog();
    if (!dialog) return;
    renderLibraryLists();
    const start = tab || (librarySelection && librarySelection.kind === "saved" ? "saved" : "presets");
    if (!openDialog(dialog, start)) return;
    updateLibraryFooter();
    focusLibraryStart();
}

function closeLibrary() {
    closeDialog(getLibraryDialog());
}

// Put focus on the selected piece if there is one, otherwise the search box
function focusLibraryStart() {
    const dialog = getLibraryDialog();
    if (!dialog) return;
    const pane = dialog.querySelector(".dialog-pane:not([hidden])");
    if (!pane) return;
    const target = pane.querySelector(".library-item.selected") || pane.querySelector("input[type=search]");
    if (target) {
        target.focus();
        if (target.classList.contains("library-item") && target.scrollIntoView) target.scrollIntoView({ block: "nearest" });
    }
}

function renderLibraryLists() {
    renderPresetList();
    renderSavedList();
}

// Draw one list: composer headings, then a button per piece
function renderLibraryList(listEl, groups, emptyText) {
    listEl.innerHTML = "";
    if (!groups.length) {
        const empty = document.createElement("li");
        empty.className = "library-empty";
        empty.textContent = emptyText;
        listEl.appendChild(empty);
        return;
    }
    groups.forEach((group) => {
        const heading = document.createElement("li");
        heading.className = "library-group";
        heading.textContent = group.composer;
        listEl.appendChild(heading);
        group.items.forEach((item) => {
            const li = document.createElement("li");
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "library-item";
            btn.textContent = item.shownTitle || "(untitled)";
            const selected = isLibrarySelected(item.selection);
            btn.classList.toggle("selected", selected);
            btn.setAttribute("aria-pressed", String(selected));
            btn.addEventListener("click", () => selectLibraryItem(item.selection));
            btn.addEventListener("dblclick", () => {
                selectLibraryItem(item.selection);
                loadLibrarySelection(true);
            });
            li.appendChild(btn);
            listEl.appendChild(li);
        });
    });
}

function isLibrarySelected(selection) {
    if (!librarySelection || !selection || librarySelection.kind !== selection.kind) return false;
    return selection.kind === "preset"
        ? librarySelection.index === selection.index
        : librarySelection.key === selection.key;
}

function renderPresetList() {
    const listEl = document.getElementById("preset-list");
    if (!listEl || typeof musicLibrary === "undefined") return;
    const search = document.getElementById("presetSearch");
    const query = search ? search.value : "";
    const items = [];
    musicLibrary.forEach((music, index) => {
        const shownTitle = (typeof getDisplayTitle === "function") ? getDisplayTitle(music) : music.title;
        if (!libraryMatches(music, query, shownTitle)) return;
        items.push({ music, shownTitle, selection: { kind: "preset", index, title: shownTitle, composer: music.composer } });
    });
    renderLibraryList(listEl, groupByComposer(items), musicLibrary.length ? "No pieces match your search." : "Loading pieces…");
    setTabCount("preset-count", musicLibrary.length);
}

function renderSavedList() {
    const listEl = document.getElementById("saved-list");
    if (!listEl || typeof loadCustomMusic !== "function") return;
    const saved = loadCustomMusic();
    const search = document.getElementById("savedSearch");
    const query = search ? search.value : "";
    const items = saved
        .filter((music) => libraryMatches(music, query, music.title))
        .map((music) => ({
            music,
            shownTitle: music.title,
            selection: { kind: "saved", key: savedKey(music), title: music.title, composer: music.composer || "My Music" }
        }));
    // A saved piece that was deleted can't stay selected
    if (librarySelection && librarySelection.kind === "saved" && !saved.some((m) => savedKey(m) === librarySelection.key)) {
        librarySelection = null;
    }
    const empty = saved.length
        ? "No saved pieces match your search."
        : "Nothing saved yet. Load or write a piece, then save it below.";
    renderLibraryList(listEl, groupByComposer(items), empty);
    setTabCount("saved-count", saved.length);
    updateLibraryFooter();
}

function setTabCount(id, count) {
    const el = document.getElementById(id);
    if (el) el.textContent = count ? String(count) : "";
}

function selectLibraryItem(selection) {
    librarySelection = selection;
    const dialog = getLibraryDialog();
    if (dialog) {
        dialog.querySelectorAll(".library-item").forEach((btn) => {
            btn.classList.remove("selected");
            btn.setAttribute("aria-pressed", "false");
        });
    }
    // Re-render the list it came from so the right row is marked
    if (selection.kind === "preset") renderPresetList(); else renderSavedList();
    updateLibraryFooter();
    // Keep keyboard focus on the row that was picked
    const pane = dialog && dialog.querySelector(".dialog-pane:not([hidden])");
    const row = pane && pane.querySelector(".library-item.selected");
    if (row) row.focus();
}

// Footer: what's picked, and which buttons make sense on this tab
function updateLibraryFooter() {
    const tab = getActiveLibraryTab();
    const label = document.getElementById("library-selected");
    const load = document.getElementById("library-load");
    const play = document.getElementById("library-play");
    const del = document.getElementById("library-delete");
    if (!label || !load || !play || !del) return;

    const listTab = tab === "presets" || tab === "saved";
    const kind = tab === "presets" ? "preset" : "saved";
    const picked = listTab && librarySelection && librarySelection.kind === kind ? librarySelection : null;

    if (tab === "write") {
        label.textContent = "";
        load.hidden = true;
        play.hidden = false;
        play.disabled = false;
        play.textContent = "Play these notes";
    } else if (tab === "import") {
        label.textContent = "";
        load.hidden = true;
        play.hidden = true;
    } else {
        label.textContent = picked ? `${picked.title} · ${picked.composer || "My Music"}` : "Pick a piece from the list";
        load.hidden = false;
        play.hidden = false;
        load.disabled = !picked;
        play.disabled = !picked;
        play.textContent = "Load and play";
    }
    del.hidden = !(tab === "saved" && picked);
}

// Load what's picked into the note inputs (the rest of the app reads those)
function loadLibrarySelection(andPlay) {
    const tab = getActiveLibraryTab();
    if (tab === "write") {
        closeLibrary();
        if (andPlay && typeof startAutoplay === "function") startAutoplay();
        return;
    }
    const sel = librarySelection;
    if (!sel || (tab === "presets" && sel.kind !== "preset") || (tab === "saved" && sel.kind !== "saved")) return;

    // Stop whatever is playing, so what's heard matches the card
    if (typeof scheduledNotes !== "undefined" && scheduledNotes.length && typeof stopAll === "function") stopAll();

    if (sel.kind === "preset") {
        const music = musicLibrary[sel.index];
        if (!music) return;
        loadPresetIntoInputs(music);
        const select = document.getElementById("musicSelect");
        if (select) select.value = String(sel.index);
        const other = document.getElementById("customMusicSelect");
        if (other) other.selectedIndex = 0;
    } else {
        const select = document.getElementById("customMusicSelect");
        if (!select) return;
        select.value = sel.key;
        loadSelectedCustomMusic();
        if (typeof syncEditorFromInputsIfActive === "function") syncEditorFromInputsIfActive();
    }
    onMusicLoaded(sel.title, sel.composer || "My Music", sel.kind);
    if (andPlay && typeof startAutoplay === "function") startAutoplay();
}

// Delete the picked saved piece (asks first, in save-music.js)
function deleteLibrarySelection() {
    const sel = librarySelection;
    if (!sel || sel.kind !== "saved") return;
    const select = document.getElementById("customMusicSelect");
    if (!select) return;
    select.value = sel.key;
    deleteSelectedCustomMusic(); // re-renders the list through populateCustomMusicSelect
}

// Something new is loaded: show it on the stage and close the pop-up.
// keepOpen is for typing notes, where the pop-up should stay put.
function onMusicLoaded(title, sub, kind, keepOpen) {
    setNowPlaying(title ? { title, sub: sub || "" } : null);
    if (kind !== "preset" && kind !== "saved" && librarySelection) {
        librarySelection = null; // the list no longer matches what's loaded
        renderLibraryLists();
    }
    if (!keepOpen) closeLibrary();
}

function setNowPlaying(piece) {
    nowPlaying = piece;
    const title = document.getElementById("now-title");
    const sub = document.getElementById("now-sub");
    const btn = document.getElementById("choose-music-btn");
    if (title) title.textContent = piece ? piece.title : "No music chosen";
    if (sub) sub.textContent = piece ? piece.sub : "Pick a piece to start";
    if (btn) btn.innerHTML = piece
        ? '<i class="bi bi-music-note-list"></i> Change'
        : '<i class="bi bi-music-note-list"></i> Choose music';
    document.body.classList.toggle("music-loaded", !!piece);
}

function initLibrary() {
    const dialog = getLibraryDialog();
    if (!dialog) return;
    initDialog(dialog);

    // Footer buttons depend on the tab, so refresh them whenever it changes
    dialog.querySelectorAll(".dialog-tab").forEach((tab) => {
        tab.addEventListener("click", () => { updateLibraryFooter(); focusLibraryStart(); });
        tab.addEventListener("keyup", updateLibraryFooter);
    });

    // Live search, and Enter picks the first match
    [["presetSearch", renderPresetList], ["savedSearch", renderSavedList]].forEach(([id, render]) => {
        const input = document.getElementById(id);
        if (!input) return;
        input.addEventListener("input", render);
        input.addEventListener("keydown", (e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            const pane = input.closest(".dialog-pane");
            const first = pane && pane.querySelector(".library-item");
            if (first) first.click();
        });
    });

    // Typing notes by hand makes them what's loaded
    ["noteInputLeft", "noteInputRight"].forEach((id) => {
        const input = document.getElementById(id);
        if (!input) return;
        input.addEventListener("input", () => {
            const hasNotes = document.getElementById("noteInputLeft").value.trim() ||
                document.getElementById("noteInputRight").value.trim();
            onMusicLoaded(hasNotes ? "Your notes" : "", "Written in Choose music", "typed", true);
        });
    });
    const clear = document.getElementById("clear");
    if (clear) clear.addEventListener("click", () => onMusicLoaded("", "", "typed", true));

    // The preset list arrives from music.json after this runs
    renderLibraryLists();
    updateLibraryFooter();
}

if (typeof document !== "undefined") {
    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", initLibrary);
    } else {
        initLibrary();
    }
}

if (typeof module !== "undefined") {
    module.exports = { groupByComposer, libraryMatches, savedKey };
}

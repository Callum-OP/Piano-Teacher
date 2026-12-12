// Help & shortcuts pop-up, with three tabs (Getting started, Shortcuts, Tips). Uses dialogs.js.
// Opened by the Help button or the ? key; Esc, the close button or "Got it" close it.
// It opens by itself once, on the first launch, so new users know where to start.

const HELP_SEEN_KEY = "pianoTeacherHelpSeen";

function getHelpDialog() {
    return document.getElementById("help-dialog");
}

function isHelpOpen() {
    return isDialogOpen(getHelpDialog());
}

function markHelpSeen() {
    try {
        localStorage.setItem(HELP_SEEN_KEY, "1");
    } catch (e) {
        // Ignore (private mode / storage disabled): help just shows again next time
    }
}

function hasSeenHelp() {
    try {
        return localStorage.getItem(HELP_SEEN_KEY) === "1";
    } catch (e) {
        return true; // Can't remember it either way, so don't pop it up every launch
    }
}

// True when a key press would type into a box, so ? should be left alone. (Unlike
// isInteractiveElement, a focused button, link, checkbox or slider doesn't count.)
const NON_TEXT_INPUTS = ["checkbox", "radio", "range", "button", "submit", "reset", "file", "color"];
function isTypingInField(el) {
    if (!el) return false;
    if (el.isContentEditable) return true;
    if (el.tagName === "TEXTAREA" || el.tagName === "SELECT") return true;
    return el.tagName === "INPUT" && !NON_TEXT_INPUTS.includes((el.type || "text").toLowerCase());
}

// tabName is "start", "shortcuts" or "tips"
function openHelp(tabName) {
    if (openDialog(getHelpDialog(), tabName)) markHelpSeen();
}

function closeHelp() {
    closeDialog(getHelpDialog());
}

function selectHelpTab(tabName, focusTab = false) {
    selectDialogTab(getHelpDialog(), tabName, focusTab);
}

function initHelp() {
    const dialog = getHelpDialog();
    if (!dialog) return;
    initDialog(dialog);

    // ? opens help (not while typing in a box, or while another pop-up is open)
    document.addEventListener("keydown", (e) => {
        if (e.key !== "?" || e.ctrlKey || e.metaKey || e.altKey) return;
        if (isTypingInField(document.activeElement) || isAnyDialogOpen()) return;
        e.preventDefault();
        openHelp();
    });

    // First launch: show the getting-started steps once
    if (!hasSeenHelp()) openHelp("start");
}

document.addEventListener("DOMContentLoaded", initHelp);

if (typeof module !== "undefined") {
    module.exports = { openHelp, closeHelp, selectHelpTab, isHelpOpen, hasSeenHelp, initHelp, isTypingInField, HELP_SEEN_KEY };
}

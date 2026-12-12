// Shared pop-up behaviour for the Settings and Help dialogs (native <dialog> elements).
// Each dialog has the same parts: .dialog-head, optional .dialog-tabs of .dialog-tab buttons
// (each with data-tab and aria-controls pointing at its .dialog-pane), .dialog-body and .dialog-foot.
// Esc closing and focus trapping come from <dialog> itself.

function isAnyDialogOpen() {
    return !!document.querySelector("dialog.app-dialog[open]");
}

function isDialogOpen(dialog) {
    return !!(dialog && dialog.open);
}

function openDialog(dialog, tabName) {
    if (!dialog || dialog.open) return false;
    if (tabName) selectDialogTab(dialog, tabName);
    if (typeof dialog.showModal === "function") {
        dialog.showModal();
    } else {
        dialog.setAttribute("open", ""); // Very old WebViews without <dialog> support
    }
    return true;
}

function closeDialog(dialog) {
    if (!dialog || !dialog.open) return;
    if (typeof dialog.close === "function") {
        dialog.close();
    } else {
        dialog.removeAttribute("open");
    }
}

// Show one tab's pane and hide the others. tabName is the tab's data-tab value.
function selectDialogTab(dialog, tabName, focusTab = false) {
    if (!dialog) return;
    dialog.querySelectorAll(".dialog-tab").forEach((tab) => {
        const selected = tab.dataset.tab === tabName;
        tab.classList.toggle("active", selected);
        tab.setAttribute("aria-selected", String(selected));
        tab.tabIndex = selected ? 0 : -1;
        const pane = document.getElementById(tab.getAttribute("aria-controls"));
        if (pane) pane.hidden = !selected;
        if (selected && focusTab) tab.focus();
    });
    const body = dialog.querySelector(".dialog-body");
    if (body) body.scrollTop = 0;
}

// Wire up a dialog's tabs (click, plus Left/Right/Home/End like standard tabs) and
// close it when the dimmed backdrop outside the box is clicked.
function initDialog(dialog) {
    if (!dialog || dialog.dataset.dialogReady) return;
    dialog.dataset.dialogReady = "1";

    const tabs = Array.from(dialog.querySelectorAll(".dialog-tab"));
    tabs.forEach((tab, i) => {
        tab.addEventListener("click", () => selectDialogTab(dialog, tab.dataset.tab));
        tab.addEventListener("keydown", (e) => {
            let next = null;
            if (e.key === "ArrowRight") next = tabs[(i + 1) % tabs.length];
            else if (e.key === "ArrowLeft") next = tabs[(i - 1 + tabs.length) % tabs.length];
            else if (e.key === "Home") next = tabs[0];
            else if (e.key === "End") next = tabs[tabs.length - 1];
            if (next) {
                e.preventDefault();
                selectDialogTab(dialog, next.dataset.tab, true);
            }
        });
    });

    // A click whose target is the <dialog> itself landed on the backdrop (or the box's
    // padding edge, which has none here), so close.
    dialog.addEventListener("click", (e) => {
        if (e.target === dialog) closeDialog(dialog);
    });
}

if (typeof module !== "undefined") {
    module.exports = { isAnyDialogOpen, isDialogOpen, openDialog, closeDialog, selectDialogTab, initDialog };
}

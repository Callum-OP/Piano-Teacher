/**
 * Shared pop-up behaviour (dialogs.js) and the Settings pop-up that uses it.
 */
const dialogs = require('./dialogs.js');
const { isAnyDialogOpen, isDialogOpen, openDialog, closeDialog, selectDialogTab, initDialog } = dialogs;
// settings.js calls these as globals, as it does in the browser
Object.assign(global, dialogs);
const { openSettings, closeSettings, toggleSettings } = require('./settings.js');

function buildDialog(id = 'settings-dialog') {
    document.body.innerHTML = `
        <dialog id="${id}" class="app-dialog">
            <button class="dialog-tab active" data-tab="a" aria-controls="pane-a" aria-selected="true">A</button>
            <button class="dialog-tab" data-tab="b" aria-controls="pane-b" aria-selected="false">B</button>
            <div class="dialog-body">
                <div id="pane-a"></div>
                <div id="pane-b" hidden></div>
            </div>
        </dialog>`;
    // jsdom has <dialog> but not showModal/close
    const dialog = document.getElementById(id);
    dialog.showModal = function () { this.setAttribute('open', ''); };
    dialog.close = function () { this.removeAttribute('open'); };
    return dialog;
}

test('openDialog and closeDialog open and close, and report when nothing changed', () => {
    const d = buildDialog();
    expect(isAnyDialogOpen()).toBe(false);
    expect(openDialog(d)).toBe(true);
    expect(isDialogOpen(d)).toBe(true);
    expect(isAnyDialogOpen()).toBe(true);
    expect(openDialog(d)).toBe(false); // already open
    closeDialog(d);
    expect(isAnyDialogOpen()).toBe(false);
});

test('missing dialogs are ignored', () => {
    expect(openDialog(null)).toBe(false);
    expect(() => closeDialog(null)).not.toThrow();
    expect(() => selectDialogTab(null, 'a')).not.toThrow();
    expect(isDialogOpen(null)).toBe(false);
});

test('openDialog can open onto a tab', () => {
    const d = buildDialog();
    openDialog(d, 'b');
    expect(document.getElementById('pane-b').hidden).toBe(false);
    expect(document.getElementById('pane-a').hidden).toBe(true);
});

test('clicking a tab switches pane; clicking the backdrop closes', () => {
    const d = buildDialog();
    initDialog(d);
    openDialog(d);
    d.querySelector('[data-tab="b"]').click();
    expect(document.getElementById('pane-b').hidden).toBe(false);
    expect(d.querySelector('[data-tab="b"]').getAttribute('aria-selected')).toBe('true');

    d.querySelector('.dialog-body').click(); // inside the box: stays open
    expect(isDialogOpen(d)).toBe(true);
    d.click(); // the dialog element itself = the backdrop
    expect(isDialogOpen(d)).toBe(false);
});

test('initDialog only wires a dialog up once', () => {
    const d = buildDialog();
    initDialog(d);
    initDialog(d);
    openDialog(d);
    const tabB = d.querySelector('[data-tab="b"]');
    const spy = jest.fn();
    tabB.addEventListener('focus', spy);
    tabB.previousElementSibling.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(spy).toHaveBeenCalledTimes(1); // a second set of listeners would focus twice
});

test('the Settings button opens and closes the Settings pop-up', () => {
    const d = buildDialog('settings-dialog');
    openSettings('b');
    expect(isDialogOpen(d)).toBe(true);
    expect(document.getElementById('pane-b').hidden).toBe(false);
    closeSettings();
    expect(isDialogOpen(d)).toBe(false);
    toggleSettings();
    expect(isDialogOpen(d)).toBe(true);
    toggleSettings();
    expect(isDialogOpen(d)).toBe(false);
});

/**
 * Help & shortcuts dialog: opening, tabs, the ? key, and showing once on first launch.
 */
// In the browser dialogs.js is loaded first and its functions are globals
Object.assign(global, require('./dialogs.js'));
const { openHelp, closeHelp, selectHelpTab, isHelpOpen, hasSeenHelp, initHelp, HELP_SEEN_KEY } = require('./help.js');

function buildDialog() {
    document.body.innerHTML = `
        <input type="text" id="notes">
        <button id="other">Other</button>
        <dialog id="help-dialog" class="app-dialog">
            <button class="dialog-tab active" data-tab="start" id="help-tab-start" aria-controls="help-pane-start" aria-selected="true">Start</button>
            <button class="dialog-tab" data-tab="shortcuts" id="help-tab-shortcuts" aria-controls="help-pane-shortcuts" aria-selected="false">Shortcuts</button>
            <button class="dialog-tab" data-tab="tips" id="help-tab-tips" aria-controls="help-pane-tips" aria-selected="false">Tips</button>
            <div class="dialog-body">
                <div id="help-pane-start"></div>
                <div id="help-pane-shortcuts" hidden></div>
                <div id="help-pane-tips" hidden></div>
            </div>
        </dialog>`;
    // jsdom has <dialog> but not showModal/close, so stand in for them
    const dialog = document.getElementById('help-dialog');
    dialog.showModal = function () { this.setAttribute('open', ''); };
    dialog.close = function () { this.removeAttribute('open'); };
    return dialog;
}

const pressKey = (key, target = document) =>
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));

describe('without initHelp', () => {
    beforeEach(() => {
        localStorage.clear();
        buildDialog();
    });

    test('openHelp opens the dialog and remembers it has been seen', () => {
        expect(hasSeenHelp()).toBe(false);
        openHelp();
        expect(isHelpOpen()).toBe(true);
        expect(localStorage.getItem(HELP_SEEN_KEY)).toBe('1');
        closeHelp();
        expect(isHelpOpen()).toBe(false);
    });

    test('openHelp can open straight onto a tab', () => {
        openHelp('tips');
        expect(document.getElementById('help-pane-tips').hidden).toBe(false);
        expect(document.getElementById('help-pane-start').hidden).toBe(true);
    });

    test('selectHelpTab shows one pane and marks only its tab as selected', () => {
        selectHelpTab('shortcuts');
        expect(document.getElementById('help-pane-shortcuts').hidden).toBe(false);
        expect(document.getElementById('help-pane-start').hidden).toBe(true);
        expect(document.getElementById('help-tab-shortcuts').getAttribute('aria-selected')).toBe('true');
        expect(document.getElementById('help-tab-start').getAttribute('aria-selected')).toBe('false');
        expect(document.getElementById('help-tab-shortcuts').tabIndex).toBe(0);
        expect(document.getElementById('help-tab-start').tabIndex).toBe(-1);
    });

});

// initHelp adds a document-level key listener, so these run it once and share it
describe('after initHelp', () => {
    beforeAll(() => {
        localStorage.clear();
        buildDialog();
        initHelp();
    });

    test('it opens by itself on the first launch', () => {
        expect(isHelpOpen()).toBe(true);
        closeHelp();
    });

    test('the ? key opens help, but not while typing in a box', () => {
        closeHelp();
        document.getElementById('notes').focus();
        pressKey('?');
        expect(isHelpOpen()).toBe(false);

        document.getElementById('other').focus(); // a focused button doesn't block it
        pressKey('?');
        expect(isHelpOpen()).toBe(true);
        closeHelp();
    });

    test('arrow keys move between tabs', () => {
        const start = document.getElementById('help-tab-start');
        selectHelpTab('start');
        pressKey('ArrowRight', start);
        expect(document.getElementById('help-pane-shortcuts').hidden).toBe(false);
        pressKey('ArrowLeft', document.getElementById('help-tab-shortcuts'));
        expect(document.getElementById('help-pane-start').hidden).toBe(false);
        pressKey('End', start);
        expect(document.getElementById('help-pane-tips').hidden).toBe(false);
    });
});

test('it stays closed on later launches', () => {
    localStorage.clear();
    localStorage.setItem(HELP_SEEN_KEY, '1');
    buildDialog();
    initHelp();
    expect(isHelpOpen()).toBe(false);
});

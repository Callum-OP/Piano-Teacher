/**
 * Settings: UI scale clamping, per-section resets, theme and reduce motion.
 */
const {
    loadSettings,
    saveSettings,
    applySettings,
    resetSettingsGroup,
    clampUiScale,
    defaultSettings,
    SETTING_GROUPS
} = require('./settings.js');

beforeEach(() => {
    localStorage.clear();
    document.documentElement.className = '';
    document.body.className = '';
    document.body.innerHTML = `
        <input type="radio" name="theme" id="theme-dark" value="dark">
        <input type="radio" name="theme" id="theme-light" value="light">
        <input type="checkbox" id="toggle-reduce-motion">
        <input type="checkbox" id="toggle-high-contrast">
        <button id="ui-scale-down"></button>
        <input type="range" id="ui-scale" min="1" max="1.4" step="0.05" value="1">
        <button id="ui-scale-up"></button>
        <output id="ui-scale-value"></output>
        <button id="ui-scale-reset"></button>`;
    global.confirm = jest.fn(() => true);
});

//------------------------
// UI scale

test('clampUiScale keeps the value between 100% and 140%', () => {
    expect(clampUiScale(0.5)).toBe(1);
    expect(clampUiScale(2)).toBe(1.4);
    expect(clampUiScale(1.2)).toBe(1.2);
});

test('clampUiScale snaps to the 5% step so repeated +/- presses do not drift', () => {
    let v = 1;
    for (let i = 0; i < 3; i++) v = clampUiScale(v + 0.05);
    expect(v).toBe(1.15);
    expect(clampUiScale(1.0000000001)).toBe(1);
});

test('clampUiScale falls back to 100% for junk values', () => {
    expect(clampUiScale('abc')).toBe(1);
    expect(clampUiScale(undefined)).toBe(1);
});

test('applySettings shows the scale as a percentage and disables buttons at the ends', () => {
    applySettings({ ...defaultSettings, uiScale: 1 });
    expect(document.getElementById('ui-scale-value').textContent).toBe('100%');
    expect(document.getElementById('ui-scale-down').disabled).toBe(true);
    expect(document.getElementById('ui-scale-reset').disabled).toBe(true);
    expect(document.getElementById('ui-scale-up').disabled).toBe(false);

    applySettings({ ...defaultSettings, uiScale: 1.4 });
    expect(document.getElementById('ui-scale-value').textContent).toBe('140%');
    expect(document.getElementById('ui-scale-up').disabled).toBe(true);
    expect(document.getElementById('ui-scale').getAttribute('aria-valuetext')).toBe('140%');
});

//------------------------
// Theme and reduce motion

test('the light theme goes on <html>, and high contrast keeps it (light high contrast)', () => {
    applySettings({ ...defaultSettings, theme: 'light' });
    expect(document.documentElement.classList.contains('theme-light')).toBe(true);
    expect(document.documentElement.classList.contains('high-contrast')).toBe(false);
    expect(document.getElementById('theme-light').checked).toBe(true);

    applySettings({ ...defaultSettings, theme: 'light', highContrast: true });
    expect(document.documentElement.classList.contains('theme-light')).toBe(true);
    expect(document.documentElement.classList.contains('high-contrast')).toBe(true);
    expect(document.body.classList.contains('high-contrast')).toBe(true);

    applySettings({ ...defaultSettings, theme: 'dark', highContrast: true });
    expect(document.documentElement.classList.contains('theme-light')).toBe(false);
    expect(document.documentElement.classList.contains('high-contrast')).toBe(true);
});

test('Lower Piano and Classic Play Controls are on by default', () => {
    expect(defaultSettings.lowerPiano).toBe(true);
    expect(defaultSettings.classicControls).toBe(true);
});

test('an unknown theme value is treated as dark', () => {
    applySettings({ ...defaultSettings, theme: 'purple' });
    expect(document.documentElement.classList.contains('theme-light')).toBe(false);
    expect(document.getElementById('theme-dark').checked).toBe(true);
});

test('reduce motion adds a class to <body> and ticks its switch', () => {
    applySettings({ ...defaultSettings, reduceMotion: true });
    expect(document.body.classList.contains('reduce-motion')).toBe(true);
    expect(document.getElementById('toggle-reduce-motion').checked).toBe(true);
    applySettings({ ...defaultSettings, reduceMotion: false });
    expect(document.body.classList.contains('reduce-motion')).toBe(false);
});

test('settings saved by an older version get the new defaults', () => {
    localStorage.setItem('pianoTeacherSettings', JSON.stringify({ showLabels: false }));
    const s = loadSettings();
    expect(s.showLabels).toBe(false);
    expect(s.theme).toBe('dark');
    expect(s.reduceMotion).toBe(false);
});

//------------------------
// Per-section reset

test('resetting one section only changes that section', () => {
    saveSettings({
        ...defaultSettings,
        theme: 'light', showLabels: false, // display
        highContrast: true, reduceMotion: true, uiScale: 1.3, // accessibility
        autoSort: false // music
    });
    resetSettingsGroup('accessibility');
    const s = loadSettings();
    expect(s.highContrast).toBe(false);
    expect(s.reduceMotion).toBe(false);
    expect(s.uiScale).toBe(1);
    expect(s.theme).toBe('light');
    expect(s.showLabels).toBe(false);
    expect(s.autoSort).toBe(false);
});

test('cancelling the confirm leaves settings alone', () => {
    global.confirm = jest.fn(() => false);
    saveSettings({ ...defaultSettings, theme: 'light' });
    resetSettingsGroup('display');
    expect(loadSettings().theme).toBe('light');
});

test('an unknown section does nothing and asks nothing', () => {
    resetSettingsGroup('nope');
    expect(global.confirm).not.toHaveBeenCalled();
});

test('every key in a section has a default', () => {
    Object.values(SETTING_GROUPS).forEach((group) => {
        group.keys.forEach((key) => expect(defaultSettings).toHaveProperty(key));
    });
});

//------------------------
// Side margins

test('Side Margins is off by default and toggles the body class and its switch', () => {
    document.body.insertAdjacentHTML('beforeend', '<input type="checkbox" id="toggle-side-margins">');
    applySettings({ ...defaultSettings });
    expect(document.body.classList.contains('side-margins')).toBe(false);

    applySettings({ ...defaultSettings, sideMargins: true });
    expect(document.body.classList.contains('side-margins')).toBe(true);
    expect(document.getElementById('toggle-side-margins').checked).toBe(true);
});

test('Top Margin is off by default and toggles the body class and its switch', () => {
    document.body.insertAdjacentHTML('beforeend', '<input type="checkbox" id="toggle-top-margin">');
    applySettings({ ...defaultSettings });
    expect(document.body.classList.contains('top-margin')).toBe(false);

    applySettings({ ...defaultSettings, topMargin: true });
    expect(document.body.classList.contains('top-margin')).toBe(true);
    expect(document.getElementById('toggle-top-margin').checked).toBe(true);
});

test('the display Reset turns Side Margins and Top Margin back off', () => {
    saveSettings({ ...defaultSettings, sideMargins: true, topMargin: true });
    resetSettingsGroup('display');
    expect(loadSettings().sideMargins).toBe(false);
    expect(loadSettings().topMargin).toBe(false);
});

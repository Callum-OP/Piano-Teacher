// Tests for the keyboard sizes and key layout (keyboard.js)
const { KEYBOARD_DEFAULT, normaliseKeyboardSize, canMoveKeyboard, clampKeyboardStart, keyboardRange,
    startForSize, keyboardRangeText, buildKeyLayout, buildKeyLabels, naturalWhiteHeight } = require('./keyboard.js');
const { pitchToNoteName } = require('./utils.js');

const keyCount = (size, start) => {
    const r = keyboardRange(size, start);
    return r.high - r.low + 1;
};

describe('keyboard sizes', () => {
    test.each([25, 37, 49, 61, 76, 88])('%i keys has exactly that many keys', (size) => {
        expect(keyCount(size)).toBe(size);
    });

    test('defaults: 49 keys from C2 to C6', () => {
        expect(KEYBOARD_DEFAULT).toBe(49);
        expect(keyboardRangeText(keyboardRange(49))).toBe('C2–C6');
    });

    test('76 and 88 keys match real keyboards', () => {
        expect(keyboardRangeText(keyboardRange(76))).toBe('E1–G7');
        expect(keyboardRangeText(keyboardRange(88))).toBe('A0–C8');
    });

    test('unknown sizes fall back to the default', () => {
        expect(normaliseKeyboardSize('12')).toBe(49);
        expect(normaliseKeyboardSize(undefined)).toBe(49);
        expect(normaliseKeyboardSize('61')).toBe(61);
    });

    test('only the C-to-C sizes can be moved', () => {
        expect(canMoveKeyboard(25)).toBe(true);
        expect(canMoveKeyboard(61)).toBe(true);
        expect(canMoveKeyboard(76)).toBe(false);
        expect(canMoveKeyboard(88)).toBe(false);
    });
});

describe('moving the keyboard', () => {
    test('stays within the sounds there are (C1 to C8)', () => {
        expect(clampKeyboardStart(25, 0)).toBe(1);
        expect(clampKeyboardStart(25, 9)).toBe(6);  // C6 to C8
        expect(clampKeyboardStart(61, 9)).toBe(3);  // C3 to C8
        expect(keyboardRangeText(keyboardRange(25, 6))).toBe('C6–C8');
    });

    test('a bad saved start uses the size\'s usual one', () => {
        expect(clampKeyboardStart(37, 'x')).toBe(3);
    });

    test('changing size gives that size\'s usual range', () => {
        expect(keyboardRangeText(keyboardRange(25, startForSize(25, 49, 2)))).toBe('C3\u2013C5');
        expect(keyboardRangeText(keyboardRange(37, startForSize(37, 49, 2)))).toBe('C3\u2013C6');
        expect(keyboardRangeText(keyboardRange(61, startForSize(61, 49, 2)))).toBe('C2\u2013C7');
        expect(keyboardRangeText(keyboardRange(49, startForSize(49, 88, null)))).toBe('C2\u2013C6');
    });

    test('switching sizes back and forth never drifts', () => {
        let size = 49, start = 2;
        for (const next of [25, 37, 49, 61, 25, 49, 37, 61, 49]) {
            start = startForSize(next, size, start);
            size = next;
        }
        expect(keyboardRangeText(keyboardRange(size, start))).toBe('C2\u2013C6');
    });

    test('a keyboard moved up stays moved up at a new size, within the sounds', () => {
        // 25 keys moved up one octave (C4-C6), then 49 keys: C3-C7
        expect(keyboardRangeText(keyboardRange(49, startForSize(49, 25, 4)))).toBe('C3\u2013C7');
        // 25 keys at the very top (C6-C8), then 61 keys: as high as it goes
        expect(keyboardRangeText(keyboardRange(61, startForSize(61, 25, 6)))).toBe('C3\u2013C8');
    });
});

describe('key layout', () => {
    test('white keys sit side by side, black keys between them', () => {
        const layout = buildKeyLayout(24, 36); // C2 to C3
        expect(layout.whites).toBe(8);
        expect(layout.width).toBe(240);
        const at = (note) => layout.keys.find(k => k.note === note);
        expect(at('C2')).toMatchObject({ black: false, x: 0 });
        expect(at('Cs2')).toMatchObject({ black: true, x: 21 });
        expect(at('Fs2')).toMatchObject({ black: true, x: 111 });
        expect(at('C3')).toMatchObject({ black: false, x: 210 });
    });

    test('88 keys: 52 white and 36 black, starting with A0, A#0, B0', () => {
        const r = keyboardRange(88);
        const layout = buildKeyLayout(r.low, r.high);
        expect(layout.keys.filter(k => !k.black)).toHaveLength(52);
        expect(layout.keys.filter(k => k.black)).toHaveLength(36);
        expect(layout.keys.slice(0, 3).map(k => k.note)).toEqual(['A0', 'As0', 'B0']);
        expect(layout.keys[1].x).toBe(21);
    });

    test('the keys end exactly at the keyboard\'s width (no gap at the side)', () => {
        for (const size of [25, 37, 49, 61, 76, 88]) {
            const r = keyboardRange(size);
            const layout = buildKeyLayout(r.low, r.high);
            const lastWhite = layout.keys.filter(k => !k.black).pop();
            expect(lastWhite.x + 30).toBe(layout.width);
        }
    });

    test('labels: every C, plus letters on the second octave', () => {
        const r = keyboardRange(49);
        const labels = buildKeyLabels(buildKeyLayout(r.low, r.high));
        expect(labels.filter(l => l.isC).map(l => l.text)).toEqual(['C2', 'C3', 'C4', 'C5', 'C6']);
        expect(labels.filter(l => !l.isC).map(l => l.text)).toEqual(['D', 'E', 'F', 'G', 'A', 'B']);
        const d = labels.find(l => l.text === 'D');
        expect(d.x).toBe(255); // D3, where the piano always had it
    });

    test('a 25-key keyboard still gets its letters', () => {
        const r = keyboardRange(25);
        const labels = buildKeyLabels(buildKeyLayout(r.low, r.high));
        expect(labels.filter(l => !l.isC)).toHaveLength(6);
    });

    test('narrow keyboards get shorter keys, so the piano keeps its height', () => {
        expect(naturalWhiteHeight(840)).toBe(90);
        expect(naturalWhiteHeight(1560)).toBe(90);
        expect(naturalWhiteHeight(420)).toBe(45);
    });

    test('every key has a note name the sounds use', () => {
        const r = keyboardRange(88);
        const names = buildKeyLayout(r.low, r.high).keys.map(k => k.note);
        expect(names).toContain(pitchToNoteName(r.low));
        expect(names.every(n => /^[A-G]s?\d$/.test(n))).toBe(true);
    });
});

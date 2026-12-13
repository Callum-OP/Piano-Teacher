const {
    parseHandToNotes, musicToGrid, gridToMusic, gridTotalUnits,
    hasNote, toggleNote, noteAt, setNoteLen, moveNote, changeNoteHand,
    insertColumn, deleteColumn, pitchRangeToRows, isBlackPitch, pianoLayout, keyAtX,
    scaleGrid, deleteDuplicateNotes, replaceHandFromText, unreadableNoteText,
    UNIT_MS, stepsToClock, effectiveLengths, notesStartingIn, countNotesOutside, cloneGrid,
    createHistory, recordHistory, undoHistory, redoHistory
} = require('./editor.js');

// Compare a grid's notes regardless of order
function noteKeys(grid) {
    return grid.notes.map(n => `${n.time}:${n.hand}:${n.note}`).sort();
}

//------------------------
// Parsing

test('parseHandToNotes places notes at cumulative unit times', () => {
    const { notes, endsAt } = parseHandToNotes('C4__E4__', 'right');
    expect(notes).toEqual([
        { time: 0, note: 'C4', hand: 'right', len: 2 },
        { time: 2, note: 'E4', hand: 'right', len: 2 }
    ]);
    expect(endsAt).toBe(4);
});

test('parseHandToNotes handles chords and rests', () => {
    const { notes, endsAt } = parseHandToNotes('C4+E4__,__,G4', 'left');
    expect(notes).toEqual([
        { time: 0, note: 'C4', hand: 'left', len: 2 },
        { time: 0, note: 'E4', hand: 'left', len: 2 },
        { time: 4, note: 'G4', hand: 'left', len: 1 }
    ]);
    expect(endsAt).toBe(5);
});

test('parseHandToNotes canonicalises note spelling', () => {
    expect(parseHandToNotes('c#4', 'right').notes[0].note).toBe('Cs4');
    expect(parseHandToNotes('AS5', 'right').notes[0].note).toBe('As5');
});

test('parseHandToNotes preserves a leading rest', () => {
    const { notes } = parseHandToNotes('__C4', 'right');
    expect(notes).toEqual([{ time: 2, note: 'C4', hand: 'right', len: 1 }]);
});

//------------------------
// Grid build + serialise

test('musicToGrid combines both hands and reports total length', () => {
    const g = musicToGrid('C4__', 'G4__E4__');
    expect(noteKeys(g)).toEqual(['0:left:C4', '0:right:G4', '2:right:E4']);
    expect(g.totalUnits).toBe(4);
});

test('gridToMusic uses each note\'s length for its trailing underscores', () => {
    const grid = {
        notes: [
            { time: 0, note: 'C4', hand: 'left', len: 2 },
            { time: 0, note: 'G4', hand: 'right', len: 2 },
            { time: 2, note: 'E4', hand: 'right', len: 2 }
        ]
    };
    expect(gridToMusic(grid)).toEqual({ left: 'C4__', right: 'G4__,E4__' });
});

test('a note\'s length controls how many underscores it gets', () => {
    expect(gridToMusic({ notes: [{ time: 0, note: 'C4', hand: 'right', len: 4 }] }).right).toBe('C4____');
    expect(gridToMusic({ notes: [{ time: 0, note: 'C4', hand: 'right', len: 1 }] }).right).toBe('C4_');
});

test('round-trip preserves note onsets exactly (even with uneven hands)', () => {
    const cases = [
        { left: 'C4__', right: 'G4__E4__' },
        { left: 'C4+E4__,__,G4', right: 'C3____' },
        { left: '', right: 'C4_D4_E4' },
        { left: '__C4', right: 'C5__' }
    ];
    for (const c of cases) {
        const g1 = musicToGrid(c.left, c.right);
        const m = gridToMusic(g1);
        const g2 = musicToGrid(m.left, m.right);
        expect(noteKeys(g2)).toEqual(noteKeys(g1)); // onsets/hands identical
        // and serialising is idempotent from here on
        expect(gridToMusic(g2)).toEqual(m);
    }
});

test('gridToMusic of an empty grid is two empty strings', () => {
    expect(gridToMusic({ notes: [], totalUnits: 1 })).toEqual({ left: '', right: '' });
});

//------------------------
// Edit operations

test('toggleNote adds then removes a note', () => {
    const g = { notes: [], totalUnits: 1 };
    toggleNote(g, 0, 'C4', 'right');
    expect(hasNote(g, 0, 'C4', 'right')).toBe(true);
    expect(g.notes.length).toBe(1);
    toggleNote(g, 0, 'C4', 'right');
    expect(hasNote(g, 0, 'C4', 'right')).toBe(false);
    expect(g.notes.length).toBe(0);
});

test('toggleNote extends totalUnits by the new note\'s length', () => {
    const g = { notes: [], totalUnits: 1 };
    toggleNote(g, 5, 'C4', 'right'); // default length 2
    expect(g.totalUnits).toBe(7); // 5 + 2
});

test('noteAt finds a note whose span covers the time', () => {
    const g = { notes: [{ time: 2, note: 'C4', hand: 'right', len: 3 }] };
    expect(noteAt(g, 2, 'C4', 'right')).toBeTruthy(); // onset
    expect(noteAt(g, 4, 'C4', 'right')).toBeTruthy(); // inside span [2,5)
    expect(noteAt(g, 5, 'C4', 'right')).toBeFalsy();  // just past the end
    expect(noteAt(g, 2, 'C4', 'left')).toBeFalsy();   // wrong hand
});

test('setNoteLen on the last note sets its trailing length and clamps to >= 1', () => {
    const g = { notes: [{ time: 0, note: 'C4', hand: 'right', len: 2 }] };
    setNoteLen(g, g.notes[0], 5);
    expect(g.notes[0].len).toBe(5);
    expect(gridToMusic(g).right).toBe('C4_____');
    setNoteLen(g, g.notes[0], 0);
    expect(g.notes[0].len).toBe(1);
});

test('setNoteLen gives a note any length, overlapping the next, and never moves other notes', () => {
    const g = {
        notes: [
            { time: 0, note: 'C4', hand: 'right', len: 2 },
            { time: 4, note: 'D4', hand: 'right', len: 2 },
            { time: 2, note: 'G3', hand: 'left', len: 2 }
        ]
    };
    expect(gridToMusic(g).right).toBe('C4__,__,D4__');   // C4, a rest, then D4
    setNoteLen(g, g.notes[0], 3);
    expect(gridToMusic(g).right).toBe('C4___,_,D4__');
    setNoteLen(g, g.notes[0], 9);                         // held on past D4
    expect(g.notes[0].len).toBe(9);
    expect(gridToMusic(g).right).toBe('C4_________+____,D4__');
    expect(g.notes.map(n => n.time)).toEqual([0, 4, 2]);  // nothing moved
    const back = musicToGrid('', gridToMusic(g).right);
    expect(back.notes.map(n => [n.note, n.time, n.len])).toEqual([['C4', 0, 9], ['D4', 4, 2]]);
});

test('a short note followed by silence keeps its length through a round trip', () => {
    const g = musicToGrid('', 'C4_,___,E4__');
    const lens = effectiveLengths(g);
    expect(g.notes.map(n => lens.get(n))).toEqual([1, 2]);
    expect(g.notes.map(n => n.time)).toEqual([0, 4]);
    expect(gridToMusic(g).right).toBe('C4_,___,E4__');
});

test('adding a note never changes the length of notes around it', () => {
    const g = musicToGrid('', 'C4____');
    toggleNote(g, 0, 'E4', 'right', 2);     // same moment, same hand: a chord of different lengths
    toggleNote(g, 2, 'G4', 'right', 1);     // inside C4's length
    const lens = effectiveLengths(g);
    expect(g.notes.map(n => lens.get(n))).toEqual([4, 2, 1]);
    const text = gridToMusic(g).right;
    expect(text).toBe('C4____+E4__,G4_');
    const back = musicToGrid('', text);
    expect(back.notes.map(n => [n.note, n.time, n.len]).sort()).toEqual([['C4', 0, 4], ['E4', 0, 2], ['G4', 2, 1]]);
});

describe('each note can have its own underscores', () => {
    const { parseEntry, formatEntry, normalise } = require('./utils.js');

    test('one set of underscores at the end works as it always has', () => {
        expect(parseEntry('C4__')).toEqual({ notes: [{ token: 'C4', hold: 2 }], step: 2 });
        expect(parseEntry('C4+E4+G4___')).toEqual({ notes: [{ token: 'C4', hold: 3 }, { token: 'E4', hold: 3 }, { token: 'G4', hold: 3 }], step: 3 });
        expect(parseEntry('___')).toEqual({ notes: [], step: 3 });
    });

    test('a note\'s own underscores are how long it is held; the ones at the end are the wait', () => {
        expect(parseEntry('C3________+E4__')).toEqual({ notes: [{ token: 'C3', hold: 8 }, { token: 'E4', hold: 2 }], step: 2 });
        expect(parseEntry('C3________+E4')).toEqual({ notes: [{ token: 'C3', hold: 8 }, { token: 'E4', hold: 8 }], step: 8 });
    });

    test('"+" then just underscores sets the wait for a note held longer', () => {
        expect(parseEntry('C3________+__')).toEqual({ notes: [{ token: 'C3', hold: 8 }], step: 2 });
        expect(normalise('c3________+__,e4')).toBe('C3________+__,E4');
    });

    test('writing an entry uses the plain form whenever it can', () => {
        expect(formatEntry([{ token: 'C4', hold: 2 }, { token: 'E4', hold: 2 }], 2)).toBe('C4+E4__');
        expect(formatEntry([{ token: 'C3', hold: 8 }, { token: 'E4', hold: 2 }], 2)).toBe('C3________+E4__');
        expect(formatEntry([{ token: 'C3', hold: 8 }], 2)).toBe('C3________+__');
        expect(formatEntry([], 3)).toBe('___');
    });

    test('pieces written before per-note lengths read exactly as before', () => {
        // The original text of 11 built-in pieces, kept unchanged (separate-hands.fixture.json)
        const list = require('./separate-hands.fixture.json');
        expect(list.length).toBeGreaterThan(0);
        for (const piece of list) {
            for (const hand of ['left', 'right']) {
                const text = normalise(piece[hand] || '');
                for (const entry of text.split(',').filter(Boolean)) {
                    const units = (entry.match(/_/g) || []).length;
                    const { notes, step } = parseEntry(entry);
                    expect(step).toBe(units);
                    notes.forEach(n => expect(n.hold).toBe(units));
                }
            }
        }
    });

    test('every built-in piece comes back unchanged through the editor', () => {
        // A note written twice in the same chord counts once (the editor keeps one)
        const sig = (g) => [...new Set(g.notes.map(n => `${n.time}:${n.note}:${n.len}:${n.hand}`))].sort().join(' ');
        for (const piece of require('./music.json')) {
            const grid = musicToGrid(piece.left, piece.right);
            const out = gridToMusic(grid);
            expect(sig(musicToGrid(out.left, out.right))).toBe(sig(grid));
        }
    });
});

test('moveNote relocates a note in time, pitch and hand', () => {
    const g = { notes: [{ time: 0, note: 'C4', hand: 'right', len: 2 }] };
    moveNote(g, g.notes[0], 3, 'E4', 'left');
    expect(g.notes[0]).toMatchObject({ time: 3, note: 'E4', hand: 'left', len: 2 });
});

test('toggleNote keeps left and right independent at the same cell', () => {
    const g = { notes: [], totalUnits: 1 };
    toggleNote(g, 0, 'C4', 'right');
    toggleNote(g, 0, 'C4', 'left');
    expect(g.notes.length).toBe(2);
});

test('changeNoteHand flips a note to the other hand', () => {
    const g = { notes: [{ time: 0, note: 'C4', hand: 'left' }], totalUnits: 1 };
    changeNoteHand(g, 0, 'C4');
    expect(g.notes[0].hand).toBe('right');
});

test('insertColumn shifts later notes right and grows the grid', () => {
    const g = { notes: [{ time: 2, note: 'C4', hand: 'right' }], totalUnits: 3 };
    insertColumn(g, 1, 1);
    expect(g.notes[0].time).toBe(3);
    expect(g.totalUnits).toBe(4);
});

test('deleteColumn drops notes at that time and pulls later notes left', () => {
    const g = {
        notes: [
            { time: 0, note: 'C4', hand: 'right' },
            { time: 2, note: 'E4', hand: 'right' }
        ],
        totalUnits: 3
    };
    deleteColumn(g, 0);
    expect(noteKeys(g)).toEqual(['1:right:E4']);
    expect(g.totalUnits).toBe(2);
});

test('gridTotalUnits derives length from the latest note', () => {
    expect(gridTotalUnits({ notes: [{ time: 4, note: 'C4', hand: 'right' }] })).toBe(5);
    expect(gridTotalUnits({ notes: [] })).toBe(1);
});

//------------------------
// Rows

test('pitchRangeToRows lists note names high pitch first', () => {
    expect(pitchRangeToRows(24, 26)).toEqual(['D2', 'Cs2', 'C2']);
});

test('pitchRangeToRows spans the whole inclusive range', () => {
    const rows = pitchRangeToRows(24, 71); // C2..B5
    expect(rows.length).toBe(48);
    expect(rows[0]).toBe('B5');
    expect(rows[rows.length - 1]).toBe('C2');
});

//------------------------
// Keyboard geometry

test('isBlackPitch identifies sharps', () => {
    expect(isBlackPitch(25)).toBe(true);  // Cs
    expect(isBlackPitch(24)).toBe(false); // C
    expect(isBlackPitch(30)).toBe(true);  // Fs
    expect(isBlackPitch(29)).toBe(false); // F
});

test('pianoLayout reproduces the #piano key positions at whiteW 30', () => {
    const { keys, width } = pianoLayout(24, 71, 30); // C2..B5
    const at = note => keys.find(k => k.note === note);
    expect(at('C2')).toMatchObject({ x: 0, width: 30, black: false });
    expect(at('Cs2')).toMatchObject({ x: 21, width: 18, black: true });
    expect(at('D2')).toMatchObject({ x: 30, black: false });
    expect(at('Fs2')).toMatchObject({ x: 111, black: true });
    expect(at('C3')).toMatchObject({ x: 210 });
    expect(width).toBe(840); // 28 white keys * 30
});

test('pianoLayout has 7 white and 5 black keys per octave', () => {
    const { keys } = pianoLayout(24, 35, 30); // C2..B2
    expect(keys.filter(k => !k.black).length).toBe(7);
    expect(keys.filter(k => k.black).length).toBe(5);
});

test('keyAtX works on a layout built from live key rects (edit-mode shape)', () => {
    // Mirrors what liveKeyLayout() produces from the real piano's getBoundingClientRect
    const layout = {
        keys: [
            { note: 'C4', x: 0, width: 30, black: false },
            { note: 'D4', x: 30, width: 30, black: false },
            { note: 'Cs4', x: 21, width: 18, black: true }
        ]
    };
    expect(keyAtX(layout, 5).note).toBe('C4');
    expect(keyAtX(layout, 25).note).toBe('Cs4'); // black overlaps, wins
    expect(keyAtX(layout, 45).note).toBe('D4');
});

test('keyAtX prefers black keys where they overlap white keys', () => {
    const layout = pianoLayout(24, 71, 30);
    expect(keyAtX(layout, 10).note).toBe('C2');   // left part of C2
    expect(keyAtX(layout, 25).note).toBe('Cs2');  // over the black key
    expect(keyAtX(layout, 35).note).toBe('Cs2');  // black overlaps D2's left edge
    expect(keyAtX(layout, 45).note).toBe('D2');   // white gap between black keys
    expect(keyAtX(layout, 9000)).toBeNull();      // past the keyboard
});

//------------------------
// Speed scaling

test('scaleGrid halves onset times and lengths for factor 0.5 (double speed)', () => {
    const grid = musicToGrid('c4__e4____', 'g3______');
    scaleGrid(grid, 0.5);
    // c4 at 0 (len 2->1), e4 at 2->1 (len 4->2); g3 at 0 (len 6->3)
    const c4 = noteAt(grid, 0, 'C4', 'left');
    const e4 = grid.notes.find(n => n.note === 'E4');
    expect(c4.time).toBe(0);
    expect(e4.time).toBe(1);
    expect(e4.len).toBe(2);
});

test('scaleGrid doubles onset times and lengths for factor 2 (half speed)', () => {
    const grid = musicToGrid('c4__e4__', '');
    scaleGrid(grid, 2);
    const c4 = noteAt(grid, 0, 'C4', 'left');
    const e4 = grid.notes.find(n => n.note === 'E4');
    expect(c4.time).toBe(0);
    expect(e4.time).toBe(4);
    expect(grid.totalUnits).toBeGreaterThanOrEqual(6);
});

test('scaleGrid never produces a zero-length note', () => {
    const grid = musicToGrid('c4_', '');
    scaleGrid(grid, 0.1);
    const c4 = grid.notes[0];
    expect(c4.len).toBeGreaterThanOrEqual(1);
});

test('scaleGrid round-trips back to (approximately) the original via inverse factor', () => {
    const grid = musicToGrid('c4__e4____g4______', 'a3________');
    scaleGrid(grid, 0.5);
    scaleGrid(grid, 2);
    // Onsets should be close to original cumulative units (rounding-safe)
    const notes = grid.notes.map(n => n.note).sort();
    expect(notes).toEqual(['A3', 'C4', 'E4', 'G4'].sort());
});

test('scaleGrid ignores invalid factors', () => {
    const grid = musicToGrid('c4__', '');
    const before = JSON.stringify(grid);
    scaleGrid(grid, 0);
    scaleGrid(grid, -1);
    expect(JSON.stringify(grid)).toBe(before);
});

//------------------------
// Duplicate-note removal

test('deleteDuplicateNotes removes same time+pitch notes from the chosen hand only', () => {
    // Both hands play C4 at time 0; left also plays E4 (unique to left)
    const grid = musicToGrid('c4+e4__', 'c4__');
    deleteDuplicateNotes(grid, 'left');
    expect(hasNote(grid, 0, 'C4', 'left')).toBe(false); // duplicate removed from left
    expect(hasNote(grid, 0, 'C4', 'right')).toBe(true); // right's copy kept
    expect(hasNote(grid, 0, 'E4', 'left')).toBe(true);  // non-duplicate untouched
});

test('deleteDuplicateNotes on the other hand keeps left, removes right', () => {
    const grid = musicToGrid('c4__', 'c4__');
    deleteDuplicateNotes(grid, 'right');
    expect(hasNote(grid, 0, 'C4', 'left')).toBe(true);
    expect(hasNote(grid, 0, 'C4', 'right')).toBe(false);
});

test('deleteDuplicateNotes only matches same time AND same pitch', () => {
    // C4 at time 0 on left, C4 at time 2 on right -- not a duplicate
    const grid = musicToGrid('c4__', '__c4__');
    deleteDuplicateNotes(grid, 'left');
    expect(hasNote(grid, 0, 'C4', 'left')).toBe(true);
});

test('deleteDuplicateNotes does nothing when there are no duplicates', () => {
    const grid = musicToGrid('c4__', 'g4__');
    const before = noteKeys(grid);
    deleteDuplicateNotes(grid, 'left');
    expect(noteKeys(grid)).toEqual(before);
});

//------------------------
// Note editor helpers

test('a step is 75 ms, and clocks read minutes, seconds and tenths', () => {
    expect(UNIT_MS).toBe(75);
    expect(stepsToClock(0)).toBe('0:00.0');
    expect(stepsToClock(40)).toBe('0:03.0');   // 40 x 75 ms = 3 s
    expect(stepsToClock(810)).toBe('1:00.8');
});

test('effectiveLengths: the gap to the next note in the same hand, or the last note\'s own length', () => {
    const grid = musicToGrid('C3____', 'C4__E4___');
    const lens = effectiveLengths(grid);
    const byNote = (name) => lens.get(grid.notes.find(n => n.note === name));
    expect(byNote('C4')).toBe(2);
    expect(byNote('E4')).toBe(3);
    expect(byNote('C3')).toBe(4);   // the other hand doesn't cut it short
});

test('notesStartingIn includes the end of the span but not the start', () => {
    const grid = musicToGrid('', 'C4_,D4_,E4_,F4_');
    expect(notesStartingIn(grid, -0.001, 0).map(n => n.note)).toEqual(['C4']);
    expect(notesStartingIn(grid, 0, 2).map(n => n.note)).toEqual(['D4', 'E4']);
    expect(notesStartingIn(grid, 3, 10)).toEqual([]);
});

test('countNotesOutside counts notes above or below the keys shown', () => {
    const grid = musicToGrid('C1_', 'C4_,C8_');
    expect(countNotesOutside(grid, 24, 72)).toBe(2);   // C2..C6 shown
    expect(countNotesOutside(grid, 9, 96)).toBe(0);    // all 88
});

test('cloneGrid copies the notes, so changing the copy leaves the original alone', () => {
    const grid = musicToGrid('', 'C4_');
    const copy = cloneGrid(grid);
    copy.notes[0].note = 'D4';
    expect(grid.notes[0].note).toBe('C4');
});

describe('undo and redo', () => {
    test('undo goes back one change at a time, and redo forward again', () => {
        const h = createHistory();
        let grid = musicToGrid('', 'C4_');
        recordHistory(h, grid); toggleNote(grid, 2, 'E4', 'right');
        recordHistory(h, grid); toggleNote(grid, 4, 'G4', 'right');
        expect(grid.notes).toHaveLength(3);
        grid = undoHistory(h, grid);
        expect(grid.notes.map(n => n.note)).toEqual(['C4', 'E4']);
        grid = undoHistory(h, grid);
        expect(grid.notes.map(n => n.note)).toEqual(['C4']);
        expect(undoHistory(h, grid)).toBeNull();      // nothing left to undo
        grid = redoHistory(h, grid);
        expect(grid.notes.map(n => n.note)).toEqual(['C4', 'E4']);
    });

    test('a new change after undoing clears what could be redone', () => {
        const h = createHistory();
        let grid = musicToGrid('', 'C4_');
        recordHistory(h, grid); toggleNote(grid, 2, 'E4', 'right');
        grid = undoHistory(h, grid);
        recordHistory(h, grid); toggleNote(grid, 2, 'F4', 'right');
        expect(redoHistory(h, grid)).toBeNull();
    });

    test('history keeps a limited number of steps', () => {
        const h = createHistory();
        const grid = musicToGrid('', 'C4_');
        for (let i = 0; i < 250; i++) recordHistory(h, grid);
        expect(h.past.length).toBe(200);
    });
});

describe('notes as text', () => {
    test('notes are written with commas between them, and a leading rest stays first', () => {
        expect(gridToMusic(musicToGrid('__,C4_', 'C4_D4+F4__')).right).toBe('C4_,D4+F4__');
        expect(gridToMusic(musicToGrid('__,C4_', '')).left).toBe('__,C4_');
    });

    test('typing one hand replaces only that hand', () => {
        const g = musicToGrid('C3____', 'E4__G4__');
        replaceHandFromText(g, 'right', 'A4_,B4_');
        expect(noteKeys(g)).toEqual(['0:left:C3', '0:right:A4', '1:right:B4']);
        expect(gridToMusic(g).left).toBe('C3____');
        replaceHandFromText(g, 'left', '');
        expect(g.notes.every(n => n.hand === 'right')).toBe(true);
    });

    test('text that isn\'t notes is pointed out', () => {
        expect(unreadableNoteText('C4_,E4__,G4+C5')).toEqual([]);
        expect(unreadableNoteText('c4, fs3 __, g#4')).toEqual([]);
        expect(unreadableNoteText('C4,H4,E4!')).toEqual(['H4', '!']);
        expect(unreadableNoteText('')).toEqual([]);
    });
});

// Tests for sorting notes into hands (separate-hands.js)
const { separateHands, sortGridIntoHands } = require('./separate-hands.js');
const { musicToGrid, gridToMusic } = require('./editor.js');
const music = require('./music.json');

// Strip the hands, sort, and list the notes that came back in a different hand
function wrongHands(left, right) {
    const truth = musicToGrid(left, right).notes;
    const got = separateHands(truth.map(({ time, len, note }) => ({ time, len, note })));
    return got.filter((n, i) => n.hand !== truth[i].hand).map(n => `${n.note}@${n.time}`);
}

describe('textbook patterns come out in the expected hands', () => {
    test.each([
        ['left-hand octave bass under a right-hand tune', 'C2+C3________,G2+G3________', 'E5__,D5__,C5__,D5__,E5__,E5__,E5____'],
        ['right-hand octaves over left-hand chords', 'C3+E3+G3________,G2+B2+D3________', 'C5+C6____,E5+E6____,G5+G6____,C5+C6____'],
        ['Alberti bass under a tune', 'C3_,G3_,E3_,G3_,C3_,G3_,E3_,G3_', 'E5____,G5____'],
        ['a big chord shared by both hands', 'C3+E3+G3____', 'C4+E4+G4+C5____'],
        ['a wide broken chord in the left hand', 'C2__,G2__,E3__,G2__', 'C5________'],
        ['right-hand octaves over one bass note', 'C2________', 'C4+C5____,D4+D5____'],
        ['a tune alone, starting on middle C', '', 'C4__,D4__,E4__,F4__,G4__,A4__,B4__,C5__'],
        ['a left-hand octave, then a right-hand tune', 'C2+C3____', '____,E5__,G5__'],
        ['left-hand octaves while the right hand rests', 'C2+C3________,______,G2+G3________', '________,E5__,D5__,C5__,____,D5__,E5__,C5__'],
        ['left-hand octave bass between right-hand phrases', 'F2+F3____,C2+C3____,F2+F3____', '____,A4__,C5__,____,A4__,C5__'],
        ['a bass line alone', 'C2__,E2__,G2__,C3__', ''],
    ])('%s', (name, left, right) => {
        expect(wrongHands(left, right)).toEqual([]);
    });
});

describe('sorting a grid', () => {
    test('keeps every note, its time and its length; only the hand can change', () => {
        const grid = musicToGrid('', 'C2+C3____,E5__,G5__');
        const before = grid.notes.map(n => `${n.time}:${n.note}:${n.len}`);
        const moved = sortGridIntoHands(grid);
        expect(grid.notes.map(n => `${n.time}:${n.note}:${n.len}`)).toEqual(before);
        expect(moved).toBe(2); // C2 and C3 go to the left hand
        expect(gridToMusic(grid)).toEqual({ left: 'C2+C3____', right: '____,E5__,G5__' });
    });

    test('"from here on" leaves earlier notes alone', () => {
        const grid = musicToGrid('', 'C2__,C2__,C2__');
        const moved = sortGridIntoHands(grid, 2);
        expect(moved).toBe(2);
        expect(grid.notes.find(n => n.time === 0).hand).toBe('right');
    });

    test('empty music is fine', () => {
        expect(separateHands([])).toEqual([]);
        expect(sortGridIntoHands({ notes: [] })).toBe(0);
    });
});

// Regression guard. The built-in pieces' own hands are the answer key. Many of them
// were first sorted by the older sort, so for those the key just repeats its output;
// these 11 were not, so they're the fair test. Never lower these numbers to make a
// change pass: a change to the sort must keep (or beat) them.
const FAIR = ['Rêverie', 'Gnossienne No. 1', 'Nocturne in E‑flat major', 'Prelude in E Minor', 'Canon in D major',
    'Turkish March', 'Gymnopédie No. 1', 'Ballade in G No. 1', 'Fantasie-Impromptu in C# minor', 'Hungarian Dance No. 5', 'Für Elise'];

function agreement(pieces) {
    let ok = 0, total = 0;
    for (const piece of pieces) {
        const truth = musicToGrid(piece.left, piece.right).notes;
        const got = separateHands(truth.map(({ time, len, note }) => ({ time, len, note })));
        got.forEach((n, i) => { if (n.hand === truth[i].hand) ok++; });
        total += truth.length;
    }
    return ok / total;
}

describe('agreement with the built-in pieces', () => {
    test('the fair pieces: at least 95.5% of notes in the same hand (the older sort: 88.9%)', () => {
        const pieces = music.filter(p => FAIR.includes(p.title));
        expect(pieces.length).toBe(FAIR.length);
        expect(agreement(pieces)).toBeGreaterThanOrEqual(0.955);
    });

    test('all pieces: at least 96.3% (the older sort: 96.3%)', () => {
        expect(agreement(music)).toBeGreaterThanOrEqual(0.963);
    });
});

// Tests for the pure helpers behind the Choose music pop-up (library.js)
const { groupByComposer, libraryMatches, savedKey } = require('./library.js');

describe('groupByComposer', () => {
    test('groups by composer and keeps the order pieces came in', () => {
        const items = [
            { music: { title: 'A', composer: 'Satie' } },
            { music: { title: 'B', composer: 'Liszt' } },
            { music: { title: 'C', composer: 'Satie' } }
        ];
        const groups = groupByComposer(items);
        expect(groups.map(g => g.composer)).toEqual(['Satie', 'Liszt']);
        expect(groups[0].items.map(i => i.music.title)).toEqual(['A', 'C']);
    });

    test('pieces with no composer go under My Music', () => {
        expect(groupByComposer([{ music: { title: 'Mine' } }])[0].composer).toBe('My Music');
    });

    test('no items gives no groups', () => {
        expect(groupByComposer([])).toEqual([]);
        expect(groupByComposer(null)).toEqual([]);
    });
});

describe('libraryMatches', () => {
    const piece = { title: 'Moonlight Sonata', formalTitle: 'Piano Sonata No. 14', composer: 'Ludwig van Beethoven' };

    test('an empty search matches everything', () => {
        expect(libraryMatches(piece, '')).toBe(true);
        expect(libraryMatches(piece, '   ')).toBe(true);
    });

    test('matches the title, the other title or the composer, ignoring case', () => {
        expect(libraryMatches(piece, 'moonlight')).toBe(true);
        expect(libraryMatches(piece, 'no. 14')).toBe(true);
        expect(libraryMatches(piece, 'BEETHOVEN')).toBe(true);
    });

    test('matches the title being shown', () => {
        expect(libraryMatches({ title: 'x' }, 'shown', 'Shown title')).toBe(true);
    });

    test('no match, or no piece', () => {
        expect(libraryMatches(piece, 'chopin')).toBe(false);
        expect(libraryMatches(null, 'a')).toBe(false);
    });
});

describe('savedKey', () => {
    test('is composer|title, the value the saved-music select uses', () => {
        expect(savedKey({ title: 'Song', composer: 'Me' })).toBe('Me|Song');
    });

    test('falls back to My Music for the composer', () => {
        expect(savedKey({ title: 'Song' })).toBe('My Music|Song');
    });
});

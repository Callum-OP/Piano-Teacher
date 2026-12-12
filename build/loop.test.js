/**
 * Loop a section: the rules for setting A and B, wrapping, and speeding up each repeat.
 */
const {
    createLoopState, setLoopStart, setLoopEnd, clearLoop, hasLoopRange, shouldWrap,
    nextLoopTempo, loopRangePercent, LOOP_MIN_LENGTH
} = require('./loop.js');

const TOTAL = 60000; // a one-minute piece

//------------------------
// Setting A and B

test('a new loop has nothing set and is off', () => {
    const s = createLoopState();
    expect(s).toEqual({ start: null, end: null, enabled: false, speedUp: false, repeats: 0 });
    expect(hasLoopRange(s)).toBe(false);
});

test('setting B after A turns the loop on', () => {
    const s = createLoopState();
    setLoopStart(s, 10000, TOTAL);
    expect(s.enabled).toBe(false);
    expect(setLoopEnd(s, 20000, TOTAL)).toBe(true);
    expect(s).toMatchObject({ start: 10000, end: 20000, enabled: true });
});

test('setting B without A loops from the beginning', () => {
    const s = createLoopState();
    expect(setLoopEnd(s, 15000, TOTAL)).toBe(true);
    expect(s.start).toBe(0);
    expect(s.end).toBe(15000);
});

test('B before A, or too close to it, is refused and changes nothing', () => {
    const s = createLoopState();
    setLoopStart(s, 10000, TOTAL);
    expect(setLoopEnd(s, 5000, TOTAL)).toBe(false);
    expect(setLoopEnd(s, 10000 + LOOP_MIN_LENGTH - 1, TOTAL)).toBe(false);
    expect(s).toMatchObject({ start: 10000, end: null, enabled: false });
});

test('moving A past B drops B and turns the loop off', () => {
    const s = createLoopState();
    setLoopStart(s, 10000, TOTAL);
    setLoopEnd(s, 20000, TOTAL);
    setLoopStart(s, 25000, TOTAL);
    expect(s).toMatchObject({ start: 25000, end: null, enabled: false });
});

test('moving A earlier keeps B and the loop', () => {
    const s = createLoopState();
    setLoopStart(s, 10000, TOTAL);
    setLoopEnd(s, 20000, TOTAL);
    setLoopStart(s, 5000, TOTAL);
    expect(s).toMatchObject({ start: 5000, end: 20000, enabled: true });
});

test('times are kept inside the piece', () => {
    const s = createLoopState();
    setLoopStart(s, -500, TOTAL);
    expect(s.start).toBe(0);
    setLoopEnd(s, TOTAL + 9999, TOTAL);
    expect(s.end).toBe(TOTAL);
    setLoopStart(s, 'junk', TOTAL);
    expect(s.start).toBe(0);
});

test('clearing forgets A and B but keeps the speed-up choice', () => {
    const s = createLoopState();
    s.speedUp = true;
    setLoopEnd(s, 20000, TOTAL);
    s.repeats = 3;
    clearLoop(s);
    expect(s).toEqual({ start: null, end: null, enabled: false, speedUp: true, repeats: 0 });
});

//------------------------
// Wrapping

test('playback wraps once it reaches B, only while the loop is on', () => {
    const s = createLoopState();
    setLoopStart(s, 10000, TOTAL);
    setLoopEnd(s, 20000, TOTAL);
    expect(shouldWrap(s, 19999)).toBe(false);
    expect(shouldWrap(s, 20000)).toBe(true);
    expect(shouldWrap(s, 25000)).toBe(true); // e.g. after skipping forward past B
    s.enabled = false;
    expect(shouldWrap(s, 25000)).toBe(false);
});

test('nothing wraps until both ends are set', () => {
    const s = createLoopState();
    s.enabled = true;
    setLoopStart(s, 10000, TOTAL);
    expect(shouldWrap(s, 50000)).toBe(false);
});

//------------------------
// Speeding up each repeat

test('each repeat is 5% faster, stopping at normal speed', () => {
    expect(nextLoopTempo(0.5)).toBe(0.55);
    expect(nextLoopTempo(0.95)).toBe(1);
    expect(nextLoopTempo(0.98)).toBe(1);
    expect(nextLoopTempo(1)).toBe(1);
});

test('a tempo already above normal is never slowed down', () => {
    expect(nextLoopTempo(1.5)).toBe(1.5);
});

test('repeated steps do not drift with floating point', () => {
    let t = 0.5;
    for (let i = 0; i < 3; i++) t = nextLoopTempo(t);
    expect(t).toBe(0.65);
});

//------------------------
// Timeline band

test('the band position is given as percentages of the piece', () => {
    const s = createLoopState();
    setLoopStart(s, 15000, TOTAL);
    setLoopEnd(s, 30000, TOTAL);
    expect(loopRangePercent(s, TOTAL)).toEqual({ start: 25, end: 50 });
});

test('there is no band without both ends or without a piece', () => {
    const s = createLoopState();
    setLoopStart(s, 15000, TOTAL);
    expect(loopRangePercent(s, TOTAL)).toBeNull();
    setLoopEnd(s, 30000, TOTAL);
    expect(loopRangePercent(s, 0)).toBeNull();
});

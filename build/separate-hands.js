// --- Sort notes into left and right hands ---
// Works on notes with real times ({ time, len, note }, as the note editor keeps
// them), so the two hands are always lined up by when notes are played, never by
// their position in the text.
//
// At each moment notes start, the notes are put in pitch order and cut in two:
// the lower part to the left hand, the higher part to the right (hands don't cross
// on the same beat). Which cut is best is judged across the whole piece, not one
// chord at a time: a beam search keeps the most likely ways of playing it so far
// and scores each by what's awkward for real hands:
//   - a hand stretched wider than about an octave (counting notes it still holds)
//   - more than five notes in one hand
//   - the left hand playing above the right (counting held notes)
//   - a hand jumping far from where it just was
//   - the left hand very high, or the right hand very low
// The weights were tuned against the built-in pieces' own hands (see
// separate-hands.test.js), and must keep beating the older sort there.

if (typeof module !== "undefined" && module.exports) {
    var { noteToPitch } = require("./utils.js");
}

const HAND_COST = {
    comfortableSpan: 4,    // semitones before a hand counts as stretching (tuned: see top)
    mildStretch: 0.5,      // per semitone beyond that, up to an octave (octaves are common)...
    octave: 12,
    stretch: 3,            // ...per semitone beyond an octave...
    impossibleSpan: 16,    // ...and a lot more beyond this
    impossible: 60,
    maxNotes: 5,
    tooManyNotes: 30,      // per note beyond five
    crossing: 8,           // left above right, counting held notes
    move: 0.25,            // per semitone a hand moves (from home, before it has played)
    leftHome: 41,          // F3
    rightHome: 53,         // F4 (so a tune starting on middle C begins in the right hand)
    leftHigh: 60,          // left notes above C5 cost...
    rightLow: 43,          // ...as do right notes below G3...
    register: 0.3,         // ...this much per semitone
    beam: 40
};

function centre(pitches) {
    return pitches.reduce((s, p) => s + p, 0) / pitches.length;
}

// Cost of one hand taking these new notes, given what it still holds and where it was
function handCost(newPitches, held, pos, isLeft) {
    if (!newPitches.length) return 0;
    const all = newPitches.concat(held);
    const span = Math.max(...all) - Math.min(...all);
    let cost = 0;
    if (span > HAND_COST.comfortableSpan) cost += (Math.min(span, HAND_COST.octave) - HAND_COST.comfortableSpan) * HAND_COST.mildStretch;
    if (span > HAND_COST.octave) cost += (span - HAND_COST.octave) * HAND_COST.stretch;
    if (span > HAND_COST.impossibleSpan) cost += HAND_COST.impossible;
    if (all.length > HAND_COST.maxNotes) cost += (all.length - HAND_COST.maxNotes) * HAND_COST.tooManyNotes;
    cost += Math.abs(centre(newPitches) - pos) * HAND_COST.move;
    for (const p of newPitches) {
        if (isLeft && p > HAND_COST.leftHigh) cost += (p - HAND_COST.leftHigh) * HAND_COST.register;
        if (!isLeft && p < HAND_COST.rightLow) cost += (HAND_COST.rightLow - p) * HAND_COST.register;
    }
    return cost;
}

// notes: [{ time, len, note }] (other fields are kept). Returns a new array of the
// same notes, each with hand "left" or "right".
function separateHands(notes) {
    const items = notes.map((n, i) => ({ i, time: n.time, end: n.time + Math.max(1, n.len || 1), pitch: noteToPitch(n.note) }))
        .filter(x => x.pitch != null);
    const byTime = new Map();
    items.forEach(x => {
        if (!byTime.has(x.time)) byTime.set(x.time, []);
        byTime.get(x.time).push(x);
    });
    const times = [...byTime.keys()].sort((a, b) => a - b);

    // A state: total cost, each hand's position and held notes, and the cuts so far
    let beam = [{ cost: 0, lPos: HAND_COST.leftHome, rPos: HAND_COST.rightHome, lHeld: [], rHeld: [], cuts: null }];
    times.forEach((t, gi) => {
        const group = byTime.get(t).sort((a, b) => a.pitch - b.pitch);
        const next = [];
        for (const s of beam) {
            const lHeld = s.lHeld.filter(h => h.end > t);
            const rHeld = s.rHeld.filter(h => h.end > t);
            const lHeldP = lHeld.map(h => h.pitch), rHeldP = rHeld.map(h => h.pitch);
            for (let k = 0; k <= group.length; k++) {
                const L = group.slice(0, k), R = group.slice(k);
                const lP = L.map(x => x.pitch), rP = R.map(x => x.pitch);
                let cost = s.cost + handCost(lP, lHeldP, s.lPos, true) + handCost(rP, rHeldP, s.rPos, false);
                const leftTop = Math.max(-Infinity, ...lP, ...(lP.length ? lHeldP : []));
                const rightBottom = Math.min(Infinity, ...rP, ...(rP.length ? rHeldP : []));
                if (lP.length && rP.length && leftTop > rightBottom) cost += HAND_COST.crossing;
                else if (lP.length && !rP.length && rHeldP.length && Math.max(...lP) > Math.min(...rHeldP)) cost += HAND_COST.crossing;
                else if (rP.length && !lP.length && lHeldP.length && Math.min(...rP) < Math.max(...lHeldP)) cost += HAND_COST.crossing;
                next.push({
                    cost,
                    lPos: lP.length ? centre(lP) : s.lPos,
                    rPos: rP.length ? centre(rP) : s.rPos,
                    lHeld: lP.length ? lHeld.concat(L) : lHeld,
                    rHeld: rP.length ? rHeld.concat(R) : rHeld,
                    cuts: { k, gi, prev: s.cuts }
                });
            }
        }
        // Keep the best few; of states with hands in nearly the same place, keep one
        next.sort((a, b) => a.cost - b.cost);
        const seen = new Set();
        beam = [];
        for (const s of next) {
            const key = Math.round(s.lPos) + "|" + Math.round(s.rPos) + "|" + s.lHeld.length + "|" + s.rHeld.length;
            if (seen.has(key)) continue;
            seen.add(key);
            beam.push(s);
            if (beam.length >= HAND_COST.beam) break;
        }
    });

    const hands = new Array(notes.length);
    for (let c = beam[0].cuts; c; c = c.prev) {
        byTime.get(times[c.gi]).forEach((x, j) => { hands[x.i] = j < c.k ? "left" : "right"; });
    }
    return notes.map((n, i) => ({ ...n, hand: hands[i] || n.hand || "right" }));
}

// Sort a grid's notes into hands (editor.js grid: { notes: [{ time, len, note, hand }] }).
// Only notes starting at or after fromTime change hand; the rest still guide it.
// Returns how many notes moved to the other hand.
function sortGridIntoHands(grid, fromTime = 0) {
    const sorted = separateHands(grid.notes);
    let moved = 0;
    grid.notes.forEach((n, i) => {
        if (n.time >= fromTime && sorted[i].hand !== n.hand) { n.hand = sorted[i].hand; moved++; }
    });
    return moved;
}

// Sort the note boxes' music into hands (MIDI import with Auto Sort on)
function sortInputsIntoHands() {
    const leftEl = document.getElementById("noteInputLeft");
    const rightEl = document.getElementById("noteInputRight");
    if (!leftEl || !rightEl || typeof musicToGrid !== "function") return;
    const grid = musicToGrid(leftEl.value, rightEl.value);
    sortGridIntoHands(grid);
    const music = gridToMusic(grid);
    leftEl.value = music.left;
    rightEl.value = music.right;
    if (typeof syncEditorFromInputsIfActive === "function") syncEditorFromInputsIfActive();
}

if (typeof module !== "undefined" && module.exports) {
    module.exports = { separateHands, sortGridIntoHands, HAND_COST };
}

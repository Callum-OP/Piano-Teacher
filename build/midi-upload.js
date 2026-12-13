// This script is responsible for translating MIDI files into the expected input for the app

// --- Toggle auto sort ---
const toggleSort = document.getElementById("auto-sort");

// Read the midi file and put it into a simpler structure
function parseMIDI(arrayBuffer) {
    const data = new DataView(arrayBuffer);
    let pos = 0;
    let tempoValue = 500000;
    function readStr(n) {
        let s = "";
        for (let i=0;i<n;i++) s += String.fromCharCode(data.getUint8(pos++));
        return s;
    }
    // Read bytes as integer
    function readInt(n) {
        let v=0;
        for (let i=0;i<n;i++) v = (v<<8) + data.getUint8(pos++);
        return v;
    }
    // Read variable length for delta time
    function readVarLen() {
        let v=0, b;
        do {
            b = data.getUint8(pos++);
            v = (v<<7) + (b & 0x7f);
        } while (b & 0x80);
            return v;
    }

    // Read header of midi
    if (readStr(4)!=="MThd") throw new Error("Not a MIDI file");
        readInt(4);
        readInt(2);
        const trackNum = readInt(2);
        const division = readInt(2);
        const tracks = [];

        // Read each track
        for (let t=0;t<trackNum;t++) {
        if (readStr(4)!=="MTrk") throw new Error("Missing track");
        const len = readInt(4);
        const end = pos+len;
        let time=0;
        const events=[];
        let runningStatus=null;
        while (pos<end) {
            time += readVarLen();
            let status = data.getUint8(pos);
            if (status<0x80) {
            status = runningStatus;
            } else {
            pos++;
            runningStatus=status;
            }
            // Note on/off events
            if ((status & 0xf0)===0x90 || (status & 0xf0)===0x80) {
            const pitch = data.getUint8(pos++);
            const vel = data.getUint8(pos++);
            const type = (status & 0xf0)===0x90 && vel>0 ? "on":"off";
            events.push({time, pitch, vel, type, channel: status&0x0f});
            } else {
                if (status===0xff) {
                    const metaType = data.getUint8(pos++);
                    const l=readVarLen();
                    // Read tempo from MIDI file
                    if (metaType === 0x51 && l === 3) {
                        tempoValue = (data.getUint8(pos) << 16) | (data.getUint8(pos+1) << 8) | data.getUint8(pos+2);
                    }
                    pos+=l;
                }
                else if ((status & 0xf0)===0xc0 || (status & 0xf0)===0xd0) pos++;
                else { pos+=2; }
            }
        }
        tracks.push({events});
    }
    return {division, tracks, tempo: tempoValue};
}

// Get user input, read it and get the note strings
const midiFileInput = document.getElementById("midiFile");
if (midiFileInput) midiFileInput.addEventListener("change", async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    // Read and parse the file, failing gracefully on an invalid/unsupported MIDI
    let midi;
    try {
        const buf = await file.arrayBuffer();
        midi = parseMIDI(buf);
    } catch (err) {
        console.error("MIDI parse error:", err);
        alert("Could not read this MIDI file. It may be invalid or an unsupported format.");
        e.target.value = ""; // Allow re-selecting the same file
        return;
    }

    const allNotes = [];

    // If limit toggle checked then only use first two tracks assuming 0 = right, 1 = left
    const tracksToUse = document.getElementById("limit-midi").checked 
        ? midi.tracks.slice(0, 2) 
        : midi.tracks;

    tracksToUse.forEach((track, tIndex) => {
        const hand = tIndex === 0 ? "right" : "left";
        const active = {};
        track.events.forEach(ev => {
            if (ev.type === "on") {
                if (!active[ev.pitch]) active[ev.pitch] = [];
                active[ev.pitch].push(ev.time); // Stack multiple starts
            } else if (ev.type === "off" && active[ev.pitch] && active[ev.pitch].length > 0) {
                const startTime = active[ev.pitch].shift(); // Take earliest start
                const dur = ev.time - startTime;
                if (dur > 0) {
                    allNotes.push({ start: startTime, dur, pitch: ev.pitch, hand });
                }
            }
        });
    });

    // Build a timeline of all note start/end times
    const tpq = midi.division;
    const times = new Set();
    allNotes.forEach(n => {
        times.add(n.start);
        times.add(n.start + n.dur);
    });
    const timeline = Array.from(times).sort((a,b)=>a-b);
    let rightStr = "", leftStr = "";

    // Walk through each slice of time and build a text output
    for (let i=0; i<timeline.length-1; i++) {
        const t0 = timeline[i], t1 = timeline[i+1];
        const sliceDur = t1 - t0;

        if (toggleSort && toggleSort.checked) {
            // Combine both hands into the right hand output
            const combinedNew = allNotes.filter(n => n.start === t0);
            const combinedChord = combinedNew.length ? combinedNew.map(n=>midiToNoteName(n.pitch)).sort().join("+") : "";
            const underscores = durationToUnderscores(sliceDur, tpq, midi.tempo);
            
            if (combinedChord) {
                rightStr += combinedChord + underscores;
            } else {
                rightStr += underscores;
            }
            leftStr = ""; // Keep left empty for merged view
        } else {
            // Separate tracks
            const rightNew = allNotes.filter(n => n.hand==="right" && n.start === t0);
            const leftNew  = allNotes.filter(n => n.hand==="left"  && n.start === t0);
            
            const rightChord = rightNew.length ? rightNew.map(n=>midiToNoteName(n.pitch)).sort().join("+") : "";
            const leftChord  = leftNew.length  ? leftNew.map(n=>midiToNoteName(n.pitch)).sort().join("+") : "";
            const underscores = durationToUnderscores(sliceDur, tpq, midi.tempo);

            if (rightChord) {
                rightStr += rightChord + underscores;
            } else {
                rightStr += underscores;
            }
            if (leftChord) {
                leftStr += leftChord + underscores;
            } else {
                leftStr += underscores;
            }
        }
    }

    // Add the output to the note input area in html
    document.getElementById("noteInputRight").value = rightStr;
    document.getElementById("noteInputLeft").value  = leftStr;

    if (toggleSort && toggleSort.checked) {
        // Decide which hand plays each note (separate-hands.js)
        if (typeof sortInputsIntoHands === 'function') {
            sortInputsIntoHands();
        }
    }

    // Drop notes outside the current piano range if that setting is on
    if (typeof maybeLimitToPianoSize === 'function') {
        maybeLimitToPianoSize();
    }

    // Reset music select dropdown box
    const musicSelect = document.getElementById("musicSelect");
    if (musicSelect) {
        musicSelect.selectedIndex = 0;
    }

    // If the music editor is open, its grid is the source of truth and would
    // otherwise still hold the old piece - refresh it from what was just
    // imported so it doesn't get silently overwritten again later.
    if (typeof syncEditorFromInputsIfActive === "function") {
        syncEditorFromInputsIfActive();
    }

    // Show the file's name as what's loaded, and close the Choose music pop-up
    if (typeof onMusicLoaded === "function") {
        onMusicLoaded(file.name.replace(/\.midi?$/i, ""), "MIDI file", "midi");
    }

    // Reset file input so the same file can be reselected
    e.target.value = "";
});

// Export code for tests
if (typeof module !== "undefined") {
    module.exports = { parseMIDI };
}
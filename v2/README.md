# SEEKER 2

A music studio that runs entirely in the browser. Press **✦ surprise** and hear a whole new song, already mixed. Every note is a harmonic of one low tone, and every song fits in a link.

**Play it at <https://theseekergame.github.io/seeker-audio/v2/>.** The [first SEEKER](https://theseekergame.github.io/seeker-audio/) stays where it was, with every link ever shared from it. A link from the first version opened here goes there by itself.

## Using it

- **✦ surprise** writes a song and plays it from its first beat. The next two are always written, mixed, and waiting, so it answers at once. The style menu narrows it down; *seeker* is the house style: deep, long bars, a drone and slow air under one still chord, a sub, and now and then a few notes.
- **The base** (48, 42, 36, or 32 Hz) is the tone everything is a harmonic of: pitches, tempos, echoes, and slow movements alike. It starts at 48, and surprises keep your choice.
- **Form** lays the song out in sections. The dots on each layer choose where it plays. *Moves to* gives the sections a note each to stand on, such as 32 Hz and then 36, at one tempo, so the sections themselves play a slow melody; the kick and sub can stay on the first note or move along.
- **Layers** loop at their own lengths, against bars of 3 to 9 beats, so patterns meet in a new way each time round.
- **Space & mix** holds the reverb (room, plate, hall, void, mist, fog, depth, with a shimmer), the echo, swing, and loudness. *Distance* sets the notes behind the bed instead of in front of it, and *tide* lets the beds rise and recede over minutes.
- **Locks.** Right-click anything a ✦ can change (long-press on a phone) and lock it: the tempo, a knob, the kit, one drum, one drum's notes, a whole layer. It wears a padlock, and no ✦ changes it until you unlock it. Everything else is still drawn anew, so you can keep a bass you like and roll the rest of the song around it. The same menu rolls just that one thing, with every value it has had a step back; knobs have the ✦ at their corner too. The padlock beside *surprise* counts them and opens the list.
- **Draw and select.** The pattern grid has two modes. In *draw* you click notes in and out and drag them longer; in *select* you drag over some of them and then move them all, roll only those, repeat them, or delete them.
- **Every drum by itself.** The kick, snare, hats, and the rest each have mute, solo, a level, and a ✦ of their own, beside the pattern and in the sound panel. Roll a snare as often as you like: ‹ and › walk through every one it has had. Click its name for the knobs, or to take that drum straight from another kit.
- **A shared link opens to be listened to.** The web of notes fills the page and moves with the music: its threads bend where the sound has energy, notes light up and draw lines to each other, drums leave marks on the circle around it, and the ring in the middle is one cycle of the base. Beside it are the wave, the stereo as a rhombus, the spectrum, and every layer's level. The only things to press are play, *perform*, and *edit this song*, which opens the studio with the music still playing. The arrows in the corner of the studio's web lead back.
- **Perform.** Play along with a shared song: four rows of six keys, an octave each and always in its harmonics, with an instrument of their own under them (eight to choose from, each in several kinds, and the same six knobs for all), and for every track mute, solo, a filter (left takes the highs, right the lows), and sends to the space and the echo that last only while you hold them. Nothing of it changes the song or its link.
- **Undo** brings back the song before a surprise. **rec** records what you hear, *export stems* in the menu renders every layer to its own WAV, and **share** copies the link.

## How it sounds the way it does

Everything you hear is made in one audio worklet (`worklet/processor.js`), by plain JavaScript that also runs in workers and in Node. What is measured, exported, and tested is exactly what is played.

- **One low end** (`worklet/dsp/lowend.js`). Kick and sub are a single oscillator. A kick is that sine swept down through a whole number of turns; when it lands, the same sine carries on as the sub. The sequencer knows when the next kick comes and bends the sub by a few cents so that it finishes a cycle on that very sample. Nothing is cut or reset while it sounds, nothing clicks, and a high-pass under the note removes the thump that ducking leaves behind.
- **Drums one by one** (`js/pieces.js`, `worklet/dsp/engines/shape.js`). A rolled drum is a part of one of the eleven kits and a seed that turns its recipe into a neighbour of itself: other harmonics, lengths, bands, and edges. That makes some five million of them, each a few characters in a link. A worker plays every new one once and brings it to the level of the drum it replaces, so the mix holds.
- **Room for every hit** (`worklet/dsp/console.js`). Layers are multiplied by one minus the kick's own wave, sample by sample, and by the snare's. The sides give way further than the middle. Beds step back in the centre while something in front of them speaks. The sub clears the way for a snare, and everything above it dips slightly at the peaks of the sub's wave.
- **Space** (`worklet/dsp/space.js`). A feedback network of eight drifting lines with diffusion and a pitch-shifted shimmer. The dry mix carves the wet one the same way the kick carves the layers.
- **The rattle** (`worklet/dsp/engines/rattle.js`). Noise in short bursts locked to the sub's phase, once or twice in a cycle or on every nth one: shaking objects, growls, ticks, blades. Three softer ones (`worklet/dsp/paper.js`) are more felt than heard: *paper* trembling on the sub, different in each ear; *flutter*, quick ticks that swell and shut; and *shadow*, a hiss that breathes with the sub's own wave. The *smooth hats* of the drum kits are made the same way: they swell instead of being struck, close instead of fading, and share nothing between the ears.
- **The mix makes itself** (`js/audio/automix.js`). A worker plays each song silently, measures every layer and the space, and sets levels, unmasking cuts, tonal balance, reverb level, and loudness. The master then drives the song into a clipper, which takes the tips off, and a limiter, which glues it: it plays the section with the most going on and finds the drive that brings it to about -8 LUFS with peaks at 0 dB, or a little less where that would break it up (songs without drums stay calmer). Stems leave before all of that. It depends only on the song, so a link sounds the same everywhere.
- **Glitches in tune.** *Motes* are clusters of tiny soft tones that begin on a step and then keep their own time; *bloom* is a harmonic series that opens slowly and now and then comes loose at the top; *slip* lets a moment repeat, sink, or turn back, with every edge a crossfade. All of them sit on the song's own harmonics, and surprises bring them forward where the drums step back.
- **Not always dark.** Before anything else a surprise decides how dark it is. Dark songs are far, breathing, and haunted. The others keep the same drums, sub, and sections under another sky: *open*, a chord left hanging (1, 21/16, 3/2, 7/4) in bright still strands; *amber*, the first harmonics of one low note, close and round; and *clear*, fifths over fifths, high and wide. In the seeker style about two songs in three are one of these.
- **Few notes.** A surprise is a drone and an atmosphere first. Its melody is a phrase of a few notes that swell instead of being struck, seconds apart, and it is silent for at least a third of the song. Nothing plays an arpeggio, and percussion has no pitch. With drums, a song goes through sections of about half a minute, and something arrives or leaves at every line: the rest of the kit, a break without the sub, a drop with only the low end, the phrase again an octave down.
- **Far away.** Six instruments are made for the dark end: *abyss* is a ground that breathes, *drift* a chord that hardly moves, *call* a distant voice, *sheet* bowed metal, *ether* tuned air, and *omen* something large that leans in and leaves. They can send more to the space than is heard of them directly. *Strand* is their opposite: a few bright copies of one tone, each ear its own, that hang still.
- **Twenty-five instruments**, among them long tones made of stone, water, or breath, one voice that slides and breathes, felt hammers on old strings, wide tones made of hundreds of partials, a low-pass-gate pluck, bowed and struck metal, thirteen basses whose harmonics are locked to the sub (*silk* is a bare sine under a thin series of odd ones, with a second set that opens in the sides on the first beat of a bar), eleven drum kits that go from crisp to deep, tuned percussion, and grain clouds.
- **The listening view** (`js/ui/listen.js`, `js/ui/visuals.js`, `js/audio/scope.js`). The worklet sends along the sound it has just played, and the page shows the stretch that is leaving the speakers now, however late those are. Every picture starts on a whole cycle of the base, and since every note is a harmonic of it, held notes stand still. One loop draws it all, stops when nothing sounds, and draws less where a device cannot keep up. The studio is not built until someone asks to edit.
- **The stage** (`worklet/dsp/stage.js`, `js/perform.js`, `js/ui/perform.js`). What a performer does sits between the layers and the mix, and is only made when someone performs, so a song without one sounds the same to the last sample. Muted layers play on unheard, and a kick that is muted or filtered away makes no room for itself.
- **Slow computers.** The worklet watches how much of its time it uses and eases off reverb movement, shimmer, and grains before anything can drop out.

## Links

`?s=g7.<style>[-<base>].<seed>.<check>[.<edits>]` rebuilds a surprise from its seed and applies what was changed since; `?s=z…` holds a whole song. The generator is part of the format: when it changes in a way that changes songs, raise `GENERATOR_VERSION` in `js/generate.js` and keep the old one working: as a copy, the way `js/gen3/` and `js/gen5/` do, or by a question only the new version asks, the way 7 contains 6, so links made with it go on bringing back the same songs. Locks are the listener's and never travel in a link. New styles, instruments, effects, spaces, and parameters go at the end of their lists, because links store positions.

## Working on it

There is no build step and nothing to install. Serve the repository root (`python3 -m http.server`) and open `/v2/`.

```bash
cd v2 && npm test
```

`tools/og.html` draws the link-preview card, `og.png` (CC BY 4.0, like the rest of the artwork), from a real moment of a real song; how to capture it is at its top.

`npm run files` rewrites `files.json`, the name of this exact set of files; run it before publishing any change, so that browsers fetch everything anew instead of mixing versions (a test checks it).

`npm run calibrate` measures every kit, percussion set, and bass model and rewrites `worklet/dsp/engines/trims.js`; run it after changing how one of them sounds.

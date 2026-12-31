// Styles: what a kind of music is made of. Each lists its tempo, moods, space,
// and layers, with how likely each layer is and which instruments play it. The
// numbers lean toward what the owner of this instrument likes: dark, deep, and slow
// under whatever the drums do. A ground that is always there, air around it, one
// harmony held for the whole song, and once in a while a few notes from far away.
// Nothing here is struck. In a share of the songs one line runs through the night (RUNS,
// below); in the rest nothing moves faster than the ground.
//
// The base (48, 42, 36, or 32 Hz) is never part of a style. It is the listener's
// choice and every style works on all of them.

const E = (...pairs) => pairs; // [[value, weight], ...]

// Instruments that suit each role, with every style's own preferences on top. A bed has
// to stand still: tones that beat against each other (the analog pad, clouds of voices,
// a choir) or that open one partial at a time (bloom) come and go like notes, a hundred
// a minute, over a chord that never moves.
const BEDS = E(['drift', 5], ['matter', 2.5], ['spectra', 1.8]);
const LINES = E(['line', 4], ['call', 2.5], ['matter', 2], ['drift', 1.6], ['wind', 0.8]);
const DRONES = E(['abyss', 5], ['matter', 2], ['spectra', 1.6], ['overtones', 1]);
const AIRS = E(['ether', 5], ['matter', 2.5]);
// What is heard once and then not for a while.
const GUESTS = E(['sheet', 4], ['call', 3], ['drift', 2]);
const drums = (p = 1) => ({ role: 'drums', p, engines: E(['drums', 1]) });
const bass = (p = 1) => ({ role: 'bass', p, engines: E(['bass', 1]) });
const drone = (p = 1, engines = DRONES) => ({ role: 'drone', p, engines });
const bed = (p, engines = BEDS) => ({ role: 'chords', p, engines });
const notes = (p, engines = LINES) => ({ role: 'melody', p, engines });
const air = (p, engines = AIRS) => ({ role: 'texture', p, engines });
const guest = (p, engines = GUESTS) => ({ role: 'texture', p, engines, far: true });
const omen = (p) => ({ role: 'texture', p, engines: E(['omen', 1]) });
const rattle = (p) => ({ role: 'rattle', p, engines: E(['rattle', 1]) });
const perc = (p) => ({ role: 'perc', p, engines: E(['perc', 1]) });
// Glitches in tune. They come forward where the drums and sub step back.
const glint = (p) => ({ role: 'texture', p, engines: E(['motes', 1]), calm: true });

// Minor and open, never sweet.
const DARK = E(['seeker', 5], ['dark', 4], ['night', 1.2], ['sevens', 1], ['dusk', 0.7], ['fifths', 0.5]);
const DIM = E(['seeker', 5], ['dark', 3], ['sevens', 1], ['night', 1], ['day', 0.6], ['golden', 0.4]);
// One harmony for the whole song, nearly always.
const HELD = E([1, 9], [2, 1]);

export const STYLES = {
	// After the music of the owner of this instrument. A step is a quarter of the base,
	// so every step holds exactly four of the sub's cycles; a bar is usually nine
	// beats; one chord never moves; and tension comes from taking the sub away.
	seeker: {
		id: 'seeker',
		name: 'seeker',
		weight: 7,
		tempos: E([[1, 4], 7], [[3, 6], 1], [[7, 7], 1], [[1, 5], 0.6]),
		meters: E([9, 5], [7, 2], [4, 2], [5, 1], [6, 0.7]),
		moods: DARK,
		roots: E([1, 3], [2, 1.5]),
		bars: E([1, 1]),
		grooves: E(['seeker', 1]),
		kits: E(['seeker', 6], ['deep', 2], ['808', 1]),
		bass: { kinds: E(['drone', 6], ['hold', 1], ['follow', 0.5]), models: E(['twin', 9], ['deep', 1]) },
		chords: E(['settled', 4], ['slots', 3]),
		fills: 0.15,
		spaces: E(['fog', 4], ['depth', 3], ['hall', 2], ['mist', 1]),
		space: [0.5, 0.8],
		shimmer: [0, 0.2],
		gap: [0, 0.12],
		tide: [0.1, 0.4],
		layers: [
			drums(),
			bass(),
			drone(),
			bed(0.65),
			notes(0.75),
			rattle(0.55),
			air(0.6),
			glint(0.4),
			guest(0.3),
			omen(0.35),
			perc(0.25),
		],
	},
	// After the soundtracks of Low Pass and Sieve.
	ambient: {
		id: 'ambient',
		name: 'ambient',
		weight: 2,
		tempo: [52, 76],
		moods: DARK,
		roots: E([1, 3], [2, 1]),
		bars: E([1, 1]),
		grooves: E(['vast', 1]),
		kits: E(['soft', 2], ['deep', 2]),
		bass: { kinds: E(['drone', 1]), models: E(['twin', 2], ['deep', 2]) },
		chords: E(['slots', 5], ['tide', 1.5]),
		plans: E(['full still full air', 3], ['full air full still', 2], ['full full still full', 2]),
		fills: 0,
		spaces: E(['depth', 7], ['fog', 2], ['void', 0.4]),
		space: [0.68, 0.95],
		shimmer: [0, 0.3],
		gap: [0, 0.2],
		tide: [0.75, 1],
		slow: true,
		layers: [
			drone(1, E(['abyss', 7], ['matter', 1.5], ['spectra', 1])),
			bed(1, E(['drift', 8], ['matter', 1.5], ['spectra', 0.8])),
			bass(0.75),
			air(0.7),
			notes(0.6, E(['call', 3], ['drift', 3.5], ['line', 2], ['matter', 1])),
			guest(0.6),
			omen(0.5),
			glint(0.25),
			drums(0.06),
		],
	},
	deep: {
		id: 'deep',
		name: 'deep',
		weight: 3.6,
		tempo: [108, 124],
		moods: DARK,
		roots: E([1, 3], [2, 1.5]),
		bars: HELD,
		grooves: E(['four', 5], ['deep', 2]),
		kits: E(['deep', 4], ['techno', 2], ['808', 1.5]),
		bass: { kinds: E(['drone', 2], ['offbeat', 2], ['orbit', 1.5], ['answer', 2]), models: E(['deep', 4], ['liquid', 2.5], ['twin', 3]) },
		chords: E(['settled', 3], ['slots', 3], ['dub', 1.2]),
		spaces: E(['fog', 4], ['hall', 2], ['depth', 2.5], ['mist', 1]),
		space: [0.55, 0.85],
		shimmer: [0, 0.15],
		gap: [0.05, 0.25],
		tide: [0.15, 0.45],
		layers: [
			drums(),
			bass(),
			drone(0.85),
			bed(0.8),
			air(0.65),
			notes(0.4),
			rattle(0.4),
			glint(0.3),
			guest(0.35),
			omen(0.35),
			perc(0.35),
		],
	},
	techno: {
		id: 'techno',
		name: 'techno',
		weight: 2.6,
		tempo: [124, 136],
		moods: DARK,
		roots: E([1, 3], [2, 1.5]),
		bars: E([1, 1]),
		grooves: E(['four', 1]),
		kits: E(['techno', 4], ['deep', 2], ['club', 1]),
		bass: { kinds: E(['rolling', 3], ['drone', 2], ['offbeat', 2]), models: E(['deep', 3], ['twin', 2], ['analog', 1], ['reese', 1.2], ['liquid', 1.5], ['fm', 0.6]) },
		chords: E(['settled', 3], ['slots', 3], ['dub', 1]),
		spaces: E(['fog', 3], ['hall', 3], ['depth', 1.5], ['plate', 0.7]),
		space: [0.42, 0.7],
		shimmer: [0, 0.1],
		gap: [0.05, 0.3],
		tide: [0.15, 0.5],
		layers: [
			drums(),
			bass(),
			drone(0.9),
			air(0.65),
			bed(0.6),
			rattle(0.45),
			guest(0.4),
			omen(0.4),
			perc(0.4),
			glint(0.3),
			notes(0.3),
		],
	},
	orbit: {
		id: 'orbit',
		name: 'orbit',
		weight: 2,
		tempo: [92, 124],
		moods: DARK,
		roots: E([1, 2], [2, 1.5]),
		bars: HELD,
		meters: E([4, 3], [5, 2], [7, 2], [9, 1.5], [6, 1]),
		grooves: E(['orbit', 4], ['minimal', 1], ['seeker', 1.5]),
		kits: E(['seeker', 4], ['deep', 3], ['micro', 1]),
		bass: { kinds: E(['orbit', 4], ['drone', 2], ['follow', 1]), models: E(['deep', 3], ['twin', 3], ['liquid', 1.5], ['fold', 0.7]) },
		chords: E(['settled', 2], ['slots', 3]),
		spaces: E(['fog', 3], ['hall', 2.5], ['depth', 2], ['mist', 1]),
		space: [0.45, 0.78],
		shimmer: [0, 0.2],
		gap: [0.05, 0.3],
		tide: [0.15, 0.5],
		layers: [
			drums(0.95),
			bass(0.95),
			perc(0.75),
			drone(0.95),
			air(0.55),
			bed(0.55),
			notes(0.45),
			rattle(0.35),
			guest(0.4),
			glint(0.35),
			omen(0.25),
		],
	},
	minimal: {
		id: 'minimal',
		name: 'minimal',
		weight: 1.5,
		tempo: [84, 116],
		moods: DIM,
		roots: E([1, 1], [2, 2]),
		bars: HELD,
		grooves: E(['minimal', 1]),
		kits: E(['deep', 3], ['soft', 2.5], ['seeker', 2], ['micro', 1]),
		bass: { kinds: E(['drone', 2], ['hold', 2], ['orbit', 1]), models: E(['deep', 3], ['twin', 2]) },
		chords: E(['slots', 3], ['settled', 2]),
		spaces: E(['fog', 3], ['depth', 2.5], ['hall', 2], ['mist', 1]),
		space: [0.5, 0.8],
		shimmer: [0, 0.2],
		gap: [0, 0.2],
		tide: [0.3, 0.7],
		layers: [
			drone(0.95),
			notes(0.8),
			drums(0.6),
			bass(0.7),
			bed(0.55),
			air(0.6),
			guest(0.5),
			glint(0.4),
			perc(0.35),
			omen(0.2),
		],
	},
	cinematic: {
		id: 'cinematic',
		name: 'cinematic',
		weight: 2.4,
		tempo: [56, 88],
		moods: DARK,
		roots: E([1, 3], [2, 1]),
		bars: E([1, 7], [2, 1]),
		grooves: E(['vast', 4], ['half', 0.6]),
		kits: E(['soft', 2], ['deep', 3], ['neuro', 0.6]),
		bass: { kinds: E(['drone', 3], ['hold', 2]), models: E(['deep', 2], ['reese', 1.2], ['liquid', 2], ['twin', 3]) },
		plans: E(['full still break grow air full', 3], ['full air drop grow break', 2], ['full break grow still air', 2]),
		fills: 0.1,
		chords: E(['slots', 4], ['settled', 2], ['tide', 1]),
		spaces: E(['depth', 6], ['fog', 3], ['void', 0.5]),
		space: [0.65, 0.95],
		shimmer: [0, 0.3],
		gap: [0, 0.25],
		tide: [0.55, 0.95],
		slow: true,
		layers: [
			drone(),
			bed(0.9),
			omen(0.85),
			bass(0.8),
			notes(0.55, E(['call', 4], ['line', 3], ['drift', 2], ['wind', 1], ['matter', 1])),
			air(0.7),
			guest(0.6),
			drums(0.45),
			rattle(0.4),
			glint(0.3),
		],
	},
	// Glass, bowls, and metal, but a long way off and never hit.
	chime: {
		id: 'chime',
		name: 'chime',
		weight: 0.8,
		tempo: [72, 104],
		moods: DIM,
		roots: E([1, 1], [2, 2]),
		bars: HELD,
		grooves: E(['minimal', 1], ['deep', 1]),
		kits: E(['soft', 3], ['deep', 2], ['seeker', 1]),
		bass: { kinds: E(['drone', 2], ['hold', 2]), models: E(['deep', 3], ['twin', 2]) },
		chords: E(['slots', 3], ['settled', 1]),
		spaces: E(['depth', 4], ['fog', 3], ['hall', 1.5]),
		space: [0.6, 0.9],
		shimmer: [0.05, 0.4],
		gap: [0, 0.2],
		tide: [0.4, 0.8],
		slow: true,
		layers: [
			guest(1, E(['sheet', 1])),
			drone(0.95),
			bed(0.8),
			notes(0.8, E(['matter', 4], ['bells', 2.5], ['drift', 1.5])),
			bass(0.65),
			drums(0.4),
			air(0.4),
			glint(0.4),
			omen(0.2),
		],
	},
	lofi: {
		id: 'lofi',
		name: 'lo-fi',
		weight: 1,
		tempo: [64, 88],
		moods: DIM,
		roots: E([1, 1.5], [2, 2]),
		bars: E([1, 3], [2, 2], [4, 0.7]),
		swing: [0, 0.22],
		grooves: E(['lofi', 1]),
		kits: E(['lofi', 2], ['soft', 2], ['deep', 2]),
		bass: { kinds: E(['hold', 3], ['follow', 2], ['drone', 1]), models: E(['deep', 4], ['twin', 2], ['liquid', 1.5]) },
		chords: E(['swell', 2], ['slots', 2], ['settled', 1]),
		spaces: E(['fog', 2.5], ['hall', 2], ['plate', 1.5], ['depth', 1]),
		space: [0.45, 0.7],
		shimmer: [0, 0.1],
		gap: [0, 0.15],
		tide: [0.1, 0.4],
		layers: [
			drums(),
			bass(),
			bed(1),
			drone(0.6),
			notes(0.55, E(['line', 4], ['felt', 1.2], ['wind', 1.2], ['drift', 1.5], ['call', 1])),
			air(0.65),
			guest(0.3),
			glint(0.3),
			perc(0.2),
		],
	},
	pulse: {
		id: 'pulse',
		name: 'pulse',
		weight: 0.9,
		tempo: [100, 128],
		moods: DIM,
		roots: E([1, 1.5], [2, 2]),
		bars: HELD,
		grooves: E(['four', 4], ['orbit', 1]),
		kits: E(['club', 2], ['808', 2], ['deep', 3]),
		bass: { kinds: E(['rolling', 2], ['offbeat', 2], ['drone', 1.5]), models: E(['deep', 3], ['analog', 1.5], ['twin', 2], ['liquid', 1.5]) },
		chords: E(['settled', 2], ['slots', 3], ['dub', 0.6]),
		spaces: E(['fog', 3], ['hall', 3], ['depth', 1]),
		space: [0.42, 0.68],
		shimmer: [0, 0.15],
		gap: [0, 0.25],
		tide: [0.15, 0.5],
		layers: [
			drums(),
			bass(),
			bed(0.85),
			drone(0.8),
			notes(0.5),
			air(0.6),
			perc(0.3),
			guest(0.4),
			glint(0.3),
			omen(0.3),
		],
	},
	house: {
		id: 'house',
		name: 'house',
		weight: 0.7,
		tempo: [114, 122],
		moods: DIM,
		roots: E([1, 1], [2, 2]),
		bars: E([1, 4], [2, 1]),
		swing: [0, 0.12],
		grooves: E(['house', 1]),
		kits: E(['club', 4], ['808', 2], ['deep', 3]),
		bass: { kinds: E(['offbeat', 2], ['answer', 2.5], ['drone', 1]), models: E(['deep', 4], ['liquid', 2], ['twin', 2]) },
		chords: E(['dub', 2.5], ['settled', 2], ['slots', 2]),
		spaces: E(['fog', 2.5], ['hall', 2.5], ['plate', 1]),
		space: [0.4, 0.65],
		shimmer: [0, 0.1],
		gap: [0, 0.2],
		tide: [0.1, 0.4],
		layers: [
			drums(),
			bass(),
			bed(1),
			drone(0.7),
			air(0.6),
			notes(0.4),
			perc(0.35),
			guest(0.3),
			glint(0.3),
		],
	},
	dnb: {
		id: 'dnb',
		name: 'drum & bass',
		weight: 1.2,
		tempo: [168, 176],
		moods: DARK,
		roots: E([1, 2], [2, 2]),
		bars: HELD,
		grooves: E(['step', 4], ['half', 2]),
		kits: E(['dnb', 5], ['neuro', 2]),
		bass: { kinds: E(['long', 4], ['broken', 1.5], ['hold', 1.5]), models: E(['liquid', 3], ['reese', 2.5], ['deep', 3], ['twin', 1.5], ['neuro', 0.5]) },
		chords: E(['slots', 3], ['settled', 2]),
		spaces: E(['fog', 3], ['depth', 2.5], ['hall', 2.5]),
		space: [0.5, 0.8],
		shimmer: [0, 0.2],
		gap: [0.3, 0.6],
		tide: [0.2, 0.6],
		layers: [
			drums(),
			bass(),
			bed(0.85),
			drone(0.8),
			notes(0.45),
			air(0.6),
			guest(0.4),
			omen(0.45),
			glint(0.35),
			rattle(0.4),
			perc(0.15),
		],
	},
	// Hard, exact, and clean: the space between the hits is as sharp as the hits.
	neuro: {
		id: 'neuro',
		name: 'neuro',
		weight: 1.4,
		tempo: [168, 176],
		moods: DARK,
		roots: E([1, 3], [2, 1]),
		bars: E([1, 1]),
		grooves: E(['half', 4], ['step', 2]),
		kits: E(['neuro', 6], ['dnb', 1.5]),
		bass: { kinds: E(['broken', 5], ['orbit', 1.5], ['follow', 1]), models: E(['neuro', 3], ['reese', 2], ['grit', 1.5], ['fold', 1], ['deep', 1]) },
		chords: E(['slots', 2], ['settled', 2]),
		spaces: E(['fog', 3], ['hall', 2.5], ['depth', 2]),
		space: [0.42, 0.75],
		shimmer: [0, 0.1],
		gap: [0.55, 1],
		tide: [0.2, 0.6],
		layers: [
			drums(),
			bass(),
			drone(0.95),
			air(0.7),
			omen(0.6),
			rattle(0.6),
			guest(0.5),
			glint(0.45),
			bed(0.4),
			perc(0.25),
		],
	},
	// Chopped, rolling drums against slow, dark harmony.
	breakcore: {
		id: 'breakcore',
		name: 'breakcore',
		weight: 0.4,
		tempo: [172, 200],
		moods: DARK,
		roots: E([1, 2], [2, 2]),
		bars: HELD,
		grooves: E(['chop', 1]),
		kits: E(['dnb', 3], ['neuro', 2]),
		bass: { kinds: E(['long', 3], ['broken', 1.5]), models: E(['deep', 3], ['twin', 2], ['reese', 2]) },
		chords: E(['slots', 3], ['settled', 2]),
		spaces: E(['depth', 3], ['fog', 3], ['hall', 2]),
		space: [0.5, 0.8],
		shimmer: [0, 0.3],
		gap: [0.5, 0.9],
		tide: [0.2, 0.6],
		layers: [
			drums(),
			bass(),
			bed(0.95),
			drone(0.8),
			notes(0.5),
			air(0.6),
			guest(0.4),
			omen(0.4),
			glint(0.35),
		],
	},
};

// --- Light -------------------------------------------------------------------------

// How dark a song is. Every style was written for the dark: far, breathing, haunted. A
// temper keeps the style's drums, bass, pace, and sections, and changes what hangs over
// them: which chord, what it is made of, how near it is, and in what room. Nothing here
// has a throat or comes backwards.
//
//   chords    the bed, as harmonics; ground: the drone, in the order its tones arrive
//   register  where a role is heard, in Hz
//   engines   what plays each role; sound: ranges over the usual ones
export const TEMPERS = {
	// After the music this instrument follows: a chord left hanging, 8 : 10.5 : 12, with
	// 7 and 6 under it. No third, so it is neither sad nor sweet. Its few notes may touch
	// the minor third in passing.
	open: {
		moods: E(['open', 3], ['seeker', 1.3]),
		chords: E([[1, 21, 3], 5], [[1, 21, 3, 7], 2.5], [[1, 3, 7], 1.5], [[1, 9, 3, 7], 1]),
		ground: E([[3, 7], 3], [[1, 3], 2.5], [[1, 7, 3], 2.5], [[7, 1], 1.5]),
		register: { chords: [235, 1700], drone: [125, 900], texture: [240, 2200], melody: [240, 2400] },
		engines: {
			drone: E(['strand', 6], ['spectra', 2], ['matter', 1]),
			chords: E(['strand', 7], ['spectra', 2], ['matter', 0.8]),
			texture: E(['strand', 4], ['ether', 1.5], ['spectra', 1.5], ['matter', 0.8]),
			melody: E(['strand', 6], ['line', 2], ['drift', 1.2], ['wind', 0.6]),
			guest: E(['strand', 3], ['sheet', 1]),
		},
		tones: { drone: E(['strands', 5], ['hollow', 2]), chords: E(['strands', 6], ['hollow', 1.5], ['glass', 1]), texture: E(['glass', 3], ['strands', 2], ['hollow', 1]), melody: E(['lamp', 6], ['glass', 1]) },
		light: [0.5, 0.78],
		spaces: E(['hall', 4], ['plate', 1.5], ['mist', 2], ['fog', 2]),
		space: [0.42, 0.68],
		tone: [0.48, 0.72],
		shimmer: [0, 0.18],
		far: [0.3, 0.6],
		tide: [0.05, 0.25],
	},
	// The first harmonics of one low note, close and round.
	amber: {
		// The major third is for a few songs, and mostly for their notes: it is easily sweet.
		moods: E(['open', 3], ['amber', 2]),
		chords: E([[1, 3, 7], 3], [[1, 3, 7, 9], 3], [[1, 7, 9], 1.5], [[1, 5, 3, 7], 1]),
		ground: E([[1, 3], 5], [[1, 7], 1], [[1], 1.5]),
		register: { chords: [145, 1250], drone: [75, 640], texture: [200, 1700], melody: [200, 1900] },
		engines: {
			drone: E(['spectra', 3], ['strand', 3.5], ['matter', 2], ['abyss', 1.2]),
			chords: E(['strand', 5], ['spectra', 3], ['matter', 1.5], ['drift', 1.5]),
			texture: E(['strand', 2.5], ['ether', 2], ['matter', 1.5], ['spectra', 1]),
			melody: E(['line', 4], ['strand', 3], ['wind', 1.5], ['drift', 1.5]),
			guest: E(['strand', 3], ['drift', 1.5]),
		},
		tones: { drone: E(['hollow', 4], ['strands', 2]), chords: E(['hollow', 5], ['strands', 2.5]), texture: E(['hollow', 2], ['glass', 2]), melody: E(['lamp', 4], ['hollow', 2]) },
		light: [0.38, 0.62],
		spaces: E(['hall', 4], ['plate', 2], ['room', 1], ['fog', 1.5]),
		space: [0.36, 0.6],
		tone: [0.42, 0.64],
		shimmer: [0, 0.12],
		far: [0.25, 0.5],
		tide: [0.05, 0.25],
	},
	// Fifths over fifths, high and wide: early morning.
	clear: {
		moods: E(['clear', 3], ['fifths', 1]),
		chords: E([[1, 9, 3], 3], [[1, 3, 27], 2], [[1, 21, 3], 1.5], [[1, 9, 3, 27], 2]),
		ground: E([[1, 3], 4], [[3, 1], 1.5], [[1, 9], 1]),
		register: { chords: [270, 1900], drone: [125, 900], texture: [330, 2600], melody: [300, 2700] },
		engines: {
			drone: E(['strand', 4], ['spectra', 2], ['overtones', 1.5], ['matter', 1]),
			chords: E(['strand', 6], ['spectra', 2.5], ['matter', 1.5]),
			texture: E(['strand', 3], ['spectra', 2.5], ['ether', 2]),
			melody: E(['strand', 5], ['line', 2.5], ['bells', 1.5], ['drift', 1]),
			guest: E(['strand', 2.5], ['bells', 1.5], ['sheet', 1]),
		},
		tones: { drone: E(['strands', 3], ['hollow', 2], ['glass', 1]), chords: E(['glass', 4], ['strands', 3]), texture: E(['glass', 4], ['strands', 1]), melody: E(['lamp', 4], ['glass', 2.5]) },
		light: [0.52, 0.8],
		spaces: E(['mist', 3], ['hall', 3], ['plate', 2]),
		space: [0.45, 0.72],
		tone: [0.52, 0.76],
		shimmer: [0.08, 0.4],
		far: [0.3, 0.6],
		tide: [0.08, 0.32],
	},
	// Four tones that belong to two basses at once. Over 1 they are its fifth, seventh,
	// ninth, and eleventh; the bass climbs to 19/16 and they are the third, the fifth, the
	// seventh, and the ninth of that. So the chord never changes and yet everything does.
	nocturne: {
		moods: E(['nocturne', 1]),
		chords: E([[9, 171, 3, 57], 3], [[9, 3, 57], 3], [[3, 57], 2], [[171, 3, 57], 1.5]),
		ground: E([[3], 3], [[3, 9], 2], [[3, 57], 2]),
		moves: E([[1, 1, 19, 19], 5], [[1, 19], 1.5], [[1, 1, 19, 57], 2], [[1, 19, 57, 171], 1.5], [[1, 1, 57, 57], 1.2], [[1], 1]),
		register: { chords: [200, 1500], drone: [125, 900], texture: [240, 2200], melody: [240, 2400] },
		engines: {
			drone: E(['strand', 4], ['saws', 2], ['spectra', 2], ['matter', 1]),
			chords: E(['saws', 5], ['strand', 4], ['pad', 1], ['matter', 0.8]),
			texture: E(['strand', 3], ['ether', 2.5], ['spectra', 1.5]),
			melody: E(['strand', 5], ['line', 2.5], ['drift', 1.2], ['wind', 0.8]),
			guest: E(['strand', 3], ['sheet', 1], ['drift', 1]),
		},
		tones: { drone: E(['strands', 4], ['hollow', 3]), chords: E(['strands', 4], ['hollow', 3], ['glass', 1]), texture: E(['glass', 3], ['strands', 2]), melody: E(['lamp', 6], ['glass', 1]) },
		light: [0.44, 0.72],
		spaces: E(['hall', 4], ['plate', 1.5], ['mist', 1.5], ['depth', 1.5], ['fog', 1.5]),
		space: [0.45, 0.72],
		tone: [0.45, 0.7],
		shimmer: [0, 0.2],
		far: [0.25, 0.55],
		tide: [0.05, 0.25],
	},
};

// --- Lines that run ----------------------------------------------------------------

// A share of the songs has one: how often by style, what it is (a pedal with a slow tune
// over it, a cell that turns against the bar, or sparks on every step), how often sparks
// join it later, and how light the rest is. Around it the other small things step back.
export const RUNS = {
	often: { house: 0.62, techno: 0.56, pulse: 0.6, deep: 0.42, orbit: 0.4, minimal: 0.34, dnb: 0.34, breakcore: 0.34, chime: 0.3, lofi: 0.25, cinematic: 0.25, ambient: 0.22, neuro: 0.2, seeker: 0.16 },
	kinds: E(['pedal', 6], ['weave', 2], ['spark', 0.8]),
	joined: 0.42,
	tempers: E(['nocturne', 5], ['open', 2], ['clear', 1.6], ['amber', 1], ['dark', 1.2]),
	// Where a temper says nothing of its own, how the bass moves under it.
	moves: { open: E([[1], 3], [[1, 1, 3, 3], 1.5], [[1, 1, 7, 7], 1.5]), clear: E([[1], 2], [[1, 1, 3, 3], 1.5], [[1, 1, 9, 9], 1.5]), amber: E([[1], 2], [[1, 1, 3, 3], 1.5]) },
	// The styles that dance may go a little faster with it.
	tempo: { house: [118, 132], techno: [128, 146], pulse: [118, 142], deep: [112, 130] },
	plans: E(['full more break drop still break drop grow', 3], ['full break drop more air drop grow', 2.5], ['full still break drop grow air drop', 2], ['full more air drop still break drop', 2]),
	quieter: { melody: 0.25, perc: 0.7, rattle: 0.6, omen: 0.5, far: 0.5, calm: 0.4 },
};
// Songs without one that still stand on two basses.
export const NOCTURNES = 0.14;

// From version 9 on nothing of this comes as a set. A line, the nocturne harmony, a bass
// that moves under a chord, and the newer kits and basses are each drawn alone, so a line
// is heard over every harmony and every harmony in many sounds.
export const LINE_KINDS = E(['line', 7], ['weave', 1.6], ['spark', 0.8]);
export const APART = { nocturne: 0.15, moving: 0.34, beaten: 0.5 };
// How a bass moves under a chord that stays, by the light of the song.
export const MOVES = {
	dark: E([[1, 1, 3, 3], 2], [[1, 1, 7, 7], 1.5], [[1, 1, 1, 7], 1], [[1, 3], 0.7]),
	open: E([[1, 1, 3, 3], 2], [[1, 1, 7, 7], 2], [[1, 7, 3, 3], 1], [[1, 1, 1, 7], 1]),
	amber: E([[1, 1, 3, 3], 3], [[1, 1, 1, 3], 1], [[1, 1, 9, 9], 0.7]),
	clear: E([[1, 1, 3, 3], 2], [[1, 1, 9, 9], 2], [[1, 9, 3, 3], 1], [[1, 3], 0.7]),
};
export const LINE_WAVES = { wave: E(['saw', 4], ['hollow', 2], ['glass', 1.6], ['soft', 1.6]) };
// The tempers since then: the saws may play a bed in any of them, and rarely do in one.
export const TEMPERS_NOW = Object.fromEntries(
	Object.entries(TEMPERS).map(([id, t]) => {
		const chords = id === 'nocturne' ? E(['strand', 5], ['drift', 2.5], ['pad', 1.5], ['matter', 1.5], ['spectra', 1.5], ['saws', 1.3]) : [...t.engines.chords, ['saws', 0.9]];
		const drone = id === 'nocturne' ? E(['strand', 4], ['spectra', 2.5], ['matter', 1.5], ['saws', 0.7]) : t.engines.drone;
		return [id, { ...t, engines: { ...t.engines, chords, drone } }];
	}),
);

// What came after the styles were written: kits, grooves, and basses. A song from before
// them must not know, so they are kept apart. `beaten` is how often a song may use them.
const NEWER = {
	house: { kits: E(['tunnel', 5]), grooves: E(['tunnel', 1.3]), models: E(['haze', 3]) },
	techno: { kits: E(['tunnel', 5]), grooves: E(['tunnel', 1.4]), models: E(['haze', 2.5]) },
	pulse: { kits: E(['tunnel', 4]), grooves: E(['tunnel', 5]), models: E(['haze', 2.5]) },
	deep: { kits: E(['tunnel', 4]), grooves: E(['tunnel', 5]), models: E(['haze', 2.5]) },
	minimal: { kits: E(['tunnel', 2]), grooves: E(['tunnel', 0.6]), models: E(['haze', 1.2]) },
	orbit: { kits: E(['tunnel', 2.5]), grooves: E(['tunnel', 1.6]), models: E(['haze', 1.5]) },
	seeker: { kits: E(['tunnel', 0.8]), models: E(['haze', 2]) },
	cinematic: { models: E(['haze', 1.5]) },
	ambient: { models: E(['haze', 1]) },
	dnb: { models: E(['haze', 1.5]) },
	breakcore: { models: E(['haze', 1.2]) },
	lofi: { models: E(['haze', 1]) },
};
export const BEATEN = { run: 0.8, still: 0.45 };
const widened = new Map();
export function widen(style) {
	const more = style && NEWER[style.id];
	if (!more) return style;
	if (!widened.has(style.id)) {
		const both = (key) => [...style[key], ...(more[key] || [])];
		widened.set(style.id, { ...style, kits: both('kits'), grooves: both('grooves'), bass: { ...style.bass, models: [...style.bass.models, ...more.models] }, beats: !!more.grooves });
	}
	return widened.get(style.id);
}

// Ranges a temper lays over an instrument's own, by role. `light` in a temper is the
// brightness of its strands.
export const LIT = {
	saws: {
		chords: { color: [0.3, 0.54], width: [0.7, 1] },
	},
	strand: {
		drone: { spread: [0.25, 0.65], motion: [0.2, 0.6], settle: [0, 0.2], attack: [1.5, 4], release: [4, 9], width: [0.6, 0.95] },
		chords: { spread: [0.25, 0.7], motion: [0.15, 0.55], settle: [0, 0.2], attack: [1.2, 4], release: [4, 9], width: [0.7, 1] },
		texture: { spread: [0.3, 0.75], motion: [0.3, 0.8], settle: [0, 0.35], attack: [2, 5], release: [5, 10], width: [0.8, 1] },
		// Four tenths of a second to arrive, and then its highest partial leaves first.
		melody: { spread: [0.1, 0.4], motion: [0.05, 0.3], settle: [0.4, 0.85], attack: [0.22, 0.75], release: [2.4, 5.5], width: [0.6, 0.95] },
	},
	spectra: {
		drone: { source: E(['organum', 4], ['deep', 2.5], ['voices', 1]), color: [0.15, 0.5], cutoff: [0.35, 0.58] },
		chords: { source: E(['organum', 4], ['air', 2], ['deep', 2], ['aurora', 1]), color: [0.2, 0.6], cutoff: [0.38, 0.62], attack: [1.5, 4] },
		texture: { source: E(['air', 3], ['aurora', 3], ['organum', 1]), color: [0.25, 0.65], cutoff: [0.4, 0.65] },
	},
	matter: {
		drone: { material: E(['stone', 3], ['gut', 3], ['glass', 1]), color: [0.25, 0.55], air: [0.05, 0.3] },
		chords: { material: E(['glass', 3], ['gut', 3], ['stone', 2]), color: [0.3, 0.62], air: [0.05, 0.3], attack: [2, 5] },
		texture: { material: E(['glass', 3], ['wind', 1.5]), color: [0.25, 0.6], air: [0.1, 0.45] },
	},
	drift: {
		chords: { color: [0.4, 0.72], breath: [0, 0.12], ghost: [0, 0.12], sink: [0.1, 0.4], attack: [2, 5] },
		melody: { color: [0.4, 0.7], breath: [0, 0.1], ghost: [0, 0.15], attack: [0.5, 1.6], release: [4, 9] },
		texture: { color: [0.4, 0.7], breath: [0, 0.15], ghost: [0.1, 0.35] },
	},
	line: { melody: { voice: E(['whistle', 3], ['hum', 3], ['gut', 1.5], ['reed', 1]), color: [0.25, 0.6], air: [0.08, 0.35], slide: [0.15, 0.5] } },
	overtones: { drone: { tone: [0.25, 0.55] } },
	bells: { melody: { material: E(['glass', 3], ['bowl', 3], ['prism', 1]), exciter: E(['bow', 1]), tone: [0.3, 0.6] }, texture: { material: E(['glass', 3], ['bowl', 3]), exciter: E(['bow', 1]) } },
};

// How often each style is dark, and how often it is not. The dark stays the most
// common single one everywhere.
const HALF = E(['dark', 50], ['open', 25], ['amber', 14], ['clear', 11]);
export const LIGHT = {
	seeker: E(['dark', 36], ['open', 34], ['amber', 16], ['clear', 14]),
	ambient: E(['dark', 62], ['open', 16], ['amber', 8], ['clear', 14]),
	cinematic: E(['dark', 66], ['open', 16], ['amber', 6], ['clear', 12]),
	neuro: E(['dark', 62], ['open', 24], ['amber', 6], ['clear', 8]),
	lofi: E(['dark', 34], ['open', 20], ['amber', 34], ['clear', 12]),
	house: E(['dark', 36], ['open', 24], ['amber', 26], ['clear', 14]),
	usual: HALF,
};

// Share links store a style by its name, so this order is only the menu's.
export const STYLE_ORDER = ['seeker', 'ambient', 'deep', 'techno', 'orbit', 'minimal', 'cinematic', 'chime', 'lofi', 'pulse', 'house', 'dnb', 'neuro', 'breakcore'];

// Instruments for a role when no style is in force.
export const ROLE_ENGINES = {
	melody: LINES,
	chords: BEDS,
	arp: E(['saws', 8], ['felt', 1], ['bells', 0.7], ['motes', 0.7]),
	bass: E(['bass', 1]),
	drone: DRONES,
	texture: AIRS,
	drums: E(['drums', 1]),
	perc: E(['perc', 1]),
	rattle: E(['rattle', 1]),
};

// --- Sounds ------------------------------------------------------------------------

// Ranges per role that narrow an instrument's general ones.
export const ROLE_SOUND = {
	saws: {
		arp: { wave: E(['saw', 7], ['hollow', 1.4], ['glass', 1], ['soft', 0.6]), color: [0.48, 0.74], bite: [0.32, 0.62], spread: [0.36, 0.7], decay: [0.085, 0.19], body: [0.3, 0.56], stray: [0, 0.14], journey: [0.45, 0.95], attack: [0.044, 0.061], release: [0.47, 0.54], width: [0.45, 0.8] },
		chords: { wave: E(['saw', 4], ['soft', 2], ['hollow', 2], ['glass', 0.8]), color: [0.24, 0.46], bite: [0, 0.12], spread: [0.1, 0.3], decay: [0.8, 2.5], body: [0.75, 1], stray: [0, 0.1], journey: [0, 0.4], attack: [0.8, 3.5], release: [2.5, 7], width: [0.6, 1] },
		drone: { wave: E(['soft', 3], ['saw', 2], ['hollow', 2]), color: [0.12, 0.34], bite: [0, 0.1], spread: [0.08, 0.24], decay: [1, 3], body: [0.8, 1], stray: [0, 0.1], journey: [0, 0.3], attack: [1.5, 4], release: [3, 8], width: [0.5, 0.9] },
		texture: { wave: E(['glass', 3], ['soft', 2], ['saw', 1]), color: [0.3, 0.55], bite: [0, 0.15], spread: [0.2, 0.5], decay: [1, 3], body: [0.6, 1], stray: [0, 0.3], journey: [0, 0.5], attack: [2, 5], release: [4, 9], width: [0.8, 1] },
		melody: { wave: E(['soft', 3], ['glass', 2], ['hollow', 2]), color: [0.25, 0.5], bite: [0.05, 0.3], spread: [0.1, 0.35], decay: [0.4, 1.5], body: [0.4, 0.8], stray: [0, 0.2], journey: [0, 0.4], attack: [0.06, 0.4], release: [1, 4], width: [0.6, 0.95] },
	},
	bells: {
		arp: { decay: [0.5, 2.8], hardness: [0.1, 0.5], exciter: E(['mallet', 9], ['brush', 1]), material: E(['metal', 5], ['wood', 4], ['handpan', 1.5], ['kalimba', 0.7], ['bowl', 1]) },
		// A surprise only ever bows them.
		melody: { decay: [4, 10], hardness: [0.1, 0.4], tone: [0.2, 0.5], exciter: E(['bow', 1]), material: E(['bowl', 4], ['gong', 2], ['glass', 1.5], ['prism', 1]) },
		texture: { decay: [5, 11], exciter: E(['bow', 1]), material: E(['bowl', 3], ['gong', 3], ['prism', 1.5], ['glass', 1.5]) },
		drone: { decay: [5, 11], exciter: E(['bow', 1]), material: E(['bowl', 3], ['gong', 2], ['prism', 1.5]), hardness: [0.2, 0.6] },
	},
	pluck: {
		arp: { decay: [0.16, 1.1] },
		melody: { decay: [0.5, 2] },
		chords: { decay: [0.25, 1.4], bright: [0.25, 0.6], snap: [0, 0.35] },
	},
	spectra: {
		drone: { source: E(['deep', 4], ['organum', 3], ['voices', 1.5]), motion: [0.08, 0.3], color: [0.05, 0.35], cutoff: [0.22, 0.45], attack: [2, 5], release: [4, 8] },
		chords: { source: E(['organum', 3], ['deep', 3], ['voices', 2], ['air', 1.5]), motion: [0.08, 0.3], color: [0.05, 0.45], cutoff: [0.25, 0.5], attack: [2, 5.5], release: [4, 8] },
		texture: { source: E(['air', 3], ['aurora', 2], ['voices', 2], ['hollow', 1.5]), attack: [2.5, 6], release: [4, 8], color: [0.15, 0.6], cutoff: [0.25, 0.55] },
	},
	pad: { drone: { attack: [1.5, 4], release: [3, 7], cutoff: [0.14, 0.34], resonance: [0, 0.2] }, chords: { attack: [1.5, 4], release: [3.5, 8], cutoff: [0.16, 0.38], resonance: [0, 0.2] } },
	overtones: { drone: { sweep: [0, 0.18], tone: [0.1, 0.35], motion: [0.05, 0.25], attack: [2, 5], release: [4, 8] } },
	wind: { drone: { attack: [1, 3], release: [2, 5], reed: [0, 0.4] }, melody: { attack: [0.25, 0.7], release: [1.5, 5], purity: [0.45, 0.85], tone: [0.15, 0.45], harmonics: [0.05, 0.4], noise: [0.2, 0.55] }, texture: { attack: [1.5, 4], release: [3, 7], noise: [0.3, 0.8], purity: [0.2, 0.6], reed: [0, 0.2], tone: [0.15, 0.45] } },
	strings: { arp: { decay: [0.6, 2.8] }, chords: { touch: E(['hammer', 3], ['pluck', 1]), decay: [2.5, 7], sustain: [0.6, 1] } },
	keys: { chords: { decay: [2, 5] } },
	matter: {
		drone: { material: E(['stone', 4], ['gut', 2.5], ['water', 1.2], ['wind', 1], ['breath', 0.8]), color: [0.05, 0.38], motion: [0.15, 0.5], attack: [3, 7], release: [6, 13] },
		chords: { material: E(['gut', 3], ['stone', 3], ['glass', 2], ['water', 1.5], ['wind', 1], ['breath', 1]), color: [0.1, 0.45], motion: [0.15, 0.5], attack: [3, 8], release: [7, 14] },
		melody: { material: E(['voice', 3], ['glass', 3], ['wind', 2], ['breath', 1.5], ['gut', 1]), color: [0.1, 0.45], air: [0.25, 0.7], attack: [0.25, 1.2], release: [3, 8] },
		texture: { material: E(['breath', 3], ['wind', 3], ['static', 1.5]), color: [0.1, 0.45], air: [0.3, 0.8], motion: [0.4, 0.95], attack: [2.5, 7], release: [4, 10] },
	},
	line: { melody: { voice: E(['hum', 4], ['mouth', 3], ['whistle', 1.5], ['gut', 1.5], ['reed', 0.8]), color: [0.08, 0.42], air: [0.25, 0.8], slide: [0.3, 0.85], attack: [0.22, 0.6], release: [1.8, 5] } },
	felt: {
		arp: { decay: [0.9, 3.4], hammer: [0.05, 0.4], prepared: E(['open', 1], ['node 2', 2.5], ['node 3', 2], ['bolt', 2], ['paper', 0.4]) },
		chords: { decay: [2, 6.5], hammer: [0.02, 0.35], prepared: E(['open', 4], ['node 2', 1], ['bolt', 0.6]) },
		melody: { decay: [4, 9], hammer: [0.02, 0.2], color: [0.05, 0.3], felt: [0.5, 0.9], prepared: E(['open', 1]) },
	},
	motes: {
		texture: { rate: [0.25, 0.7], gesture: E(['mixed', 3], ['flicker', 4], ['flock', 1.5]), size: [0.02, 0.07], density: [0.25, 0.8], color: [0.02, 0.3], air: [0.15, 0.6], edge: [0.05, 0.4], width: [0.9, 1] },
		melody: { rate: [0.8, 2.6], gesture: E(['mixed', 3], ['flicker', 2], ['stutter', 2], ['spill', 1]), size: [0.03, 0.11] },
		arp: { rate: [1.4, 4.5], size: [0.02, 0.07], density: [0.15, 0.5] },
	},
	bloom: {
		drone: { open: [7, 15], reach: [8, 22], fray: [0, 0.06], grain: [0, 0.15], motion: [0.15, 0.4], release: [6, 12] },
		chords: { open: [6, 12], reach: [8, 20], fray: [0, 0.08], grain: [0, 0.15], motion: [0.15, 0.4], release: [6, 12] },
		texture: { reach: [32, 64], fray: [0.5, 0.95], open: [0.8, 5], tone: [0.3, 0.65] },
	},
	abyss: { drone: {} },
	drift: {
		// Alone and high it is a far tone; it does not take as long to come.
		melody: { tone: E(['soft', 5], ['hum', 2]), color: [0.25, 0.6], ghost: [0.15, 0.5], breath: [0.05, 0.3], attack: [0.7, 2.6], release: [6, 13] },
		texture: { tone: E(['soft', 5], ['hum', 2]), color: [0.25, 0.6], ghost: [0.3, 0.8], breath: [0.1, 0.4], attack: [2, 4.5], release: [8, 15] },
	},
	cloud: { texture: { source: E(['voices', 2], ['air', 3], ['strings', 1.5], ['organum', 2]), size: [0.18, 0.5], density: [16, 60], harmonics: [0, 0.3], pulse: [0, 0], attack: [2, 4], release: [3, 8] } },
	// Noise only: a loop of tuned objects is a marimba.
	perc: { perc: { kit: E(['breath', 4], ['ash', 3], ['thud', 3]), snap: [0.2, 0.6] } },
};

// The same instrument as sparks, and as a line in slow music.
export const SPARKS = { wave: E(['saw', 4], ['glass', 2], ['hollow', 1.5]), color: [0.42, 0.66], bite: [0.35, 0.7], decay: [0.018, 0.045], body: [0, 0.1], stray: [0.4, 0.9], release: [0.01, 0.03], width: [0.7, 1] };
export const SLOW_LINE = { decay: [0.09, 0.32], release: [0.06, 0.4], color: [0.4, 0.62], bite: [0.2, 0.5], attack: [0.002, 0.012] };

// Since version 10 a line leans in, over about 52 ms, instead of being struck, and takes
// half a second to leave. Before that it was HARD.
export const HARD = { attack: [0.001, 0.004], decay: [0.035, 0.1], release: [0.012, 0.05] };
const LEAVE = [0.47, 0.54];
export const SOFT_SPARKS = { ...SPARKS, attack: [0.044, 0.061], decay: [0.07, 0.13], body: [0.15, 0.35], release: LEAVE };
export const SOFT_SLOW_LINE = { ...SLOW_LINE, attack: [0.046, 0.075], decay: [0.14, 0.36], release: LEAVE };

export const STYLE_SOUND = {
	drums: {
		seeker: { decay: [0.25, 0.6], punch: [0.38, 0.58], tone: [0.38, 0.52], orbit: [5, 5] },
		ambient: { decay: [0.4, 0.8], punch: [0.2, 0.45], tone: [0.25, 0.5] },
		deep: { decay: [0.35, 0.6], punch: [0.3, 0.55], tone: [0.3, 0.55] },
		techno: { decay: [0.35, 0.65], punch: [0.45, 0.75] },
		cinematic: { decay: [0.55, 0.95], punch: [0.3, 0.7] },
		dnb: { decay: [0.25, 0.5], punch: [0.45, 0.75], tone: [0.45, 0.7] },
		neuro: { decay: [0.2, 0.5], punch: [0.5, 0.85], tone: [0.45, 0.7] },
		breakcore: { decay: [0.15, 0.4], punch: [0.5, 0.85] },
	},
};

// Rattles, softest first in mind: paper trembling on the sub, a hiss that only
// underlines it, quick ticks that swell and shut, and the harder ones now and then.
export const RATTLE_MODES = E(['paper', 5], ['shadow', 3.5], ['flutter', 3], ['tick', 1], ['blades', 0.6], ['shake', 0.4], ['chain', 0.4], ['growl', 0.2]);
const SLIGHT = E(['air', 6], ['glass', 1], ['wires', 1], ['sheet', 0.4]);
export const RATTLE_SOUND = {
	paper: { object: SLIGHT, every: [1, 1.7], tone: [0.38, 0.62], length: [0.12, 0.45], width: [0.75, 0.95], attack: [0.05, 0.5], release: [0.15, 0.8] },
	shadow: { object: E(['air', 1]), every: [1, 1], tone: [0.35, 0.6], width: [0.7, 0.92], attack: [0.1, 0.8], release: [0.15, 0.8] },
	flutter: { object: SLIGHT, every: [3, 5], tone: [0.38, 0.62], length: [0.15, 0.45], width: [0.7, 0.92] },
};

// Ranges that suit each bass model.
export const BASS_SOUND = {
	haze: { character: [0.25, 0.7], cutoff: [0.14, 0.4], envelope: [0, 0.15], drive: [0, 0.25], top: [0.45, 0.72], warmth: [0, 0.25], decay: [0.6, 1.8] },
	silk: { character: [0.42, 0.68], cutoff: [0.28, 0.5], envelope: [0.35, 0.62], drive: [0.2, 0.6], warmth: [0, 0.12], decay: [0.25, 0.55], sub: [0.78, 0.92], top: [0.45, 0.6] },
	twin: { character: [0.25, 0.75], cutoff: [0.12, 0.4], envelope: [0, 0.15], drive: [0, 0.25], top: [0.45, 0.75], warmth: [0, 0.2], decay: [0.6, 1.8] },
	deep: { character: [0.1, 0.6], cutoff: [0.12, 0.4], envelope: [0, 0.2], top: [0.35, 0.65], drive: [0, 0.35], warmth: [0.15, 0.5], decay: [0.3, 1.2] },
	analog: { character: [0.1, 0.7], envelope: [0.1, 0.45], top: [0.3, 0.6], drive: [0, 0.3] },
	acid: { character: [0.35, 0.75], envelope: [0.4, 0.9], decay: [0.1, 0.4], cutoff: [0.1, 0.35], drive: [0.1, 0.4], glide: [0.04, 0.09], top: [0.3, 0.55] },
	square: { character: [0.2, 0.8], cutoff: [0.15, 0.45], top: [0.3, 0.6], drive: [0, 0.2] },
	fm: { envelope: [0.2, 0.7], drive: [0, 0.35], cutoff: [0.15, 0.5], top: [0.3, 0.6] },
	reese: { character: [0.2, 0.7], cutoff: [0.12, 0.38], envelope: [0.05, 0.4], decay: [0.4, 1.5], drive: [0.05, 0.35], top: [0.35, 0.65] },
	liquid: { character: [0.2, 0.7], cutoff: [0.12, 0.4], envelope: [0, 0.25], decay: [0.6, 1.8], drive: [0, 0.2], top: [0.4, 0.7] },
	grit: { character: [0.2, 0.7], cutoff: [0.15, 0.45], drive: [0.15, 0.5], decay: [0.3, 1.2], top: [0.35, 0.6] },
	fold: { character: [0, 0.8], cutoff: [0.12, 0.45], envelope: [0.2, 0.7], drive: [0.05, 0.4], top: [0.3, 0.6] },
	pulsar: { character: [0, 1], envelope: [0.2, 0.9], cutoff: [0.15, 0.6], drive: [0.05, 0.4], decay: [0.2, 0.9], top: [0.35, 0.65] },
	neuro: { character: [0.1, 1], cutoff: [0.1, 0.5], envelope: [0.2, 0.8], drive: [0.1, 0.55], decay: [0.3, 1.2], top: [0.4, 0.7] },
};

// How often a song's bass is the silken one: a bare sine under thin odd harmonics.
export const SILKEN = { seeker: 0.36, ambient: 0.45, deep: 0.36, techno: 0.25, orbit: 0.3, minimal: 0.4, cinematic: 0.4, chime: 0.45, lofi: 0.35, pulse: 0.25, house: 0.25, dnb: 0.3, neuro: 0.08, breakcore: 0.25 };

// Effects a layer may be given: [effect, probability]. At most two are kept.
export const ROLE_EFFECTS = {
	melody: E(['tape', 0.35], ['smear', 0.12], ['chorus', 0.06], ['slip', 0.04]),
	arp: E(['tape', 0.14], ['phaser', 0.12], ['smear', 0.08], ['slip', 0.07]),
	chords: E(['smear', 0.2], ['phaser', 0.12]),
	drone: E(['smear', 0.14], ['phaser', 0.12]),
	texture: E(['smear', 0.2], ['phaser', 0.1]),
	perc: E(['smear', 0.12]),
	bass: E(['squash', 0]),
	drums: E(['resonator', 0]),
	rattle: E(['phaser', 0.12]),
};
// Under a bed an effect may only stir. A tape that leans, a deep phaser, or a chorus
// makes its partials come and go like notes.
export const STILL_EFFECTS = {
	smear: { size: [0.35, 0.7], feedback: [0.15, 0.4], mix: [0.12, 0.28] },
	phaser: { rate: [0.02, 0.12], depth: [0.2, 0.4], feedback: [0, 0.15], mix: [0.2, 0.35] },
};
export const STYLE_EFFECTS = {
	lofi: { chords: E(['lofi', 0.25]), melody: E(['lofi', 0.25]) },
	neuro: { bass: E(['squash', 0.35]) },
	dnb: { bass: E(['squash', 0.25]) },
	breakcore: { bass: E(['squash', 0.3]) },
	ambient: { drums: E(['smear', 0.3]) },
};

// Songs on more than one ground: how often, and which steps their sections take in
// turn. The kick and sub usually stay on the first of them.
export const GROUNDS = {
	often: { seeker: 0.24, ambient: 0.1, cinematic: 0.14, neuro: 0.18, dnb: 0.14, techno: 0.14, deep: 0.14, orbit: 0.16 },
	rarely: 0.08,
	steps: E([[1, 9], 6], [[1, 7], 1.6], [[1, 3], 1.4], [[1, 9, 1, 7], 1.4], [[1, 1, 9, 9], 1], [[1, 19], 0.8], [[1, 21], 0.8], [[1, 9, 1, 3], 0.8]),
	stays: 0.75,
};

// Instrument and effect definitions shared by the interface and the audio
// worklet. Each parameter's full range is chosen to sound good; `rand` narrows
// the range the randomizer draws from. Parameters marked `main` appear first in
// the sound panel.

const p = (id, label, min, max, def, extra = {}) => ({ id, label, min, max, default: def, ...extra });
const choice = (id, label, options, def, extra = {}) => ({ id, label, type: 'choice', options, default: def, ...extra });

export const DRUM_ROWS = ['kick', 'snare', 'clap', 'hat', 'open hat', 'tom', 'block', 'shaker'];

// Each kit voices the eight rows its own way. Rows keep their roles across
// kits: kick, snare, backbeat layer, closed hat, open hat, low percussion,
// high percussion, and cymbal or shaker.
export const DRUM_KIT_ROWS = {
	seeker: ['kick', 'snare', 'rim', 'hat', 'ghost hat', 'tom', 'puff', 'swell'],
	deep: ['kick', 'snare', 'rim', 'hat', 'open hat', 'tom', 'block', 'shaker'],
	soft: ['kick', 'snare', 'snap', 'hat', 'open hat', 'tom', 'block', 'shaker'],
	808: ['kick', 'snare', 'clap', 'hat', 'open hat', 'tom', 'ping', 'maracas'],
	lofi: ['kick', 'snare', 'rim', 'hat', 'open hat', 'tom', 'block', 'shaker'],
	metal: ['kick', 'snare', 'clap', 'hat', 'open hat', 'metal', 'anvil', 'shaker'],
	club: ['kick', 'snare', 'clap', 'hat', 'open hat', 'conga', 'rim', 'shaker'],
	techno: ['kick', 'snare', 'clap', 'hat', 'open hat', 'perc', 'ride', 'shaker'],
	dnb: ['kick', 'snare', 'clap', 'hat', 'open hat', 'perc', 'ride', 'shaker'],
	neuro: ['kick', 'snare', 'clap', 'hat', 'open hat', 'metal', 'pin', 'shaker'],
	micro: ['kick', 'snare', 'rim', 'hat', 'open hat', 'drop', 'pin', 'shaker'],
	tunnel: ['kick', 'snare', 'clap', 'hat', 'open hat', 'knock', 'ghost', 'shaker'],
};

export function drumRows(kit) {
	return DRUM_KIT_ROWS[kit] || DRUM_ROWS;
}

export const PERC_ROWS = ['low', 'low mid', 'mid', 'high mid', 'high', 'higher', 'top', 'tip'];

// The row names of a layer that plays objects instead of pitches.
export function rowNames(engine, params) {
	return engine === 'perc' ? PERC_ROWS : drumRows(params?.style);
}

export const SPECTRA_SOURCES = ['voices', 'strings', 'glass', 'metal', 'air', 'horns', 'hollow', 'aurora', 'deep', 'organum'];

export const INSTRUMENTS = {
	bells: {
		name: 'bells',
		about: 'struck, brushed, or bowed bars, bowls, tubes, and gongs',
		params: [
			choice('material', 'material', ['wood', 'metal', 'glass', 'bell', 'bowl', 'kalimba', 'handpan', 'tube', 'gong', 'prism'], 'bell', { main: true }),
			p('tone', 'tone', 0, 1, 0.55, { main: true, rand: [0.25, 0.8] }),
			p('decay', 'decay', 0.2, 12, 2.5, { main: true, curve: 'exp', unit: 's', rand: [0.6, 6] }),
			p('hardness', 'mallet', 0, 1, 0.5, { main: true, rand: [0.2, 0.8] }),
			choice('exciter', 'touch', ['mallet', 'brush', 'bow'], 'mallet', { randWeights: [8, 2, 1] }),
			p('position', 'strike', 0, 1, 0.3, { rand: [0.1, 0.6] }),
			p('damping', 'damping', 0, 1, 0.4, { rand: [0.2, 0.7] }),
			p('sustain', 'ring', 0, 1, 1, { rand: [0.6, 1] }),
			p('width', 'width', 0, 1, 0.6, { rand: [0.3, 0.9] }),
		],
	},
	strings: {
		name: 'strings',
		about: 'plucked or hammered strings with a halo of sympathetic strings',
		params: [
			choice('touch', 'touch', ['pluck', 'hammer'], 'pluck', { main: true }),
			p('tone', 'tone', 0, 1, 0.5, { main: true, rand: [0.2, 0.75] }),
			p('decay', 'decay', 0.3, 15, 3, { main: true, curve: 'exp', unit: 's', rand: [0.8, 6] }),
			p('stiffness', 'stiffness', 0, 1, 0.15, { main: true, rand: [0, 0.6] }),
			p('sympathy', 'sympathy', 0, 1, 0.4, { rand: [0.1, 0.7] }),
			p('position', 'position', 0, 1, 0.25, { rand: [0.1, 0.5] }),
			p('body', 'body', 0, 1, 0.4, { rand: [0.1, 0.7] }),
			p('sustain', 'ring', 0, 1, 0.6, { rand: [0.3, 1] }),
			p('width', 'width', 0, 1, 0.6, { rand: [0.3, 0.9] }),
		],
	},
	keys: {
		name: 'keys',
		about: 'struck metal tines in front of a pickup',
		params: [
			p('color', 'bark', 0, 1, 0.35, { main: true, rand: [0.1, 0.6] }),
			p('decay', 'decay', 0.3, 8, 2.5, { main: true, curve: 'exp', unit: 's', rand: [1, 5] }),
			p('bell', 'bell', 0, 1, 0.3, { main: true, rand: [0, 0.6] }),
			p('motion', 'motion', 0, 1, 0.25, { main: true, rand: [0, 0.6] }),
			p('hammer', 'hammer', 0, 1, 0.3, { rand: [0.1, 0.6] }),
			p('sustain', 'ring', 0, 1, 0.3, { rand: [0.1, 0.6] }),
			p('width', 'width', 0, 1, 0.5, { rand: [0.2, 0.8] }),
		],
	},
	pluck: {
		name: 'pluck',
		about: 'a folding, bending oscillator behind a low-pass gate',
		params: [
			choice('model', 'model', ['fold', 'fm', 'formant', 'pulse'], 'fold', { main: true }),
			p('timbre', 'timbre', 0, 1, 0.45, { main: true, rand: [0.1, 0.8] }),
			p('decay', 'decay', 0.05, 4, 0.7, { main: true, curve: 'exp', unit: 's', rand: [0.18, 1.8] }),
			p('bright', 'brightness', 0, 1, 0.45, { main: true, rand: [0.2, 0.7] }),
			choice('harmonic', 'harmonic', ['1/2', '1', '2', '3', '5', '7', '9'], '2', { randWeights: [1, 3, 3, 3, 1, 2, 1] }),
			p('snap', 'snap', 0, 1, 0.4, { rand: [0.1, 0.8] }),
			p('resonance', 'resonance', 0, 1, 0.15, { rand: [0, 0.45] }),
			p('ring', 'ring', 0, 1, 0.7, { rand: [0.4, 1] }),
			p('width', 'width', 0, 1, 0.6, { rand: [0.4, 1] }),
		],
	},
	spectra: {
		name: 'spectra',
		about: 'wide, breathing tones drawn from hundreds of partials',
		params: [
			choice('source', 'source', SPECTRA_SOURCES, 'strings', { main: true }),
			p('color', 'color', 0, 1, 0.35, { main: true, rand: [0.1, 0.75] }),
			p('cutoff', 'brightness', 0, 1, 0.55, { main: true, rand: [0.35, 0.75] }),
			p('motion', 'motion', 0, 1, 0.4, { main: true, rand: [0.2, 0.8] }),
			p('halo', 'halo', 0, 1, 0.25, { rand: [0, 0.6] }),
			choice('interval', 'halo at', ['octave', '3/2', '7/4', '1/2'], 'octave', { randWeights: [5, 3, 1, 1] }),
			p('width', 'width', 0, 1, 0.8, { rand: [0.6, 1] }),
			p('attack', 'attack', 0.005, 6, 0.5, { curve: 'exp', unit: 's', rand: [0.1, 2.2] }),
			p('release', 'release', 0.05, 8, 1.8, { curve: 'exp', unit: 's', rand: [0.7, 4] }),
		],
	},
	overtones: {
		name: 'overtones',
		about: 'one low note, its harmonics lit up one after another',
		params: [
			choice('family', 'harmonics', ['all', 'odd', 'seeker', 'primes', 'fifths', 'sevens', 'fibonacci'], 'seeker', { main: true }),
			p('sweep', 'spotlight', 0, 1, 0.5, { main: true, rand: [0.2, 0.9] }),
			p('tone', 'tone', 0, 1, 0.4, { main: true, rand: [0.15, 0.65] }),
			p('partials', 'partials', 3, 28, 16, { main: true, step: 1, rand: [8, 24] }),
			p('motion', 'shimmer', 0, 1, 0.45, { rand: [0.2, 0.8] }),
			p('width', 'width', 0, 1, 0.7, { rand: [0.4, 1] }),
			p('attack', 'attack', 0.005, 6, 0.3, { curve: 'exp', unit: 's', rand: [0.1, 2] }),
			p('release', 'release', 0.05, 8, 1.6, { curve: 'exp', unit: 's', rand: [0.6, 4] }),
		],
	},
	pad: {
		name: 'analog',
		about: 'drifting analog oscillators through a warm filter',
		params: [
			p('shape', 'shape', 0, 1, 0.4, { main: true, rand: [0.1, 0.75] }),
			choice('interval', 'layer', ['unison', 'octave', '3/2', '3', '7/4', '9/4'], 'octave', { main: true, randWeights: [2, 4, 3, 2, 1, 1] }),
			p('cutoff', 'brightness', 0, 1, 0.42, { main: true, rand: [0.22, 0.6] }),
			p('motion', 'motion', 0, 1, 0.4, { main: true, rand: [0.15, 0.7] }),
			p('resonance', 'resonance', 0, 1, 0.15, { rand: [0, 0.4] }),
			p('ensemble', 'drift', 0, 1, 0.6, { rand: [0.35, 0.95] }),
			p('attack', 'attack', 0.005, 4, 0.6, { curve: 'exp', unit: 's', rand: [0.1, 2] }),
			p('release', 'release', 0.05, 8, 1.8, { curve: 'exp', unit: 's', rand: [0.6, 3.5] }),
		],
	},
	bass: {
		name: 'bass',
		about: 'fourteen basses, every harmonic locked to one sub',
		params: [
			choice('model', 'model', ['deep', 'twin', 'analog', 'acid', 'square', 'fm', 'reese', 'liquid', 'grit', 'fold', 'pulsar', 'neuro', 'silk', 'haze'], 'deep', { main: true }),
			p('character', 'character', 0, 1, 0.4, {
				main: true,
				rand: [0.1, 0.75],
				labels: { deep: 'harmonics', twin: 'drift', analog: 'shape', acid: 'resonance', square: 'pulse', fm: 'harmonic', reese: 'movement', liquid: 'movement', grit: 'grit', fold: 'octave', pulsar: 'vowel', neuro: 'movement', silk: 'glow', haze: 'beating' },
			}),
			p('cutoff', 'brightness', 0, 1, 0.35, { main: true, rand: [0.15, 0.55] }),
			p('sub', 'sub', 0, 1, 0.8, { main: true, rand: [0.7, 0.95] }),
			p('top', 'top', 0, 1, 0.5, { main: true, rand: [0.3, 0.7] }),
			p('envelope', 'pluck', 0, 1, 0.35, { rand: [0.05, 0.75], labels: { fm: 'bite', pulsar: 'talk', neuro: 'sweep', silk: 'bloom' } }),
			p('drive', 'drive', 0, 1, 0.2, { rand: [0, 0.4], labels: { fm: 'growl', fold: 'fold', neuro: 'fold', silk: 'drift' } }),
			p('decay', 'decay', 0.05, 2, 0.4, { curve: 'exp', unit: 's', rand: [0.15, 0.9], labels: { silk: 'swell' } }),
			p('warmth', 'warmth', 0, 1, 0.3, { rand: [0.1, 0.5] }),
			p('glide', 'glide', 0, 0.3, 0, { rand: [0, 0] }),
			// Every note dives down onto its pitch.
			p('dive', 'dive', 0, 1, 0, { rand: [0, 0] }),
		],
	},
	wind: {
		name: 'wind',
		about: 'breath, flutes, and soft reeds',
		params: [
			p('purity', 'purity', 0, 1, 0.55, { main: true, rand: [0.3, 0.85] }),
			p('reed', 'reed', 0, 1, 0.2, { main: true, rand: [0, 0.7] }),
			p('harmonics', 'overtones', 0, 1, 0.35, { main: true, rand: [0.1, 0.7] }),
			p('noise', 'air', 0, 1, 0.3, { main: true, rand: [0.1, 0.55] }),
			p('tone', 'tone', 0, 1, 0.5, { rand: [0.25, 0.75] }),
			p('vibrato', 'vibrato', 0, 1, 0.25, { rand: [0, 0.5] }),
			p('attack', 'attack', 0.01, 4, 0.25, { curve: 'exp', unit: 's', rand: [0.05, 1] }),
			p('release', 'release', 0.05, 8, 0.8, { curve: 'exp', unit: 's', rand: [0.3, 2.5] }),
			p('width', 'width', 0, 1, 0.5, { rand: [0.2, 0.8] }),
		],
	},
	drums: {
		name: 'drums',
		about: 'twelve kits, their kick made by the same oscillator as the sub',
		drums: true,
		params: [
			choice('style', 'kit', ['seeker', 'deep', 'soft', '808', 'lofi', 'metal', 'club', 'techno', 'dnb', 'neuro', 'micro', 'tunnel'], 'deep', { main: true }),
			p('tone', 'tone', 0, 1, 0.5, { main: true, rand: [0.3, 0.7] }),
			p('decay', 'decay', 0, 1, 0.45, { main: true, rand: [0.2, 0.7] }),
			p('punch', 'punch', 0, 1, 0.45, { main: true, rand: [0.25, 0.7] }),
			p('tune', 'tune', 0, 5, 0, { step: 1, rand: [0, 0] }),
			p('width', 'width', 0, 1, 0.5, { rand: [0.35, 0.75] }),
			// Hats and small percussion step around the stereo field in a loop of so many
			// steps, whatever the pattern's own length.
			p('orbit', 'pan loop', 1, 9, 5, { step: 1, rand: [3, 7] }),
			// How far ahead of each kick and snare the sidechained layers fall silent.
			p('gap', 'gap', 0, 1, 0.2, { rand: [0, 0.4] }),
			// From crisp (0) to deep: rounder starts, darker and lower noise, a longer kick.
			p('depth', 'depth', 0, 1, 0, { main: true, rand: [0, 0.9] }),
			// Hats and shakers: from struck (0) to swelling, wide and soft.
			p('smooth', 'smooth', 0, 1, 0, { main: true, rand: [0, 1] }),
		],
	},
	perc: {
		name: 'percussion',
		about: 'eight small objects, tuned or made of noise, for loops of odd lengths',
		drums: true,
		params: [
			choice('kit', 'material', ['glass', 'wood', 'metal', 'water', 'electric', 'skin', 'dust', 'breath', 'ash', 'thud'], 'glass', { main: true }),
			p('tone', 'tone', 0, 1, 0.5, { main: true, rand: [0.25, 0.75] }),
			p('decay', 'decay', 0, 1, 0.45, { main: true, rand: [0.2, 0.7] }),
			p('snap', 'snap', 0, 1, 0.4, { main: true, rand: [0.15, 0.7] }),
			p('tune', 'tune', -6, 6, 0, { step: 1, rand: [-3, 3] }),
			p('orbit', 'pan loop', 1, 9, 5, { step: 1, rand: [3, 7] }),
			p('width', 'width', 0, 1, 0.7, { rand: [0.5, 1] }),
			p('depth', 'depth', 0, 1, 0, { main: true, rand: [0, 0.9] }),
		],
	},
	cloud: {
		name: 'cloud',
		about: 'clouds of tiny grains of voices, glass, bowed metal, felt, and rain',
		params: [
			choice('source', 'source', ['voices', 'glass', 'strings', 'air', 'metal', 'felt', 'rain', 'organum'], 'voices', { main: true }),
			p('position', 'position', 0, 1, 0.35, { main: true, rand: [0.1, 0.8] }),
			p('size', 'grain size', 0.02, 0.6, 0.16, { main: true, curve: 'exp', unit: 's', rand: [0.06, 0.35] }),
			p('density', 'density', 2, 80, 18, { main: true, curve: 'exp', unit: '/s', rand: [6, 36] }),
			p('spray', 'spray', 0, 1, 0.3, { rand: [0.05, 0.6] }),
			p('harmonics', 'harmonics', 0, 1, 0.25, { rand: [0, 0.6] }),
			p('reverse', 'reverse', 0, 1, 0.15, { rand: [0, 0.5] }),
			p('pulse', 'pulse', 0, 1, 0, { rand: [0, 0.4] }),
			p('attack', 'attack', 0.005, 4, 0.3, { curve: 'exp', unit: 's', rand: [0.05, 1.2] }),
			p('release', 'release', 0.05, 8, 1.5, { curve: 'exp', unit: 's', rand: [0.5, 3] }),
			p('width', 'width', 0, 1, 0.8, { rand: [0.5, 1] }),
		],
	},
	rattle: {
		name: 'rattle',
		about: 'things in the room that shake in time with the sub, cycle by cycle',
		params: [
			choice('mode', 'mode', ['shake', 'growl', 'tick', 'blades', 'chain', 'paper', 'flutter', 'shadow'], 'tick', { main: true }),
			choice('object', 'object', ['air', 'wires', 'glass', 'sheet', 'wood', 'sand'], 'wires', { main: true }),
			p('every', 'every nth cycle', 1, 16, 4, { main: true, step: 1, rand: [2, 8] }),
			p('tone', 'tone', 0, 1, 0.5, { main: true, rand: [0.3, 0.75] }),
			p('length', 'length', 0, 1, 0.25, { rand: [0.05, 0.5] }),
			p('follow', 'follow', 0, 1, 0.8, { rand: [0.6, 1] }),
			p('width', 'width', 0, 1, 0.8, { rand: [0.6, 1] }),
			p('attack', 'attack', 0.002, 2, 0.02, { curve: 'exp', unit: 's', rand: [0.005, 0.3] }),
			p('release', 'release', 0.02, 4, 0.2, { curve: 'exp', unit: 's', rand: [0.08, 0.6] }),
		],
	},
	matter: {
		name: 'matter',
		about: 'long tones made of stone, water, voice, breath, wind, glass, gut, or static',
		params: [
			choice('material', 'material', ['stone', 'water', 'voice', 'breath', 'wind', 'glass', 'gut', 'static'], 'glass', { main: true }),
			p('color', 'color', 0, 1, 0.4, { main: true, rand: [0.15, 0.65] }),
			p('air', 'air', 0, 1, 0.3, { main: true, rand: [0.1, 0.6] }),
			p('motion', 'motion', 0, 1, 0.45, { main: true, rand: [0.25, 0.8] }),
			p('dissolve', 'dissolve', 0, 1, 0.5, { rand: [0.1, 0.95] }),
			p('attack', 'swell', 0.01, 12, 1.2, { curve: 'exp', unit: 's', rand: [0.4, 4] }),
			p('release', 'leave', 0.05, 16, 4, { curve: 'exp', unit: 's', rand: [2, 9] }),
			p('width', 'width', 0, 1, 0.7, { rand: [0.5, 0.95] }),
		],
	},
	line: {
		name: 'line',
		about: 'one voice that slides from note to note and breathes between them',
		params: [
			choice('voice', 'voice', ['hum', 'reed', 'gut', 'mouth', 'whistle'], 'hum', { main: true, randWeights: [4, 1.5, 1.5, 3, 2] }),
			p('color', 'color', 0, 1, 0.4, { main: true, rand: [0.15, 0.6] }),
			p('air', 'air', 0, 1, 0.35, { main: true, rand: [0.15, 0.75] }),
			p('slide', 'slide', 0, 1, 0.45, { main: true, rand: [0.25, 0.8] }),
			p('vibrato', 'vibrato', 0, 1, 0.35, { rand: [0.1, 0.6] }),
			p('drift', 'drift', 0, 1, 0.4, { rand: [0.2, 0.8] }),
			p('attack', 'swell', 0.01, 6, 0.35, { curve: 'exp', unit: 's', rand: [0.12, 1] }),
			p('release', 'leave', 0.05, 10, 1.8, { curve: 'exp', unit: 's', rand: [0.9, 4] }),
			p('width', 'width', 0, 1, 0.5, { rand: [0.3, 0.8] }),
		],
	},
	felt: {
		name: 'felt',
		about: 'soft hammers on old strings, somewhere else in the building',
		params: [
			choice('prepared', 'prepared', ['open', 'node 2', 'node 3', 'bolt', 'paper'], 'open', { main: true, randWeights: [3, 2, 2, 2, 0.6] }),
			p('color', 'color', 0, 1, 0.3, { main: true, rand: [0.08, 0.5] }),
			p('decay', 'decay', 0.2, 12, 3, { main: true, curve: 'exp', unit: 's', rand: [1.4, 6.5] }),
			p('hammer', 'hammer', 0, 1, 0.3, { main: true, rand: [0.05, 0.55] }),
			p('felt', 'cloth', 0, 1, 0.35, { rand: [0.1, 0.7] }),
			p('strings', 'beating', 0, 1, 0.35, { rand: [0.15, 0.7] }),
			p('age', 'age', 0, 1, 0.35, { rand: [0.15, 0.75] }),
			p('ring', 'ring', 0, 1, 0.75, { rand: [0.55, 1] }),
			p('width', 'width', 0, 1, 0.6, { rand: [0.35, 0.85] }),
		],
	},
	motes: {
		name: 'motes',
		about: 'tiny soft tones in clusters, like a signal that nearly holds: glitches in tune',
		params: [
			choice('gesture', 'gesture', ['mixed', 'flicker', 'stutter', 'spill', 'flock'], 'mixed', { main: true, randWeights: [5, 2, 1.5, 1.5, 1.5] }),
			p('rate', 'how often', 0.25, 8, 1, { main: true, curve: 'exp', unit: '/bar', rand: [0.5, 2.4] }),
			p('density', 'grains', 0, 1, 0.45, { main: true, rand: [0.2, 0.75] }),
			p('size', 'grain size', 0.006, 0.25, 0.032, { main: true, curve: 'exp', unit: 's', rand: [0.018, 0.085] }),
			p('spread', 'harmonics', 0, 1, 0.45, { rand: [0.15, 0.8] }),
			p('rush', 'rush', 0, 1, 0.45, { rand: [0.2, 0.75] }),
			p('color', 'color', 0, 1, 0.25, { rand: [0.05, 0.5] }),
			p('air', 'air', 0, 1, 0.15, { rand: [0, 0.4] }),
			p('edge', 'edge', 0, 1, 0.35, { rand: [0.1, 0.7] }),
			p('width', 'width', 0, 1, 0.8, { rand: [0.6, 1] }),
		],
	},
	bloom: {
		name: 'bloom',
		about: 'a harmonic series that opens slowly and now and then comes loose at the top',
		params: [
			choice('order', 'opens', ['rising', 'falling', 'outward', 'scattered'], 'rising', { main: true, randWeights: [3, 2, 2, 3] }),
			p('open', 'opening', 0.02, 16, 2.5, { main: true, curve: 'exp', unit: 's', rand: [0.6, 7] }),
			p('fray', 'fray', 0, 1, 0.45, { main: true, rand: [0.2, 0.8] }),
			p('tone', 'tone', 0, 1, 0.4, { main: true, rand: [0.15, 0.6] }),
			choice('series', 'harmonics', ['all', 'odd', 'seeker', 'primes', 'fifths', 'sevens', 'fibonacci'], 'seeker', { randWeights: [1, 2, 4, 1, 1, 2, 1] }),
			p('reach', 'highest', 4, 64, 36, { step: 1, rand: [16, 56] }),
			p('grain', 'grain', 0, 1, 0.2, { rand: [0, 0.55] }),
			p('motion', 'motion', 0, 1, 0.5, { rand: [0.25, 0.85] }),
			p('release', 'leave', 0.05, 16, 3.5, { curve: 'exp', unit: 's', rand: [1.5, 7] }),
			p('width', 'width', 0, 1, 0.8, { rand: [0.55, 1] }),
		],
	},
	abyss: {
		name: 'abyss',
		about: 'one low tone that is always there and never still',
		params: [
			p('color', 'color', 0, 1, 0.4, { main: true, rand: [0.2, 0.6] }),
			p('throat', 'throat', 0, 1, 0.5, { main: true, rand: [0.2, 0.9] }),
			p('rumble', 'rumble', 0, 1, 0.45, { main: true, rand: [0.15, 0.8] }),
			p('motion', 'motion', 0, 1, 0.5, { main: true, rand: [0.3, 0.85] }),
			p('attack', 'swell', 0.05, 16, 3, { curve: 'exp', unit: 's', rand: [1.5, 6] }),
			p('release', 'leave', 0.1, 24, 8, { curve: 'exp', unit: 's', rand: [5, 14] }),
			p('width', 'width', 0, 1, 0.6, { rand: [0.4, 0.9] }),
		],
	},
	drift: {
		name: 'drift',
		about: 'a chord that takes minutes: notes that darken, turn to breath, or are only an echo',
		params: [
			choice('tone', 'tone', ['warm', 'soft', 'hum'], 'warm', { main: true, randWeights: [4, 3, 1.5] }),
			p('color', 'color', 0, 1, 0.45, { main: true, rand: [0.2, 0.62] }),
			p('sink', 'sink', 0, 1, 0.45, { main: true, rand: [0.25, 0.75] }),
			p('breath', 'to breath', 0, 1, 0.2, { main: true, rand: [0.08, 0.45] }),
			p('ghost', 'only echo', 0, 1, 0.2, { main: true, rand: [0.05, 0.4] }),
			p('sway', 'sway', 0, 1, 0.45, { rand: [0.2, 0.65] }),
			p('beating', 'beating', 0, 1, 0.3, { rand: [0.1, 0.5] }),
			p('attack', 'swell', 0.05, 16, 6, { curve: 'exp', unit: 's', rand: [3, 9] }),
			p('release', 'leave', 0.2, 24, 13, { curve: 'exp', unit: 's', rand: [8, 18] }),
			p('width', 'width', 0, 1, 0.7, { rand: [0.5, 1] }),
		],
	},
	call: {
		name: 'call',
		about: 'something with a throat, very far away, that slides to the next note and gives up',
		params: [
			p('vowel', 'vowel', 0, 1, 0.35, { main: true, rand: [0.1, 0.7] }),
			p('color', 'color', 0, 1, 0.38, { main: true, rand: [0.15, 0.6] }),
			p('slide', 'slide', 0, 1, 0.65, { main: true, rand: [0.4, 1] }),
			p('far', 'distance', 0, 1, 0.9, { main: true, rand: [0.7, 1] }),
			p('vibrato', 'vibrato', 0, 1, 0.35, { rand: [0.1, 0.6] }),
			p('width', 'width', 0, 1, 0.5, { rand: [0.3, 0.9] }),
		],
	},
	sheet: {
		name: 'sheet',
		about: 'a plate of metal a long way off, moved by water; nothing hits it',
		params: [
			p('color', 'color', 0, 1, 0.55, { main: true, rand: [0.25, 0.8] }),
			p('shake', 'flicker', 0, 1, 0.5, { main: true, rand: [0.25, 0.85] }),
			p('far', 'distance', 0, 1, 0.9, { main: true, rand: [0.65, 1] }),
			p('attack', 'swell', 0.2, 16, 6, { main: true, curve: 'exp', unit: 's', rand: [3.5, 9] }),
			p('release', 'leave', 0.5, 24, 13, { curve: 'exp', unit: 's', rand: [8, 18] }),
			p('width', 'width', 0, 1, 0.85, { rand: [0.6, 1] }),
		],
	},
	ether: {
		name: 'ether',
		about: 'the air between things: wind that leans toward a tone, and distant static',
		params: [
			p('wind', 'wind', 0, 1, 0.5, { main: true, rand: [0.25, 0.8] }),
			p('tones', 'tones', 0, 1, 0.5, { main: true, rand: [0.2, 0.9] }),
			p('static', 'static', 0, 1, 0.3, { main: true, rand: [0, 0.6] }),
			p('gust', 'gusts', 0, 1, 0.5, { main: true, rand: [0.3, 0.9] }),
			p('color', 'color', 0, 1, 0.35, { rand: [0.15, 0.6] }),
			p('attack', 'swell', 0.1, 16, 4, { curve: 'exp', unit: 's', rand: [2, 8] }),
			p('release', 'leave', 0.1, 24, 6, { curve: 'exp', unit: 's', rand: [4, 12] }),
			p('width', 'width', 0, 1, 0.9, { rand: [0.7, 1] }),
		],
	},
	omen: {
		name: 'omen',
		about: 'a chord heard backwards, and the floor moving as it ends',
		params: [
			choice('event', 'event', ['both', 'undertow', 'pressure'], 'both', { main: true, randWeights: [4, 2, 3] }),
			p('weight', 'weight', 0, 1, 0.55, { main: true, rand: [0.3, 0.8] }),
			p('roll', 'roll', 0, 1, 0.5, { main: true, rand: [0.3, 0.85] }),
			p('color', 'color', 0, 1, 0.45, { main: true, rand: [0.2, 0.65] }),
			p('air', 'air', 0, 1, 0.4, { rand: [0.15, 0.7] }),
			p('length', 'length', 0, 1, 0.4, { rand: [0.2, 0.8] }),
			p('far', 'distance', 0, 1, 0.7, { rand: [0.5, 0.95] }),
		],
	},
	strand: {
		name: 'strand',
		about: 'a few bright copies of one tone, each ear its own: wide, open, and still',
		params: [
			choice('tone', 'tone', ['strands', 'hollow', 'glass', 'lamp'], 'strands', { main: true, randWeights: [4, 2, 2, 1.5] }),
			p('color', 'brightness', 0, 1, 0.6, { main: true, rand: [0.42, 0.78] }),
			p('spread', 'spread', 0, 1, 0.45, { main: true, rand: [0.2, 0.7] }),
			p('motion', 'motion', 0, 1, 0.35, { main: true, rand: [0.15, 0.6] }),
			p('settle', 'settle', 0, 1, 0.12, { rand: [0, 0.3] }),
			p('attack', 'swell', 0.02, 12, 2.5, { curve: 'exp', unit: 's', rand: [1.2, 5] }),
			p('release', 'leave', 0.1, 16, 5, { curve: 'exp', unit: 's', rand: [3, 9] }),
			p('width', 'width', 0, 1, 0.8, { rand: [0.6, 1] }),
		],
	},	saws: {
		name: 'saws',
		about: 'a few saws a little apart, short for lines that run, long for a bed',
		params: [
			choice('wave', 'wave', ['saw', 'hollow', 'glass', 'soft'], 'saw', { main: true, randWeights: [6, 2, 1.5, 1.5] }),
			p('color', 'brightness', 0, 1, 0.5, { main: true, rand: [0.3, 0.68] }),
			p('bite', 'bite', 0, 1, 0.5, { main: true, rand: [0.2, 0.7] }),
			p('spread', 'spread', 0, 1, 0.55, { main: true, rand: [0.25, 0.75] }),
			p('decay', 'decay', 0.015, 3, 0.06, { curve: 'exp', unit: 's', rand: [0.03, 0.2] }),
			p('body', 'body', 0, 1, 0.5, { rand: [0.2, 0.75] }),
			// How far each note's brightness strays from the last.
			p('stray', 'stray', 0, 1, 0.1, { rand: [0, 0.4] }),
			// How far the filter closes when the kick goes, to open again until it is back.
			p('journey', 'journey', 0, 1, 0.5, { rand: [0.2, 0.9] }),
			p('attack', 'attack', 0.001, 8, 0.002, { curve: 'exp', unit: 's', rand: [0.001, 0.006] }),
			p('release', 'release', 0.005, 12, 0.02, { curve: 'exp', unit: 's', rand: [0.01, 0.09] }),
			p('width', 'width', 0, 1, 0.75, { rand: [0.5, 1] }),
		],
	},

};

// New instruments go at the end: share links store one by its position here.
export const INSTRUMENT_ORDER = ['bells', 'strings', 'keys', 'pluck', 'spectra', 'overtones', 'pad', 'bass', 'wind', 'drums', 'perc', 'cloud', 'rattle', 'matter', 'line', 'felt', 'motes', 'bloom', 'abyss', 'drift', 'call', 'sheet', 'ether', 'omen', 'strand', 'saws'];

// A knob position in [0, 1] for a value, following the parameter's curve.
export function toNorm(param, value) {
	if (param.curve === 'exp') return Math.log(value / param.min) / Math.log(param.max / param.min);
	return (value - param.min) / (param.max - param.min);
}

// Four significant digits keep short exponential ranges (a 5 ms attack) precise.
export function fromNorm(param, norm) {
	const t = Math.min(1, Math.max(0, norm));
	const value = param.curve === 'exp' ? param.min * (param.max / param.min) ** t : param.min + (param.max - param.min) * t;
	if (param.step) return Math.round(value / param.step) * param.step;
	return Number(value.toPrecision(4));
}

// Stored values sit on a grid of 200 knob positions, finer than the ear can
// tell apart, so share links store each as a small integer.
export const PARAM_GRID = 200;

export function gridStep(param, value) {
	return Math.round(Math.min(1, Math.max(0, toNorm(param, value))) * PARAM_GRID);
}

export function snapParam(param, value) {
	if (param.step) return Math.round(value / param.step) * param.step;
	return Math.min(param.max, Math.max(param.min, fromNorm(param, gridStep(param, value) / PARAM_GRID)));
}

// A parameter's label can depend on another choice, such as the bass model.
export function paramLabel(param, params) {
	return (param.labels && params && param.labels[params.model]) || param.label;
}

export function instrumentDefaults(id) {
	const def = INSTRUMENTS[id];
	const out = {};
	if (!def) return out;
	for (const param of def.params) out[param.id] = param.default;
	return out;
}

// Effects inserted on a layer, before its fader.
export const EFFECTS = {
	resonator: {
		name: 'resonator',
		about: 'six tuned resonators that make anything ring in the palette',
		params: [
			choice('mode', 'body', ['modal', 'strings'], 'modal'),
			p('decay', 'decay', 0.1, 10, 2, { curve: 'exp', unit: 's', rand: [0.6, 5] }),
			p('color', 'color', 0, 1, 0.5, { rand: [0.25, 0.75] }),
			p('chord', 'chord', 0, 1, 0.5, { rand: [0, 1] }),
			p('mix', 'mix', 0, 1, 0.5, { rand: [0.3, 0.7] }),
		],
	},
	shifter: {
		name: 'shifter',
		about: 'records the beat and replays it at harmonic pitches',
		params: [
			p('shift', 'shift', -12, 12, 6, { step: 1, rand: [-6, 12] }),
			choice('length', 'length', ['1/16', '1/8', '1/8t', '1/4', '1/2'], '1/8'),
			choice('mode', 'mode', ['once', 'loop', 'bounce'], 'loop'),
			p('feedback', 'feedback', 0, 0.95, 0.3, { rand: [0, 0.6] }),
			p('spread', 'spread', 0, 1, 0.5, { rand: [0.2, 0.9] }),
			p('mix', 'mix', 0, 1, 0.4, { rand: [0.25, 0.6] }),
		],
	},
	filter: {
		name: 'filter',
		about: 'one knob: darker to the left, thinner to the right',
		params: [
			p('position', 'filter', -1, 1, -0.3, { rand: [-0.6, 0.4] }),
			p('resonance', 'resonance', 0, 1, 0.2, { rand: [0, 0.5] }),
			p('sweep', 'sweep', 0, 1, 0, { rand: [0, 0.6] }),
		],
	},
	drive: {
		name: 'drive',
		about: 'warm tape saturation',
		params: [
			p('amount', 'drive', 0, 1, 0.35, { rand: [0.15, 0.6] }),
			p('tone', 'tone', 0, 1, 0.5, { rand: [0.3, 0.7] }),
			p('mix', 'mix', 0, 1, 0.8, { rand: [0.5, 1] }),
		],
	},
	chorus: {
		name: 'chorus',
		about: 'slow shimmering width',
		params: [
			p('depth', 'depth', 0, 1, 0.5, { rand: [0.3, 0.8] }),
			p('rate', 'rate', 0, 1, 0.3, { rand: [0.1, 0.6] }),
			p('mix', 'mix', 0, 1, 0.5, { rand: [0.3, 0.7] }),
		],
	},
	lofi: {
		name: 'lo-fi',
		about: 'worn tape and old samplers',
		params: [
			p('crush', 'crush', 0, 1, 0.3, { rand: [0.1, 0.5] }),
			p('wobble', 'wobble', 0, 1, 0.3, { rand: [0.1, 0.6] }),
			p('dust', 'dust', 0, 1, 0.25, { rand: [0.05, 0.5] }),
			p('tone', 'tone', 0, 1, 0.5, { rand: [0.3, 0.7] }),
			p('mix', 'mix', 0, 1, 1, { rand: [0.6, 1] }),
		],
	},
	tremolo: {
		name: 'tremolo',
		about: 'pulsing volume or panning in time with the beat',
		params: [
			choice('rate', 'rate', ['1/2', '1/4', '1/8', '1/8t', '1/16'], '1/8'),
			p('depth', 'depth', 0, 1, 0.5, { rand: [0.2, 0.7] }),
			choice('mode', 'mode', ['volume', 'pan'], 'pan'),
		],
	},
	pump: {
		name: 'pump',
		about: 'ducks on every beat, as if the kick pushed the sound aside',
		params: [
			choice('rate', 'rate', ['1/2', '1/4', '1/8'], '1/4'),
			p('depth', 'depth', 0, 1, 0.6, { rand: [0.4, 0.8] }),
			p('release', 'release', 0, 1, 0.5, { rand: [0.3, 0.7] }),
		],
	},
	squash: {
		name: 'squash',
		about: 'three-band upward and downward compression: hidden grit and fizz come forward',
		params: [
			p('depth', 'depth', 0, 1, 0.5, { rand: [0.3, 0.8] }),
			p('upward', 'upward', 0, 1, 0.6, { rand: [0.4, 0.9] }),
			p('time', 'time', 0, 1, 0.3, { rand: [0.1, 0.5] }),
		],
	},
	phaser: {
		name: 'phaser',
		about: 'slow notches moving through the sound',
		params: [
			p('rate', 'rate', 0, 1, 0.25, { rand: [0.05, 0.5] }),
			p('depth', 'depth', 0, 1, 0.6, { rand: [0.3, 0.9] }),
			p('center', 'center', 0, 1, 0.5, { rand: [0.25, 0.75] }),
			p('feedback', 'feedback', 0, 1, 0.3, { rand: [0, 0.6] }),
			p('mix', 'mix', 0, 1, 0.5, { rand: [0.3, 0.6] }),
		],
	},
	gate: {
		name: 'gate',
		about: 'opens and closes in a Euclidean rhythm of any length',
		params: [
			p('steps', 'steps', 2, 24, 16, { step: 1, rand: [5, 16] }),
			p('hits', 'hits', 1, 24, 7, { step: 1, rand: [3, 9] }),
			choice('rate', 'rate', ['1/4', '1/8', '1/8t', '1/16', '1/32'], '1/16', { randWeights: [0, 1, 1, 6, 1] }),
			p('length', 'length', 0.05, 1, 0.55, { rand: [0.3, 0.9] }),
			p('depth', 'depth', 0, 1, 0.8, { rand: [0.5, 1] }),
			p('soft', 'soft', 0, 1, 0.3, { rand: [0.1, 0.6] }),
		],
	},
	ring: {
		name: 'ring',
		about: 'multiplies the sound by a harmonic of the base, or by the sub itself',
		params: [
			choice('harmonic', 'by', ['sub', '1/2', '1', '3', '5', '7', '9'], '1', { randWeights: [2, 1, 3, 3, 1, 3, 1] }),
			p('octave', 'octave', 0, 4, 1, { step: 1, rand: [0, 3] }),
			p('spread', 'spread', 0, 1, 0.5, { rand: [0.2, 1] }),
			p('mix', 'mix', 0, 1, 0.35, { rand: [0.15, 0.5] }),
		],
	},
	smear: {
		name: 'smear',
		about: 'washes a sound into a soft cloud without an echo',
		params: [
			p('size', 'size', 0, 1, 0.5, { rand: [0.25, 0.9] }),
			p('feedback', 'length', 0, 1, 0.45, { rand: [0.2, 0.75] }),
			p('tone', 'tone', 0, 1, 0.5, { rand: [0.3, 0.7] }),
			p('mix', 'mix', 0, 1, 0.45, { rand: [0.25, 0.65] }),
		],
	},
	scatter: {
		name: 'scatter',
		about: 'catches grains of the sound and throws them around, some reversed',
		params: [
			p('size', 'size', 0, 1, 0.4, { rand: [0.15, 0.8] }),
			p('density', 'density', 0, 1, 0.4, { rand: [0.2, 0.7] }),
			p('pitch', 'pitch', 0, 1, 0.4, { rand: [0, 0.9] }),
			p('reverse', 'reverse', 0, 1, 0.3, { rand: [0, 0.7] }),
			p('spray', 'spray', 0, 1, 0.4, { rand: [0.1, 0.8] }),
			p('width', 'width', 0, 1, 0.8, { rand: [0.5, 1] }),
			p('mix', 'mix', 0, 1, 0.4, { rand: [0.25, 0.6] }),
		],
	},
	tape: {
		name: 'tape',
		about: 'an old machine in a warm room: slow lean, soft highs, small losses',
		params: [
			p('age', 'age', 0, 1, 0.4, { rand: [0.2, 0.75] }),
			p('warmth', 'warmth', 0, 1, 0.4, { rand: [0.2, 0.7] }),
			p('losses', 'losses', 0, 1, 0.3, { rand: [0.05, 0.6] }),
			p('tone', 'tone', 0, 1, 0.5, { rand: [0.25, 0.65] }),
			p('mix', 'mix', 0, 1, 1, { rand: [0.75, 1] }),
		],
	},
	slip: {
		name: 'slip',
		about: 'now and then a moment repeats, turns back, or sinks, and the music closes over it',
		params: [
			p('often', 'how often', 0, 1, 0.35, { rand: [0.15, 0.6] }),
			choice('kind', 'kind', ['mixed', 'repeat', 'sink', 'back', 'above'], 'mixed', { randWeights: [6, 2, 1, 1.5, 1.5] }),
			p('length', 'length', 0, 1, 0.4, { rand: [0.15, 0.8] }),
			p('smooth', 'smooth', 0, 1, 0.55, { rand: [0.4, 0.9] }),
			p('mix', 'mix', 0, 1, 0.8, { rand: [0.55, 0.95] }),
		],
	},
};

// New effects go at the end: share links store an effect by its position here.
export const EFFECT_ORDER = ['resonator', 'shifter', 'filter', 'drive', 'chorus', 'lofi', 'tremolo', 'pump', 'squash', 'phaser', 'gate', 'ring', 'smear', 'scatter', 'tape', 'slip'];

export function effectDefaults(type) {
	const out = {};
	for (const param of EFFECTS[type]?.params || []) out[param.id] = param.default;
	return out;
}

// Rate choices shared by effects, in beats per cycle. Each is the period of a
// valid harmonic rate.
export const RATE_BEATS = { '1/2': 2, '1/4': 1, '1/8': 0.5, '1/8t': 1 / 3, '1/16': 0.25, '1/32': 0.125 };

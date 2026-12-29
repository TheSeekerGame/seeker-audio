// The surprise button: makes a whole song from a seed, a style, and a base.
//
// The same three always give the same song, which is what short share links rely
// on. Any change that alters what generateComposition returns must increment
// GENERATOR_VERSION; links also carry a fingerprint of the song, so a link that
// can no longer be rebuilt says so instead of playing something else.

import { Rng, randomSeed } from './rng.js';
import { MOODS, moodById } from './moods.js';
import { normalizePalette, nearestTempo, isValidTempo, tempoBpm, indexFrequency, FUNDAMENTAL_HZ } from './tuning.js';
import { INSTRUMENTS, EFFECTS } from './instruments.js';
import { newComposition, newLayer, newEffect, cleanPattern, cleanComposition, LAYER_COLORS, MAX_LAYERS, MAX_STEPS, isDrums } from './state.js';
import { buildChord, chooseProgression, harmonyContext } from './harmony.js';
import { drumPattern, kickBeats, percPattern, melodyPattern, arpPattern, callPattern, bassPattern, addSlides, chordPattern, dronePattern, texturePattern, rattlePattern, tidePattern, farPattern, glintPattern, steppingBass } from './patterns.js';
import { STYLES, STYLE_ORDER, ROLE_ENGINES, ROLE_SOUND, STYLE_SOUND, BASS_SOUND, ROLE_EFFECTS, STYLE_EFFECTS, GROUNDS, SILKEN, RATTLE_MODES, RATTLE_SOUND } from './styles.js';

export { STYLES, STYLE_ORDER };

// V1's site made versions 1 and 2. Version 3 is kept whole in gen3/, for its links.
// Version 5 is version 4 and one more step (see later), so it makes both.
export const GENERATOR_VERSION = 5;

const round2 = (x) => Math.round(x * 100) / 100;

// --- Sounds ----------------------------------------------------------------------

function drawParam(param, rng, override) {
	if (param.type === 'choice') {
		if (Array.isArray(override)) return rng.weighted(override);
		const weights = param.randWeights || param.options.map(() => 1);
		return rng.weighted(param.options.map((o, i) => [o, weights[i]]));
	}
	const [lo, hi] = override || param.rand || [param.min, param.max];
	let value = param.curve === 'exp' ? lo * (hi / lo) ** rng.next() : rng.range(lo, hi);
	value = param.step ? Math.round(value / param.step) * param.step : Math.round(value * 1000) / 1000;
	return Math.min(param.max, Math.max(param.min, value));
}

// Percussion is crisp in one song and deep in the next; more often deep. Hats follow
// a rule of their own: struck as ever, or swelling, soft, and as wide as they go.
const drawDepth = (rng) => (rng.chance(0.32) ? [0, 0.12] : [0.3, 0.85]);
function drawHats(rng, depth) {
	return rng.chance(depth[1] > 0.5 ? 0.8 : 0.5) ? { smooth: [0.55, 1], width: [0.72, 0.92] } : { smooth: [0, 0] };
}

export function randomParams(engine, rng, role, styleId) {
	const out = {};
	let ranges = { ...(ROLE_SOUND[engine]?.[role] || {}), ...(STYLE_SOUND[engine]?.[styleId] || {}) };
	// A style's short stabs are for its chords; its drones keep their long swells.
	if (role === 'drone' || role === 'texture') ranges = { ...ranges, ...(ROLE_SOUND[engine]?.[role] || {}) };
	const style = STYLES[styleId];
	if (engine === 'bass') {
		const model = rng.weighted(style?.bass.models || INSTRUMENTS.bass.params[0].options.map((m) => [m, m === 'deep' ? 4 : 1]));
		ranges = { ...ranges, ...BASS_SOUND[model], model: [[model, 1]] };
		if (model === 'deep' && rng.chance(0.15)) ranges.glide = [0.02, 0.06];
	}
	if (engine === 'drums' && style) ranges = { ...ranges, style: style.kits, gap: style.gap };
	if (engine === 'drums' || engine === 'perc') ranges = { ...ranges, depth: drawDepth(rng) };
	if (engine === 'drums') ranges = { ...ranges, ...drawHats(rng, ranges.depth) };
	if (engine === 'rattle') {
		const mode = rng.weighted(RATTLE_MODES);
		ranges = { ...ranges, ...RATTLE_SOUND[mode], mode: [[mode, 1]] };
	}
	for (const param of INSTRUMENTS[engine].params) out[param.id] = drawParam(param, rng, ranges[param.id]);
	return out;
}

export function randomEffectParams(type, rng) {
	const out = {};
	for (const param of EFFECTS[type].params) out[param.id] = drawParam(param, rng);
	return out;
}

function addEffects(layer, rng, styleId) {
	const options = [...(STYLE_EFFECTS[styleId]?.[layer.role] || []), ...(ROLE_EFFECTS[layer.role] || [])];
	const most = layer.role === 'texture' || layer.role === 'drone' ? 2 : 1;
	for (const [type, p] of options) {
		// The dice are rolled for every option, so one more effect in the list never
		// changes what comes after it.
		const lucky = rng.chance(p);
		const params = randomEffectParams(type, rng);
		if (!lucky || layer.fx.length >= most || layer.fx.some((f) => f.type === type)) continue;
		const fx = newEffect(type);
		fx.params = params;
		if (type === 'filter') {
			fx.params.sweep = round2(rng.range(0.25, 0.7));
			fx.params.position = round2(rng.range(-0.5, 0.05));
		}
		layer.fx.push(fx);
	}
}

// --- Patterns ----------------------------------------------------------------------

// The chord a song implies: taken from its chords layer if it has one.
function impliedChord(comp, rng) {
	const chords = comp.layers.find((l) => l.role === 'chords' && l.pattern.notes.length);
	if (chords) {
		const first = Math.min(...chords.pattern.notes.map((x) => x[0]));
		const rows = chords.pattern.notes.filter((x) => x[0] === first).map((x) => x[1]);
		if (rows.length >= 2) return rows.sort((a, b) => a - b);
	}
	return buildChord(comp.palette, 0, 3, rng);
}

function patternFor(role, h, rng, style, { hocket = null, entry = null, engine = null, params = null } = {}) {
	const slow = !!style?.slow;
	switch (role) {
		case 'drums':
			return drumPattern(rng, h.meter !== 4 ? 'seeker' : rng.weighted(style?.grooves || [['deep', 3], ['four', 1], ['minimal', 1]]), h.meter);
		case 'perc':
			return percPattern(h, rng, style?.id === 'ambient' ? { rates: [[2, 2], [3, 1], [1, 1]], busy: 0.3 } : {});
		case 'bass':
			return bassPattern(h, rng, rng.weighted(style?.bass.kinds || [['follow', 1], ['hold', 1], ['orbit', 1]]));
		case 'chords': {
			const kind = rng.weighted(style?.chords || [['swell', 1]]);
			return kind === 'tide' ? tidePattern(h, rng, { voices: rng.int(3, 4) }) : chordPattern(h, rng, kind);
		}
		case 'drone':
			return style?.drone === 'tide' && rng.chance(0.6) ? tidePattern(h, rng, { voices: rng.int(2, 3), low: true }) : dronePattern(h, rng);
		case 'texture':
			return entry?.calm || engine === 'motes' ? glintPattern(h, rng) : texturePattern(h, rng);
		case 'rattle':
			return rattlePattern(h, rng, { steady: ['paper', 'shadow'].includes(params?.mode) });
		case 'arp':
			return arpPattern(h, rng, {
				rates: slow ? [[2, 3], [3, 1.5], [4, 1]] : [[4, 5], [2, 2.5], [3, 2.5], [5, 0.4]],
				busy: entry?.sparse || slow ? rng.range(0.2, 0.42) : 0.5,
				odd: 0.8,
				kinds: [['skip', 3], ['pedal', 1.5], ['walk', 3], ['down', 0.7]],
				avoid: hocket,
			});
		default:
			if (entry?.far || (engine === 'felt' && rng.chance(slow ? 0.6 : 0.35))) return farPattern(h, rng);
			return (style?.melody === 'call' && rng.chance(0.8)) || (engine === 'matter' && rng.chance(0.7)) ? callPattern(h, rng) : melodyPattern(h, rng, { slow });
	}
}

export function generatePattern(comp, layer, rng = new Rng(), styleId = comp.style) {
	const role = layer.engine === 'drums' ? 'drums' : layer.engine === 'perc' ? 'perc' : layer.role;
	const chord = role === 'chords' ? buildChord(comp.palette, 0, rng.pick([3, 3, 4]), rng) : impliedChord(comp, rng);
	const h = harmonyContext(comp.palette, chord, styleId, rng);
	h.meter = comp.meter || 4;
	const drums = comp.layers.find((l) => l.engine === 'drums' && l !== layer);
	if (drums) h.kicks = kickBeats(drums.pattern);
	const pattern = patternFor(role, h, rng, STYLES[styleId], { engine: layer.engine, params: layer.params });
	if (layer.engine === 'bass' && layer.params.glide > 0.001) addSlides(pattern, rng);
	return cleanPattern(pattern, isDrums(layer));
}

// Moves a layer by octaves until every note it can play, under every harmony
// shift, sits where its role is heard well.
const REGISTER = { bass: [28, 400], drone: [55, 800], chords: [110, 1500], arp: [130, 2600], melody: [170, 2800], texture: [130, 2600] };

export function fitRegister(comp, layer) {
	if (isDrums(layer) || !layer.pattern.notes.length || layer.engine === 'rattle') return layer;
	const n = comp.palette.length;
	const shifts = layer.follow ? comp.harmony : [0];
	const [low, high] = REGISTER[layer.role] || [40, 4200];
	const range = (octave) => {
		let lo = Infinity;
		let hi = 0;
		for (const note of layer.pattern.notes) {
			for (const s of shifts) {
				const f = indexFrequency(comp.palette, note[1] + s + octave * n, comp.root, comp.base);
				lo = Math.min(lo, f);
				hi = Math.max(hi, f);
			}
		}
		return [lo, hi];
	};
	for (let guard = 0; guard < 6; guard++) {
		const [lo, hi] = range(layer.octave);
		if (lo < low && hi * 2 <= high * 1.4 && layer.octave < 3) layer.octave++;
		else if (hi > high && lo / 2 >= low * 0.7 && layer.octave > -3) layer.octave--;
		else break;
	}
	return layer;
}

export function generateHarmony(comp, rng = new Rng()) {
	const bars = rng.weighted([[1, 3], [2, 3], [4, 3]]);
	return chooseProgression(comp.palette, impliedChord(comp, rng), bars, rng);
}

// Octave for a role's patterns given the composition root: bass sits on the base
// and drones an octave above it whatever the root; melodic parts follow the root
// but never drop below four times the base.
export function roleOctave(role, root) {
	switch (role) {
		case 'bass':
			return -root;
		case 'drone':
			return 1 - root;
		case 'melody':
		case 'arp':
		case 'texture':
			return Math.max(0, 2 - root);
		default:
			return 0;
	}
}

export function pickEngine(role, rng, styleId) {
	const entry = STYLES[styleId]?.layers.find((l) => l.role === role);
	return rng.weighted(entry?.engines || ROLE_ENGINES[role] || ROLE_ENGINES.melody);
}

// Gentle variation: moves, adds, or drops a note or two, keeping the pattern's shape.
export function evolvePattern(comp, layer, rng = new Rng()) {
	const pattern = layer.pattern;
	const notes = pattern.notes.map((x) => x.slice());
	const n = comp.palette.length;
	const drums = isDrums(layer);
	const occupied = (step, row) => notes.some((x) => x[0] === step && x[1] === row);
	const changes = rng.int(1, 2);
	for (let c = 0; c < changes; c++) {
		const roll = rng.next();
		if (notes.length && roll < 0.45) {
			const note = rng.pick(notes);
			if (drums) note[3] = round2(Math.min(1, Math.max(0.2, note[3] + rng.range(-0.2, 0.2))));
			else {
				const row = note[1] + rng.pick([-1, 1, -2, 2]);
				if (row >= -2 * n && row <= 3 * n && !occupied(note[0], row)) note[1] = row;
			}
		} else if (roll < 0.7 && notes.length > 2) {
			// Never the kick on the first beat: it holds everything together.
			const candidates = notes.filter((x) => (drums ? !(x[0] === 0 && x[1] === 0) : x[0] % pattern.rate !== 0));
			const victim = rng.pick(candidates.length ? candidates : notes);
			notes.splice(notes.indexOf(victim), 1);
		} else if (notes.length) {
			const source = rng.pick(notes);
			const step = (source[0] + rng.pick([1, 2, -1, Math.max(1, Math.round(pattern.rate))])) % pattern.length;
			const row = drums ? source[1] : source[1] + rng.pick([0, 1, -1, 2]);
			if (step >= 0 && !occupied(step, row)) notes.push([step, row, 1, round2(rng.range(0.45, 0.75)), rng.chance(0.4) ? 0.75 : 1]);
		}
	}
	return cleanPattern({ ...pattern, notes }, drums);
}

// --- The mix's starting point --------------------------------------------------------

// Where each role sits in the stereo field. Levels come from the automatic mix
// (js/audio/automix.js), so every layer starts near the default volume.
const ROLE_PAN = { drone: 0, chords: 0, melody: 0.12, arp: -0.24, bass: 0, texture: 0, drums: 0, perc: 0.28, rattle: 0 };

// How deeply the kick and snare carve each role, sample by sample.
const SIDECHAIN = { bass: [0.9, 1], chords: [0.6, 0.9], drone: [0.55, 0.85], texture: [0.6, 0.95], arp: [0.35, 0.65], melody: [0.2, 0.45], perc: [0.25, 0.5], rattle: [0.4, 0.75] };

export function sidechainFor(comp, role, rng) {
	const roll = rng.next();
	if (!comp.layers.some((l) => l.role === 'drums')) return 0;
	const range = SIDECHAIN[role];
	return range ? round2(range[0] + (range[1] - range[0]) * roll) : 0;
}

const ADJECTIVES = ['quiet', 'glass', 'amber', 'distant', 'slow', 'hollow', 'silver', 'warm', 'lunar', 'drifting', 'patient', 'bright', 'deep', 'pale', 'golden', 'still', 'woven', 'tidal', 'faint', 'open', 'ferric', 'velvet', 'radial', 'mineral', 'sunken', 'nocturnal'];
const NOUNS = ['orbit', 'meridian', 'signal', 'garden', 'harbor', 'lantern', 'current', 'field', 'choir', 'engine', 'river', 'archive', 'lattice', 'horizon', 'ember', 'spiral', 'canopy', 'echo', 'season', 'cavern', 'monolith', 'rotor', 'membrane', 'aperture', 'basalt', 'resonance'];

export function randomName(rng) {
	return `${rng.pick(ADJECTIVES)} ${rng.pick(NOUNS)}`;
}

// --- The song's shape -----------------------------------------------------------------

// Sections in which layers come and go. The first is always full, so a surprise
// sounds complete from its first beat. The kinds of section after it:
//   less    a layer or two rests
//   break   the sub is gone, and the small percussion with it: all tension, no weight
//   drop    everything low is back and only the low is here
//   air     no drums and no bass at all
const PLANS = [['full less break drop', 3], ['full less break full', 3], ['full less air drop', 2], ['full drop', 1], ['full', 1.2]];
const BEDS = new Set(['chords', 'texture', 'melody', 'arp']);

// Lets the sections of some songs stand on different grounds: 32 Hz, then 36, then
// 32 again, at one tempo, so the sections themselves play a slow melody.
function setGrounds(comp, rng, style) {
	const often = rng.chance(GROUNDS.often[style.id] ?? GROUNDS.rarely);
	const tones = rng.weighted(GROUNDS.steps);
	const stays = rng.chance(GROUNDS.stays);
	if (!often) return;
	// A harmony that already moves is enough by itself.
	if (comp.harmony.length > 2) return;
	Object.assign(comp.form, { bars: 4, tones: tones.slice(), ground: stays });
}

// What generator 5 does to a song of generator 4, with dice of its own, so that a
// link of either is made by the same code.
function later(comp, rng) {
	const bass = comp.layers.find((l) => l.engine === 'bass');
	const silken = rng.chance(SILKEN[comp.style] ?? 0.2);
	if (!bass || !silken) return;
	for (const param of INSTRUMENTS.bass.params) bass.params[param.id] = drawParam(param, rng, BASS_SOUND.silk[param.id]);
	bass.params.model = 'silk';
	if (!rng.chance(0.55)) return;
	// The bass sings only where nothing else moves the ground.
	const still = comp.harmony.length > 1 || (comp.form.tones?.length > 1 && !comp.form.ground);
	bass.pattern = cleanPattern(steppingBass(comp.palette, rng, comp.meter, { still }), false);
	bass.gate = 0.82;
}

function shapeSong(comp, rng, style, calm = new Set()) {
	const plan = rng.weighted(style.plans || PLANS).split(' ');
	const bars = comp.meter > 6 ? rng.weighted([[8, 2], [4, 3]]) : rng.weighted([[8, 5], [4, 1]]);
	comp.form = { bars, count: plan.length, fills: rng.chance(style.fills ?? 0.7) };
	setGrounds(comp, rng, style);
	const layers = comp.layers;
	const full = (1 << plan.length) - 1;
	const sections = layers.map(() => full);
	plan.forEach((kind, s) => {
		const rest = (test) => layers.forEach((l, i) => test(l, i) && (sections[i] &= ~(1 << s)));
		const chosen = rng.shuffle(layers.map((_, i) => i));
		const drumsRest = rng.chance(0.4);
		// Glitches belong where there is room for them.
		if (kind === 'full' || kind === 'drop') rest((l) => calm.has(l) && plan.length > 1 && plan.some((k) => k !== 'full' && k !== 'drop'));
		if (kind === 'less') {
			let left = layers.length > 5 ? 2 : 1;
			for (const i of chosen) {
				if (!left || layers[i].role === 'drums' || layers[i].role === 'bass' || calm.has(layers[i])) continue;
				sections[i] &= ~(1 << s);
				left--;
			}
		} else if (kind === 'break') rest((l) => ['bass', 'perc', 'rattle'].includes(l.role) || (drumsRest && l.role === 'drums'));
		else if (kind === 'air') rest((l) => ['bass', 'perc', 'rattle', 'drums'].includes(l.role));
		else if (kind === 'drop') {
			// One of the beds stays, so the drop is never bare.
			const beds = chosen.filter((i) => BEDS.has(layers[i].role) && !calm.has(layers[i]));
			const kept = layers.some((l) => l.role === 'drone') ? -1 : beds[0];
			rest((l, i) => BEDS.has(l.role) && i !== kept);
		}
	});
	// No section is ever silent.
	for (let s = 0; s < plan.length; s++) if (!sections.some((x) => (x >> s) & 1)) sections.forEach((_, i) => (sections[i] |= 1 << s));
	layers.forEach((l, i) => (l.sections = sections[i] === full || !sections[i] ? -1 : sections[i]));
}

// A chord that is gone after a step or two has no time to swell.
function suitStabs(layer) {
	if (layer.pattern.rate < 2 || !layer.pattern.notes.length || layer.pattern.notes.some((x) => x[2] > 2)) return;
	const { params } = layer;
	if ('attack' in params) params.attack = Math.min(params.attack, 0.02 + params.attack * 0.02);
	if ('open' in params) params.open = Math.min(params.open, 0.05 + params.open * 0.05);
	if ('release' in params) params.release = Math.min(params.release, 0.3 + params.release * 0.2);
}

// --- Compositions ----------------------------------------------------------------------

// A surprise never uses every layer there is.
const MOST = MAX_LAYERS - 1;

// Draws a style, favouring the ones that suit the taste described in styles.js.
export function pickStyle(rng) {
	return rng.weighted(STYLE_ORDER.map((id) => [id, STYLES[id].weight]));
}

export function generateComposition(seed = randomSeed(), styleId = null, base = FUNDAMENTAL_HZ, version = GENERATOR_VERSION) {
	const rng = new Rng(seed);
	const drawn = pickStyle(rng);
	const style = STYLES[styleId] || STYLES[drawn];
	const comp = newComposition(base);
	const mood = moodById(rng.weighted(style.moods)) || MOODS[0];
	comp.mood = mood.id;
	comp.palette = normalizePalette(mood.harmonics);
	comp.root = rng.weighted(style.roots);
	// A tempo given as a ratio is a share of the base and moves with it.
	const ratio = style.tempos && rng.weighted(style.tempos);
	comp.tempo = ratio ? (isValidTempo(ratio, comp.base) ? ratio.slice() : nearestTempo(tempoBpm(ratio, comp.base), comp.base)) : nearestTempo(rng.range(style.tempo[0], style.tempo[1]), comp.base);
	comp.meter = style.meters ? rng.weighted(style.meters) : 4;
	comp.swing = style.swing ? round2(rng.range(style.swing[0], style.swing[1])) : 0;
	comp.style = style.id;
	comp.origin = { v: version, seed: seed >>> 0, style: STYLES[styleId] ? styleId : null, base: comp.base };
	comp.name = randomName(rng);

	const chord = buildChord(comp.palette, 0, rng.pick([3, 3, 4]), rng);
	const h = harmonyContext(comp.palette, chord, style.id, rng);
	h.meter = comp.meter;
	comp.harmony = chooseProgression(comp.palette, chord, rng.weighted(style.bars), rng);

	const chosen = style.layers.filter((entry) => rng.chance(entry.p));
	for (const entry of style.layers) {
		if (chosen.length >= 4) break;
		if (!chosen.includes(entry)) chosen.push(entry);
	}
	chosen.sort((a, b) => style.layers.indexOf(a) - style.layers.indexOf(b));
	// A rattle needs a sub to shake it.
	const list = chosen.filter((e) => e.role !== 'rattle' || chosen.some((x) => x.role === 'bass'));
	// Room to breathe: one layer too many is left out, wherever it stands.
	while (list.length > MOST) list.splice(rng.int(3, list.length - 1), 1);

	const used = new Set();
	const calm = new Set();
	let figure = null;
	list.forEach((entry, index) => {
		let engine = rng.weighted(entry.engines);
		// Two layers rarely share an instrument.
		const fresh = entry.engines.filter(([e]) => !used.has(e));
		const again = rng.weighted(fresh.length ? fresh : entry.engines);
		if (used.has(engine) && fresh.length) engine = again;
		used.add(engine);
		const { role } = entry;
		const layer = newLayer(engine, role, index % LAYER_COLORS.length);
		layer.octave = roleOctave(role, comp.root);
		layer.params = randomParams(engine, rng, role, style.id);
		const pattern = patternFor(role, h, rng, style, { hocket: entry.hocket ? figure : null, entry, engine, params: layer.params });
		if (role === 'arp' && pattern.mask) figure = { rate: pattern.rate, length: pattern.mask.length, mask: pattern.mask };
		if (role === 'drums') h.kicks = kickBeats(pattern);
		if (engine === 'bass' && layer.params.glide > 0.001) addSlides(pattern, rng);
		layer.pattern = cleanPattern(pattern, isDrums(layer));
		if (role === 'chords') suitStabs(layer);
		if (entry.calm && style.layers.some((e) => e.role === 'drums' && e.p > 0.5)) calm.add(layer);
		// Beds often hold still while the bass moves under them.
		const still = rng.chance(0.3);
		if ((role === 'chords' || role === 'arp') && comp.harmony.length > 1 && still) layer.follow = false;
		layer.volume = round2(0.75 * rng.range(0.94, 1.05));
		layer.pan = round2(ROLE_PAN[role] * (rng.chance(0.5) ? 1 : -1) + (role === 'bass' || role === 'drums' || role === 'rattle' ? 0 : rng.range(-0.1, 0.1)));
		const share = { bass: 0.12, drums: 0.4, perc: 0.95, rattle: 0.45, drone: 0.9 }[role] ?? 1;
		layer.space = round2(Math.min(1, rng.range(style.space[0], style.space[1]) * share));
		const echo = { melody: [0.2, 0.55], arp: [0.15, 0.5], perc: [0.1, 0.5], chords: [0, 0.2], texture: [0, 0.2] }[role];
		const thrown = rng.next();
		layer.echo = echo ? round2(echo[0] + (echo[1] - echo[0]) * thrown) : 0;
		if (pattern.whole) layer.space = round2(layer.space * (role === 'bass' ? 1 : 0.9));
		layer.gate = { texture: 1, drone: 1, chords: 0.95, rattle: 1, arp: round2(rng.range(0.4, 0.85)), bass: 0.94 }[role] ?? 0.85;
		if (pattern.whole) layer.gate = 1;
		if (role === 'chords' && layer.pattern.rate === 4 && layer.pattern.notes.every((x) => x[2] <= 2)) {
			layer.gate = round2(rng.range(0.4, 0.7));
			layer.echo = round2(rng.range(0.35, 0.65));
		}
		addEffects(layer, rng, style.id);
		fitRegister(comp, layer);
		comp.layers.push(layer);
	});

	for (const layer of comp.layers) layer.sidechain = sidechainFor(comp, layer.role, rng);
	shapeSong(comp, rng, style, calm);
	comp.space = {
		kind: rng.weighted(style.spaces),
		size: round2(rng.range(style.space[0] - 0.1, style.space[1])),
		tone: round2(rng.range(0.35, 0.62)),
		shimmer: rng.chance(0.5) ? round2(rng.range(style.shimmer[0], style.shimmer[1])) : 0,
		clear: round2(rng.range(0.55, 0.9)),
	};
	comp.echo = {
		time: rng.weighted([[1, 2], [2, 3], [3, 2.5], [4, 1], [5, 0.7]]),
		feedback: round2(rng.range(0.3, 0.6)),
		tone: round2(rng.range(0.3, 0.55)),
	};
	if (version > 4) later(comp, new Rng((seed ^ 0x5bd1e995) >>> 0));
	return cleanComposition(comp);
}

export { MAX_STEPS };

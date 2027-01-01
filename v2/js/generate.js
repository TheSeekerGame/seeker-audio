// The surprise button: makes a whole song from a seed, a style, and a base.
//
// The same three always give the same song, which is what short share links rely
// on. Any change that alters what generateComposition returns must increment
// GENERATOR_VERSION; links also carry a fingerprint of the song, so a link that
// can no longer be rebuilt says so instead of playing something else.

import { Rng, randomSeed } from './rng.js';
import { MOODS, moodById } from './moods.js';
import { normalizePalette, nearestTempo, isValidTempo, tempoBpm, indexFrequency, FUNDAMENTAL_HZ } from './tuning.js';
import { INSTRUMENTS, EFFECTS, drumRows } from './instruments.js';
import { moodFor, newComposition, newLayer, newEffect, cleanPattern, cleanComposition, LAYER_COLORS, MAX_LAYERS, MAX_STEPS, isDrums, clone, newId } from './state.js';
import { buildChord, chooseProgression, harmonyContext } from './harmony.js';
import { drumPattern, kickBeats, percPattern, arpPattern, callPattern, bassPattern, addSlides, chordPattern, rattlePattern, tidePattern, steppingBass, phrasePattern, closerPhrase, lonePattern, groundPattern, settledPattern, hazePattern, flawPattern, hangingPattern, enteringPattern, slotsPattern, omenPattern, withoutTones, pedalPattern, sparkPattern, weavePattern, linePattern, movingBass, writtenOut, movesIn } from './patterns.js';
import { makePlan, composeLine, composeAnswer, tuneIn, bedOver, settleOver, bassPlace, chordPlace } from './lines.js';
import { STYLES, STYLE_ORDER, ROLE_ENGINES, ROLE_SOUND, STYLE_SOUND, BASS_SOUND, ROLE_EFFECTS, STYLE_EFFECTS, STILL_EFFECTS, GROUNDS, SILKEN, RATTLE_MODES, RATTLE_SOUND, TEMPERS, LIT, LIGHT, RUNS, NOCTURNES, BEATEN, SPARKS, SLOW_LINE, HARD, SOFT_SPARKS, SOFT_SLOW_LINE, APART, LINE_KINDS, MOVES, LINE_WAVES, TEMPERS_NOW, widen } from './styles.js';

export { STYLES, STYLE_ORDER };

// V1's site made versions 1 and 2. Version 3 is kept whole in gen3/, and versions 4
// and 5 in gen5/, for their links. Version 6 is about how little happens: a ground that
// moves slowly, air, and once in a while a few notes from far away. Version 7 is the same
// generator with one more question at the start: how dark the song is. Where the answer
// is `dark`, it writes what version 6 would; asked for version 6 it never asks, so those
// links need no copy. Version 8 asks, with dice of its own, whether a line runs through
// the song, whether it stands on two basses, and whether it may use the newer kits,
// grooves, and basses; where all three answers are no, it writes what version 7 would.
// Version 9 draws the line, the harmony under it, and the newer kits and basses each by
// itself, and writes every note where it sounds: the harmony strip is left at rest, for
// the listener to move by hand. Version 10 has lines that lean in and take their leave.
// Version 11 composes a song with a line from a plan of its harmony (lines.js), so that the
// line, the bass, and the bed belong together; all other songs are as version 10 has them.
// Whatever changes a song from here on must leave all of these as they are.
export const GENERATOR_VERSION = 11;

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

// The temper of a song at hand: what its palette says.
export function temperOf(comp) {
	const mood = moodFor(comp.palette)?.id;
	return ['open', 'amber', 'clear', 'nocturne'].includes(mood) ? TEMPERS_NOW[mood] : null;
}

export function randomParams(engine, rng, role, styleId, temper = null, { style = widen(STYLES[styleId]), over = null } = {}) {
	const out = {};
	let ranges = { ...(ROLE_SOUND[engine]?.[role] || {}), ...(STYLE_SOUND[engine]?.[styleId] || {}) };
	// A style's short stabs are for its chords; its drones keep their long swells.
	if (role === 'drone' || role === 'texture') ranges = { ...ranges, ...(ROLE_SOUND[engine]?.[role] || {}) };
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
	if (temper) ranges = { ...ranges, ...(LIT[engine]?.[role] || {}) };
	if (temper && engine === 'strand') ranges = { ...ranges, tone: temper.tones[role], color: temper.light };
	if (over) ranges = { ...ranges, ...over };
	for (const param of INSTRUMENTS[engine].params) out[param.id] = drawParam(param, rng, ranges[param.id]);
	return out;
}

export function randomEffectParams(type, rng, ranges = {}) {
	const out = {};
	for (const param of EFFECTS[type].params) out[param.id] = drawParam(param, rng, ranges[param.id]);
	return out;
}

function addEffects(layer, rng, styleId) {
	const options = [...(STYLE_EFFECTS[styleId]?.[layer.role] || []), ...(ROLE_EFFECTS[layer.role] || [])];
	const most = layer.role === 'texture' || layer.role === 'drone' ? 2 : 1;
	for (const [type, p] of options) {
		// The dice are rolled for every option, so one more effect in the list never
		// changes what comes after it.
		const lucky = rng.chance(p);
		const params = randomEffectParams(type, rng, ['chords', 'drone', 'texture'].includes(layer.role) ? STILL_EFFECTS[type] : undefined);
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

// The rows of a chord given as harmonics; those the palette does not have are left out.
const rowsOf = (palette, harmonics) => harmonics.map((x) => palette.indexOf(x)).filter((i) => i >= 0);

// What a temper plays differently; everything else is as it is in the dark.
function litPattern(role, h, rng, style) {
	if (role === 'drone') return enteringPattern(h, rng, h.ground);
	if (role !== 'chords') return null;
	const kind = rng.weighted(style?.chords || [['settled', 1]]);
	if (kind === 'dub' || (kind === 'slots' && rng.chance(0.4))) return null;
	return hangingPattern(h, rng, h.chord);
}

// --- Songs written from a plan ---

// Sixteenths, or eighths where those would be a blur.
const lineRate = (bpm) => (bpm > 150 ? 2 : 4);

// How much a song likes each harmonic under it: as often as its light moves there.
function likesOf(ways) {
	const out = {};
	for (const [tones, w] of ways || []) for (const x of new Set(tones)) if (x !== 1) out[x] = (out[x] || 0) + w / 4;
	return out;
}

const bars = (plan) => plan.grounds.map((_, b) => b);

// A bass over the plan: what it is by itself, or one pulse on every beat, on each ground.
function plannedBass(h, rng, kind) {
	const { plan } = h;
	if (!plan.moving && kind === 'drone') return bassPattern(h, rng, kind);
	const beats = plan.bars * plan.meter;
	if (kind === 'drone' && rng.chance(0.3) && beats <= MAX_STEPS) return { rate: 1, length: beats, notes: Array.from({ length: beats }, (_, i) => [i, plan.grounds[Math.floor(i / plan.meter)], 1, i % plan.meter ? 0.85 : 0.9, 1]) };
	return writtenOut(kind === 'drone' ? movingBass(h, rng) : bassPattern(h, rng, kind), bars(plan), plan.meter, { place: bassPlace(plan) });
}

// A bed over it. Struck ones keep their rhythm and take each chord as it comes, but a line
// needs something to lie on, so most of them are held instead.
function plannedBed(h, rng, kind) {
	const { plan } = h;
	const held = rng.chance(0.75);
	if (!held && ['dub', 'stab', 'pulse', 'keys', 'roll'].includes(kind)) return writtenOut(chordPattern({ ...h, chord: plan.voicings[0] }, rng, kind), bars(plan), plan.meter, { bass: false, place: chordPlace(plan) });
	return plan.turning ? bedOver(plan, rng, h.line?.goals) : hangingPattern(h, rng, plan.voicings[0]);
}

function planned(role, h, rng, style, entry) {
	const { plan } = h;
	if (role === 'arp') {
		const line = h.line ? composeAnswer(plan, rng, h.line) : composeLine(plan, rng, entry?.kind === 'spark' ? 'spark' : undefined);
		h.line ||= line;
		return line;
	}
	if (role === 'bass') return plannedBass(h, rng, rng.weighted(style?.bass.kinds || [['hold', 1]]));
	if (role === 'chords') return plannedBed(h, rng, rng.weighted(style?.chords || [['settled', 1]]));
	if (role === 'drone') return enteringPattern(h, rng, h.ground);
	return null;
}

// What the other layers of a song stand on and hold, as a plan for one more.
function planAround(comp, layer, rng, chord) {
	const bpm = tempoBpm(comp.tempo, comp.base);
	const meter = comp.meter || 4;
	const n = comp.palette.length;
	const others = comp.layers.filter((l) => l !== layer && l.id !== layer.id && !isDrums(l) && l.pattern.notes.length);
	const bass = layer.role === 'bass' ? layer : others.find((l) => l.role === 'bass');
	const resting = comp.harmony.every((s) => s === 0);
	const own = resting ? bass?.pattern.notes.length && movesIn(bass.pattern, meter, n) : bass?.follow && !layer.follow ? comp.harmony : null;
	const moves = own?.length ? own : [0];
	// A harmony longer than a loop of sixteenths is told in eighths.
	const rate = lineRate(bpm) === 4 && moves.length * meter * 4 > MAX_STEPS ? 2 : lineRate(bpm);
	const held = (layers, count) => Array.from({ length: count }, (_, b) => {
		const tones = new Set();
		for (const l of layers) {
			const { pattern } = l;
			const beats = pattern.length / pattern.rate;
			const aligned = (beats / meter) % 1 === 0 && beats >= meter;
			const at = (b * meter) % beats;
			for (const [s, row, len] of pattern.notes) {
				const from = s / pattern.rate;
				if (!aligned || (from < at + meter && from + len / pattern.rate > at)) tones.add(((row % n) + n) % n);
			}
		}
		return [...tones];
	});
	const beds = others.filter((l) => l.role === 'chords');
	// A line answers the one before it, and is not told what comes after.
	const place = comp.layers.findIndex((l) => l.id === layer.id);
	const lines = others.filter((l) => l.role === 'arp' && (layer.role !== 'arp' || place < 0 || comp.layers.indexOf(l) < place));
	const plan = makePlan(comp.palette, rng, { meter, rate, base: comp.base, chord, moves, against: layer.role === 'chords' && lines.length ? held(lines, moves.length) : null });
	// A bed that is there is the chord.
	const there = beds.length ? held(beds, plan.bars) : null;
	if (there?.some((x) => x.length)) {
		plan.voicings = there.map((x) => (x.length ? x.sort((a, b) => a - b) : plan.voicings[0]));
		plan.turning = there.some((x) => x.join() !== there[0].join());
	}
	return { plan, lines };
}

// A line that runs: in sixteenths, or in eighths where those would be a blur.
function runPattern(h, rng, kind = rng.weighted(LINE_KINDS)) {
	const rate = h.bpm > 150 ? 2 : 4;
	return { line: linePattern, pedal: pedalPattern, spark: sparkPattern, weave: weavePattern }[kind](h, rng, { rate });
}

function patternFor(role, h, rng, style, { entry = null, engine = null, params = null } = {}) {
	const slow = !!style?.slow;
	const own = h.plan && planned(role, h, rng, style, entry);
	if (own) return own;
	const lit = h.ground && litPattern(role, h, rng, style);
	if (lit) return lit;
	switch (role) {
		case 'drums': {
			const pattern = drumPattern(rng, h.meter !== 4 ? (style?.beats && rng.chance(0.35) ? 'tunnel' : 'seeker') : rng.weighted(style?.grooves || [['deep', 3], ['four', 1], ['minimal', 1]]), h.meter);
			return withoutTones(pattern, drumRows(params?.style), rng);
		}
		case 'perc':
			return percPattern(h, rng, slow ? { rates: [[2, 2], [1, 1]], busy: 0.16 } : { rates: [[4, 4], [2, 3], [3, 1]], busy: 0.18 });
		case 'bass': {
			const kind = rng.weighted(style?.bass.kinds || [['follow', 1], ['hold', 1], ['orbit', 1]]);
			return kind === 'drone' && h.moves?.length > 1 ? movingBass(h, rng) : bassPattern(h, rng, kind);
		}
		case 'chords': {
			const kind = rng.weighted(style?.chords || [['settled', 2], ['swell', 1]]);
			if (kind === 'settled') return settledPattern(h, rng);
			if (kind === 'slots') return slotsPattern(h, rng, { voices: slow ? rng.pick([3, 3, 4]) : rng.pick([2, 3, 3]), swell: params?.attack ?? 4 });
			return kind === 'tide' ? tidePattern(h, rng, { voices: rng.int(2, 3), calm: !slow }) : chordPattern(h, rng, kind);
		}
		case 'drone':
			return style?.drone === 'tide' && rng.chance(0.5) ? tidePattern(h, rng, { voices: rng.int(2, 3), low: true }) : groundPattern(h, rng);
		case 'texture':
			if (entry?.calm || engine === 'motes') return flawPattern(h, rng, slow ? { every: [6, 15] } : {});
			if (engine === 'omen') return omenPattern(h, rng);
			if (entry?.far || engine === 'sheet' || engine === 'call' || (engine === 'bells' && h.ground)) return lonePattern(h, rng, { every: [17, 42], hold: engine === 'sheet' ? [6, 12] : [4, 8] });
			return hazePattern(h, rng);
		case 'rattle':
			return rattlePattern(h, rng, { steady: ['paper', 'shadow'].includes(params?.mode) });
		case 'arp':
			if (engine === 'saws') return runPattern(h, rng, entry?.kind);
			// The struck ones are only for a layer added by hand.
			return arpPattern(h, rng, { rates: [[2, 3], [3, 1.5], [4, 2]], busy: rng.range(0.2, 0.42), odd: 0.8, kinds: [['skip', 3], ['pedal', 1.5], ['walk', 3], ['down', 0.7]] });
		default:
			if (engine === 'felt' || engine === 'bells' || engine === 'drift') return lonePattern(h, rng, slow ? { every: [13, 30] } : {});
			return rng.weighted((slow ? [['phrase', 3], ['lone', 5]] : [['phrase', 6], ['lone', 3], ['call', 0.7]]).map(([kind, w]) => [() => (kind === 'phrase' ? phrasePattern(h, rng, { pace: slow ? 1.3 : 1 }) : kind === 'lone' ? lonePattern(h, rng) : callPattern(h, rng)), w]))();
	}
}

// Writes the bed and the lines of a song anew, for what else is there by now. `kept` says
// which layers stay as they are.
export function rewriteLines(comp, rng, kept) {
	const lines = comp.layers.filter((l) => l.role === 'arp');
	if (!lines.length) return;
	for (const layer of [...comp.layers.filter((l) => l.role === 'chords'), ...lines]) {
		if (kept(layer)) continue;
		layer.pattern = generatePattern(comp, layer, rng);
		fitRegister(comp, layer);
	}
}

export function generatePattern(comp, layer, rng = new Rng(), styleId = comp.style) {
	const role = layer.engine === 'drums' ? 'drums' : layer.engine === 'perc' ? 'perc' : layer.role;
	const temper = temperOf(comp);
	const chord = temper && role === 'chords' ? rowsOf(comp.palette, rng.weighted(temper.chords)).sort((a, b) => a - b) : role === 'chords' ? buildChord(comp.palette, 0, rng.pick([3, 3, 4]), rng) : impliedChord(comp, rng);
	const h = harmonyContext(comp.palette, chord, styleId, rng);
	if (temper) h.ground = rowsOf(comp.palette, rng.weighted(temper.ground));
	h.meter = comp.meter || 4;
	h.bpm = tempoBpm(comp.tempo, comp.base);
	// Under a harmony at rest a bass may still move, by its own notes. A new one, or a line
	// over it, takes that along.
	const resting = comp.harmony.every((s) => s === 0);
	const bass = role === 'bass' ? layer : comp.layers.find((l) => l.role === 'bass' && l !== layer);
	const own = resting && ['bass', 'arp'].includes(role) && bass?.pattern.notes.length ? movesIn(bass.pattern, h.meter, comp.palette.length) : null;
	if (own) h.moves = own;
	else if (role === 'bass' ? layer.follow : !layer.follow) h.moves = comp.harmony;
	const drums = comp.layers.find((l) => l.engine === 'drums' && l !== layer);
	if (drums) h.kicks = kickBeats(drums.pattern);
	// A new line, a second one, and a bed under a line are written for what is there.
	const among = ['arp', 'chords'].includes(role) && (role === 'arp' || comp.layers.some((l) => l.id !== layer.id && l.role === 'arp'));
	if (among) {
		const { plan, lines } = planAround(comp, layer, rng, chord);
		h.plan = plan;
		if (role === 'arp' && lines.length) h.line = { notes: lines[0].pattern.notes.map((x) => [Math.round((x[0] * plan.rate) / lines[0].pattern.rate), ...x.slice(1)]), tune: tuneIn(plan, lines[0].pattern) };
	}
	const draw = () => patternFor(role, h, rng, widen(STYLES[styleId]), { engine: layer.engine, params: layer.params });
	let pattern = draw();
	// The loose half of a kit stays loose: a second kick would only double the first.
	if (layer.engine === 'drums' && h.kicks?.length && layer.pattern?.notes.length && !layer.pattern.notes.some((x) => x[1] === 0)) {
		const loose = () => pattern.notes.filter((x) => LOOSE_ROWS.has(x[1]));
		for (let i = 0; i < 12 && loose().length < 2; i++) pattern = draw();
		const notes = loose();
		pattern = notes.length ? { ...pattern, notes } : layer.pattern;
	}
	if (layer.engine === 'bass' && layer.params.glide > 0.001) addSlides(pattern, rng);
	if (own && role === 'bass') pattern = writtenOut(cleanPattern(pattern, false), own, h.meter);
	return cleanPattern(pattern, isDrums(layer));
}

// Moves a layer by octaves until every note it can play, under every harmony
// shift, sits where its role is heard well.
const REGISTER = { bass: [28, 400], drone: [55, 800], chords: [110, 1500], arp: [225, 1500], melody: [170, 2800], texture: [130, 2600] };

export function fitRegister(comp, layer, temper = temperOf(comp)) {
	if (isDrums(layer) || !layer.pattern.notes.length || layer.engine === 'rattle') return layer;
	const n = comp.palette.length;
	const shifts = layer.follow ? comp.harmony : [0];
	const [low, high] = temper?.register[layer.role] || REGISTER[layer.role] || [40, 4200];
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

// A harmony that nothing follows would not be heard: the bass does, or else what else sings.
export function letHarmonyMove(comp) {
	const able = comp.layers.filter((l) => !isDrums(l) && !['drone', 'rattle', 'perc'].includes(l.role));
	if (comp.harmony.every((s) => s === 0) || able.some((l) => l.follow)) return;
	const bass = able.filter((l) => l.role === 'bass');
	for (const l of bass.length ? bass : able) l.follow = true;
}

// Writes what the harmony does into the notes and leaves the harmony at rest.
function writeHarmony(comp) {
	for (const layer of comp.layers) {
		if (layer.follow && !isDrums(layer)) layer.pattern = cleanPattern(writtenOut(layer.pattern, comp.harmony, comp.meter, { bass: layer.role === 'bass' }), false);
		layer.follow = false;
	}
	comp.harmony = [0];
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

export function pickEngine(role, rng, styleId, temper = null) {
	if (temper?.engines[role]) return rng.weighted(temper.engines[role]);
	const entry = STYLES[styleId]?.layers.find((l) => l.role === role);
	return rng.weighted(entry?.engines || ROLE_ENGINES[role] || ROLE_ENGINES.melody);
}

// Instruments that end a note when the next begins.
const ONE_AT_A_TIME = ['bass', 'rattle', 'line'];

// Gentle variation: moves, adds, or drops a note or two, keeping the pattern's shape.
// Never puts a note where a longer one already sounds in its row.
export function evolvePattern(comp, layer, rng = new Rng()) {
	const pattern = layer.pattern;
	const notes = pattern.notes.map((x) => x.slice());
	const n = comp.palette.length;
	const drums = isDrums(layer);
	const single = ONE_AT_A_TIME.includes(layer.engine);
	// Whether a note would share its row with another one at any moment.
	const taken = (note, row) => notes.some((x) => x !== note && x[1] === row && x[0] < note[0] + note[2] && note[0] < x[0] + x[2]);
	// Whether long notes fill the loop without a gap. Then it stays so.
	const unbroken = () => notes.some((x) => x[2] > 1) && new Set(notes.flatMap((x) => Array.from({ length: x[2] }, (_, i) => x[0] + i))).size === pattern.length;
	const change = () => {
		const roll = rng.next();
		if (notes.length && roll < 0.45) {
			const note = rng.pick(notes);
			if (drums) note[3] = round2(Math.min(1, Math.max(0.2, note[3] + rng.range(-0.2, 0.2))));
			else {
				const row = note[1] + rng.pick([-1, 1, -2, 2]);
				if (row < -2 * n || row > 3 * n || taken(note, row)) return false;
				note[1] = row;
			}
			return true;
		}
		if (roll < 0.7 && notes.length > 2) {
			// Never the kick on the first beat: it holds everything together.
			const candidates = notes.filter((x) => (drums ? !(x[0] === 0 && x[1] === 0) : x[0] % pattern.rate !== 0));
			const victim = rng.pick(candidates.length ? candidates : notes);
			const held = single && unbroken();
			notes.splice(notes.indexOf(victim), 1);
			if (held) {
				const before = notes.find((x) => x[0] + x[2] === victim[0]);
				const after = notes.find((x) => x[0] === victim[0] + victim[2]);
				if (before) before[2] += victim[2];
				else if (after) {
					after[0] = victim[0];
					after[2] += victim[2];
				}
			}
			return true;
		}
		if (!notes.length) return false;
		const source = rng.pick(notes);
		const step = (source[0] + rng.pick([1, 2, -1, Math.max(1, Math.round(pattern.rate))])) % pattern.length;
		const row = drums ? source[1] : source[1] + rng.pick([0, 1, -1, 2]);
		const note = [step, row, 1, round2(rng.range(0.45, 0.75)), rng.chance(0.4) ? 0.75 : 1];
		if (step < 0 || taken(note, row)) return false;
		if (single) {
			if (notes.some((x) => x[0] === step)) return false;
			// It would end a note that is still held: it takes over the rest of it, always.
			const held = notes.find((x) => x[0] < step && step < x[0] + x[2]);
			if (held) {
				note[2] = held[0] + held[2] - step;
				note[4] = 1;
				held[2] = step - held[0];
			}
		}
		notes.push(note);
		return true;
	};
	let left = rng.int(1, 2);
	for (let tries = 0; left > 0 && tries < 12; tries++) if (change()) left--;
	return cleanPattern({ ...pattern, notes }, drums);
}

// --- The mix's starting point --------------------------------------------------------

// Where each role sits in the stereo field. Levels come from the automatic mix
// (js/audio/automix.js), so every layer starts near the default volume.
const ROLE_PAN = { drone: 0, chords: 0, melody: 0.12, arp: -0.24, bass: 0, texture: 0, drums: 0, perc: 0.28, rattle: 0 };

// How deeply the kick and snare carve each role, sample by sample.
const SIDECHAIN = { bass: [0.9, 1], chords: [0.6, 0.9], drone: [0.55, 0.85], texture: [0.6, 0.95], arp: [0.2, 0.5], melody: [0.2, 0.45], perc: [0.25, 0.5], rattle: [0.4, 0.75] };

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

// A song with drums is told in sections of half a minute, as the music it follows is:
// something arrives or leaves at every line, and no two sections are the same. The first
// has the drums, the sub, the ground, and the notes, so a surprise is complete from its
// first beat. The kinds:
//   full    as the first
//   more    the rest of the kit joins, and the notes have stopped
//   still   only what lies underneath: the notes and one of the beds rest
//   break   the sub is gone, and everything small in the drums with it: all tension, no
//           weight. This is where glitches happen, as the last notes leave
//   drop    everything low is back and only the low is here, with the phrase an octave
//           down if there is one
//   grow    the drop, and the beds and the rest of the kit coming back over it
//   air     no drums and no bass at all
const PLANS = [
	['full more break drop grow air drop', 3],
	['full still break drop grow full air more', 2.5],
	['full break drop grow air full more', 2.5],
	['full more air drop grow break more', 2],
	['full break drop more', 1],
];

// The part of a kit that comes and goes: ghosts, breaths, swells, rides, and shakers. The
// kick, the backbeat, and the closed hats stay.
export const LOOSE_ROWS = new Set([4, 6, 7]);
// With `hat`, an open hat that is the only one stays with the kick.
export function looseKit(layer, color, { hat = false } = {}) {
	const { notes } = layer.pattern;
	const only = hat && !notes.some((x) => x[1] === 3);
	const goes = (x) => LOOSE_ROWS.has(x[1]) && !(only && x[1] === 4);
	const loose = notes.filter(goes);
	if (loose.length < 2 || notes.length - loose.length < 3) return null;
	layer.pattern = { ...layer.pattern, notes: notes.filter((x) => !goes(x)) };
	return { ...clone(layer), id: newId(), color, pattern: { ...layer.pattern, notes: loose } };
}

// Lets the sections of some songs stand on different grounds: 32 Hz, then 36, then
// 32 again, at one tempo, so the sections themselves play a slow melody.
function setGrounds(comp, rng, style) {
	const often = rng.chance(GROUNDS.often[style.id] ?? GROUNDS.rarely);
	const tones = rng.weighted(GROUNDS.steps);
	const stays = rng.chance(GROUNDS.stays);
	// A harmony that already moves is enough by itself.
	if (!often || comp.harmony.length > 1) return;
	Object.assign(comp.form, { tones: tones.slice(), ground: stays });
}

// Some songs with a sub get the silken one, half of those with a line to sing.
function silkenBass(comp, rng, moved = false) {
	const bass = comp.layers.find((l) => l.engine === 'bass');
	if (!bass || !rng.chance(SILKEN[comp.style] ?? 0.3)) return;
	for (const param of INSTRUMENTS.bass.params) bass.params[param.id] = drawParam(param, rng, BASS_SOUND.silk[param.id]);
	bass.params.model = 'silk';
	if (!rng.chance(0.5) || moved) return;
	// The bass sings only where nothing else moves the ground.
	const still = comp.harmony.length > 1 || (comp.form.tones?.length > 1 && !comp.form.ground);
	bass.pattern = cleanPattern(steppingBass(comp.palette, rng, comp.meter, { still }), false);
	bass.gate = 0.82;
}

// calm: layers of glitches. extra: the loose part of the kit. closer: the phrase that
// comes back low after a drop, and phrase, the layer it answers.
function shapeSong(comp, rng, style, { calm = new Set(), extra = null, closer = null, phrase = null, run = null } = {}) {
	const plan = rng.weighted(style.plans || (run ? RUNS.plans : PLANS)).split(' ');
	// A section lasts about half a minute, whatever the tempo.
	const bar = (comp.meter * 60) / tempoBpm(comp.tempo, comp.base);
	comp.form = { bars: [4, 8, 16].find((bars) => bars * bar >= 19) || 16, count: plan.length, fills: rng.chance(style.fills ?? 0.25) };
	setGrounds(comp, rng, style);
	const layers = comp.layers;
	const full = (1 << plan.length) - 1;
	const sections = layers.map(() => full);
	const small = (l) => l.role === 'perc' || l === extra;
	const isBed = (l) => ['chords', 'texture'].includes(l.role) && !calm.has(l);
	const beds = layers.filter(isBed);
	// The low phrase waits for the drop, or for the second half where there is none.
	const dropped = plan.includes('drop') ? plan.indexOf('drop') : Math.ceil(plan.length / 2);
	const quiet = plan.some((k) => k === 'break' || k === 'air');
	// Which bed is missing goes round, so every section has another colour.
	let turn = rng.int(0, 7);
	plan.forEach((kind, s) => {
		const rest = (test) => layers.forEach((l, i) => test(l) && (sections[i] &= ~(1 << s)));
		const drumsRest = rng.chance(run ? 0.75 : 0.35);
		const spare = beds.length > 1 ? beds[turn++ % beds.length] : null;
		// Glitches come where the notes and the sub stop.
		if (kind !== 'break' && kind !== 'air' && quiet) rest((l) => calm.has(l));
		// Once the low phrase has come, it is the one that stays.
		if (closer) rest((l) => (s >= dropped ? l === phrase : l === closer));
		const silent = (l) => l.role === 'melody';
		if (kind === 'full') rest((l) => l === extra || (l === spare && beds.length > 2));
		else if (kind === 'more') rest((l) => silent(l) || l === spare);
		else if (kind === 'still') rest((l) => silent(l) || small(l) || l === spare);
		else if (kind === 'break') rest((l) => ['bass', 'rattle'].includes(l.role) || small(l) || (drumsRest && l.role === 'drums'));
		else if (kind === 'air') rest((l) => ['bass', 'rattle', 'drums'].includes(l.role) || small(l) || silent(l));
		else if (kind === 'drop') {
			// The ground stays; without one, a bed does.
			const kept = layers.some((l) => l.role === 'drone') ? null : beds[0];
			rest((l) => (silent(l) && l !== closer) || (isBed(l) && l !== kept) || (small(l) && s === dropped));
		} else if (kind === 'grow') rest((l) => (silent(l) && closer && l !== closer) || (l === spare && beds.length > 2));
	});
	// The line is there from the start, alone in the breaks, and still there in the drop. It
	// rests once, where the ground is heard without it. Sparks wait until something grows.
	for (const [i, l] of layers.entries()) {
		if (l.role !== 'arp') continue;
		const late = run?.late.has(l);
		const rests = late ? ['full', 'break', 'drop'] : ['still'];
		plan.forEach((kind, s) => rests.includes(kind) && !(late && s === plan.length - 1) && (sections[i] &= ~(1 << s)));
		const rest = Math.max(plan.lastIndexOf('more'), plan.lastIndexOf('air'));
		if (!late && sections[i] === full && rest > 0) sections[i] &= ~(1 << rest);
	}
	// The notes are gone for a third of the song at least.
	const most = Math.max(1, Math.floor((plan.length * 2) / 3));
	layers.forEach((l, i) => {
		if (l.role !== 'melody') return;
		for (let s = plan.length - 1; s > 0 && plan.filter((_, k) => (sections[i] >> k) & 1).length > most; s--) if (plan[s] !== 'break') sections[i] &= ~(1 << s);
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

// A surprise draws no more layers than this; the kit may still be split in two.
const MOST = MAX_LAYERS - 1;

// Where a line stands: in the middle and wide, its echo nearly as loud as itself. Sparks
// are an octave over it, to one side, and shorter.
function placeLine(layer, entry, run, rng, soft) {
	const spark = entry.kind === 'spark';
	layer.gate = round2(spark ? rng.range(soft ? 0.7 : 0.35, soft ? 1 : 0.7) : rng.range(0.42, 0.72));
	layer.echo = round2(spark ? rng.range(0.2, 0.45) : rng.range(0.55, 0.78));
	layer.space = round2(layer.space * rng.range(0.7, 0.95));
	layer.pan = round2(spark ? rng.range(0.2, 0.45) * (rng.chance(0.5) ? 1 : -1) : rng.range(-0.06, 0.06));
	if (spark && layer.octave < 3 && rng.chance(0.6)) layer.octave++;
	if (entry.late) run.late.add(layer);
}

// Draws a style, favouring the ones that suit the taste described in styles.js.
export function pickStyle(rng) {
	return rng.weighted(STYLE_ORDER.map((id) => [id, STYLES[id].weight]));
}

// A style's layers under a temper: other instruments, nothing that leans in backwards,
// and fewer guests.
function litLayers(layers, temper) {
	return layers.filter((e) => e.engines[0][0] !== 'omen').map((e) => {
		if (e.calm) return e;
		if (e.role === 'texture' && (e.far || e.engines[0][0] === 'sheet')) return { ...e, far: true, p: e.p * 0.7, engines: temper.engines.guest };
		// The chord is what makes the temper, so it is nearly always there.
		return temper.engines[e.role] ? { ...e, p: e.role === 'chords' ? Math.max(e.p, 0.92) : e.p, engines: temper.engines[e.role] } : e;
	});
}

// The questions of version 8. They have dice of their own, so asking them changes nothing
// in a song that has none of it.
function askAgain(seed, style) {
	const rng = new Rng((seed ^ 0x5eed0008) >>> 0);
	const run = rng.chance(RUNS.often[style.id] ?? 0.3);
	const kind = rng.weighted(RUNS.kinds);
	const joined = rng.chance(RUNS.joined);
	const light = rng.weighted(RUNS.tempers);
	const two = rng.chance(NOCTURNES);
	const beaten = rng.chance(run ? BEATEN.run : BEATEN.still);
	return { rng, run: run ? { kind, joined, late: new Set() } : null, temper: run ? light : two ? 'nocturne' : null, beaten };
}

// The same since version 9: no answer leans on another.
function askApart(seed, style) {
	const rng = new Rng((seed ^ 0x5eed0009) >>> 0);
	const run = rng.chance(RUNS.often[style.id] ?? 0.3);
	const kind = rng.weighted(LINE_KINDS);
	const joined = rng.chance(RUNS.joined);
	const two = rng.chance(APART.nocturne);
	const moving = rng.chance(APART.moving);
	const beaten = rng.chance(APART.beaten);
	return { rng, run: run ? { kind, joined, late: new Set() } : null, temper: two ? 'nocturne' : null, moving, beaten };
}

// The layers of a song with a line running through it.
function runLayers(layers, run) {
	const { quieter } = RUNS;
	const out = layers.map((e) => {
		const less = e.calm ? quieter.calm : e.far ? quieter.far : e.engines[0][0] === 'omen' ? quieter.omen : quieter[e.role] ?? 1;
		return { ...e, p: e.role === 'chords' ? Math.max(e.p, 0.85) : e.p * less };
	});
	const line = (kind, late) => ({ role: 'arp', p: 1, engines: [['saws', 1]], kind, late });
	// Early enough never to be the one left out.
	out.splice(2, 0, line(run.kind, false), ...(run.joined && run.kind !== 'spark' ? [line('spark', true)] : []));
	return out;
}

// Harmonics the bass stands on, as steps through the palette, each the nearest way.
function movesOf(palette, tones) {
	const n = palette.length;
	const steps = tones.map((x) => palette.indexOf(x));
	return steps.some((i) => i < 0) ? [0] : steps.map((i) => (i > n / 2 ? i - n : i));
}

export function generateComposition(seed = randomSeed(), styleId = null, base = FUNDAMENTAL_HZ, version = GENERATOR_VERSION) {
	const rng = new Rng(seed);
	const drawn = pickStyle(rng);
	const plain = STYLES[styleId] || STYLES[drawn];
	const apart = version > 8;
	const fresh = apart ? askApart(seed, plain) : version > 7 ? askAgain(seed, plain) : null;
	const run = fresh?.run || null;
	const style = fresh?.beaten ? widen(plain) : plain;
	const comp = newComposition(base);
	const light = version > 6 ? rng.weighted(LIGHT[style.id] || LIGHT.usual) : 'dark';
	const temper = (apart ? TEMPERS_NOW : TEMPERS)[fresh?.temper || light] || null;
	const mood = moodById(rng.weighted(temper?.moods || style.moods)) || MOODS[0];
	comp.mood = mood.id;
	comp.palette = normalizePalette(mood.harmonics);
	comp.root = rng.weighted(style.roots);
	// A tempo given as a ratio is a share of the base and moves with it.
	const ratio = style.tempos && rng.weighted(style.tempos);
	comp.tempo = ratio ? (isValidTempo(ratio, comp.base) ? ratio.slice() : nearestTempo(tempoBpm(ratio, comp.base), comp.base)) : nearestTempo(rng.range(style.tempo[0], style.tempo[1]), comp.base);
	const pace = run && RUNS.tempo[style.id];
	if (pace) comp.tempo = nearestTempo(fresh.rng.range(pace[0], pace[1]), comp.base);
	comp.meter = style.meters ? rng.weighted(style.meters) : 4;
	comp.swing = style.swing ? round2(rng.range(style.swing[0], style.swing[1])) : 0;
	if (run && fresh.rng.chance(0.65)) comp.swing = round2(fresh.rng.range(0.08, 0.34));
	comp.style = style.id;
	comp.origin = { v: version, seed: seed >>> 0, style: STYLES[styleId] ? styleId : null, base: comp.base };
	comp.name = randomName(rng);

	const chord = temper ? rowsOf(comp.palette, rng.weighted(temper.chords)).sort((a, b) => a - b) : buildChord(comp.palette, 0, rng.pick([3, 3, 4]), rng);
	const h = harmonyContext(comp.palette, chord, style.id, rng);
	if (temper) h.ground = rowsOf(comp.palette, rng.weighted(temper.ground));
	h.meter = comp.meter;
	h.bpm = tempoBpm(comp.tempo, comp.base);
	comp.harmony = chooseProgression(comp.palette, chord, rng.weighted(style.bars), rng);

	// A bass that moves under a chord which does not.
	const ways = apart ? temper?.moves || (fresh.moving && MOVES[light]) : fresh?.temper && (temper?.moves || (run && RUNS.moves[fresh.temper]));
	if (ways || (fresh?.temper && !apart)) comp.harmony = ways ? movesOf(comp.palette, fresh.rng.weighted(ways)) : [0];
	const moved = (apart ? !!ways : !!fresh?.temper) && comp.harmony.length > 1;
	if (moved || (apart && run && comp.harmony.length > 1)) h.moves = comp.harmony;

	// With a line in it, everything is written from one plan.
	const plan = version > 10 && run ? makePlan(comp.palette, fresh.rng, { meter: comp.meter, rate: lineRate(h.bpm), base: comp.base, chord: h.chord, likes: likesOf(temper?.moves || MOVES[light]) }) : null;
	if (plan) {
		comp.harmony = plan.grounds.slice();
		h.plan = plan;
		const wanted = (h.ground || []).map((r) => r % plan.n).filter((r) => plan.common.includes(r));
		h.ground = wanted.length ? wanted : plan.common.slice(0, 1);
	}

	const lit = temper ? litLayers(style.layers, temper) : style.layers;
	const entries = run ? runLayers(lit, run) : lit;
	const chosen = entries.filter((entry) => rng.chance(entry.p));
	for (const entry of entries) {
		if (chosen.length >= 4) break;
		if (!chosen.includes(entry)) chosen.push(entry);
	}
	chosen.sort((a, b) => entries.indexOf(a) - entries.indexOf(b));
	// A rattle needs a sub to shake it.
	const list = chosen.filter((e) => e.role !== 'rattle' || chosen.some((x) => x.role === 'bass'));
	// Room to breathe: one layer too many is left out, wherever it stands.
	// With a line running, only what is small may go.
	const spare = (e) => e.late || !['drums', 'bass', 'drone', 'chords', 'arp'].includes(e.role);
	while (list.length > MOST) list.splice(run ? list.indexOf(rng.pick(list.filter(spare))) : rng.int(3, list.length - 1), 1);

	// What the song sounds in: the style's own, or the temper's.
	const room = temper || style;
	const used = new Set();
	const calm = new Set();
	let phrase = null;
	list.forEach((entry, index) => {
		let engine = rng.weighted(entry.engines);
		// Two layers rarely share an instrument.
		const fresh = entry.engines.filter(([e]) => !used.has(e));
		const again = rng.weighted(fresh.length ? fresh : entry.engines);
		if (used.has(engine) && fresh.length) engine = again;
		// Strands of different tones are different enough.
		if (engine !== 'strand' && engine !== 'saws') used.add(engine);
		const { role } = entry;
		const layer = newLayer(engine, role, index % LAYER_COLORS.length);
		layer.octave = roleOctave(role, comp.root);
		// Without a sub the ground itself goes down to the base.
		const floor = engine === 'abyss' && !list.some((e) => e.role === 'bass');
		if (floor) layer.octave--;
		const soft = version > 9;
		const spark = soft ? SOFT_SPARKS : { ...HARD, ...SPARKS };
		const slow = soft ? SOFT_SLOW_LINE : { ...HARD, ...SLOW_LINE };
		const over = role !== 'arp' ? null : entry.kind === 'spark' ? spark : { ...(style.slow ? slow : soft ? null : HARD), ...(apart ? LINE_WAVES : null) };
		layer.params = randomParams(engine, rng, role, style.id, temper, { style, over });
		let pattern = patternFor(role, h, rng, style, { entry, engine, params: layer.params });
		if (plan && ['texture', 'melody'].includes(role)) pattern = settleOver(plan, pattern);
		if (role === 'drums') h.kicks = kickBeats(pattern);
		if (engine === 'bass' && layer.params.glide > 0.001) addSlides(pattern, rng);
		layer.pattern = cleanPattern(pattern, isDrums(layer));
		if (role === 'chords') suitStabs(layer);
		if (entry.calm) calm.add(layer);
		if (role === 'melody' && !phrase && pattern.phrase) phrase = layer;
		// Beds often hold still while the bass moves under them.
		const still = rng.chance(0.3);
		if ((role === 'chords' || role === 'arp') && comp.harmony.length > 1 && still) layer.follow = false;
		// Only the bass moves: that is what turns one chord into another.
		if (plan || (moved && role !== 'bass') || (apart && role === 'arp')) layer.follow = false;
		layer.volume = round2(0.75 * rng.range(0.94, 1.05));
		// Nearer the light the soft voices have more in front of them.
		if (temper && role === 'melody' && ['drift', 'wind', 'bells'].includes(engine)) layer.volume = round2(layer.volume * 1.25);
		layer.pan = round2(ROLE_PAN[role] * (rng.chance(0.5) ? 1 : -1) + (role === 'bass' || role === 'drums' || role === 'rattle' ? 0 : rng.range(-0.1, 0.1)));
		const share = { bass: 0.12, drums: 0.4, perc: 0.95, rattle: 0.45, drone: 0.9 }[role] ?? 1;
		layer.space = round2(Math.min(1, rng.range(room.space[0], room.space[1]) * share));
		const echo = { melody: [0.15, 0.5], arp: [0.15, 0.5], perc: [0, 0.35], chords: [0, 0.15], texture: [0, 0.2] }[role];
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
		if (!floor) fitRegister(comp, layer, temper);
		if (role === 'arp') placeLine(layer, entry, run, rng, soft);
		comp.layers.push(layer);
	});

	for (const layer of comp.layers) layer.sidechain = sidechainFor(comp, layer.role, rng);
	// The phrase that will answer from below.
	let closer = null;
	if (phrase && comp.layers.length < MOST && rng.chance(0.55)) {
		closer = { ...newLayer(phrase.engine, 'melody', comp.layers.length % LAYER_COLORS.length), ...clone(phrase), id: newId(), octave: phrase.octave - 1 };
		closer.pattern = cleanPattern(closerPhrase(phrase.pattern, h), false);
		comp.layers.push(closer);
	}
	// The loose half of the kit is a layer of its own, so it can come and go.
	const kit = comp.layers.find((l) => l.engine === 'drums');
	const extra = kit && comp.layers.length < MOST + 1 && rng.chance(0.75) ? looseKit(kit, comp.layers.length % LAYER_COLORS.length, { hat: !!(run || fresh?.beaten) }) : null;
	if (extra) comp.layers.splice(comp.layers.indexOf(kit) + 1, 0, extra);
	shapeSong(comp, rng, style, { calm, extra, closer, phrase, run });
	const kind = rng.weighted(room.spaces);
	comp.space = {
		kind,
		size: round2(rng.range(room.space[0] - 0.1, room.space[1])),
		tone: round2(temper ? rng.range(temper.tone[0], temper.tone[1]) : kind === 'depth' ? rng.range(0.5, 0.8) : rng.range(0.32, 0.55)),
		shimmer: rng.chance(0.5) ? round2(rng.range(room.shimmer[0], room.shimmer[1])) : 0,
		// A room this long should not step back from every sound.
		clear: round2(kind === 'depth' ? rng.range(0.12, 0.35) : rng.range(0.35, 0.75)),
		far: round2(rng.range(room.far?.[0] ?? 0.65, room.far?.[1] ?? 1)),
		tide: round2(rng.range(room.tide[0], room.tide[1])),
	};
	comp.echo = {
		time: rng.weighted([[1, 2], [2, 3], [3, 2.5], [4, 1], [5, 0.7]]),
		feedback: round2(rng.range(0.3, 0.6)),
		tone: round2(rng.range(0.3, 0.55)),
	};
	silkenBass(comp, rng, moved || !!plan);
	// The sub goes where everything goes: the plan is over it.
	if (plan) comp.form.ground = false;
	if (run) {
		// Half of a line is its echo: two steps later, as bright as itself, and close by.
		const line = comp.layers.find((l) => l.role === 'arp');
		comp.echo = { time: line.pattern.rate === 2 ? 4 : plan && line.pattern.notes.every((x) => x[0] % 2 === line.pattern.notes[0][0] % 2) ? 3 : fresh.rng.weighted([[2, 6], [3, 0.8]]), feedback: round2(fresh.rng.range(0.3, 0.5)), tone: round2(fresh.rng.range(0.6, 0.85)) };
		comp.space.far = round2(comp.space.far * 0.5);
		comp.space.tide = round2(comp.space.tide * 0.6);
	}
	if (version > 8) writeHarmony(comp);
	return cleanComposition(comp);
}

export { MAX_STEPS };

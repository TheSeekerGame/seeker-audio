// Patterns: rhythms, lines, and beds, each a loop of steps.
//
// Loops do not have to be a bar long. Three things make cycles run against each
// other here:
//
//   polymeter    a loop of 5, 7, 10, 12, 14 … steps over a straight sixteen
//   polyrhythm   steps of three, five, or seven to the beat
//   isorhythm    a rhythm and a series of pitches of different lengths, turning
//                like two wheels until they meet again (Machaut wrote this way)
//
// All of them are whole-number ratios, so everything meets on a beat eventually.

import { MAX_STEPS } from './state.js';
import { Rng } from './rng.js';
import { indexValue, STEP_RATES } from './tuning.js';
import { scaleRow, nearestIn, openVoicing, intervalComplexity } from './harmony.js';

const vel = (x) => Math.round(Math.min(1, Math.max(0.05, x)) * 100) / 100;

// `hits` spread as evenly as possible over `steps`.
export function euclid(hits, steps, rotate = 0) {
	const out = new Array(steps).fill(false);
	if (hits <= 0) return out;
	for (let i = 0; i < steps; i++) {
		out[(i + rotate) % steps] = Math.floor((i * hits) / steps) !== Math.floor(((i - 1) * hits) / steps) || i === 0;
	}
	return out;
}

const gcd = (a, b) => (b ? gcd(b, a % b) : a);

// Runs a rhythm and a series of rows of different lengths side by side until
// both return to their start, or as long as a pattern can be.
export function isorhythm(mask, colour, accent) {
	const hits = mask.filter(Boolean).length;
	const notes = [];
	if (!hits) return { length: mask.length, notes };
	const turns = Math.min(Math.floor(MAX_STEPS / mask.length), colour.length / gcd(colour.length, hits));
	let k = 0;
	for (let t = 0; t < turns; t++) {
		mask.forEach((on, s) => {
			if (!on) return;
			const row = colour[k % colour.length];
			k++;
			if (row !== null) notes.push([t * mask.length + s, row, 1, accent(t * mask.length + s, k - 1), 1]);
		});
	}
	return { length: turns * mask.length, notes };
}

// Loop lengths that turn against the bar, by steps per beat.
const ODD = { 2: [3, 5, 6, 7, 10, 12, 14], 3: [5, 7, 8, 9, 10, 15], 4: [5, 6, 7, 9, 10, 11, 12, 13, 14, 20], 5: [15, 20], 7: [14, 28], 6: [10, 14, 18], 8: [12, 14, 20, 24] };

function oddLength(rng, rate, lo = 5, hi = 24) {
	const options = (ODD[rate] || ODD[4]).filter((x) => x >= lo && x <= hi);
	return options.length ? rng.pick(options) : rate * 4;
}

// --- Drums -----------------------------------------------------------------------

// Rows: 0 kick, 1 snare, 2 clap, 3 closed hat, 4 open hat, 5 low percussion,
// 6 high percussion, 7 shaker or cymbal.
function kit() {
	const notes = [];
	const add = (step, row, v = 0.8, chance = 1) => {
		const old = notes.find((x) => x[0] === step && x[1] === row);
		if (old) old[3] = Math.max(old[3], vel(v));
		else notes.push([step, row, 1, vel(v), chance]);
	};
	const spread = (hits, length, row, v, { rotate = 0, chance = 1, skip = null } = {}) => {
		euclid(hits, length, rotate).forEach((on, s) => {
			if (on && !(skip && skip(s))) add(s, row, typeof v === 'function' ? v(s) : v, chance);
		});
	};
	return { notes, add, spread };
}

// A flowing line of hats: louder off the beat, softer between, a few left out.
function hatLine(k, rng, length, { every = 2, level = 0.5, open = 0.4, ghosts = 0.4 } = {}) {
	for (let s = 0; s < length; s += every) k.add(s, 3, s % 4 === 2 ? level : level * rng.range(0.55, 0.8));
	if (every > 1) for (let s = 1; s < length; s += 2) if (rng.chance(ghosts)) k.add(s, 3, level * rng.range(0.35, 0.55), 0.8);
	if (rng.chance(open)) k.add(length - 2, 4, level * 0.9, 0.9);
}

// Kick gaps in sixteenths for a bar of so many steps: long strides
// that shorten toward the turn. Every gap is even, so with four of the sub's cycles
// to a step each kick meets the wave in the same place.
const STRIDES = {
	36: [[6, 6, 8, 6, 4, 4, 2], [6, 6, 8, 6, 4, 4, 2], [6, 8, 6, 6, 4, 4, 2], [8, 6, 6, 6, 4, 4, 2], [10, 6, 8, 6, 4, 2], [8, 8, 6, 6, 4, 4]],
	32: [[6, 6, 8, 6, 6], [8, 6, 6, 6, 4, 2], [6, 6, 6, 6, 4, 4], [10, 6, 6, 6, 4], [6, 10, 6, 4, 6]],
	28: [[6, 6, 6, 4, 4, 2], [8, 6, 6, 4, 4], [6, 8, 6, 4, 4], [10, 8, 6, 4]],
	24: [[6, 6, 8, 4], [8, 6, 6, 4], [6, 6, 6, 4, 2]],
	20: [[6, 6, 4, 4], [8, 6, 4, 2], [6, 4, 6, 4]],
};

export const GROOVES = {
	// The Seeker's own: no snare at all, dry hats in two loops, breaths of noise in
	// the holes, and swells that lean into the next kick.
	seeker(rng, meter) {
		const k = kit();
		const length = meter * 4 >= 20 ? meter * 4 : meter * 8;
		const gaps = rng.pick(STRIDES[length] || STRIDES[32]);
		const kicks = [];
		gaps.reduce((s, g) => (kicks.push(s), s + g), 0);
		const on = new Set(kicks);
		for (const s of kicks) k.add(s, 0, 0.95);
		const breaths = new Set();
		kicks.forEach((s, i) => {
			const gap = gaps[i];
			if (gap < 4 && rng.chance(0.6)) return;
			breaths.add(s + 2);
			if (gap >= 6 && rng.chance(0.4)) breaths.add(s + 5);
			if (gap >= 8 && rng.chance(0.7)) breaths.add(s + rng.pick([5, 7]));
		});
		for (const s of breaths) if (!on.has(s) && s < length) k.add(s, 6, rng.range(0.66, 0.84));
		const full = rng.chance(0.75);
		for (let s = 0; s < length; s++) {
			if (on.has(s)) continue;
			if (s % 2 === 0) k.add(s, 3, rng.range(0.6, 0.72));
			else if (full && !breaths.has(s) && rng.chance(0.88)) k.add(s, 4, rng.range(0.55, 0.7), rng.chance(0.2) ? 0.7 : 1);
		}
		if (rng.chance(0.65)) kicks.forEach((s, i) => gaps[(i + gaps.length - 1) % gaps.length] >= 4 && rng.chance(0.75) && k.add((s + length - 1) % length, 7, rng.range(0.6, 0.85)));
		if (rng.chance(0.22)) k.add(kicks[Math.floor(kicks.length / 2)] + 2, rng.pick([1, 2]), 0.6);
		return { rate: 4, length, notes: k.notes };
	},
	// Deep and unhurried: few kicks, a soft answer, air in between.
	deep(rng) {
		const k = kit();
		const cell = rng.weighted([
			[[0, 10], 4],
			[[0, 7, 10], 3],
			[[0, 6, 10], 3],
			[[0, 3, 10], 2],
			[[0, 11], 2],
			[[0, 6, 12], 1],
		]);
		for (let bar = 0; bar < 2; bar++) {
			for (const s of cell) k.add(bar * 16 + s, 0, s ? 0.86 : 0.96);
			k.add(bar * 16 + 8, rng.chance(0.5) ? 1 : 2, 0.78);
		}
		if (rng.chance(0.6)) k.add(rng.pick([29, 30, 27]), 0, 0.7, 0.75);
		if (rng.chance(0.4)) k.add(rng.pick([23, 31]), 1, 0.3, 0.7);
		hatLine(k, rng, 32, { every: rng.pick([2, 2, 4]), level: 0.42, ghosts: 0.25 });
		if (rng.chance(0.6)) k.spread(rng.int(3, 5), 32, 6, 0.42, { rotate: rng.int(1, 6), chance: 0.8 });
		if (rng.chance(0.5)) k.spread(rng.int(7, 11), 32, 7, 0.32, { rotate: 1, chance: 0.85 });
		return { rate: 4, length: 32, notes: k.notes };
	},
	four(rng) {
		const k = kit();
		for (const s of [0, 4, 8, 12]) k.add(s, 0, 0.94);
		if (rng.chance(0.7)) {
			const row = rng.chance(0.65) ? 2 : 1;
			k.add(4, row, 0.72);
			k.add(12, row, 0.76);
		}
		for (const s of [2, 6, 10, 14]) k.add(s, rng.chance(0.75) ? 4 : 3, 0.5);
		if (rng.chance(0.65)) for (let s = 0; s < 16; s++) if (s % 4 !== 2) k.add(s, 3, s % 2 ? 0.22 : 0.34, s % 2 ? 0.85 : 1);
		if (rng.chance(0.4)) k.spread(rng.pick([3, 5]), 16, rng.pick([5, 6]), 0.46, { rotate: rng.int(1, 5), chance: 0.85 });
		return { rate: 4, length: 16, notes: k.notes };
	},
	house(rng) {
		const k = kit();
		for (const s of [0, 4, 8, 12]) k.add(s, 0, 0.92);
		k.add(4, 2, 0.74);
		k.add(12, 2, 0.76);
		for (const s of [2, 6, 10, 14]) k.add(s, 4, 0.5);
		k.spread(rng.int(5, 9), 16, 7, 0.32, { rotate: rng.int(0, 3), chance: 0.9 });
		if (rng.chance(0.5)) k.spread(3, 16, 6, 0.42, { rotate: rng.int(1, 4), chance: 0.8 });
		return { rate: 4, length: 16, notes: k.notes };
	},
	// Half time: the snare falls once a bar, everything else has room.
	half(rng) {
		const k = kit();
		const cells = [[0, 10], [0, 3, 10], [0, 6], [0, 11, 14], [0, 7, 14], [0, 3, 6, 11]];
		const a = rng.pick(cells);
		const b = rng.pick(cells);
		for (const s of a) k.add(s, 0, s ? 0.86 : 0.97);
		for (const s of b) k.add(16 + s, 0, s ? 0.86 : 0.97);
		k.add(8, 1, 0.95);
		k.add(24, 1, 0.95);
		if (rng.chance(0.5)) k.add(rng.pick([13, 29, 30]), 1, 0.35, 0.75);
		hatLine(k, rng, 32, { every: 2, level: 0.45, ghosts: 0.45 });
		k.spread(rng.pick([3, 5, 7]), 32, 6, (s) => (s % 8 ? 0.4 : 0.55), { rotate: rng.int(1, 7), chance: 0.85 });
		if (rng.chance(0.5)) k.spread(rng.pick([2, 3]), 32, 5, 0.5, { rotate: rng.int(3, 9), chance: 0.85 });
		return { rate: 4, length: 32, notes: k.notes };
	},
	// The two-step of drum & bass.
	step(rng) {
		const k = kit();
		k.add(0, 0, 0.96);
		k.add(10, 0, 0.88);
		k.add(16, 0, 0.96);
		k.add(rng.pick([26, 27, 25]), 0, 0.88);
		if (rng.chance(0.35)) k.add(18, 0, 0.72);
		for (const s of [4, 12, 20, 28]) k.add(s, 1, 0.93);
		for (const s of [7, 9, 15, 23, 25, 31]) if (rng.chance(0.4)) k.add(s, 1, 0.28, 0.7);
		for (let s = 0; s < 32; s += 2) k.add(s, 3, s % 4 === 2 ? 0.5 : 0.38);
		for (let s = 1; s < 32; s += 2) if (rng.chance(0.4)) k.add(s, 3, 0.22, 0.6);
		if (rng.chance(0.4)) k.add(rng.pick([14, 30]), 4, 0.45);
		if (rng.chance(0.4)) k.spread(rng.pick([3, 5]), 32, 6, 0.36, { rotate: rng.int(1, 7), chance: 0.8 });
		return { rate: 4, length: 32, notes: k.notes };
	},
	lofi(rng) {
		const k = kit();
		for (const s of rng.pick([[0, 10], [0, 7, 10], [0, 9], [0, 3, 10]])) k.add(s, 0, 0.9);
		const back = rng.chance(0.7) ? 1 : 2;
		k.add(4, back, 0.76);
		k.add(12, back, 0.8);
		hatLine(k, rng, 16, { every: 2, level: 0.45, ghosts: 0.15 });
		if (rng.chance(0.3)) for (const s of [3, 11]) k.add(s, 7, 0.32, 0.8);
		return { rate: 4, length: 16, notes: k.notes };
	},
	// Slow and large: a drum in a hall, now and then.
	vast(rng) {
		const k = kit();
		for (const s of rng.pick([[0], [0, 20], [0, 22], [0, 14, 20], [0, 26]])) k.add(s, 0, s ? 0.8 : 0.96);
		if (rng.chance(0.55)) k.add(16, rng.pick([1, 2, 5]), 0.72);
		k.spread(rng.pick([3, 5]), 32, 5, () => rng.range(0.4, 0.7), { rotate: rng.int(2, 9), chance: 0.85 });
		if (rng.chance(0.5)) k.spread(rng.pick([7, 9]), 32, 7, 0.3, { rotate: 1, chance: 0.75 });
		return { rate: 4, length: 32, notes: k.notes };
	},
	// Interlocking small sounds over one or two kicks a bar.
	minimal(rng) {
		const k = kit();
		k.add(0, 0, 0.9);
		if (rng.chance(0.6)) k.add(rng.pick([8, 10, 6]), 0, 0.8);
		k.spread(rng.pick([5, 7]), 16, 6, () => rng.range(0.4, 0.62), { rotate: rng.int(1, 3) });
		k.spread(rng.pick([7, 9, 11]), 16, 3, (s) => (s % 4 === 2 ? 0.45 : 0.28));
		if (rng.chance(0.6)) k.spread(3, 16, 5, 0.46, { rotate: rng.int(1, 4) });
		if (rng.chance(0.5)) k.add(12, 2, 0.55);
		return { rate: 4, length: 16, notes: k.notes };
	},
	// A kick that turns against the bar: three against four, five against four.
	orbit(rng) {
		const k = kit();
		const [length, every] = rng.pick([[24, 6], [24, 12], [20, 10], [20, 5], [28, 7], [12, 6], [28, 14]]);
		for (let s = 0; s < length; s += every) k.add(s, 0, s ? 0.84 : 0.95);
		if (rng.chance(0.6)) k.add(Math.round(length / 2 / 2) * 2 + (length % 8 ? 2 : 0), rng.pick([1, 2]), 0.6);
		k.spread(rng.pick([5, 7]), length, 6, () => rng.range(0.36, 0.56), { rotate: rng.int(1, 4) });
		k.spread(Math.round(length * rng.range(0.4, 0.6)), length, 3, (s) => (s % 4 === 2 ? 0.42 : 0.26), { rotate: 1 });
		if (rng.chance(0.4)) k.spread(3, length, 5, 0.45, { rotate: rng.int(2, 5), chance: 0.85 });
		return { rate: 4, length, notes: k.notes };
	},
	// Breakcore on a 32nd-note grid: the amen's cell, then edits, some of which
	// play only sometimes, so every pass sounds a little different.
	chop(rng) {
		const k = kit();
		const cell = (p) => p * 2;
		for (const p of [0, 2, 10, 11, 16, 18, 26]) k.add(cell(p), 0, p % 16 === 0 ? 0.95 : 0.85);
		for (const p of [4, 7, 9, 12, 15, 20, 23, 25, 28, 31]) k.add(cell(p), 1, p % 4 === 0 ? 0.92 : 0.5);
		for (let p = 0; p < 32; p += 2) k.add(cell(p), 3, 0.36);
		for (let j = rng.int(2, 4); j > 0; j--) {
			const from = cell(rng.int(0, 31));
			const to = cell(rng.int(0, 31));
			for (const x of k.notes.filter((y) => y[0] === from && y[1] <= 1)) k.add(to, x[1], x[3] * 0.9, 0.85);
		}
		for (let j = rng.int(2, 5); j > 0; j--) {
			const p = cell(rng.int(0, 31));
			for (const x of k.notes.filter((y) => y[0] === p && y[1] <= 1)) k.add(p + 1, x[1], x[3] * 0.7, 0.75);
		}
		const from = rng.pick([48, 52, 56]);
		if (rng.chance(0.8)) for (let s = from; s < 64; s++) k.add(s, 1, 0.3 + (0.6 * (s - from)) / (64 - from));
		return { rate: 8, length: 64, notes: k.notes };
	},
};

// Every beat a kick and between them hardly anything: one open hat off the beat, a shaker
// and a knock on either side of it, both far back, and one low knock in the bar. No clap,
// most of the time. In the last bar the kick stumbles once.
GROOVES.tunnel = (rng, meter) => {
	const k = kit();
	const bar = meter * 4;
	const bars = [4, 2, 1].find((x) => x * bar <= MAX_STEPS) || 1;
	const length = bar * bars;
	const shaker = rng.chance(0.8) ? rng.range(0.36, 0.52) : 0;
	const ghost = rng.chance(0.75) ? rng.range(0.42, 0.6) : 0;
	const hats = rng.chance(0.3);
	const clap = rng.chance(0.28) ? rng.range(0.45, 0.62) : 0;
	const knock = rng.chance(0.75) ? rng.pick([bar - 7, bar - 6, bar - 9, 6].filter((s) => s > 0 && s % 4)) : -1;
	const stumble = rng.chance(0.7);
	for (let b = 0; b < bars; b++) {
		for (let s = 0; s < bar; s++) {
			const at = b * bar + s;
			const side = s % 4;
			if (side === 0) k.add(at, 0, 0.94);
			if (side === 2) k.add(at, 4, 0.92);
			if (side === 1 && shaker) k.add(at, 7, shaker, 0.95);
			if (side === 3 && ghost) k.add(at, 6, ghost, s === bar - 1 ? 1 : 0.9);
			if (hats && side !== 2) k.add(at, 3, side ? 0.26 : 0.36, 0.9);
			if (clap && s % 8 === 4) k.add(at, 2, clap);
			if (s === knock) k.add(at, 5, 0.6, b % 2 ? 0.8 : 1);
		}
	}
	if (stumble) k.add(length - 2, 0, 0.86);
	return { rate: 4, length, notes: k.notes };
};

export function drumPattern(rng, groove, meter = 4) {
	return (GROOVES[groove] || GROOVES.deep)(rng, meter);
}

// The beats a drum pattern's kick falls on, and how long its loop is in beats.
export function kickBeats(pattern) {
	return { beats: pattern.notes.filter((x) => x[1] === 0 && x[4] > 0.9).map((x) => x[0] / pattern.rate).sort((a, b) => a - b), length: pattern.length / pattern.rate };
}

// --- Percussion --------------------------------------------------------------------

// A loop of an odd length: an even spread of hits, the object changing on its own
// cycle.
export function percPattern(h, rng, { rates = [[4, 6], [3, 2], [5, 1], [7, 1], [8, 1]], busy = 0.4, straight = 0.15 } = {}) {
	const rate = rng.weighted(rates);
	const length = rng.chance(straight) ? Math.min(MAX_STEPS, rate * 4) : oddLength(rng, rate, 5, 28);
	const hits = Math.max(2, Math.min(length - 1, Math.round(length * busy * rng.range(0.75, 1.25))));
	const mask = euclid(hits, length, rng.int(0, Math.max(1, Math.floor(length / hits))));
	const centre = rng.int(1, 5);
	const size = rng.pick([2, 3, 3, 4, 5]);
	const colour = Array.from({ length: size }, () => Math.min(7, Math.max(0, centre + rng.int(-2, 2))));
	const lean = rng.int(2, 5);
	const out = isorhythm(mask, colour, (s, k) => vel(k % lean === 0 ? rng.range(0.62, 0.8) : rng.range(0.3, 0.5)));
	for (const x of out.notes) if (rng.chance(0.2)) x[4] = rng.pick([0.5, 0.7, 0.85]);
	return { rate, ...out };
}

// --- Lines ----------------------------------------------------------------------------

// Bar-long shapes in eighths: where a phrase speaks and where it breathes.
const SPEECH = [
	[1, 0, 0, 1, 0, 0, 0, 0],
	[1, 0, 1, 0, 0, 0, 1, 0],
	[0, 0, 1, 0, 0, 1, 0, 0],
	[1, 0, 0, 0, 0, 1, 1, 0],
	[1, 0, 0, 1, 0, 0, 1, 0],
	[0, 1, 0, 1, 0, 0, 0, 0],
	[1, 0, 0, 0, 0, 0, 0, 0],
	[0, 0, 0, 1, 0, 1, 0, 1],
];

// A melody is a short idea said, varied, answered, and said again, with silence
// between. It walks on the song's five-note scale and rests on simple tones.
export function melodyPattern(h, rng, { slow = false, drift = 0.35 } = {}) {
	const rate = slow ? rng.weighted([[1, 2], [2, 3]]) : 2;
	const bar = rate * 4;
	const cell = (shape) => shape.flatMap((on, i) => (on ? [Math.floor((i * bar) / 8)] : [])).filter((x, i, a) => a.indexOf(x) === i);
	const idea = cell(rng.pick(SPEECH));
	const reply = cell(rng.pick(SPEECH));
	const m = h.scale.length;
	const start = rng.int(Math.round(m * 0.6), Math.round(m * 1.6));
	// The idea's own contour, reused by every bar that says it.
	const walk = (from, count) => {
		const out = [from];
		for (let i = 1; i < count; i++) out.push(out[i - 1] + rng.weighted([[1, 3], [-1, 3.4], [2, 1], [-2, 1.2], [0, 0.5], [3, 0.4], [-3, 0.4]]));
		return out;
	};
	const contour = walk(0, Math.max(1, idea.length));
	const answer = walk(rng.pick([-2, -1, 1, 2]), Math.max(1, reply.length));
	const form = rng.weighted([['aabx', 3], ['axbx', 3], ['aaab', 1], ['abax', 2], ['ax', 2], ['ab', 1.5]]);
	const notes = [];
	[...form].forEach((part, b) => {
		if (part === 'x') return;
		const onsets = part === 'a' ? idea : reply;
		const line = part === 'a' ? contour : answer;
		const lift = part === 'a' && b >= 2 ? rng.pick([0, 0, 1, -1]) : 0;
		onsets.forEach((s, i) => {
			let k = start + line[i] + lift;
			if (k < 0) k = -k;
			if (k > 2 * m + 1) k = 2 * (2 * m + 1) - k;
			let row = scaleRow(h, k);
			if (i === 0) row = nearestIn(row, h.chordDegrees, h.n);
			const last = i === onsets.length - 1;
			if (last && part !== 'a') row = nearestIn(row, h.restDegrees, h.n);
			const next = last ? bar + (form[b + 1] === 'x' ? Math.floor(bar / 2) : 0) : onsets[i + 1];
			const len = Math.max(1, Math.round((next - s) * (last ? 1 : rng.range(0.7, 1))));
			notes.push([b * bar + s, row, len, vel(i === 0 ? rng.range(0.74, 0.86) : rng.range(0.52, 0.72)), i > 0 && rng.chance(0.18) ? rng.pick([0.6, 0.75]) : 1]);
		});
	});
	let length = form.length * bar;
	// Now and then the phrase comes round before the harmony does.
	if (rng.chance(drift)) {
		const cut = length - rng.pick([1, 1, 2, 3]) * Math.max(1, rate / 2) * (rng.chance(0.5) ? 1 : 2);
		const end = Math.max(...notes.map((x) => x[0]));
		if (cut > end) length = cut;
	}
	for (const x of notes) x[2] = Math.min(x[2], length);
	return { rate, length, notes };
}

// Calls: a few long notes, high up, on a loop of its own that takes a minute to come
// back to the same place.
export function callPattern(h, rng) {
	const length = rng.pick([29, 35, 37, 41, 47, 50, 53, 61]);
	const count = rng.int(2, 5);
	const notes = [];
	const m = h.scale.length;
	let step = rng.int(1, 6);
	let k = rng.int(m, 2 * m);
	for (let i = 0; i < count && step < length - 2; i++) {
		const len = Math.min(length - step, rng.int(5, 9));
		notes.push([step, scaleRow(h, k), len, vel(rng.range(0.55, 0.78)), 1]);
		k = Math.min(2 * m + 2, Math.max(m - 2, k + rng.pick([1, -1, 1, -2, 2])));
		step += len + rng.int(2, 11);
	}
	return { rate: 1, length, notes };
}

// Repeating figures. The rhythm and the notes usually have different lengths.
export function arpPattern(h, rng, { rates = [[4, 6], [2, 2], [3, 1.5], [6, 0.5], [5, 0.5]], busy = 0.62, odd = 0.6, avoid = null, kinds = [['up', 2], ['down', 2], ['arch', 2], ['skip', 2.5], ['pedal', 2], ['walk', 2]] } = {}) {
	const { n, chord } = h;
	const rate = avoid?.rate || rng.weighted(rates);
	const bar = rate * 4;
	const length = avoid?.length || (rng.chance(odd) ? oddLength(rng, rate, 5, 28) : bar * (rng.chance(0.25) && bar <= 16 ? 2 : 1));
	const tones = [...new Set(chord.flatMap((r) => [r, r + n]))].filter((r) => r >= 0 && r <= 2 * n + 2).sort((a, b) => a - b);
	const from = rng.int(0, Math.max(0, tones.length - 5));
	const list = tones.slice(from, from + rng.int(3, 5));
	const kind = rng.weighted(kinds);
	let colour;
	if (kind === 'up') colour = list;
	else if (kind === 'down') colour = list.slice().reverse();
	else if (kind === 'arch') colour = list.concat(list.slice(1, -1).reverse());
	else if (kind === 'pedal') colour = list.slice(1).flatMap((r) => [list[0], r]);
	else if (kind === 'skip') colour = [0, 2, 1, 3, 2, 4].map((i) => list[i % list.length]);
	else {
		let k = rng.int(3, 7);
		colour = Array.from({ length: rng.pick([5, 7, 8]) }, () => {
			k = Math.min(11, Math.max(0, k + rng.pick([-2, -1, 1, 2])));
			return scaleRow(h, k);
		});
	}
	let mask;
	if (avoid) {
		// The other half of a hocket: speak where the first line rests.
		mask = avoid.mask.map((on) => !on);
		for (let s = 0; s < mask.length; s++) if (mask[s] && rng.chance(0.25)) mask[s] = false;
		if (!mask.some(Boolean)) mask[1 % mask.length] = true;
	} else {
		const hits = Math.max(2, Math.round(length * busy * rng.range(0.8, 1.15)));
		mask = hits >= length ? new Array(length).fill(true) : euclid(hits, length, rng.chance(0.3) ? 1 : 0);
	}
	const lean = rng.pick([3, 3, 4, 5]);
	const out = isorhythm(mask, colour, (s, k) => vel(k % lean === 0 ? rng.range(0.7, 0.82) : rng.range(0.42, 0.6)));
	for (const x of out.notes) {
		if (rng.chance(0.12)) x[4] = rng.pick([0.6, 0.8]);
		if (rng.chance(0.12)) x[2] = 2;
	}
	return { rate, ...out, mask };
}

// --- Bass -------------------------------------------------------------------------------

// Bass lines know where the kick is: they start with it (the low end makes both
// from one wave) or speak in the gaps it leaves.
// --- Lines that run -----------------------------------------------------------------

// Where a loop can hold the harmony it plays against: whole bars, and the tone the bass
// stands on in each of them, in cents over the root.
function stage(h, rate) {
	const bar = h.meter * rate;
	const most = Math.max(1, Math.floor(MAX_STEPS / bar));
	const moves = h.moves?.length > 1 && h.moves.length <= most ? h.moves : [0];
	const bars = moves.length > 1 ? Math.floor(most / moves.length) * moves.length : most >= 4 ? 4 : most;
	return { bar, bars, length: bar * bars, grounds: Array.from({ length: bars }, (_, b) => moves[b % moves.length]) };
}

const centsOf = (h, row) => 1200 * Math.log2(indexValue(h.palette, row));

// The tone a fifth over each ground, all close together, and a few neighbours above them.
function pedalAndLamps(h, rng, grounds) {
	const { n } = h;
	const rows = Array.from({ length: 4 * n }, (_, i) => i - n);
	const nearest = (want) => rows.reduce((a, b) => (Math.abs(centsOf(h, b) - want) < Math.abs(centsOf(h, a) - want) ? b : a));
	const first = nearest(centsOf(h, grounds[0]) + 702);
	const pedals = new Map();
	for (const g of grounds) {
		let want = centsOf(h, g) + 702;
		while (want - centsOf(h, first) > 620) want -= 1200;
		while (want - centsOf(h, first) < -620) want += 1200;
		pedals.set(g, nearest(want));
	}
	const low = Math.min(...[...pedals.values()].map((r) => centsOf(h, r)));
	const held = new Set([...pedals.values()]);
	const over = (from, to) => rows.filter((r) => centsOf(h, r) - low >= from && centsOf(h, r) - low <= to && !held.has(r));
	let lamps = over(350, 1260);
	// The root itself is the bass's: over it a lamp says nothing.
	const rich = lamps.filter((r) => ((r % n) + n) % n !== 0);
	if (rich.length >= 2) lamps = rich;
	if (lamps.length < 2) lamps = over(150, 1900);
	if (!lamps.length) lamps = [first + n];
	const size = Math.min(lamps.length, rng.pick([3, 3, 3, 4]));
	const from = rng.int(0, lamps.length - size);
	return { pedals, lamps: lamps.slice(from, from + size) };
}

// How the upper voice moves, as places among its tones counted from the top. Only songs of
// version 8 move by these; since then every line is made up anew (linePattern).
const FALLS = [
	[1, 2, 1, 2, 0, 1, 0, 1, 2],
	[1, 2, 0, 1, 2, 1, 0, 1, 2],
	[2, 1, 2, 0, 1, 2, 0, 1, 1],
	[0, 1, 2, 1, 0, 1, 2, 1, 2],
	[1, 1, 2, 0, 0, 1, 2, 0, 2],
	[0, 2, 1, 2, 0, 2, 1, 0, 1],
];

// One line heard as two. A low tone, the fifth of whatever the bass is on, walks in twos
// and threes and keeps out of the kick's way, and moves a step or two before the bass
// does. Over it a few tones a long way up make a slow tune of their own that hurries
// toward the end of the loop. Nothing leans on anything: notes are as long and as strong
// as each other. An echo two steps later fills what the line leaves out, so of several
// lines the one is kept that leaves the least with it.
export function pedalPattern(h, rng, { rate = 4 } = {}) {
	const { bar, bars, length, grounds } = stage(h, rate);
	const { pedals, lamps } = pedalAndLamps(h, rng, grounds);
	const strong = new Set([0, Math.floor(h.meter / 2) * rate]);
	const falls = rng.pick(FALLS);
	// Over a bass that stays, the low tone may still move once, for the second half.
	const turned = grounds.every((g) => g === grounds[0]) && bars > 1 && rng.chance(0.55);
	const own = pedals.get(grounds[0]);
	const near = [1, 2, -1].map((d) => own + d).filter((r) => Math.abs(centsOf(h, r) - centsOf(h, own)) < 420 && ((r % h.n) + h.n) % h.n !== 0);
	const other = turned && near.length ? rng.pick(near) : own;
	const pedalAt = (s) => (turned ? (s % length >= length / 2 ? other : own) : pedals.get(grounds[Math.floor((s % length) / bar)]));
	let best = null;
	for (let tries = 0; tries < 14; tries++) {
		const top = [];
		let s = rng.pick([rate, rate, rate + Math.ceil(rate / 2), Math.max(1, rate - 1)]);
		while (s < length - 2) {
			while (strong.has(s % bar)) s++;
			top.push(s);
			const late = s >= length * 0.55;
			s += Math.max(3, Math.round(bar * (late ? 0.34 : 0.58)) + rng.int(-1, 1));
		}
		if (top.length > 1 && length - 1 - top[top.length - 1] < 3) top.pop();
		top.push(length - 1);
		const notes = top.map((at, i) => [at, lamps[lamps.length - 1 - Math.min(lamps.length - 1, i === top.length - 1 ? 2 : falls[i % falls.length])], 2, 0.8, 1]);
		const taken = new Set(top);
		const lead = rng.pick([1, 2]);
		for (let at = rng.pick([1, 1, 2]); at < length; ) {
			const inBar = at % bar;
			if (taken.has(at) || strong.has(inBar) || (inBar % rate === 0 && rng.chance(0.6))) {
				at++;
				continue;
			}
			notes.push([at, pedalAt(at + lead), 2, 0.75, 1]);
			at += rng.pick([2, 2, 3]);
		}
		const filled = new Set(notes.flatMap(([at]) => [0, 2, 4].map((d) => (at + d) % length)));
		const score = filled.size / length - Math.abs(notes.length / length - 0.46) * 0.8;
		if (!best || score > best.score) best = { score, notes };
	}
	// What makes the loop longer than it is: a low note or two that are not always there.
	const lows = best.notes.filter((x) => x[3] < 0.8);
	for (let k = rng.int(0, 2); k > 0 && lows.length; k--) rng.pick(lows)[4] = rng.pick([0.5, 0.7]);
	return { rate, length, notes: best.notes, runs: true };
}

// Sparks: a tone on every step, in an order that never settles, each with a strength of
// its own. Far enough back they are more a light than a line.
export function sparkPattern(h, rng, { rate = 4 } = {}) {
	const { length, grounds } = stage(h, rate);
	const { lamps } = pedalAndLamps(h, rng, grounds);
	const tones = lamps.slice();
	if (rng.chance(0.5)) tones.push(lamps[0] + h.n);
	const quiet = rng.chance(0.4);
	const notes = [];
	let last = null;
	for (let s = 0; s < length; s++) {
		if (quiet && s % rate === 0) continue;
		const row = rng.pick(tones.filter((r) => r !== last || rng.chance(0.25)).concat(last === null ? tones : []));
		const at = row ?? tones[0];
		last = at;
		notes.push([s, at, 1, vel(rng.range(0.5, 0.82)), rng.chance(0.12) ? 0.6 : 1]);
	}
	return { rate, length, notes, runs: true };
}

// A cell that turns against the bar: low and high by turns, over a rhythm of twos and
// threes whose length is not the bar's.
export function weavePattern(h, rng, { rate = 4 } = {}) {
	const { grounds } = stage(h, rate);
	const { pedals, lamps } = pedalAndLamps(h, rng, grounds);
	const low = pedals.get(grounds[0]);
	const order = rng.pick([[1, 0], [1, 2, 0], [0, 1, 2, 1], [2, 1, 0], [1, 0, 2, 0]]);
	const colour = order.flatMap((k) => [low, lamps[Math.min(lamps.length - 1, k)]]);
	if (rng.chance(0.5)) colour.push(low);
	const length = rng.pick([10, 12, 14, 20, 22, 11, 13]);
	const hits = Math.max(3, Math.round(length * rng.range(0.4, 0.54)));
	const out = isorhythm(euclid(hits, length, rng.pick([1, 2])), colour, () => 0.78);
	for (const x of out.notes) x[2] = 2;
	return { rate, length: out.length, notes: out.notes, runs: true };
}

// How far apart the notes of a tune stand, in steps.
const TUNES = {
	even: (rng) => [rng.pick([3, 5, 6, 7, 9, 10])],
	cell: (rng) => rng.pick([[3, 3, 2], [5, 3], [6, 4, 6], [3, 5, 4, 4], [7, 5, 4], [2, 6], [3, 3, 4, 6], [6, 6, 4], [10, 6], [4, 3, 5]]),
	// Close at first, then ever wider.
	thinning: (rng) => Array.from({ length: 9 }, (_, i) => rng.pick([2, 3]) + Math.round(i * rng.range(0.5, 1.1))),
	// A few close together, then a breath.
	breath: (rng) => [...Array.from({ length: rng.int(2, 4) }, () => rng.pick([2, 3])), rng.int(6, 13)],
	loose: (rng) => Array.from({ length: 12 }, () => rng.int(2, 8)),
};
const WALKS = [[2], [3], [2, 3], [3, 3, 2], [2, 2, 3], [4, 2], [1, 3], [2, 4, 2], [3, 5], [6, 2]];
const FORMS = ['AABA', 'ABAB', 'AAAB', 'ABAC', 'ABCB', 'AB', 'ABB', 'ABCA'];
// What a motif may do: which way it steps, how often, and how far.
const SHAPES = {
	rise: (rng) => rng.weighted([[1, 6], [2, 1.5], [-1, 1.5]]),
	fall: (rng) => rng.weighted([[-1, 6], [-2, 1.5], [1, 1.5]]),
	arch: (rng, i, m) => (i < m / 2 ? 1 : -1),
	valley: (rng, i, m) => (i < m / 2 ? -1 : 1),
	leap: (rng, i) => (i % 2 ? -1 : 1) * rng.pick([1, 2, 2, 3]),
	hover: (rng) => rng.pick([0, 0, 1, -1]),
};

// A line with a tune of its own. What makes it one is only that a still tone and a moving
// one share a voice; the rest is drawn every time: whether the still tone lies under the
// tune, over it, or is not there; which tone it is and whether it moves with the bass; how
// many tones the tune has and how far they reach; the motif, what becomes of it, and the
// rhythm it is told in, which has a length of its own.
export function linePattern(h, rng, { rate = 4 } = {}) {
	const { n } = h;
	const on = stage(h, rate);
	const { bar, grounds } = on;
	const still = grounds.every((g) => g === grounds[0]);
	const scaled = (gap) => (rate < 4 ? Math.max(1, Math.round(gap * 0.7)) : gap);
	let { length } = on;
	if (still) {
		const kind = rng.weighted([['whole', 5], ['half', 2], ['odd', 3]]);
		if (kind === 'half' && on.bars > 1) length = Math.floor(on.bars / 2) * bar;
		else if (kind === 'odd') length = rng.pick([12, 14, 18, 20, 22, 24, 26, 28, 30, 36, 40, 44, 48, 56]);
	}

	// The tones: the plainest of the palette, and two octaves of them.
	const wanted = new Set(h.scale);
	const pool = Array.from({ length: 2 * n + 2 }, (_, r) => r + 1).filter((r) => wanted.has(r % n));
	const place = n < 3 ? 'none' : rng.weighted([['under', 5], ['over', 2.2], ['none', 2]]);
	const fifth = pedalAndLamps({ ...h, moves: null }, new Rng(1), [grounds[0]]).pedals.get(grounds[0]);
	const low = pool.filter((r) => r < n + 1);
	const own = low.length ? rng.weighted(low.map((r) => [r, r === fifth ? 2.4 : r % n === 0 ? 0.7 : 1])) : pool[0];
	const size = Math.min(pool.length, rng.weighted([[3, 3], [4, 4], [5, 3], [6, 1]]));
	const at = pool.indexOf(own);
	const from = place === 'over' ? at - size + rng.int(-1, 1) : place === 'under' ? at + rng.int(1, 3) : at - rng.int(0, 2);
	const first = Math.max(0, Math.min(pool.length - size, from));
	let tones = pool.slice(first, first + size).filter((r) => place === 'none' || r !== own);
	if (tones.length > 3 && rng.chance(0.4)) tones.splice(rng.int(1, tones.length - 2), 1);
	if (!tones.length) tones = [own];
	const top = tones.length - 1;

	// The motif and what becomes of it.
	const motif = () => {
		const m = rng.int(3, 6);
		const step = SHAPES[rng.pick(Object.keys(SHAPES))];
		const out = [rng.int(0, top)];
		for (let i = 1; i < m; i++) {
			let next = out[i - 1] + step(rng, i, m);
			if (next < 0) next = Math.min(top, -next);
			if (next > top) next = Math.max(0, 2 * top - next);
			out.push(next);
		}
		return out;
	};
	const change = (a) => {
		const by = rng.pick([1, -1]);
		return rng.pick([() => a.map((x) => Math.max(0, Math.min(top, x + by))), () => a.map((x) => top - x), () => a.slice().reverse(), () => [...a.slice(0, -1), rng.int(0, top)], motif])();
	};
	const parts = { A: motif() };
	parts.B = rng.chance(0.55) ? change(parts.A) : motif();
	parts.C = change(parts.B);
	const tune = [...rng.pick(FORMS)].flatMap((x) => parts[x]);

	// Its rhythm.
	const gaps = TUNES[rng.weighted([['even', 2], ['cell', 3.5], ['thinning', 1.2], ['breath', 2.5], ['loose', 2]])](rng);
	const strong = new Set(rng.chance(0.6) ? [0, Math.floor(h.meter / 2) * rate] : []);
	const onsets = [];
	for (let s = rng.int(0, Math.min(5, gaps[0])), i = 0; s < length; i++) {
		const late = strong.has(s % bar) ? s + 1 : s;
		if (late < length && !(onsets[onsets.length - 1] >= late)) onsets.push(late);
		s += scaled(place === 'none' ? Math.max(1, Math.round(gaps[i % gaps.length] * 0.6)) : gaps[i % gaps.length]);
	}
	const loud = rng.range(0.74, 0.86);
	const long = rng.pick([2, 2, 2, 3]);
	const notes = onsets.map((s, i) => [s, tones[tune[i % tune.length]], Math.min(long, length - s) || 1, vel(loud), 1]);

	// The still tone, in what is left.
	if (place !== 'none') {
		const beside = pool[Math.max(0, Math.min(pool.length - 1, at + rng.pick([-1, 1])))];
		const way = rng.weighted([['stay', 4], ['follow', still ? 0 : 3], ['step', 2.5]]);
		const { pedals } = pedalAndLamps(h, new Rng(1), grounds);
		const toneAt = (s) => {
			const g = still ? (s >= length / 2 ? 1 : 0) : grounds[Math.floor(s / bar) % grounds.length] === grounds[0] ? 0 : 1;
			if (way === 'follow') return pedals.get(grounds[Math.floor(s / bar) % grounds.length]);
			return way === 'step' && g ? beside : own;
		};
		const taken = new Set(onsets);
		const soft = loud - rng.range(0, 0.2);
		const most = rng.range(0.38, 0.58) * length;
		let best = null;
		for (let tries = 0; tries < 8; tries++) {
			const walk = rng.pick(WALKS);
			const mine = [];
			for (let s = rng.int(0, 3), i = 0; s < length; i++) {
				if (!taken.has(s) && !strong.has(s % bar) && !rng.chance(0.08)) mine.push([s, toneAt(s), 2, vel(soft), 1]);
				s += scaled(walk[i % walk.length]);
			}
			const heard = new Set([...notes, ...mine].flatMap(([s]) => [0, 2, 4].map((d) => (s + d) % length)));
			const score = heard.size / length - (Math.max(0, notes.length + mine.length - most) / length) * 1.5;
			if (!best || score > best.score) best = { score, mine };
		}
		notes.push(...best.mine);
	}
	// Three notes are not a line yet.
	if (notes.length < Math.max(4, length * 0.22)) return linePattern(h, rng, { rate });
	for (let k = rng.int(0, 2); k > 0 && notes.length > 4; k--) rng.pick(notes)[4] = rng.pick([0.5, 0.7]);
	return { rate, length, notes, runs: true };
}

// The bass under a harmony that moves inside the loop: it holds, and moves with the bar.
export function movingBass(h, rng) {
	const length = h.meter * 4;
	const notes = [[0, 0, length, 0.9, 1]];
	if (h.meter === 4 && rng.chance(0.3)) notes.splice(0, 1, [0, 0, length - 2, 0.9, 1], [length - 2, 0, 2, 0.8, 1]);
	return { rate: 4, length, notes, whole: true };
}

// The notes a pattern plays under a harmony that moves it bar by bar, written down, so what
// is heard is what is seen. The loop becomes as long as the harmony needs. Where that is
// more than a pattern can hold, the harmony moves at half the length. If even that is too
// much a bass is held for a bar each, and anything else stays where it is. `place` says
// where a row goes in a bar, if it is more than moving all of them by as much.
export function writtenOut(pattern, moves, meter, { bass = true, place = null } = {}) {
	if (!place && !moves.some((s) => s !== moves[0])) return moves[0] ? { ...pattern, notes: pattern.notes.map(([s, row, ...x]) => [s, row + moves[0], ...x]) } : pattern;
	let { rate, length, notes } = pattern;
	const times = (k) => {
		rate *= k;
		length = Math.round(length * k);
		notes = notes.map(([s, row, len, ...x]) => [Math.round(s * k), row, Math.round(len * k), ...x]);
	};
	const even = () => length % 2 === 0 && notes.every((x) => x[0] % 2 === 0 && x[2] % 2 === 0) && STEP_RATES.includes(rate / 2);
	let steps = moves.slice();
	const span = () => steps.length * meter * rate;
	while (span() % 1 && STEP_RATES.includes(rate * 2)) times(2);
	while (span() > MAX_STEPS && even()) times(0.5);
	while (span() > MAX_STEPS && steps.length > 2) steps = steps.length % 2 ? steps.slice(0, -1) : steps.filter((_, i) => i % 2 === 0);
	if (span() > MAX_STEPS || span() % 1) {
		if (!bass) return pattern;
		steps = moves.slice();
		[rate, length, notes] = [1, meter, [[0, notes[0]?.[1] ?? 0, meter, notes[0]?.[3] ?? 0.9, 1]]];
	}
	const whole = Math.min(Math.floor(MAX_STEPS / span()), Math.max(1, Math.round(length / span()))) * span();
	const bar = meter * rate;
	const out = [];
	for (let from = 0; from < whole; from += length) {
		for (const [s, row, len, ...x] of notes) {
			const at = from + s;
			const move = steps[Math.floor(at / bar + 1e-9) % steps.length];
			if (at < whole) out.push([at, place ? place(row, move) : row + move, Math.min(len, whole - at), ...x]);
		}
	}
	out.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
	// A tone held from bar to bar is one note.
	const tied = [];
	for (const x of out) {
		const last = tied[tied.length - 1];
		if (last && last[1] === x[1] && last[0] + last[2] === x[0] && last[2] >= bar && x[2] >= bar && last[4] === x[4]) last[2] += x[2];
		else tied.push(x.slice());
	}
	[length, notes] = [whole, tied];
	while (rate > 1 && notes.every((x) => x[2] >= rate) && even()) times(0.5);
	return { ...pattern, rate, length, notes };
}

// What a written bass stands on, bar by bar, as moves of a harmony: the tone that has most
// of each bar. Null where it stays, or where no tone has.
export function movesIn(pattern, meter, n) {
	const bar = meter * pattern.rate;
	const bars = pattern.length / bar;
	if (bars < 2 || bars > 8 || bars % 1 || bar % 1) return null;
	const rows = [];
	for (let b = 0; b < bars; b++) {
		const held = new Map();
		let all = 0;
		for (const [s, row, len] of pattern.notes) {
			const part = Math.min(s + len, (b + 1) * bar) - Math.max(s, b * bar);
			if (part <= 0) continue;
			held.set(row, (held.get(row) || 0) + part);
			all += part;
		}
		const [row, most] = [...held].sort((x, y) => y[1] - x[1])[0] || [];
		if (!all || most <= all / 2) return null;
		rows.push(row);
	}
	if (rows.every((r) => r === rows[0])) return null;
	const floor = Math.floor(rows[0] / n) * n;
	return rows.map((r) => r - floor);
}

export function bassPattern(h, rng, kind) {
	const { n, fifth } = h;
	const notes = [];
	const push = (s, row, len, v) => notes.push([s, row, len, vel(v), 1]);
	const other = () => rng.weighted([[0, 4], [fifth, 2], [n, 1.4], [n - 1, 1]]);
	switch (kind) {
		case 'drone': {
			// One endless note. The kick takes its place for a moment and hands it back.
			const length = h.meter * (h.meter > 4 ? 4 : 8);
			push(0, 0, length, 0.9);
			return { rate: 1, length, notes, whole: true };
		}
		case 'hold': {
			// Whole notes, with one short word at the end of the phrase.
			const bars = rng.pick([2, 2, 4]);
			for (let b = 0; b < bars; b++) {
				const last = b === bars - 1;
				push(b * 8, 0, last ? 5 : rng.pick([6, 7, 8]), 0.9);
				if (last) push(b * 8 + rng.pick([5, 6]), rng.pick([fifth, n - 1, 0]), 2, 0.74);
			}
			return { rate: 2, length: bars * 8, notes };
		}
		case 'follow': {
			// One note per kick, held to just before the next.
			const kicks = h.kicks?.beats?.length ? h.kicks : { beats: [0, 2.5], length: 4 };
			const length = Math.min(MAX_STEPS, Math.round(kicks.length * 4));
			const steps = kicks.beats.map((b) => Math.round(b * 4)).filter((s) => s < length);
			steps.forEach((s, i) => {
				const next = i + 1 < steps.length ? steps[i + 1] : length + steps[0];
				push(s, s % 16 === 0 || rng.chance(0.65) ? 0 : other(), Math.max(1, next - s), s % 16 ? 0.8 : 0.9);
			});
			return { rate: 4, length, notes };
		}
		case 'answer': {
			// Speaks after each kick.
			const kicks = h.kicks?.beats?.length ? h.kicks : { beats: [0, 1, 2, 3], length: 4 };
			const length = Math.min(MAX_STEPS, Math.round(kicks.length * 4));
			const steps = kicks.beats.map((b) => Math.round(b * 4)).filter((s) => s < length);
			steps.forEach((s, i) => {
				const next = i + 1 < steps.length ? steps[i + 1] : length + steps[0];
				const gap = next - s;
				if (gap < 2) return;
				const at = s + (gap >= 6 ? rng.pick([2, 3]) : gap >= 4 ? 2 : 1);
				push(at % length, rng.chance(0.75) ? 0 : other(), Math.max(1, Math.min(gap - (at - s), rng.int(2, 4))), 0.86);
				if (gap >= 6 && rng.chance(0.55)) push((s + gap - 1) % length, other(), 1, 0.62);
			});
			return { rate: 4, length, notes };
		}
		case 'rolling': {
			for (let s = 0; s < 16; s++) if (s % 4) push(s, rng.chance(0.1) ? rng.pick([n, fifth]) : 0, 1, s % 4 === 2 ? 0.86 : 0.6);
			return { rate: 4, length: 16, notes };
		}
		case 'offbeat': {
			for (const s of [2, 6, 10, 14]) push(s, s === 14 && rng.chance(0.35) ? rng.pick([n, fifth]) : 0, 2, 0.86);
			return { rate: 4, length: 16, notes };
		}
		case 'orbit': {
			// A riff whose loop is shorter or longer than the bar.
			const length = rng.pick([6, 10, 12, 12, 14, 20]);
			const hits = Math.max(2, Math.round(length * rng.range(0.25, 0.42)));
			const mask = euclid(hits, length);
			const colour = [0, 0, rng.pick([fifth, n]), 0, rng.pick([n - 1, fifth, 0])].slice(0, rng.pick([3, 4, 5]));
			const out = isorhythm(mask, colour, (s) => vel(s === 0 ? 0.9 : rng.range(0.7, 0.84)));
			const on = out.notes.map((x) => x[0]);
			out.notes.forEach((x, i) => {
				const next = i + 1 < on.length ? on[i + 1] : out.length;
				x[2] = Math.max(1, Math.min(next - x[0], rng.pick([1, 2, 2, 3])));
			});
			return { rate: 4, ...out };
		}
		case 'long': {
			// Drum & bass: a long root, then a move.
			const second = rng.pick([fifth, n - 1, 1]);
			push(0, 0, 6, 0.92);
			push(6, rng.pick([0, fifth]), 2, 0.76);
			push(8, 0, 5, 0.88);
			push(13, second, 3, 0.82);
			return { rate: 2, length: 16, notes };
		}
		case 'broken': {
			// Heavy syncopation around a half-time beat.
			const cells = [
				[[0, 3], [3, 2], [6, 2], [10, 4]],
				[[0, 2], [3, 3], [7, 1], [10, 3], [14, 2]],
				[[0, 5], [6, 1], [7, 1], [10, 6]],
				[[0, 1], [2, 1], [3, 4], [11, 3], [14, 2]],
			];
			const a = rng.pick(cells);
			const b = rng.pick(cells);
			for (const [s, l] of a) push(s, s === 0 ? 0 : other(), l, s ? 0.82 : 0.94);
			for (const [s, l] of b) push(16 + s, s === 0 ? 0 : other(), l, s ? 0.82 : 0.94);
			return { rate: 4, length: 32, notes };
		}
		default: {
			// A calm walk in eighths.
			const bars = rng.chance(0.6) ? 2 : 1;
			const mask = euclid(rng.pick([2, 3, 3]), 8);
			for (let b = 0; b < bars; b++) {
				const on = mask.flatMap((x, s) => (x ? [s] : []));
				on.forEach((s, i) => push(b * 8 + s, i ? other() : 0, (on[i + 1] ?? 8) - s, i ? 0.76 : 0.9));
			}
			return { rate: 2, length: bars * 8, notes };
		}
	}
}

// A pulse on every beat that stays on a note for a bar or two and then moves: two
// notes above, in turn, and home for as long as both together.
export function steppingBass(palette, rng, meter, { still = false } = {}) {
	const bars = meter * 8 <= MAX_STEPS ? 8 : 4;
	const unit = bars / 4;
	// Only what the sub can play above the base without folding down, simplest first.
	const near = palette.map((_, i) => i).filter((i) => i && indexValue(palette, i) < 1.51);
	const draw = (list) => rng.weighted(list.map((i) => [i, Math.exp(-0.45 * intervalComplexity(palette, 0, i))]));
	let line = [0, 0, 0, 0];
	if (!still && near.length) {
		const a = draw(near);
		const rest = near.filter((i) => i !== a);
		const b = rest.length ? draw(rest) : a;
		const [low, high] = a < b ? [a, b] : [b, a];
		line = rng.weighted([[[high, low, 0, 0], 4], [[0, 0, low, high], 2], [[0, 0, high, low], 2], [[high, 0, low, 0], 1], [[0, 0, 0, low], 1.5]]);
	}
	const notes = [];
	for (let beat = 0; beat < bars * meter; beat++) notes.push([beat, line[Math.floor(beat / meter / unit)], 1, vel(beat % meter ? 0.84 : 0.88), 1]);
	return { rate: 1, length: bars * meter, notes };
}

// Ties some notes into the note that follows, so a gliding bass slides
// between them: the move that makes acid lines.
export function addSlides(pattern, rng, amount = 0.3) {
	const notes = pattern.notes;
	for (const note of notes) {
		const end = note[0] + note[2];
		const next = notes.some((x) => x !== note && x[0] === end);
		if (next && end < pattern.length && rng.chance(amount)) note[2] += 1;
	}
	return pattern;
}

// --- Beds -------------------------------------------------------------------------------

export function chordPattern(h, rng, kind) {
	const { n } = h;
	const chord = kind === 'stab' || kind === 'pulse' ? h.chord : rng.chance(0.55) ? openVoicing(h.chord, n) : h.chord;
	const notes = [];
	const hit = (s, len, v, rows = chord) => rows.forEach((row, i) => notes.push([s, row, len, vel(v * (i ? 0.92 : 1)), 1]));
	switch (kind) {
		case 'stab': {
			// Dub: one or two chords a bar, thrown into the echo.
			const cell = rng.pick([[2], [3], [6], [3, 10], [2, 11], [6, 14], [10], [3, 6]]);
			for (const s of cell) hit(s, 1, s === cell[0] ? 0.78 : 0.58);
			return { rate: 4, length: rng.pick([16, 16, 32, 12, 24]), notes };
		}
		case 'dub': {
			// One chord in four bars, thrown into the echo.
			const at = rng.pick([2, 3, 6, 10]);
			hit(at, 1, 0.7);
			if (rng.chance(0.35)) hit(32 + rng.pick([3, 6, 11]), 1, 0.5);
			return { rate: 4, length: 64, notes };
		}
		case 'pulse': {
			// A chord repeated on a cycle that is not the bar's.
			const length = rng.pick([6, 10, 12, 14, 16]);
			euclid(rng.pick([2, 3]), length).forEach((on, s) => on && hit(s, rng.pick([1, 2]), s ? 0.56 : 0.74));
			return { rate: 4, length, notes };
		}
		case 'keys': {
			const cell = rng.pick([[[0, 5], [6, 2]], [[0, 3], [3, 5]], [[0, 7]], [[1, 3], [5, 3]]]);
			for (const [s, l] of cell) hit(s, l, s ? 0.6 : 0.74);
			return { rate: 2, length: 8, notes };
		}
		case 'roll': {
			// The chord unrolled from the bottom, then left to ring.
			const every = rng.pick([1, 1, 2]);
			openVoicing(h.chord, n).forEach((row, i) => notes.push([i * every, row, 16 - i * every, vel(0.76 - i * 0.05), 1]));
			return { rate: 4, length: 16, notes };
		}
		case 'still': {
			// A chord that never moves; its tones arrive one after another.
			const length = h.meter * (h.meter > 4 ? 4 : 8);
			chord.forEach((row, i) => {
				const at = i && rng.chance(0.5) ? rng.int(1, Math.floor(length / 3)) : 0;
				notes.push([at, row, length - at, vel(0.74 - i * 0.05), 1]);
			});
			return { rate: 1, length, notes, whole: true };
		}
		default: {
			hit(0, h.meter, 0.72);
			return { rate: 1, length: h.meter, notes };
		}
	}
}

// Every voice on a clock of its own. Each has two or three tones it goes between and
// comes back after a prime number of steps, so the voices never fall into line and
// the chord they make is never quite the one before. The low ones turn slowest.
export function tidePattern(h, rng, { voices = 3, low = false, calm = false } = {}) {
	const { n } = h;
	const rate = low || calm ? 0.5 : rng.weighted([[1, 3], [0.5, 1]]);
	const clocks = rng.shuffle(rate === 1 ? [13, 17, 19, 23, 29] : [7, 11, 13, 17]).slice(0, voices).sort((a, b) => b - a);
	const ring = openVoicing(h.chord, n);
	const length = rng.pick([53, 59, 61]);
	const notes = [];
	clocks.forEach((clock, v) => {
		const home = low ? [0, h.fifth, n][v] : ring[v % ring.length] + (v >= ring.length ? n : 0);
		// Where else this voice goes: the nearest tones that the chord rests on.
		const near = h.chord.map((r) => nearestIn(home + rng.pick([-1, 1, 2]), new Set([((r % n) + n) % n]), n)).filter((r) => r >= 0 && Math.abs(r - home) <= n / 2);
		const tones = v === 0 && low ? [home] : [home, near.length ? rng.pick(near) : home, home];
		let k = 0;
		for (let at = v ? rng.int(1, Math.max(1, Math.floor(clock * 0.6))) : 0; at < length - 2; at += clock) {
			const len = Math.min(length - at, Math.max(2, Math.round(clock * rng.range(0.55, 0.9))));
			notes.push([at, tones[k++ % tones.length], len, vel(rng.range(0.55, 0.8) - v * 0.04), 1]);
		}
	});
	return { rate, length, notes };
}

// A few notes, very far apart: somebody touches something and listens to it.
export function farPattern(h, rng) {
	const rate = rng.weighted([[1, 2], [2, 2]]);
	const length = rng.pick([37, 41, 43, 47, 53, 59]);
	const m = h.scale.length;
	const notes = [];
	let step = rng.int(0, 2);
	let k = rng.int(m, 2 * m);
	while (step < length - 4) {
		const count = rng.weighted([[1, 3], [2, 3], [3, 1.5]]);
		for (let i = 0; i < count && step < length - 1; i++) {
			notes.push([step, scaleRow(h, k), Math.min(length - step, rng.int(4, 8)), vel(rng.range(0.42, 0.72)), 1]);
			k = Math.min(2 * m + 1, Math.max(m - 2, k + rng.pick([-2, -1, 1, 2, 3])));
			step += rng.pick(rate === 2 ? [1, 2, 3, 3] : [1, 1, 2]);
		}
		step += rng.int(rate === 2 ? 11 : 7, rate === 2 ? 21 : 15);
	}
	return { rate, length, notes };
}

// Where a glitch may happen: a held tone here and there, and long rests.
export function glintPattern(h, rng) {
	const { n, chord } = h;
	const length = h.meter * rng.pick([2, 4, 4]);
	const notes = [];
	let step = rng.pick([0, 0, 1, 2]);
	while (step < length) {
		const len = Math.min(length - step, rng.pick([1, 2, 2, 3, 4, 6]));
		notes.push([step, rng.pick(chord) + n * rng.pick([1, 1, 2]), len, vel(rng.range(0.5, 0.8)), rng.pick([0.75, 0.9, 1])]);
		step += len + rng.pick([1, 2, 2, 3, 5]);
	}
	return { rate: 1, length: Math.min(MAX_STEPS, length), notes };
}

export function dronePattern(h, rng) {
	const length = h.meter * 4;
	const notes = [[0, 0, length, 0.8, 1]];
	if (rng.chance(0.75)) notes.push([0, h.fifth, length, 0.58, 1]);
	if (rng.chance(0.3)) notes.push([0, h.n, length, 0.46, 1]);
	// Another tone of the chord comes and goes.
	if (rng.chance(0.45)) {
		const at = Math.round(length * rng.pick([0.25, 0.5, 0.375]));
		notes.push([at, rng.pick(h.chord) + h.n, length - at, 0.44, rng.pick([0.7, 1])]);
	}
	return { rate: 1, length, notes };
}

export function texturePattern(h, rng) {
	const { n, chord } = h;
	const length = rng.pick([12, 16, 16, 20, 14]);
	const notes = [];
	let step = rng.pick([0, 0, 1, 2]);
	while (step < length) {
		const len = Math.min(length - step, rng.int(3, 8));
		notes.push([step, rng.pick(chord) + n * rng.pick([0, 1, 1]), len, vel(rng.range(0.5, 0.75)), rng.pick([0.7, 0.85, 1])]);
		step += len + rng.int(0, 3);
	}
	return { rate: 1, length, notes };
}

// --- Sparse parts ---------------------------------------------------------------------
//
// These count in seconds, so a fast song is no busier than a slow one. The numbers are
// measured from the music this instrument follows: single notes three to six seconds
// apart, there and back over three pitches, then half a minute of nothing.

// The finest slow grid whose loop can last so many seconds.
function slowGrid(h, seconds) {
	const beat = 60 / (h.bpm || 90);
	const rate = [2, 1, 0.5, 0.25, 0.125].find((r) => (MAX_STEPS / r) * beat >= seconds) || 0.125;
	const step = beat / rate;
	return { rate, step, length: Math.min(MAX_STEPS, Math.max(8, Math.round(seconds / step))) };
}

// A phrase that goes out and comes back the way it went, one note at a time.
export function phrasePattern(h, rng, { pace = 1 } = {}) {
	const { rate, step, length } = slowGrid(h, rng.range(38, 62) * pace);
	const { n } = h;
	// Three pitch classes: one the song rests on, and two of the simplest others.
	const home = rng.pick([...h.restDegrees]);
	const others = rng.shuffle(h.scale.filter((r) => r !== home)).slice(0, 2);
	const rows = [home + n * rng.pick([1, 1, 2]), (others[0] ?? home) + n, (others[1] ?? home) + n * rng.pick([1, 1, 2])];
	const line = rng.weighted([
		[[0, 1, 2, 1], 3],
		[[0, 2, 1, 2, 0], 2],
		[[0, 0.5, 1, 2, 1, 0.5], 3],
		[[1, 0, 1], 1.5],
		[[0, 1], 1],
		[[2, 0, 1, 0, 2], 1.5],
	]);
	const row = (k) => (k === 0.5 ? rows[0] + (rows[0] >= 2 * n ? -n : n) : rows[k]);
	const least = Math.ceil(2.4 / step);
	const notes = [];
	let at = Math.max(rng.int(0, 1), Math.round((rng.range(0.6, 5) * pace) / step));
	// The gaps are drawn once and come back with the notes.
	const gaps = [0, 1, 2].map(() => Math.max(least, Math.round((rng.range(3.3, 5.9) * pace) / step)));
	line.forEach((k, i) => {
		if (at >= length) return;
		const hold = Math.max(1, Math.round((rng.range(1.8, 4.2) * pace) / step));
		notes.push([at, row(k), Math.min(hold, length), vel(rng.range(0.56, 0.78)), i && rng.chance(0.25) ? rng.pick([0.65, 0.8]) : 1]);
		at += gaps[i % 3];
	});
	return { rate, length, notes, phrase: true };
}

// The same phrase as it returns once the weight is back: an octave down (its layer
// sees to that) and in seven tenths of the time, so it slides against the first.
export function closerPhrase(pattern, h) {
	const beat = 60 / (h.bpm || 90);
	const seconds = (x) => (x / pattern.rate) * beat * 0.7;
	const last = pattern.notes[pattern.notes.length - 1];
	const { rate, step } = slowGrid(h, Math.min(seconds(pattern.length), 26));
	const length = Math.min(MAX_STEPS, Math.max(Math.round(seconds(pattern.length) / step), Math.round(seconds(last[0]) / step) + 4));
	const notes = pattern.notes.map(([s, r, l, v]) => [Math.round(seconds(s) / step), r, Math.max(1, Math.round(seconds(l) / step)), vel(v * 0.95), 1]).filter((x) => x[0] < length);
	return { rate, length, notes };
}

// One tone at a time, and most of the time none: something calls and is gone.
export function lonePattern(h, rng, { every = [11, 26], hold = [2.5, 6] } = {}) {
	const { rate, step, length } = slowGrid(h, rng.range(60, 90));
	const rows = [rng.pick([...h.restDegrees]), rng.pick(h.scale), rng.pick(h.scale)].map((r) => r + h.n * rng.pick([1, 1, 2]));
	const notes = [];
	let at = Math.round(rng.range(0.5, 7) / step);
	while (at < length) {
		notes.push([at, rng.pick(rows), Math.max(1, Math.round(rng.range(hold[0], hold[1]) / step)), vel(rng.range(0.55, 0.8)), rng.pick([0.6, 0.75, 0.9, 1])]);
		at += Math.max(1, Math.round(rng.range(every[0], every[1]) / step));
	}
	return { rate, length, notes };
}

// The ground of a song. Its tones begin at different places and each lasts as long as
// the loop, so there is never a moment when the drone starts over.
export function groundPattern(h, rng) {
	const { rate, length } = slowGrid(h, rng.range(40, 64));
	const notes = [[0, 0, length, 0.8, 1]];
	if (rng.chance(0.8)) notes.push([Math.round(length * rng.range(0.3, 0.6)), h.fifth, length, vel(rng.range(0.5, 0.62)), 1]);
	if (rng.chance(0.3)) notes.push([Math.round(length * rng.range(0.12, 0.28)), h.n, Math.round(length * rng.range(0.4, 0.7)), 0.44, 1]);
	return { rate, length, notes };
}

// A chord that never moves; its tones arrive at places of their own and stay.
export function settledPattern(h, rng) {
	const { rate, length } = slowGrid(h, rng.range(44, 70));
	const chord = rng.chance(0.7) ? openVoicing(h.chord, h.n) : h.chord;
	const notes = chord.map((row, i) => [i ? Math.round(length * rng.range(0.06, 0.55)) : 0, row, i && rng.chance(0.5) ? Math.round(length * rng.range(0.4, 0.8)) : length, vel(0.74 - i * 0.05), 1]);
	return { rate, length, notes, whole: true };
}

// The same with a voicing of its own: two tones are there from the first beat, the rest
// join within the loop, and now and then the lowest is heard again on top.
export function hangingPattern(h, rng, rows) {
	const { rate, length } = slowGrid(h, rng.range(48, 76));
	const notes = rows.map((row, i) => [i < 2 ? 0 : Math.round(length * rng.range(0.12, 0.5)), row, i > 1 && rng.chance(0.35) ? Math.round(length * rng.range(0.45, 0.8)) : length, vel(0.74 - i * 0.04), 1]);
	if (rng.chance(0.35)) notes.push([Math.round(length * rng.range(0.25, 0.6)), rows[rng.chance(0.6) ? 0 : 1] + h.n, Math.round(length * rng.range(0.3, 0.6)), 0.42, 1]);
	return { rate, length, notes, whole: true };
}

// A ground whose tones enter one after another, minutes long.
export function enteringPattern(h, rng, rows) {
	const { rate, length } = slowGrid(h, rng.range(44, 68));
	const notes = rows.map((row, i) => [i ? Math.round(length * rng.range(0.2, 0.5) * i) % length : 0, row, length, vel(i ? rng.range(0.56, 0.72) : 0.8), 1]);
	return { rate, length, notes };
}

// Slots: the chord as Low Pass plays it. Each voice has a range and a clock of its own,
// and every ten or twenty seconds it takes a small step, or stays, or rests; never onto a
// tone that is sounding. The whole takes minutes to come round, so no two moments of it
// are the same chord.
const SLOTS = [
	[0, 4, 0.5],
	[3, 8, 0.72],
	[5, 9, 0.85],
	[7, 12, 0.78],
];
export function slotsPattern(h, rng, { voices = 3, swell = 6 } = {}) {
	const { rate, step, length } = slowGrid(h, rng.range(110, 190));
	const m = h.scale.length;
	const notes = [];
	const slots = rng.shuffle([0, 1, 2, 3]).slice(0, voices).sort();
	const busy = (row, from, to) => notes.some((x) => (((x[1] - row) % h.n) + h.n) % h.n === 0 && x[0] < to && x[0] + x[2] > from);
	slots.forEach((slot, v) => {
		const [low, high, loud] = SLOTS[slot];
		let k = rng.int(low, high);
		// Somebody is there from the first beat.
		let at = v ? Math.round((rng.range(0.5, 7) * v) / step) : 0;
		while (at < length) {
			const hold = Math.max(1, Math.round((swell + rng.range(7, 17)) / step));
			let move = k + rng.weighted([[0, 2.5], [1, 2.5], [-1, 2.5], [2, 1.2], [-2, 1.2]]);
			if (move < low || move > high) move = Math.min(high, Math.max(low, 2 * k - move));
			if (slot === 0 && rng.chance(0.6)) move = rng.chance(0.6) ? 0 : Math.max(0, h.scale.indexOf(h.fifth));
			for (let turn = 0; turn < m && busy(scaleRow(h, move), at, at + hold); turn++) move = move >= high ? low : move + 1;
			k = move;
			if (!at || !rng.chance(0.2)) notes.push([at, scaleRow(h, k), Math.min(hold, length), vel(loud * rng.range(0.85, 1.12)), at && rng.chance(0.3) ? rng.pick([0.6, 0.8]) : 1]);
			at += Math.max(1, Math.round(hold * 0.85 + rng.range(0, 6) / step));
		}
	});
	return { rate, length, notes };
}

// Once a minute or so: the note is how long it takes to come.
export function omenPattern(h, rng) {
	const { rate, step, length } = slowGrid(h, rng.range(100, 170));
	const notes = [];
	let at = Math.round(rng.range(6, 16) / step);
	while (at < length) {
		notes.push([at, rng.pick([0, h.fifth, rng.pick(h.chord)]), Math.max(1, Math.round(rng.range(5, 10) / step)), vel(rng.range(0.55, 0.85)), rng.pick([0.8, 1, 1])]);
		at += Math.max(2, Math.round(rng.range(38, 80) / step));
	}
	return { rate, length, notes };
}

// Air that comes and goes over the bed, a quarter of a minute at a time.
export function hazePattern(h, rng) {
	const { rate, step, length } = slowGrid(h, rng.range(44, 72));
	const rows = [0, h.fifth, rng.pick(h.chord)].map((r) => r + h.n * rng.pick([0, 1, 1]));
	const notes = [];
	let at = Math.round(rng.range(0, 6) / step);
	let k = 0;
	while (at < length - Math.ceil(4 / step)) {
		const hold = Math.max(2, Math.round(rng.range(9, 22) / step));
		notes.push([at, rows[k++ % rows.length], Math.min(hold, length), vel(rng.range(0.5, 0.75)), rng.pick([0.8, 1, 1])]);
		at += hold + Math.round(rng.range(0, 9) / step);
	}
	return { rate, length, notes };
}

// A cluster of glitches about once a bar for a few bars, then a long nothing.
export function flawPattern(h, rng, { every = [2.8, 5.5] } = {}) {
	const { rate, step, length } = slowGrid(h, rng.range(26, 46));
	const notes = [];
	let at = Math.round(rng.range(0.5, 4) / step);
	const end = length * rng.range(0.55, 0.8);
	while (at < end) {
		notes.push([at, rng.pick(h.chord) + h.n * rng.pick([1, 1, 2]), 1, vel(rng.range(0.45, 0.8)), rng.pick([0.75, 0.9, 1])]);
		at += Math.max(1, Math.round(rng.range(every[0], every[1]) / step));
	}
	return { rate, length, notes };
}

// Drum rows that sound a note of their own. In a loop they turn into a tune nobody
// wrote, so a surprise leaves them out and gives a few of their places to noise.
const SOUNDING = new Set(['tom', 'block', 'ping', 'conga', 'perc', 'metal', 'anvil', 'pin', 'drop', 'rim']);

export function withoutTones(pattern, rows, rng) {
	const noise = rows.findIndex((name) => name === 'puff' || name === 'shaker' || name === 'maracas');
	const taken = new Set(pattern.notes.map((x) => `${x[0]}:${x[1]}`));
	const notes = [];
	for (const x of pattern.notes) {
		if (!SOUNDING.has(rows[x[1]])) notes.push(x);
		// A rim marks the beat, so the beat stays: a puff there, or a faint snare.
		else if (rows[x[1]] === 'rim' && x[1] === 2) {
			const row = rows.includes('puff') ? rows.indexOf('puff') : 1;
			if (!taken.has(`${x[0]}:${row}`)) notes.push([x[0], row, x[2], vel(x[3] * 0.75), x[4]]);
			taken.add(`${x[0]}:${row}`);
		} else if (noise >= 0 && rng.chance(0.3) && !taken.has(`${x[0]}:${noise}`)) {
			taken.add(`${x[0]}:${noise}`);
			notes.push([x[0], noise, x[2], vel(x[3] * 0.8), x[4]]);
		}
	}
	return { ...pattern, notes };
}

// Rattles are felt before they are noticed: a few beats, then gone.
export function rattlePattern(h, rng, { steady = false } = {}) {
	const notes = [];
	// The ones that are more felt than heard may stay for as long as the sub does.
	const cell = steady ? rng.pick([[[0, 16]], [[0, 16]], [[0, 12]], [[4, 12]], [[0, 6], [8, 8]]]) : rng.pick([
		[[6, 2]],
		[[12, 4]],
		[[2, 2], [10, 2]],
		[[0, 4], [8, 4]],
		[[4, 4], [14, 2]],
		[[0, 16]],
		[[7, 1], [15, 1]],
	]);
	cell.forEach(([s, l], i) => notes.push([s, 0, l, vel(rng.range(0.6, 0.85)), i ? rng.pick([0.7, 1]) : 1]));
	return { rate: 1, length: 16, notes };
}

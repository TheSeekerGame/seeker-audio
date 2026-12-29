// Noise that does not sound like noise. Two records by Current Value were measured
// for this: a rattle like a slip of paper that the sub sets trembling, a fast one
// that swells and shuts, a hiss that only underlines the sub, and hats that are
// wide and smooth. What they have in common is not a trick of the noise, which is
// plain, but of its shape: nothing starts at full level, the energy sits between
// 4 and 9 kHz where little else is, the two sides are independent, and all of it
// is quieter than one would think. Nothing of the records is in here.

import { Noise, clamp } from './core.js';

const STEPS = 1024;
const REACH = 12;
// 1 / cosh(x), from 0 to 12: the outline of one tick.
const SECH = new Float32Array(STEPS + 1);
for (let i = 0; i <= STEPS; i++) SECH[i] = 1 / Math.cosh((i * REACH) / STEPS);

const PLACES = [0.05, 0.31, 0.55, 0.8];
const APART = [-9, -3, 3, 9];
const SIDE_CENTS = 12;

// The paper itself: per ear, four edges that each touch once in a cycle of the sub.
// The left ear's run a little slow and the right ear's a little fast, their places
// wander, some strike hard for a while and then hardly at all, and what one ear
// hears the other hears weaker. So it is locked to the note and never repeats.
export class PaperGate {
	constructor(sr, seed = 0x1234567) {
		this.sr = sr;
		this.rnd = new Noise(seed);
		this.edges = [];
		for (let side = 0; side < 2; side++) {
			for (let k = 0; k < 4; k++) {
				this.edges.push({
					side,
					ratio: 2 ** (((side ? 1 : -1) * SIDE_CENTS + APART[k]) / 1200),
					// Cycles until it touches again.
					wait: PLACES[k] + side * 0.13,
					level: 0,
					target: 0,
					turns: 0,
					t: Infinity,
					own: 0,
					other: 0,
				});
			}
		}
	}

	gauss() {
		return this.rnd.next() + this.rnd.next() + this.rnd.next();
	}

	touch(edge, rise) {
		const { rnd } = this;
		edge.wait += 1 + 0.022 * rnd.next();
		if (edge.turns-- <= 0) {
			edge.turns = Math.round(3 + 6 * rnd.unit());
			edge.target = 7 * this.gauss();
		}
		edge.level += (edge.target - edge.level) * 0.35;
		edge.own = 10 ** (Math.min(16, edge.level + 3.5 * this.gauss()) / 20);
		edge.other = edge.own * 10 ** (-(2 + 13 * rnd.unit()) / 20);
		edge.t = -5 * rise;
	}

	// How far the noise is open in each ear. `inc` is cycles per sample, `stretch` how
	// much longer than usual a tick lasts.
	fill(left, right, n, inc, stretch = 1) {
		left.fill(0, 0, n);
		right.fill(0, 0, n);
		const rise = 0.00022 * stretch;
		const fall = 0.00034 * stretch;
		const end = fall * 8;
		const dt = 1 / this.sr;
		const up = STEPS / REACH / rise;
		const down = STEPS / REACH / fall;
		for (const edge of this.edges) {
			const step = inc * edge.ratio;
			const near = edge.side ? right : left;
			const far = edge.side ? left : right;
			let i = 0;
			while (i < n) {
				if (edge.wait <= 0) this.touch(edge, rise);
				// Up to the next touch, or the end of the block.
				const until = Math.min(n, i + Math.max(1, Math.ceil(edge.wait / step)));
				edge.wait -= (until - i) * step;
				for (; i < until && edge.t < end; i++) {
					const y = SECH[Math.min(STEPS, edge.t < 0 ? (-edge.t * up) | 0 : (edge.t * down) | 0)];
					near[i] += edge.own * y;
					far[i] += edge.other * y;
					edge.t += dt;
				}
				i = until;
			}
		}
	}
}

// How two independent noises are shared between the ears. At 0 both hear the same;
// at 0.8 each hears its own, as wide as the records; from there to 1 the ears begin
// to disagree, wider than two separate noises can be, at some cost in mono.
export function sides(width) {
	const c = width < 0.8 ? 1 - width / 0.8 : (-(width - 0.8) / 0.2) * 0.33;
	return [Math.sqrt((1 + c) / 2), Math.sqrt((1 - c) / 2)];
}

// The shadow: noise that breathes twice in a cycle, open where the sub's wave
// crosses zero and nearly shut at its peaks, as if the sub pressed it down.
export const SHADOW = new Float32Array(257);
for (let i = 0; i <= 256; i++) {
	const c = Math.cos(2 * Math.PI * (i / 256 - 0.444));
	SHADOW[i] = 0.25 + 0.75 * Math.abs(c) * (c < 0 ? 0.9 : 1);
}

// The flutter: every tick swells and is shut, a long one and a short one in turn,
// over a line of accents sixteen long.
const ACCENTS = [-7, -2, -5, -2, 3, 6, 0, -1, -6, -2, -5, -2, 2, 6, -1, -2].map((x) => 10 ** (x / 20));

const vary = (k) => {
	let h = Math.imul(k ^ 0x9e3779b9, 0x85ebca6b);
	h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
	return ((h ^ (h >>> 16)) >>> 0) / 2147483648 - 1;
};

// How open it is at a moment. `turns` counts ticks, `span` is the time between two.
export function flutterAt(turns, span, stretch = 1) {
	const u = turns - 0.444;
	const first = Math.floor(u + 0.62) - 1;
	// Fast ones have less time to swell.
	const room = Math.min(1, span / 0.06);
	let g = 0;
	for (let j = first; j <= first + 2; j++) {
		const odd = j & 1;
		const d = (u - j - (odd ? 0.07 : 0)) * span;
		if (d < -0.045 || d > 0.03 * stretch) continue;
		const e = d < 0 ? Math.exp(d / ((odd ? 0.0076 : 0.0041) * stretch * (0.35 + 0.65 * room))) * (0.93 + 0.07 * Math.max(0, 1 + d / 0.0012)) : Math.exp(-d / (0.0026 * stretch));
		g += e * ACCENTS[j & 15] * (1 + 0.1 * vary(j));
	}
	return g;
}

// The outline of a smooth hit: up like a bell and, if it is short, down like one
// with a rounded shoulder; if it is long, down along half a cosine to nothing, so it
// closes instead of fading. t is seconds from its loudest moment.
export function bell(t, rise, fall, open) {
	if (t < 0) {
		if (open) return 0.5 + 0.5 * Math.cos(Math.PI * Math.max(-1, t / rise));
		const x = t / rise;
		return Math.max(0, (Math.exp(-0.5 * x * x) - 0.044) / 0.956);
	}
	if (open) return t >= fall ? 0 : 0.5 + 0.5 * Math.cos((Math.PI * t) / fall);
	const round = fall * 0.98;
	return Math.exp(((1 - Math.sqrt(1 + (t / round) ** 2)) * round) / fall);
}
// How long before its loudest moment a hit begins.
export const lead = (rise, open) => rise * (open ? 1 : 2.5);

export const softTone = (tone) => 2 ** ((clamp(tone, 0, 1) - 0.5) * 1.5);

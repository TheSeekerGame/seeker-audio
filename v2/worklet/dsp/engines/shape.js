// Turns a drum recipe (drums.js) into a neighbour of itself. A seed decides what is
// different, always the same way, so a piece found by rolling the dice travels in a link
// as one number; four knobs then move the result. Pitched parts only ever move by
// harmonics of the base.
//
// Links depend on every number here: what a seed does must not change.

import { Rng } from '../../../js/rng.js';
import { clamp } from '../core.js';

// Steps of the pitch knob, down and up from where the part is.
const STEPS = [1 / 2, 9 / 16, 5 / 8, 3 / 4, 7 / 8, 1, 9 / 8, 5 / 4, 3 / 2, 7 / 4, 2];
// Harmonics a turned part may sit on, by how far it is from its own.
const HARMONICS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 14, 16, 18, 20, 21, 24, 28, 32, 36, 42];

function neighbour(rng, mult, reach) {
	const near = HARMONICS.filter((x) => x >= mult / reach && x <= mult * reach);
	return near.length ? rng.pick(near) : mult;
}

const VARY = {
	kick(r, rng, by) {
		by('drop', 0.6, 1.7);
		by('dropTime', 0.7, 1.5);
		by('zap', 0.5, 1.8);
		by('zapTime', 0.7, 1.4);
		by('hold', 0.6, 1.7);
		by('decay', 0.6, 1.8);
		by('clickHp', 0.5, 1.6);
		r.click = clamp(r.click * rng.range(0.2, 2) + rng.range(0, 0.06), 0, 0.5);
		r.knock = rng.chance(0.5) ? r.knock : rng.range(0, 0.22);
		r.skin = rng.chance(0.5) ? r.skin : rng.range(0, 0.16);
		r.drive = clamp(r.drive + rng.range(-0.25, 0.35), 0, 0.9);
		if (r.rumble) r.rumble = rng.chance(0.5) ? 0 : r.rumble * rng.range(0.6, 1.3);
		// Two turns on the way down at least, or it is a tone; ten at most, or a laser.
		const turns = r.drop * r.dropTime + r.zap * r.zapTime;
		r.zap *= clamp(turns, 2, 10) / turns;
	},
	snare(r, rng, by) {
		r.mult = rng.pick([3, 4, 5, 6, 7, 9]);
		r.r2 = rng.range(1.45, 2.4);
		by('body', 0.35, 1.5);
		by('bend', 0.4, 1.8);
		by('bendTime', 0.6, 1.6);
		by('bodyDecay', 0.5, 1.7);
		by('noise', 0.7, 1.3);
		by('hp', 0.6, 1.5);
		by('bp', 0.6, 1.5);
		by('q', 0.7, 2);
		by('decay', 0.5, 1.7);
		by('snap', 0.4, 1.7);
		r.buzz = rng.chance(0.6) ? r.buzz : rng.range(0, 0.5);
		r.wait = rng.chance(0.75) ? r.wait : rng.range(0, 0.012);
		r.room = rng.range(0.05, 0.4);
		r.ring = rng.chance(0.75) ? r.ring : rng.range(0.08, 0.32);
		r.ringF = rng.range(2200, 6500);
		r.layer = rng.chance(0.7) ? r.layer : rng.range(0.1, 0.4);
		r.drive = clamp(r.drive + rng.range(-0.2, 0.3), 0, 0.8);
	},
	clap(r, rng, by) {
		if (r.kind === 'rim') {
			r.mult = neighbour(rng, r.mult, 1.9);
			by('tail', 0.6, 2.4);
			r.click = 0.7 * rng.range(0.3, 1.5);
			return;
		}
		r.bursts = rng.int(2, 6);
		by('spacing', 0.55, 1.8);
		by('center', 0.6, 1.7);
		by('q', 0.6, 2.2);
		by('tail', 0.45, 1.8);
	},
	hat(r, rng, by) {
		r.metal = rng.chance(0.45) ? r.metal : rng.range(0, 1);
		by('scale', 0.65, 1.7);
		by('bp', 0.62, 1.25);
		by('hp', 0.62, 1.25);
		by('closed', 0.5, 2);
		by('open', 0.5, 1.7);
		r.room = rng.range(0, 0.25);
		by('spark', 0.3, 1.7);
		r.tilt = rng.range(0.75, 1.25);
	},
	tom(r, rng, by) {
		r.mult = neighbour(rng, r.mult, 2);
		r.drop = rng.chance(0.15) ? -rng.range(0.1, 0.35) : r.drop * rng.range(0.4, 2.2);
		by('dropTime', 0.5, 1.9);
		by('decay', 0.5, 1.9);
		r.r2 = rng.range(1.4, 3.1);
		r.a2 = rng.range(0, 0.55);
		r.click = clamp(r.click * rng.range(0.2, 2.2), 0, 0.6);
	},
	metal(r, rng, by) {
		r.mult = neighbour(rng, r.mult, 2);
		r.ratio = rng.pick([1.19, 1.414, 1.5, 1.732, 2.25, 2.76, 3.5]);
		by('index', 0.35, 1.7);
		by('decay', 0.45, 1.9);
	},
	cymbal(r, rng, by) {
		by('scale', 0.7, 1.4);
		by('bp', 0.6, 1.3);
		by('hp', 0.6, 1.3);
		by('decay', 0.4, 1.5);
		r.noise = rng.range(0.25, 0.95);
		r.bell = rng.range(0, 0.24);
		r.tilt = rng.range(0.75, 1.2);
	},
	shaker(r, rng, by) {
		by('hp', 0.5, 1.4);
		by('attack', 0.35, 2.6);
		by('decay', 0.5, 2);
		r.tilt = rng.range(0.7, 1.2);
	},
	puff(r, rng, by) {
		by('center', 0.45, 2.2);
		by('spread', 0.5, 2);
		by('decay', 0.6, 2.8);
	},
	swell(r, rng, by) {
		by('low', 0.5, 2.6);
		by('high', 0.5, 1.4);
		r.span = rng.range(0.7, 1.5);
	},
};

const scale = (value, k) => (Array.isArray(value) ? value.map((x) => x * k) : value * k);

// The recipe of a piece: its part, turned by its seed, moved by its knobs.
export function shapeRecipe(recipe, { seed, pitch, tone, length, snap }) {
	if (!seed && !pitch && !tone && !length && !snap) return recipe;
	const r = { ...recipe };
	const { type } = r;
	if (seed) {
		const rng = new Rng(seed);
		VARY[type](r, rng, (key, lo, hi) => (r[key] = scale(r[key], lo * (hi / lo) ** rng.next())));
	}
	const long = 2 ** (length * 1.6);
	const bright = 2 ** (tone * 1.1);
	const sharp = 2 ** (snap * 1.8);
	const by = (k, ...keys) => {
		for (const key of keys) if (r[key] !== undefined) r[key] = scale(r[key], k);
	};
	if (pitch) r.lift = STEPS[Math.round(pitch * 5) + 5];
	if (length) {
		by(long, 'decay', 'tail', 'closed', 'open');
		by(long ** 0.6, 'bodyDecay', 'hold');
		if (type === 'swell') r.span = (r.span ?? 1) * long;
	}
	if (tone) {
		by(bright, 'hp', 'bp', 'center', 'ringF', 'clickHp', 'low', 'high', 'a2');
		if (type === 'metal') by(bright, 'index');
		if (type === 'kick') by(bright ** 0.6, 'zap', 'click');
		if (type === 'hat' || type === 'cymbal' || type === 'shaker') r.tilt = (r.tilt ?? 1) * bright;
	}
	if (snap) {
		if (type === 'clap' && r.kind === 'rim') r.click ??= 0.7;
		if (type === 'cymbal') r.spark ??= 0.35;
		by(sharp, 'snap', 'click', 'spark', 'layer');
		by(sharp ** 0.6, 'knock', 'bend');
		by(1 / sharp, 'attack');
		by(1 / Math.sqrt(sharp), 'room', 'spacing', 'wait');
		if (type === 'kick' || type === 'snare') r.drive = clamp(r.drive + snap * 0.3, 0, 1);
		if (type === 'tom' || type === 'kick') by(sharp ** 0.35, 'drop');
	}
	return r;
}

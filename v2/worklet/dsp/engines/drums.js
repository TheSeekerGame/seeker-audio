// The drum kits. The kick's body is not made here: it is the low end's one
// oscillator (../lowend.js), and this instrument only tells it how to move
// (kickRecipe) and adds what happens above it: the click, the knock, the skin of
// the drum, the rumble of a techno room. Everything else in a kit is synthesized
// on the spot from a recipe: a tuned body, one or two noise bands that are
// different on the left and the right, and a transient a millisecond or two long.
//
// Envelopes have two stages, a fast one that makes the hit and a slow, quiet one
// that makes the room around it. Hits vary a little from one to the next, always
// the same way at the same place in the song.
//
// Each of the eight rows can also be a piece of its own (js/pieces.js): a part of another
// kit, turned into a neighbour of itself (shape.js), louder or softer than its kit has it.
//
// Pitched parts sit on palette harmonics of the base. Noise is unpitched, which
// the tuning leaves free.

import { PolyEngine, Voice, MAX_BLOCK } from '../poly.js';
import { Noise, SVF, OnePole, Saturator, clamp, lerp, panGains, sin1, softClip, decayCoef } from '../core.js';
import { instrumentDefaults } from '../../../js/instruments.js';
import { indexValue } from '../../../js/tuning.js';
import { pieceGain } from '../../../js/pieces.js';
import { TRIMS } from './trims.js';
import { shapeRecipe } from './shape.js';
import { PaperGate, bell, lead, sides } from '../paper.js';

const HIT_L = new Float32Array(MAX_BLOCK);
const HIT_R = new Float32Array(MAX_BLOCK);
const MIX_L = new Float32Array(MAX_BLOCK);
const MIX_R = new Float32Array(MAX_BLOCK);
const GRAIN_L = new Float32Array(MAX_BLOCK);
const GRAIN_R = new Float32Array(MAX_BLOCK);

// Smooth hats, by what they stand in for: the bell they follow (in seconds), the
// band they fill, how much of the paper's grain is in them, and a level that keeps
// them as loud as the struck ones.
const SMOOTH = {
	closed: { rise: 0.0055, fall: 0.0043, hp: 2200, hpq: 0.5, lp: 8300, lpq: 0.68, grain: 0.8, level: 0.72 },
	ghost: { rise: 0.003, fall: 0.003, hp: 3600, hpq: 0.6, lp: 9500, lpq: 0.68, grain: 0.8, level: 0.56 },
	open: { rise: 0.008, fall: 0.054, hp: 3400, hpq: 0.6, lp: 11500, lpq: 0.7, grain: 0.25, open: true, level: 0.32 },
	cymbal: { rise: 0.0097, fall: 0.054, hp: 1650, hpq: 0.95, lp: 12000, lpq: 0.62, grain: 0.25, open: true, level: 0.3 },
	shaker: { rise: 0.0075, fall: 0.0075, hp: 4300, hpq: 0.5, lp: 11000, lpq: 0.62, grain: 0.6, level: 0.5 },
};

export const KICK = 0;
export const CLOSED_HAT = 3;
export const OPEN_HAT = 4;

// Hi-hat and cymbal partials, deliberately inharmonic.
const METAL_FREQS = [205.3, 304.4, 369.6, 522.7, 540, 800];
const ROW_PAN = [0, 0.04, -0.08, 0.3, 0.22, -0.34, 0.36, -0.42];
// How far each row travels when its place turns with the pan loop.
const ROAM = [0, 0, 0.2, 0.35, 0.95, 0.4, 0.8, 0.6];

// A place in the stereo field for a step: a loop of `length` places that turns
// against the pattern. Five places over a bar of thirty-six steps come round only
// every fifth bar, so a plain pattern keeps moving.
export function orbitPan(home, reach, step, length) {
	const n = Math.round(length);
	if (n < 2 || !reach || step === undefined) return home;
	// Neighbouring steps land far apart: each moves by the golden share of the loop.
	const stride = Math.max(1, Math.round(n * 0.382));
	const place = ((step % n) * stride) % n;
	return clamp(home * (1 - reach) + reach * ((2 * place) / (n - 1) - 1) * 0.85, -1, 1);
}

// Kick times are time constants in seconds; drop and zap are how far above the
// note, in Hz, its two sweeps begin. Their product is the number of turns the
// sine makes on the way down: around three to five is what a chest feels.
const kick = (o) => ({ type: 'kick', drop: 230, dropTime: 0.016, zap: 1800, zapTime: 0.0016, hold: 0.035, decay: [0.06, 0.17], drive: 0.4, level: 0.95, click: 0.22, clickHp: 3500, knock: 0.08, skin: 0, rumble: 0, ...o });
const snare = (o) => ({ type: 'snare', mult: 4, r2: 1.78, body: 0.6, bend: 0.5, bendTime: 0.05, bodyDecay: 0.13, buzz: 0.2, noise: 0.7, wait: 0, hp: 1800, bp: 5200, q: 0.8, decay: [0.1, 0.26], room: 0.18, ring: 0, ringF: 4500, snap: 0.35, layer: 0, drive: 0.3, level: 0.85, ...o });
const clap = (o) => ({ type: 'clap', kind: 'clap', bursts: 3, spacing: 0.0095, center: 1350, q: 1.3, tail: [0.1, 0.26], mult: 16, level: 0.8, ...o });
const hat = (o) => ({ type: 'hat', metal: 0.35, scale: 1.5, bp: 10500, hp: 7800, closed: [0.022, 0.07], open: [0.2, 0.5], room: 0.12, spark: 0.5, level: 0.42, ...o });
const tom = (o) => ({ type: 'tom', mult: 3, drop: 0.45, dropTime: 0.1, decay: [0.2, 0.6], r2: 1.59, a2: 0.28, click: 0.12, level: 0.75, ...o });
const metal = (o) => ({ type: 'metal', mult: 6, ratio: 1.414, index: 2.6, decay: [0.15, 0.5], level: 0.5, ...o });
const cymbal = (o) => ({ type: 'cymbal', scale: 2.2, bp: 8500, hp: 6000, decay: [0.6, 1.4], noise: 0.55, bell: 0.14, level: 0.32, ...o });
const shaker = (o) => ({ type: 'shaker', hp: 6500, attack: 0.009, decay: [0.05, 0.14], level: 0.42, ...o });

// A short breath of noise around 1.4 kHz, never quite the same twice.
const puff = (o) => ({ type: 'puff', center: 1440, spread: 0.2, decay: [0.045, 0.12], level: 0.6, ...o });
// Noise that swells into the next step and is cut off just before it.
const swell = (o) => ({ type: 'swell', low: 1000, high: 9000, level: 0.5, ...o });

const KITS = {
	// Measured from the owner's own music: a kick 45 ms long whose click is only the
	// start of its sweep, dry noise for hats, breaths instead of a snare.
	seeker: {
		rows: [
			kick({ drop: 38, dropTime: 0.0085, zap: 1550, zapTime: 0.00103, hold: 0.031, decay: [0.0035, 0.022], drive: 0.12, level: 0.98, click: 0.02, clickHp: 5000, knock: 0, skin: 0 }),
			snare({ mult: 5, body: 0.35, bend: 0.4, bodyDecay: 0.06, buzz: 0, noise: 0.5, hp: 2400, bp: 5200, q: 0.7, decay: [0.05, 0.14], room: 0.2, snap: 0.35, drive: 0.1 }),
			clap({ kind: 'rim', mult: 14, tail: [0.02, 0.05], level: 0.6 }),
			hat({ metal: 0, bp: 8200, hp: 6200, closed: [0.011, 0.034], open: [0.1, 0.3], room: 0.02, spark: 0.5 }),
			hat({ metal: 0, bp: 8200, hp: 6400, closed: [0.009, 0.026], open: [0.009, 0.026], room: 0.02, spark: 0.35, level: 0.42 }),
			tom({ mult: 3, drop: 0.3, dropTime: 0.05, decay: [0.1, 0.3], a2: 0.2, click: 0.05 }),
			puff({}),
			swell({}),
		],
	},
	// The Seeker kit: a round, deep kick, soft wood and glass on top, and hats
	// that are more air than metal.
	deep: {
		rows: [
			kick({ drop: 150, dropTime: 0.021, zap: 900, zapTime: 0.0021, hold: 0.045, decay: [0.075, 0.2], drive: 0.22, click: 0.12, clickHp: 2600, knock: 0.05, skin: 0.05 }),
			snare({ mult: 5, body: 0.42, bend: 0.3, bodyDecay: 0.09, buzz: 0, noise: 0.5, hp: 2400, bp: 6200, q: 0.7, decay: [0.07, 0.2], room: 0.3, snap: 0.3, drive: 0.1 }),
			clap({ kind: 'rim', mult: 14, tail: [0.03, 0.07], level: 0.6 }),
			hat({ metal: 0.08, bp: 9500, hp: 7000, closed: [0.02, 0.06], open: [0.18, 0.5], room: 0.2, spark: 0.35 }),
			null,
			tom({ mult: 3, drop: 0.2, dropTime: 0.06, decay: [0.16, 0.45], a2: 0.2, click: 0.06 }),
			tom({ mult: 18, drop: 0.05, dropTime: 0.02, decay: [0.05, 0.16], r2: 2.76, a2: 0.4, click: 0.15, level: 0.5 }),
			shaker({ hp: 7500, attack: 0.014, decay: [0.05, 0.15] }),
		],
	},
	soft: {
		rows: [
			kick({ drop: 95, dropTime: 0.024, zap: 500, zapTime: 0.002, hold: 0.03, decay: [0.08, 0.2], drive: 0.2, click: 0.07, clickHp: 1600, knock: 0.05, skin: 0.12 }),
			snare({ body: 0.4, bend: 0.25, buzz: 0, noise: 0.55, hp: 1500, bp: 4000, q: 0.7, decay: [0.12, 0.32], snap: 0.14, room: 0.25, drive: 0.1 }),
			clap({ kind: 'snap', center: 2400, q: 2.2, tail: [0.04, 0.09], level: 0.75 }),
			hat({ metal: 0.12, scale: 1, bp: 9000, hp: 6200, closed: [0.03, 0.09], open: [0.25, 0.65], spark: 0.2 }),
			null,
			tom({ mult: 3, drop: 0.25 }),
			tom({ mult: 14, drop: 0.04, dropTime: 0.03, decay: [0.05, 0.15], r2: 2.5, a2: 0.45, click: 0.16, level: 0.55 }),
			shaker({ attack: 0.016, decay: [0.06, 0.18] }),
		],
	},
	808: {
		rows: [
			kick({ drop: 70, dropTime: 0.026, zap: 300, zapTime: 0.003, hold: 0.09, decay: [0.16, 0.5], drive: 0.3, click: 0.05, knock: 0.02 }),
			snare({ r2: 2, body: 0.55, bend: 0.12, bodyDecay: 0.16, buzz: 0, noise: 0.55, hp: 4000, bp: 8000, q: 0.7, decay: [0.07, 0.18], snap: 0.12, room: 0.08 }),
			clap({ bursts: 4, spacing: 0.0105, center: 1050, q: 1.2, tail: [0.18, 0.42] }),
			hat({ metal: 0.8, scale: 1, bp: 9500, hp: 7500, closed: [0.025, 0.08], open: [0.22, 0.65], spark: 0.2 }),
			null,
			tom({ mult: 2, drop: 0.2, dropTime: 0.1, decay: [0.3, 0.85], a2: 0, click: 0.03 }),
			metal({ mult: 14, ratio: 1.5, index: 0.9, decay: [0.12, 0.35], level: 0.42 }),
			shaker({ hp: 8000, attack: 0.004, decay: [0.03, 0.07] }),
		],
	},
	lofi: {
		post: { lp: 9000, grit: 0.35 },
		rows: [
			kick({ drop: 110, dropTime: 0.017, zap: 600, zapTime: 0.002, hold: 0.025, decay: [0.06, 0.15], drive: 0.7, click: 0.04, clickHp: 1800, knock: 0.1, skin: 0.12 }),
			snare({ body: 0.5, bodyDecay: 0.13, buzz: 0.1, noise: 0.6, hp: 1300, bp: 3400, q: 0.7, decay: [0.12, 0.3], snap: 0.12 }),
			clap({ kind: 'rim', mult: 16, tail: [0.03, 0.06], level: 0.7 }),
			hat({ metal: 0.25, scale: 1, bp: 7800, hp: 5200, closed: [0.035, 0.085], open: [0.22, 0.48], spark: 0.2 }),
			null,
			tom({ mult: 3 }),
			tom({ mult: 14, drop: 0.05, dropTime: 0.03, decay: [0.06, 0.18], r2: 2.5, a2: 0.45, click: 0.18, level: 0.55 }),
			shaker({ hp: 5000 }),
		],
	},
	metal: {
		rows: [
			kick({ drop: 210, dropTime: 0.014, zap: 2200, zapTime: 0.0017, hold: 0.03, decay: [0.05, 0.14], drive: 0.8, click: 0.22, knock: 0.2 }),
			snare({ body: 0.42, buzz: 0.5, noise: 0.62, ring: 0.3, ringF: 3300, snap: 0.32, drive: 0.5 }),
			clap({ bursts: 4, center: 1700, q: 2 }),
			hat({ metal: 0.95, scale: 1.5, bp: 9000, hp: 7000, closed: [0.035, 0.09], open: [0.3, 0.85] }),
			null,
			metal({ mult: 6, ratio: 1.414, index: 2.8, decay: [0.2, 0.6] }),
			metal({ mult: 18, ratio: 2.76, index: 1.8, decay: [0.1, 0.4], level: 0.42 }),
			shaker({}),
		],
	},
	club: {
		rows: [
			kick({ drop: 270, dropTime: 0.015, zap: 1700, zapTime: 0.0016, hold: 0.04, decay: [0.06, 0.16], drive: 0.6, click: 0.26, clickHp: 2800, knock: 0.1 }),
			snare({ r2: 1.75, body: 0.42, bodyDecay: 0.1, noise: 0.8, hp: 2500, bp: 7000, q: 0.65, decay: [0.1, 0.27], snap: 0.25 }),
			clap({ bursts: 4, spacing: 0.0082, center: 1150, q: 1.1, tail: [0.13, 0.32] }),
			hat({ metal: 0.4, scale: 1.6, bp: 11000, hp: 8200, closed: [0.025, 0.065], open: [0.18, 0.42] }),
			null,
			tom({ mult: 6, drop: 0.14, dropTime: 0.05, decay: [0.1, 0.28], r2: 1.5, a2: 0.2, click: 0.25, level: 0.6 }),
			clap({ kind: 'rim', mult: 16, tail: [0.025, 0.045], level: 0.65 }),
			shaker({ hp: 7000, decay: [0.05, 0.13] }),
		],
	},
	techno: {
		rows: [
			kick({ drop: 260, dropTime: 0.017, zap: 1500, zapTime: 0.0018, hold: 0.04, decay: [0.06, 0.16], drive: 0.75, click: 0.2, knock: 0.08, rumble: 0.45 }),
			snare({ r2: 1.75, buzz: 0.3, noise: 0.7, wait: 0.004, hp: 2000, bp: 5500, decay: [0.1, 0.26], drive: 0.4 }),
			clap({ bursts: 4, center: 1250, q: 1.4, tail: [0.16, 0.42] }),
			hat({ metal: 0.5, scale: 1.4, bp: 10500, hp: 8000, closed: [0.025, 0.07], open: [0.22, 0.55] }),
			null,
			metal({ mult: 9, ratio: 1.414, index: 1.8, decay: [0.07, 0.22], level: 0.45 }),
			cymbal({ scale: 2.3, bp: 9000, hp: 6500, decay: [0.6, 1.2], bell: 0.1 }),
			shaker({}),
		],
	},
	// Drum & bass: a short kick with a hard edge and a snare that fills the bar.
	dnb: {
		rows: [
			kick({ drop: 290, dropTime: 0.0125, zap: 2600, zapTime: 0.0015, hold: 0.03, decay: [0.045, 0.1], drive: 0.6, click: 0.34, clickHp: 4000, knock: 0.16 }),
			snare({ body: 0.68, bend: 0.8, bendTime: 0.03, bodyDecay: 0.11, buzz: 0.35, noise: 0.85, wait: 0.004, hp: 2300, bp: 6500, q: 0.7, decay: [0.12, 0.25], room: 0.22, snap: 0.6, layer: 0.3, drive: 0.45 }),
			clap({ spacing: 0.0062, center: 1600, q: 1.4, tail: [0.09, 0.2] }),
			hat({ metal: 0.3, scale: 1.6, bp: 11500, hp: 9000, closed: [0.016, 0.05], open: [0.14, 0.32], spark: 0.6 }),
			null,
			tom({ mult: 9, drop: 0.12, dropTime: 0.03, decay: [0.06, 0.15], r2: 2.5, a2: 0.4, click: 0.32, level: 0.5 }),
			cymbal({ scale: 2.4, bp: 9500, hp: 7000, decay: [0.45, 0.95], bell: 0.16 }),
			shaker({ hp: 8000, decay: [0.035, 0.09] }),
		],
	},
	// Hard and spotless: transients a millisecond wide, a snare like a slammed
	// door, and nothing left ringing.
	neuro: {
		rows: [
			kick({ drop: 330, dropTime: 0.0115, zap: 4200, zapTime: 0.0012, hold: 0.034, decay: [0.04, 0.09], drive: 0.8, click: 0.42, clickHp: 5200, knock: 0.14 }),
			snare({ mult: 4, r2: 1.66, body: 0.85, bend: 1.1, bendTime: 0.026, bodyDecay: 0.12, buzz: 0.45, noise: 0.72, hp: 2600, bp: 7400, q: 0.6, decay: [0.08, 0.18], room: 0.16, snap: 0.8, layer: 0.2, drive: 0.6 }),
			clap({ spacing: 0.0048, center: 2000, q: 1.2, tail: [0.06, 0.15] }),
			hat({ metal: 0.16, scale: 1.8, bp: 12500, hp: 9800, closed: [0.011, 0.036], open: [0.1, 0.24], room: 0.08, spark: 0.7 }),
			null,
			metal({ mult: 12, ratio: 1.732, index: 3.4, decay: [0.04, 0.14], level: 0.45 }),
			tom({ mult: 28, drop: 0.5, dropTime: 0.012, decay: [0.02, 0.06], r2: 1.9, a2: 0.6, click: 0.5, level: 0.45 }),
			shaker({ hp: 9000, attack: 0.006, decay: [0.02, 0.06] }),
		],
	},
	// Clicks, pins, and drops: a drum kit seen through a microscope.
	micro: {
		rows: [
			kick({ drop: 130, dropTime: 0.012, zap: 1500, zapTime: 0.0016, hold: 0.02, decay: [0.035, 0.09], drive: 0.15, click: 0.26, clickHp: 5000, knock: 0.04 }),
			snare({ mult: 9, r2: 2.3, body: 0.32, bend: 0.2, bodyDecay: 0.04, buzz: 0, noise: 0.6, hp: 3500, bp: 7500, q: 1.1, decay: [0.025, 0.08], room: 0.35, snap: 0.6, drive: 0 }),
			clap({ kind: 'rim', mult: 28, tail: [0.012, 0.03], level: 0.6 }),
			hat({ metal: 0, bp: 12000, hp: 9500, closed: [0.006, 0.024], open: [0.06, 0.18], room: 0.1, spark: 0.9 }),
			null,
			tom({ mult: 7, drop: 0.6, dropTime: 0.02, decay: [0.05, 0.14], r2: 3, a2: 0.2, click: 0.2, level: 0.6 }),
			tom({ mult: 42, drop: -0.3, dropTime: 0.02, decay: [0.015, 0.05], r2: 1.5, a2: 0.3, click: 0.3, level: 0.45 }),
			shaker({ hp: 10000, attack: 0.003, decay: [0.012, 0.04] }),
		],
	},
	// A long way down a concrete corridor: a kick that stays flat and then is gone, one
	// open hat with a note in it, and knocks so quiet they are only the groove.
	tunnel: {
		rows: [
			kick({ drop: 165, dropTime: 0.036, zap: 820, zapTime: 0.0032, hold: 0.12, decay: [0.022, 0.06], drive: 1.1, level: 0.7, click: 0.14, clickHp: 3200, knock: 0.16 }),
			snare({ body: 0.4, bodyDecay: 0.08, buzz: 0, noise: 0.6, hp: 1700, bp: 4200, q: 0.7, decay: [0.07, 0.18], room: 0.4, snap: 0.2 }),
			clap({ bursts: 3, spacing: 0.0085, center: 1500, q: 1, tail: [0.09, 0.24], level: 0.7 }),
			hat({ metal: 0.15, scale: 2, bp: 9000, hp: 5600, closed: [0.02, 0.06], open: [0.1, 0.24], room: 0.2, spark: 0.2 }),
			hat({ metal: 0.62, scale: 1.82, bp: 6400, hp: 2300, closed: [0.03, 0.07], open: [0.075, 0.2], room: 0.22, spark: 0.45 }),
			tom({ mult: 3, drop: 2.1, dropTime: 0.016, decay: [0.03, 0.09], r2: 1.5, a2: 0.12, click: 0.12, level: 0.6 }),
			tom({ mult: 11, drop: 0.5, dropTime: 0.008, decay: [0.014, 0.04], r2: 1.78, a2: 0.5, click: 0.4, level: 0.5 }),
			shaker({ hp: 5200, attack: 0.015, decay: [0.04, 0.1] }),
		],
	},
};

// How loud each kind of hit should be, in dB, measured as its loudest eighth of a
// second. A full kick measures about -4 on the same scale. tools/calibrate.mjs
// finds the gains that get every row of every kit there (trims.js), and
// tests/dsp.test.mjs checks them.
export const ROW_LOUDNESS = { snare: -12, clap: -15, snap: -17, rim: -18, hat: -22, 'open hat': -20, tom: -14, block: -19, drop: -20, pin: -21, conga: -16, shaker: -23, metal: -17, anvil: -19, ping: -18, ride: -22, crash: -18, perc: -17, maracas: -23, 'ghost hat': -26, puff: -19, swell: -27, knock: -20, ghost: -25 };
// Kits whose snare stands level with the kick.
export const SNARE_LIFT = { seeker: -3, dnb: 2.5, neuro: 3, metal: 1, deep: -2, micro: -4, soft: -1 };

// The open hat (row 4) shares the closed hat's recipe unless it has its own.
for (const kit of Object.values(KITS)) kit.rows[OPEN_HAT] ||= kit.rows[CLOSED_HAT];

export const DRUM_KITS = Object.keys(KITS);

class DrumVoice extends Voice {
	constructor(sr, engine, seed) {
		super();
		this.sr = sr;
		this.engine = engine;
		this.noise = new Noise(seed);
		this.f = Array.from({ length: 6 }, () => new SVF());
		this.dark = [new SVF(), new SVF()];
		this.air = [new SVF(), new SVF(), new SVF(), new SVF()];
		this.smooth = null;
		this.depth = 0;
		this.hpL = new OnePole();
		this.hpR = new OnePole();
		this.lp = new OnePole();
		this.lp2 = new OnePole();
		this.sat = new Saturator();
		this.metalPhase = new Float32Array(6);
		this.metalInc = new Float32Array(6);
		this.recipe = null;
		this.row = 0;
		this.amp = 0;
		// The kit's settings for this hit, and the fader of the piece.
		this.p = engine.params;
		this.gain = 1;
	}

	level() {
		return this.amp;
	}

	start(freq, vel, row) {
		const engine = this.engine;
		const piece = engine.pieces[row];
		const p = piece ? piece.params : engine.params;
		const name = engine.kitName;
		const kit = KITS[name];
		const r = piece ? piece.recipe : kit.rows[row] || kit.rows[0];
		const sr = this.sr;
		const base = engine.kickHz(p);
		// No two hits are quite alike: brightness and length move by a few percent.
		const vary = this.noise.next();
		const depth = row === KICK ? 0 : p.depth;
		const tone = (0.75 + p.tone * 0.5) * (1 + vary * 0.04) * (0.94 + vel * 0.08) * (1 - depth * 0.42);
		const bright = (0.6 + p.tone * 0.8) * (0.75 + vel * 0.45);
		this.recipe = r;
		this.row = row;
		this.vel = vel;
		this.p = p;
		this.gain = piece ? piece.gain : 1;
		this.trim = piece ? piece.trim * piece.gain : TRIMS.drums[name]?.[row] ?? 1;
		for (const f of this.f) f.reset();
		this.hpL.reset();
		this.hpR.reset();
		this.lp.reset();
		this.lp2.reset();
		this.sat.reset();
		this.t = 0;
		this.wide = p.width;
		this.soften(depth);
		this.smooth = null;
		[this.pl, this.pr] = panGains(orbitPan(ROW_PAN[row], ROAM[row], engine.ctx.step, p.orbit) * p.width);
		const length = (range) => lerp(range[0], range[1], p.decay) * (1 + vary * 0.06);
		const pair = (a, b, freqL, q, spread = 0.035) => {
			this.f[a].set(clamp(freqL * (1 - spread), 60, sr * 0.45), q, sr);
			this.f[b].set(clamp(freqL * (1 + spread), 60, sr * 0.45), q, sr);
		};
		switch (r.type) {
			case 'kick': {
				this.amp = vel;
				this.click = vel * r.click * bright * 1.1 * (1 - p.depth * 0.85);
				this.clickMul = decayCoef(0.0045, sr);
				this.hpL.setFreq(r.clickHp * tone, sr);
				this.knock = vel * r.knock * (1 - p.depth * 0.6);
				this.knockMul = decayCoef(0.035, sr);
				this.phase = 0;
				this.inc1 = (base * 4) / sr;
				this.pitch = 1;
				this.pitchMul = decayCoef(0.03, sr);
				this.skin = vel * r.skin;
				this.skinMul = decayCoef(0.035, sr);
				this.lp.setFreq(620, sr);
				this.rumble = 0;
				this.rumbleTarget = r.rumble ? vel * r.rumble * (0.5 + p.decay) : 0;
				this.rumbleDelay = Math.round(sr * 0.045);
				this.rumbleRise = 1 - Math.exp(-1 / (0.05 * sr));
				this.rumbleMul = decayCoef(lerp(0.4, 1, p.decay), sr);
				if (this.rumbleTarget) {
					this.lp2.setFreq(170, sr);
					this.f[0].set(base * 3, 1.4, sr);
				}
				break;
			}
			case 'snare': {
				let body = base * r.mult;
				while (body > 340) body *= 0.5;
				if (r.lift) body *= r.lift;
				this.inc1 = body / sr;
				this.inc2 = (body * r.r2) / sr;
				this.phase = 0;
				this.phase2 = 0;
				this.bend = r.bend * (0.5 + p.punch);
				this.pitch = 1;
				this.pitchMul = decayCoef(r.bendTime, sr);
				this.body = vel * r.body;
				this.bodyMul = decayCoef(r.bodyDecay * (0.7 + p.decay * 0.6), sr);
				this.buzz = 1 + r.buzz * 4;
				this.noiseWait = Math.round(r.wait * sr);
				this.amp = vel * r.noise;
				const t = length(r.decay);
				this.ampMul = decayCoef(t, sr);
				this.room = vel * r.room * r.noise * 0.5;
				this.roomMul = decayCoef(t * 2.6, sr);
				pair(0, 1, r.hp * tone, 0.7);
				pair(2, 3, r.bp * tone, r.q, 0.06);
				this.ring = vel * r.ring;
				this.ringMul = decayCoef(t * 1.6, sr);
				if (r.ring) this.f[4].set(clamp(r.ringF * tone, 600, sr * 0.45), 7, sr);
				this.snap = vel * r.snap * bright;
				this.snapMul = decayCoef(0.005, sr);
				this.hpL.setFreq(2600, sr);
				this.layer = vel * r.layer;
				this.layerStart = this.layer;
				this.layerAt = Math.round(sr * 0.0065);
				this.layerMul = decayCoef(0.03, sr);
				if (r.layer) this.f[5].set(clamp(1550 * tone, 400, sr * 0.45), 1.3, sr);
				this.drive = 0.7 + r.drive * (0.6 + p.punch);
				break;
			}
			case 'clap': {
				this.amp = vel;
				this.kind = r.kind;
				this.layerAt = 0;
				if (r.kind === 'clap') {
					this.burst = 1;
					this.bursts = r.bursts - 1;
					this.spacing = sr * r.spacing;
					this.nextBurst = Math.round(this.spacing * (1 + vary * 0.1));
					this.burstMul = decayCoef(0.011, sr);
					this.tail = 0;
					this.tailMul = decayCoef(length(r.tail), sr);
					pair(0, 1, r.center * tone, r.q, 0.09);
					pair(2, 3, r.center * 2.7 * tone, 0.8, 0.05);
				} else if (r.kind === 'snap') {
					this.ampMul = decayCoef(length(r.tail), sr);
					pair(0, 1, r.center * tone, r.q, 0.05);
				} else {
					// Rim: a short tuned knock and a click.
					let f = base * r.mult;
					while (f > 2600) f *= 0.5;
					if (r.lift) f *= r.lift;
					this.inc1 = f / sr;
					this.inc2 = (f * 1.72) / sr;
					this.phase = 0;
					this.phase2 = 0;
					this.ampMul = decayCoef(length(r.tail), sr);
					pair(0, 1, 2600 * tone, 1.6, 0.05);
					this.snap = vel * (r.click ?? 0.7) * bright;
					this.snapMul = decayCoef(0.003, sr);
				}
				break;
			}
			case 'hat': {
				const open = row === OPEN_HAT;
				if (!open && engine.closes(r)) engine.chokeOpenHats(this);
				this.amp = vel;
				const t = length(open ? r.open : r.closed) * (0.8 + vel * 0.3);
				this.ampMul = decayCoef(t, sr);
				this.room = vel * r.room;
				this.roomMul = decayCoef(open ? t * 1.5 : 0.09 + t * 1.6, sr);
				this.metal = r.metal;
				for (let k = 0; k < 6; k++) {
					this.metalPhase[k] = this.noise.unit();
					this.metalInc[k] = (METAL_FREQS[k] * r.scale) / sr;
				}
				pair(0, 1, r.bp * tone, 0.9, 0.04);
				pair(2, 3, r.hp * tone, 0.62, 0.03);
				this.snap = vel * bright * r.spark;
				this.snapMul = decayCoef(0.0032, sr);
				this.soothe(open ? (r.open[1] > 0.1 ? 'open' : 'ghost') : 'closed', t);
				break;
			}
			case 'tom': {
				let f = base * r.mult;
				if (r.lift) f *= r.lift;
				while (f > sr * 0.2) f *= 0.5;
				this.inc1 = f / sr;
				this.pitch = 1;
				this.pitchMul = decayCoef(r.dropTime, sr);
				this.bend = r.drop;
				this.ratio2 = r.r2;
				this.phase = 0;
				this.phase2 = 0;
				this.amp = vel;
				const t60 = length(r.decay);
				this.ampMul = decayCoef(t60, sr);
				this.amp2 = vel * r.a2;
				this.amp2Mul = decayCoef(t60 * 0.4, sr);
				this.click = vel * r.click * bright;
				this.clickMul = decayCoef(0.004, sr);
				break;
			}
			case 'metal': {
				let f = base * r.mult;
				if (r.lift) f *= r.lift;
				while (f > sr * 0.12) f *= 0.5;
				this.inc1 = f / sr;
				this.phase = 0;
				this.phase2 = 0;
				this.ratio2 = r.ratio;
				this.index = r.index * (0.6 + p.punch * 0.8) * (0.7 + vel * 0.4);
				this.indexMul = decayCoef(length(r.decay) * 0.6, sr);
				this.amp = vel;
				this.ampMul = decayCoef(length(r.decay), sr);
				break;
			}
			case 'cymbal': {
				this.amp = vel;
				const t = length(r.decay);
				this.ampMul = decayCoef(t * 0.3, sr);
				this.room = vel * 0.42;
				this.roomMul = decayCoef(t, sr);
				this.metal = 1 - r.noise;
				for (let k = 0; k < 6; k++) {
					this.metalPhase[k] = this.noise.unit();
					this.metalInc[k] = (METAL_FREQS[k] * r.scale) / sr;
				}
				pair(0, 1, r.bp * tone, 0.8, 0.05);
				pair(2, 3, r.hp * tone, 0.62, 0.04);
				const bellF = base * 24;
				this.bell = bellF * 1.5 < sr * 0.45 ? vel * r.bell : 0;
				this.inc1 = bellF / sr;
				this.inc2 = (bellF * 1.5) / sr;
				this.phase = 0;
				this.phase2 = 0;
				this.bellMul = decayCoef(0.6, sr);
				this.snap = vel * bright * (r.spark ?? 0.35);
				this.snapMul = decayCoef(0.004, sr);
				this.soothe('cymbal', t * 0.6);
				break;
			}
			case 'puff': {
				const center = r.center * (1 + vary * r.spread) * tone;
				pair(0, 1, center, 1.15, 0.05);
				pair(2, 3, center * 2.25, 1.3, 0.05);
				this.amp = vel;
				this.ampMul = decayCoef(length(r.decay), sr);
				this.room = vel * 0.22;
				this.roomMul = decayCoef(length(r.decay) * 2.4, sr);
				break;
			}
			case 'swell': {
				// Rises over most of a step and stops 30 ms before the next one.
				const step = ((60 / (engine.ctx.bpm || 90)) * sr) / 4;
				this.swellLength = Math.round(clamp(step - 0.03 * sr, 0.03 * sr, 0.16 * sr) * (r.span ?? 1));
				this.amp = vel;
				pair(0, 1, r.low * tone, 0.6, 0.04);
				pair(2, 3, r.high * tone, 0.6, 0.04);
				break;
			}
			default: {
				// Shaker: beads gather, then stop.
				this.amp = 0;
				this.peak = vel;
				this.rise = 1 / Math.max(1, sr * r.attack * (1 + vary * 0.2));
				this.rising = true;
				this.ampMul = decayCoef(length(r.decay), sr);
				this.metal = 0;
				this.soothe('shaker', length(r.decay));
				pair(0, 1, r.hp * tone, 0.8, 0.05);
				break;
			}
		}
	}

	release() {}

	// Turns a hat into its smooth self: the noise swells over a few milliseconds
	// instead of being struck, closes instead of fading, and is another one in each ear.
	soothe(name, t60) {
		const { p } = this;
		if (p.smooth <= 0.005) return;
		const kind = SMOOTH[name];
		const { sr, vel } = this;
		this.smooth = kind;
		// The first third of the control lets the struck hat go.
		this.struck = Math.max(0, 1 - p.smooth * 3);
		this.bellRise = kind.rise * (0.3 + 0.7 * p.smooth);
		this.bellFall = kind.open ? Math.max(0.045, t60 * 0.5) : kind.fall * clamp(t60 / 0.024, 0.6, 5);
		this.bellAt = -lead(this.bellRise, kind.open);
		// A longer one is a little softer at its height; metal adds to the noise.
		const usual = kind.open ? 0.15 : kind.fall;
		this.swelled = (Math.sqrt(1 - this.struck ** 2) * kind.level * vel * (usual / this.bellFall) ** 0.4) / Math.sqrt(1 + (this.metal * 0.6) ** 2) * this.gain;
		this.choked = 0;
		const tilt = (0.8 + p.tone * 0.4) * (0.92 + vel * 0.1) * (1 - p.depth * 0.22) * (this.recipe.tilt ?? 1);
		const [a, b, c, d] = this.air;
		for (const f of this.air) f.reset();
		a.set(kind.hp * tilt * 0.98, kind.hpq, sr);
		b.set(kind.hp * tilt * 1.02, kind.hpq, sr);
		c.set(kind.lp * tilt * 0.98, kind.lpq, sr);
		d.set(kind.lp * tilt * 1.02, kind.lpq, sr);
		[this.same, this.apart] = sides(p.width);
	}

	renderSmooth(L, R, start, end) {
		const { smooth: kind, bellRise, bellFall, same, apart, metal } = this;
		const level = this.swelled;
		const [a, b, c, d] = this.air;
		const { grain } = kind;
		const from = this.engine.grainFor();
		const dt = 1 / this.sr;
		const ph = this.metalPhase;
		for (let i = start; i < end; i++) {
			let sq = 0;
			if (metal > 0) {
				for (let k = 0; k < 6; k++) {
					ph[k] += this.metalInc[k];
					if (ph[k] >= 1) ph[k] -= 1;
					sq += ph[k] < 0.5 ? 0.14 : -0.14;
				}
				sq *= metal;
			}
			let g = bell(this.bellAt, bellRise, bellFall, kind.open) * level;
			this.bellAt += dt;
			if (this.choked) g *= this.choked *= 0.9992;
			const x = this.noise.next();
			const y = this.noise.next();
			const l = (x * same + y * apart + sq) * (1 + grain * (GRAIN_L[i - from] - 0.25));
			const r = (x * same - y * apart + sq) * (1 + grain * (GRAIN_R[i - from] - 0.25));
			L[i] += c.lp(a.hp(l * g)) * this.pl;
			R[i] += d.lp(b.hp(r * g)) * this.pr;
		}
		if (this.bellAt > bellFall * (kind.open ? 1 : 8) + 0.002) this.smooth = null;
	}

	// Depth, for everything but the kick: a hit that starts over a millisecond or two
	// instead of at once, and loses its highs the way things further away do. Hats of
	// the owner's own music sit near the middle of this range.
	soften(depth) {
		this.depth = depth;
		if (depth <= 0.005) return;
		this.round = 1 / Math.max(1, depth * 0.0024 * this.sr);
		this.onset = 0;
		const cutoff = 17000 * (3600 / 17000) ** depth * (0.8 + this.vel * 0.3);
		for (const f of this.dark) {
			f.reset();
			f.set(cutoff, 0.6, this.sr);
		}
	}

	render(L, R, start, end) {
		if (!this.smooth) return this.renderStruck(L, R, start, end);
		this.renderSmooth(L, R, start, end);
		if (this.struck > 0) {
			const n = end - start;
			MIX_L.fill(0, 0, n);
			MIX_R.fill(0, 0, n);
			this.renderStruck(MIX_L, MIX_R, 0, n);
			for (let i = 0; i < n; i++) {
				L[start + i] += MIX_L[i] * this.struck;
				R[start + i] += MIX_R[i] * this.struck;
			}
		}
		// One may end before the other.
		this.active = !!this.smooth;
	}

	renderStruck(L, R, start, end) {
		if (this.depth <= 0.005) return this.renderHit(L, R, start, end);
		for (let from = start; from < end && this.active; from += MAX_BLOCK) {
			const to = Math.min(end, from + MAX_BLOCK);
			const n = to - from;
			HIT_L.fill(0, 0, n);
			HIT_R.fill(0, 0, n);
			this.renderHit(HIT_L, HIT_R, 0, n);
			const [a, b] = this.dark;
			// What the highs took with them comes back as level.
			const makeup = 1 + this.depth * 0.95;
			for (let i = 0; i < n; i++) {
				let g = makeup;
				if (this.onset < 1) {
					this.onset += this.round;
					const u = this.onset < 1 ? this.onset : 1;
					g = makeup * u * u * (3 - 2 * u);
				}
				L[from + i] += a.lp(HIT_L[i] * g);
				R[from + i] += b.lp(HIT_R[i] * g);
			}
		}
	}

	renderHit(L, R, start, end) {
		switch (this.recipe.type) {
			case 'kick':
				return this.renderKick(L, R, start, end);
			case 'snare':
				return this.renderSnare(L, R, start, end);
			case 'clap':
				return this.renderClap(L, R, start, end);
			case 'hat':
				return this.renderMetallic(L, R, start, end, false);
			case 'cymbal':
				return this.renderMetallic(L, R, start, end, true);
			case 'tom':
				return this.renderTom(L, R, start, end);
			case 'metal':
				return this.renderMetal(L, R, start, end);
			case 'puff':
				return this.renderPuff(L, R, start, end);
			case 'swell':
				return this.renderSwell(L, R, start, end);
			default:
				return this.renderShaker(L, R, start, end);
		}
	}

	// Everything of a kick but its body.
	renderKick(L, R, start, end) {
		const low = this.engine.ctx.low;
		const f = this.f[0];
		const { gain } = this;
		for (let i = start; i < end; i++) {
			let y = 0;
			const n = this.noise.next();
			if (this.click > 1e-5) {
				y += this.hpL.hp(n) * this.click;
				this.click *= this.clickMul;
			}
			if (this.knock > 1e-5) {
				y += sin1(this.phase) * this.knock;
				this.phase += this.inc1 * (1 + this.pitch * 1.5);
				if (this.phase >= 1) this.phase -= 1;
				this.pitch *= this.pitchMul;
				this.knock *= this.knockMul;
			}
			if (this.skin > 1e-5) {
				y += this.lp.lp(n) * this.skin * 4;
				this.skin *= this.skinMul;
			}
			if (this.rumbleTarget) {
				if (this.t >= this.rumbleDelay) {
					if (this.rumbleTarget > 0 && this.rumble < this.rumbleTarget * 0.98) this.rumble += (this.rumbleTarget - this.rumble) * this.rumbleRise;
					else this.rumbleTarget = -1;
				}
				if (this.rumbleTarget < 0) this.rumble *= this.rumbleMul;
				// A room full of low noise, silent wherever the kick itself has level.
				const wave = low ? low.wave[i] : 0;
				y += softClip(f.bp(this.lp2.lp(n)) * 26) * this.rumble * (1 - Math.min(1, wave * 1.2)) * 0.55;
			}
			this.t++;
			L[i] += y * 0.7 * gain;
			R[i] += y * 0.7 * gain;
		}
		this.amp = Math.max(this.click, this.knock, this.skin, this.rumble);
		if (this.amp < 1e-4 && this.rumbleTarget <= 0) this.active = false;
	}

	renderSnare(L, R, start, end) {
		const level = this.recipe.level * 0.8 * this.trim;
		const [h1, h2, b1, b2, rg, lay] = this.f;
		const wide = this.wide * 0.8;
		const buzz = this.buzz;
		const norm = 1 / (0.35 + 0.65 * buzz);
		const drive = this.drive;
		for (let i = start; i < end; i++) {
			const k = 1 + this.bend * this.pitch;
			this.pitch *= this.pitchMul;
			let y = (sin1(this.phase) + sin1(this.phase2) * 0.42) * this.body * buzz;
			this.phase += this.inc1 * k;
			if (this.phase >= 1) this.phase -= 1;
			this.phase2 += this.inc2 * k;
			if (this.phase2 >= 1) this.phase2 -= 1;
			this.body *= this.bodyMul;
			const n = this.noise.next();
			const m = this.noise.next();
			if (this.snap > 1e-5) {
				y += this.hpL.hp(n) * this.snap * buzz;
				this.snap *= this.snapMul;
			}
			y = this.sat.process(y * drive) * norm / (0.45 + 0.55 * drive);
			let l = 0;
			let r = 0;
			if (this.t >= this.noiseWait) {
				const e = this.amp + this.room;
				this.amp *= this.ampMul;
				this.room *= this.roomMul;
				const o = n * (1 - wide) + m * wide;
				l = (h1.hp(n) * 0.55 + b1.bpNorm(n) * 0.75) * e;
				r = (h2.hp(o) * 0.55 + b2.bpNorm(o) * 0.75) * e;
			}
			if (this.ring > 1e-5) {
				y += rg.bpNorm(n) * this.ring * 2;
				this.ring *= this.ringMul;
			}
			if (this.layer > 1e-5) {
				if (this.t === this.layerAt) this.layer = this.layerStart;
				y += lay.bpNorm(m) * this.layer;
				this.layer *= this.layerMul;
			}
			this.t++;
			L[i] += (y + l) * level * this.pl;
			R[i] += (y + r) * level * this.pr;
		}
		if (this.amp + this.room < 1e-4 && this.body < 1e-4 && this.ring < 1e-4) this.active = false;
	}

	renderClap(L, R, start, end) {
		const level = this.recipe.level * 0.9 * this.trim;
		const [a, b, c, d] = this.f;
		const wide = this.wide;
		if (this.kind === 'clap') {
			for (let i = start; i < end; i++) {
				this.t++;
				if (this.bursts > 0 && this.t >= this.nextBurst) {
					this.burst = 0.75 + 0.25 * this.noise.unit();
					this.bursts--;
					this.nextBurst += Math.round(this.spacing * (0.9 + 0.2 * this.noise.unit()));
					if (this.bursts === 0) this.tail = 0.7;
				}
				const e = (this.burst + this.tail) * this.amp * level;
				this.burst *= this.burstMul;
				this.tail *= this.tailMul;
				const n = this.noise.next();
				const o = n * (1 - wide) + this.noise.next() * wide;
				L[i] += (a.bpNorm(n) + c.bpNorm(n) * 0.35) * e * this.pl;
				R[i] += (b.bpNorm(o) + d.bpNorm(o) * 0.35) * e * this.pr;
			}
			if (this.bursts === 0 && this.tail < 1e-4) this.active = false;
		} else if (this.kind === 'snap') {
			for (let i = start; i < end; i++) {
				const n = this.noise.next();
				const o = n * (1 - wide) + this.noise.next() * wide;
				const e = this.amp * level * 1.3;
				L[i] += a.bpNorm(n) * e * this.pl;
				R[i] += b.bpNorm(o) * e * this.pr;
				this.amp *= this.ampMul;
			}
			if (this.amp < 1e-4) this.active = false;
		} else {
			for (let i = start; i < end; i++) {
				const n = this.noise.next();
				let y = (sin1(this.phase) * 0.6 + sin1(this.phase2) * 0.35) * this.amp;
				this.phase += this.inc1;
				if (this.phase >= 1) this.phase -= 1;
				this.phase2 += this.inc2;
				if (this.phase2 >= 1) this.phase2 -= 1;
				if (this.snap > 1e-5) {
					y += a.bpNorm(n) * this.snap * 1.4;
					this.snap *= this.snapMul;
				}
				this.amp *= this.ampMul;
				y *= level;
				L[i] += y * this.pl;
				R[i] += y * this.pr;
			}
			if (this.amp < 1e-4) this.active = false;
		}
	}

	// Hats and cymbals: six square waves and noise through a band and a high-pass.
	renderMetallic(L, R, start, end, cymbal) {
		const level = this.recipe.level * this.trim;
		const metal = this.metal;
		const inc = this.metalInc;
		const ph = this.metalPhase;
		const [a, b, c, d] = this.f;
		const wide = this.wide * 0.85;
		const air = 1 - metal * 0.6;
		for (let i = start; i < end; i++) {
			let sq = 0;
			if (metal > 0) {
				for (let k = 0; k < 6; k++) {
					ph[k] += inc[k];
					if (ph[k] >= 1) ph[k] -= 1;
					sq += ph[k] < 0.5 ? 0.2 : -0.2;
				}
				sq *= metal;
			}
			const n = this.noise.next();
			const o = n * (1 - wide) + this.noise.next() * wide;
			const x = sq + n * air;
			const y = sq + o * air;
			let e = this.amp + this.room;
			this.amp *= this.ampMul;
			this.room *= this.roomMul;
			let l = c.hp(a.bpNorm(x) + x * 0.3) * e;
			let r = d.hp(b.bpNorm(y) + y * 0.3) * e;
			if (this.snap > 1e-5) {
				l += n * this.snap * 0.4;
				r += n * this.snap * 0.4;
				this.snap *= this.snapMul;
			}
			if (cymbal && this.bell > 1e-5) {
				const g = (sin1(this.phase) + sin1(this.phase2) * 0.6) * this.bell * 0.25;
				l += g;
				r += g;
				this.phase += this.inc1;
				if (this.phase >= 1) this.phase -= 1;
				this.phase2 += this.inc2;
				if (this.phase2 >= 1) this.phase2 -= 1;
				this.bell *= this.bellMul;
			}
			L[i] += l * level * this.pl;
			R[i] += r * level * this.pr;
		}
		if (this.amp + this.room < 1e-4) this.active = false;
	}

	renderTom(L, R, start, end) {
		const level = this.recipe.level * 0.8 * this.trim;
		for (let i = start; i < end; i++) {
			const inc = this.inc1 * (1 + this.bend * this.pitch);
			this.pitch *= this.pitchMul;
			let y = sin1(this.phase) * this.amp;
			this.phase += inc;
			if (this.phase >= 1) this.phase -= 1;
			if (this.amp2 > 1e-5) {
				y += sin1(this.phase2) * this.amp2;
				this.phase2 += inc * this.ratio2;
				if (this.phase2 >= 1) this.phase2 -= 1;
				this.amp2 *= this.amp2Mul;
			}
			this.amp *= this.ampMul;
			if (this.click > 1e-5) {
				y += this.noise.next() * this.click;
				this.click *= this.clickMul;
			}
			y = softClip(y * 1.1) * level;
			L[i] += y * this.pl;
			R[i] += y * this.pr;
		}
		if (this.amp < 1e-4) this.active = false;
	}

	// Two sines, one bending the other at an inharmonic ratio: anvils and plates.
	renderMetal(L, R, start, end) {
		const level = this.recipe.level * 0.8 * this.trim;
		const inc = this.inc1;
		const modInc = inc * this.ratio2;
		for (let i = start; i < end; i++) {
			this.phase2 += modInc;
			if (this.phase2 >= 1) this.phase2 -= 1;
			let c = this.phase + (sin1(this.phase2) * this.index) / (2 * Math.PI);
			c -= Math.floor(c);
			const y = sin1(c) * this.amp * level;
			this.phase += inc;
			if (this.phase >= 1) this.phase -= 1;
			this.index *= this.indexMul;
			this.amp *= this.ampMul;
			L[i] += y * this.pl;
			R[i] += y * this.pr;
		}
		if (this.amp < 1e-4) this.active = false;
	}

	renderPuff(L, R, start, end) {
		const level = this.recipe.level * this.trim;
		const [a, b, c, d] = this.f;
		const wide = this.wide * 0.8;
		for (let i = start; i < end; i++) {
			const e = (this.amp + this.room) * level;
			this.amp *= this.ampMul;
			this.room *= this.roomMul;
			const n = this.noise.next();
			const o = n * (1 - wide) + this.noise.next() * wide;
			L[i] += (a.bpNorm(n) + c.bpNorm(n) * 0.3) * e * this.pl;
			R[i] += (b.bpNorm(o) + d.bpNorm(o) * 0.3) * e * this.pr;
		}
		if (this.amp + this.room < 1e-4) this.active = false;
	}

	renderSwell(L, R, start, end) {
		const level = this.recipe.level * this.trim * this.vel;
		const [a, b, c, d] = this.f;
		const wide = this.wide;
		const total = this.swellLength;
		const cut = this.sr * 0.002;
		for (let i = start; i < end; i++) {
			const u = this.t++ / total;
			const left = total - this.t;
			const e = left <= 0 ? 0 : u * u * u * level * (left < cut ? left / cut : 1);
			const n = this.noise.next();
			const o = n * (1 - wide) + this.noise.next() * wide;
			L[i] += c.lp(a.hp(n)) * e * this.pl;
			R[i] += d.lp(b.hp(o)) * e * this.pr;
		}
		if (this.t >= total) this.active = false;
	}

	renderShaker(L, R, start, end) {
		const level = this.recipe.level * this.trim;
		const [a, b] = this.f;
		const wide = this.wide;
		for (let i = start; i < end; i++) {
			if (this.rising) {
				this.amp += this.peak * this.rise;
				if (this.amp >= this.peak) this.rising = false;
			} else this.amp *= this.ampMul;
			const n = this.noise.next();
			const o = n * (1 - wide) + this.noise.next() * wide;
			const e = this.amp * this.amp * level;
			L[i] += a.hp(n) * e * this.pl;
			R[i] += b.hp(o) * e * this.pr;
		}
		if (!this.rising && this.amp < 1e-3) this.active = false;
	}
}

export class DrumsEngine extends PolyEngine {
	constructor(sr, ctx) {
		const voices = [];
		super(sr, ctx, voices, instrumentDefaults('drums'));
		for (let i = 0; i < 16; i++) voices.push(new DrumVoice(sr, this, 0xd2a3 + i * 2741));
		this.lp = [new SVF(), new SVF()];
		this.cutoff = 0;
		this.env = 0;
		this.sat = [new Saturator(), new Saturator()];
		this.attack = 1 - Math.exp(-1 / (0.004 * sr));
		this.releaseCoef = 1 - Math.exp(-1 / (0.09 * sr));
		this.grain = new PaperGate(sr, 0x5eed);
		// A short tail so the bus keeps running while hits ring out.
		this.tail = Math.round(sr * 0.3);
		// The rows that are not the kit's own: what was asked for, and ready to play.
		this.asked = null;
		this.pieces = new Array(8).fill(null);
	}

	get kitName() {
		return KITS[this.params.style] ? this.params.style : 'deep';
	}

	setPieces(pieces) {
		this.asked = pieces || null;
		this.fitPieces();
	}

	paramsChanged() {
		if (this.asked) this.fitPieces();
	}

	fitPieces() {
		const own = this.kitName;
		for (let row = 0; row < 8; row++) {
			const piece = this.asked?.[row];
			if (!piece) {
				this.pieces[row] = null;
				continue;
			}
			const kit = KITS[piece.kit] ? piece.kit : own;
			const part = piece.kit ? piece.part : row;
			this.pieces[row] = {
				recipe: shapeRecipe(KITS[kit].rows[part], piece),
				trim: piece.trim || (TRIMS.drums[kit]?.[part] ?? 1),
				gain: pieceGain(piece.volume),
				params: piece.hold ? { ...this.params, ...piece.hold } : this.params,
			};
		}
	}

	// Whether a closed hat shuts the open one: they do when they are one pair of plates.
	closes(recipe) {
		const open = this.pieces[OPEN_HAT];
		const own = KITS[this.kitName].rows[OPEN_HAT];
		if (!open && !this.pieces[CLOSED_HAT]) return own === recipe;
		const plates = open ? open.recipe : own;
		return plates.type === 'hat' && plates.open[1] > 0.1;
	}

	// The kick's note: the chosen palette degree within the octave above the base.
	kickHz(params = this.params) {
		const palette = this.ctx.palette || [1];
		const degree = Math.round(clamp(params.tune, 0, 5)) % palette.length;
		return (this.ctx.base || 48) * indexValue(palette, degree);
	}

	// How the low end should move its oscillator for a kick of this kit.
	kickRecipe() {
		const piece = this.pieces[KICK];
		const p = piece ? piece.params : this.params;
		const r = piece ? piece.recipe : KITS[this.kitName].rows[KICK];
		const punch = 0.6 + p.punch * 0.8;
		// A deep kick begins its fall lower and slower, and stays longer.
		const { depth } = p;
		return {
			freq: this.kickHz(p),
			gain: piece ? piece.gain : 1,
			drop: r.drop * punch * (1 - depth * 0.3),
			dropTime: r.dropTime * (1 + depth * 0.35),
			zap: r.zap * punch * (0.7 + p.tone * 0.6) * (1 - depth * 0.55),
			zapTime: r.zapTime * (1 + depth * 0.3),
			level: r.level,
			hold: r.hold * (1 + depth * 0.35),
			decay: lerp(r.decay[0], r.decay[1], p.decay) * (1 + depth * 0.4),
			drive: r.drive * (0.5 + p.punch) * (1 - depth * 0.35),
		};
	}

	process(L, R, start, end) {
		this.blockStart = start;
		this.blockLength = end - start;
		this.grained = false;
		super.process(L, R, start, end);
	}

	// The grain in smooth hats: the same trembling paper, on the sub's own note. All
	// hats of a block share it. Returns the sample its tables begin at.
	grainFor() {
		if (!this.grained) {
			const { low, base } = this.ctx;
			this.grained = true;
			this.grain.fill(GRAIN_L, GRAIN_R, this.blockLength, (low?.active ? low.freq : base || 48) / this.sr);
		}
		return this.blockStart;
	}

	chokeOpenHats(except) {
		const mul = decayCoef(0.03, this.sr);
		for (const v of this.voices) {
			if (v !== except && v.active && v.row === OPEN_HAT) {
				v.ampMul = Math.min(v.ampMul, mul);
				v.roomMul = Math.min(v.roomMul, mul);
				v.choked ||= 1;
			}
		}
	}

	// The drum bus: slow enough to let every transient through, it lifts what
	// comes after, and a saturator rounds the very tips. The kick's body never
	// passes here, so hats and claps do not duck to it.
	post(L, R, start, end) {
		const punch = this.params.punch;
		const threshold = 0.32;
		const slope = 1 / (1.4 + punch * 1.6) - 1;
		const makeup = 1 + punch * 0.35;
		const drive = 0.55 + punch * 0.4;
		const norm = 1 / drive;
		const [sa, sb] = this.sat;
		let env = this.env;
		const post = (KITS[this.params.style] || KITS.deep).post;
		if (post?.lp) {
			const cutoff = post.lp * (0.7 + this.params.tone * 0.6);
			if (cutoff !== this.cutoff) {
				this.cutoff = cutoff;
				for (const f of this.lp) f.set(cutoff, 0.6, this.sr);
			}
		}
		const [fl, fr] = this.lp;
		const grit = post?.grit || 0;
		for (let i = start; i < end; i++) {
			let l = L[i];
			let r = R[i];
			const a = Math.max(l < 0 ? -l : l, r < 0 ? -r : r);
			env += (a - env) * (a > env ? this.attack : this.releaseCoef);
			const g = (env > threshold ? (env / threshold) ** slope : 1) * makeup;
			l *= g;
			r *= g;
			if (post) {
				l = softClip(fl.lp(l) * (1 + grit * 2)) / (1 + grit * 0.6);
				r = softClip(fr.lp(r) * (1 + grit * 2)) / (1 + grit * 0.6);
			}
			L[i] = sa.process(l * drive) * norm;
			R[i] = sb.process(r * drive) * norm;
		}
		this.env = env < 1e-9 ? 0 : env;
	}
}

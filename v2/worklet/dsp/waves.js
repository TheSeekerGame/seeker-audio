// What the slow instruments (matter, line) are made of: single cycles with few,
// soft partials, noise with a slope like air's, and the small unsteadiness of
// anything bowed or breathed. The wave shapes, and the way every note swells
// like a breath, come from the soundtracks of Low Pass and Sieve
// (github.com/TheSeekerGame/community-games).

import { Noise, TAU } from './core.js';

export const WAVE_SIZE = 2048;
const LIMITS = [24, 12, 6, 3, 1];

// The level of each partial.
const SHAPES = {
	pure: (n) => [0, 1][n],
	hum: (n) => [0, 1, 0.24, 0.09, 0.03][n],
	soft: (n) => (n <= 6 ? 0.95 / n ** 2.2 : 0),
	pad: (n) => (n <= 10 ? (0.82 * (n % 2 ? 1 : 0.68)) / n ** 1.45 : 0),
	voice: (n) => 0.66 / n ** 1.12,
	gut: (n) => (n <= 18 ? (0.66 * (n % 3 ? 1 : 0.55)) / n ** 1.08 : 0),
	reed: (n) => (n % 2 ? 0.8 / n ** 1.2 : 0.06 / n),
	sub: (n) => [0, 1, 0.42, 0.17, 0.09, 0.05, 0.025][n],
	throat: (n) => (n <= 14 ? n ** -0.9 : 0),
	far: (n) => (n <= 12 ? n ** -1.6 : 0),
	// The bed of the music this instrument follows: harmonics that fall slowly.
	strand: (n) => (n <= 16 ? n ** -0.75 : 0),
	hollow: (n) => (n <= 15 ? (n % 2 ? n ** -0.8 : 0.1 / n) : 0),
	octaves: (n) => ({ 1: 1, 2: 0.62, 3: 0.09, 4: 0.36, 8: 0.15 })[n] || 0,
	lamp: (n) => ({ 1: 1, 2: 0.5, 5: 0.36 })[n] || 0,
	line: (n) => [0, 0.9, 0.31, 0.24, 0.08, 0.063, 0.027, 0.018, 0.009, 0.007][n],
};

const tables = new Map();

// One cycle of a wave with every partial under a limit that keeps `freq` clean.
export function waveTable(shape, freq, sr) {
	const room = (sr * 0.42) / Math.max(freq, 1);
	const limit = LIMITS.find((l) => l <= room) || 1;
	const key = `${shape}:${limit}`;
	let table = tables.get(key);
	if (table) return table;
	const amp = SHAPES[shape] || SHAPES.pure;
	table = new Float32Array(WAVE_SIZE + 1);
	let power = 0;
	for (let n = 1; n <= 24; n++) power += (amp(n) || 0) ** 2;
	for (let n = 1; n <= limit; n++) {
		const a = (amp(n) || 0) / Math.sqrt(power);
		if (!a) continue;
		// Partials start apart, so the cycle has no spike.
		const from = n * n * 0.37;
		for (let i = 0; i <= WAVE_SIZE; i++) table[i] += a * Math.sin((TAU * n * i) / WAVE_SIZE + from);
	}
	tables.set(key, table);
	return table;
}

// Adds a cycle, read at a steady pitch, to two buffers. Returns the new phase.
export function addWave(table, phase, inc, outL, outR, gl, gr, n) {
	for (let k = 0; k < n; k++) {
		const x = phase * WAVE_SIZE;
		const i = x | 0;
		const y = table[i] + (table[i + 1] - table[i]) * (x - i);
		outL[k] += y * gl;
		outR[k] += y * gr;
		phase += inc;
		if (phase >= 1) phase -= 1;
	}
	return phase;
}

// Two channels of pink noise shared by the voices of an instrument. Each voice
// listens at its own distance back in time, so no two hear the same air.
export class Air {
	constructor(seed = 0xa1f) {
		this.size = 16384;
		this.l = new Float32Array(this.size);
		this.r = new Float32Array(this.size);
		this.w = 0;
		this.noise = new Noise(seed);
		this.z = new Float64Array(6);
		this.fill(this.size);
	}

	fill(n) {
		const { l, r, z, noise, size } = this;
		for (let i = 0; i < n; i++) {
			const a = noise.next();
			const b = noise.next();
			// Paul Kellet's economical pink filter, once per side.
			z[0] = 0.99765 * z[0] + a * 0.099046;
			z[1] = 0.963 * z[1] + a * 0.2965164;
			z[2] = 0.57 * z[2] + a * 1.0526913;
			z[3] = 0.99765 * z[3] + b * 0.099046;
			z[4] = 0.963 * z[4] + b * 0.2965164;
			z[5] = 0.57 * z[5] + b * 1.0526913;
			l[this.w] = (z[0] + z[1] + z[2] + a * 0.1848) * 0.3;
			r[this.w] = (z[3] + z[4] + z[5] + b * 0.1848) * 0.3;
			this.w = (this.w + 1) & (size - 1);
		}
	}
}

// A slow, uneven movement between about -1 and 1: a bow, a lip, a flame. `step`
// is called every 32 samples.
export class Flutter {
	constructor(sr, seed, hz = 5) {
		this.noise = new Noise(seed);
		const rate = sr / 32;
		this.k = 1 - Math.exp((-TAU * hz) / rate);
		this.h = 1 - Math.exp((-TAU * hz * 0.14) / rate);
		this.x = this.y = this.z = 0;
		// Filtering noise takes most of its level away; this gives it back.
		this.gain = 1.25 / Math.sqrt(this.k);
		this.value = 0;
	}

	step() {
		this.x += this.k * (this.noise.next() - this.x);
		this.y += this.k * (this.x - this.y);
		this.z += this.h * (this.y - this.z);
		const v = (this.y - this.z) * this.gain;
		this.value = v > 1.6 ? 1.6 : v < -1.6 ? -1.6 : v;
		return this.value;
	}
}

// The shape of a breath: in along a sine, held, and out like a room emptying.
export class Swell {
	constructor(sr) {
		this.sr = sr;
		this.stage = 0; // 0 silent, 1 rising, 2 held, 3 leaving
		this.value = 0;
		this.x = 0;
		this.from = 0;
		this.attack = this.release = 1;
	}

	set(attack, release) {
		this.attack = Math.max(0.002, attack) * this.sr;
		this.release = Math.max(0.01, release) * this.sr;
	}

	start() {
		this.from = this.value;
		this.x = 0;
		this.stage = 1;
	}

	leave() {
		if (!this.stage) return;
		this.from = this.value;
		this.x = 0;
		this.stage = 3;
	}

	step(n) {
		if (this.stage === 1) {
			this.x += n / this.attack;
			if (this.x >= 1) {
				this.value = 1;
				this.stage = 2;
			} else {
				const s = Math.sin(this.x * Math.PI * 0.5);
				this.value = this.from + (1 - this.from) * s * s;
			}
		} else if (this.stage === 3) {
			this.x += n / this.release;
			if (this.x >= 1) {
				this.value = 0;
				this.stage = 0;
			} else this.value = this.from * Math.exp(-2.6 * this.x) * (0.5 + 0.5 * Math.cos(Math.PI * this.x));
		}
		return this.value;
	}
}

// One sample of a cycle.
export function readWave(table, phase) {
	const x = phase * WAVE_SIZE;
	const i = x | 0;
	return table[i] + (table[i + 1] - table[i]) * (x - i);
}

// Quieter as it climbs, a little louder as it sinks: even to the ear.
export function evenLevel(freq) {
	const level = (230 / freq) ** (freq > 230 ? 0.55 : 0.15);
	return level > 1.25 ? 1.25 : level < 0.3 ? 0.3 : level;
}

// A mouth from closed (0) to open (1): two resonances and the level of the second.
const MOUTH = [
	[250, 620, 0.1],
	[330, 760, 0.2],
	[430, 860, 0.34],
	[560, 980, 0.5],
	[660, 1080, 0.6],
];

export function mouthAt(vowel, out) {
	const v = Math.min(3.999, Math.max(0, vowel * 4));
	const i = v | 0;
	const x = v - i;
	for (let k = 0; k < 3; k++) out[k] = MOUTH[i][k] * (1 - x) + MOUTH[i + 1][k] * x;
	return out;
}

// How loud a mouth makes a note: one with a partial on a resonance would leap out.
export function mouthLoudness(freq, mouth) {
	let sum = 0;
	for (let n = 1; n < 9; n++) {
		const h = n * freq;
		const z = (F, q) => 1 / Math.hypot(1, q * (h / F - F / h));
		sum += (n ** -1.12 * (0.5 / (1 + (h / Math.max(240, freq * 1.15)) ** 2) + 0.95 * z(mouth[0], 2.2) + mouth[2] * z(mouth[1], 5))) ** 2;
	}
	return Math.sqrt(sum);
}

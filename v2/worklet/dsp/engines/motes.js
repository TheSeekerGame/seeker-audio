// Motes: a signal that nearly holds. A held note is not one sound but a string of
// small gestures, each a cluster of very short soft tones on the note's own
// harmonics: a flicker, a stutter that slows down, a handful spilled on a table, a
// loose flock. Every gesture begins on a step of the beat and then keeps time of its
// own, so it sounds broken and still belongs. No grain has an edge, none is louder
// than the note asks for, and all of them are in tune: that is what keeps a glitch
// from being harsh.

import { PolyEngine, Voice } from '../poly.js';
import { Noise, SVF, clamp, lerp, panGains } from '../core.js';
import { instrumentDefaults } from '../../../js/instruments.js';
import { evenLevel } from '../waves.js';

const MAX_GRAINS = 40;
export const GESTURES = ['mixed', 'flicker', 'stutter', 'spill', 'flock'];
// Where grains may land above the note, nearest relations first.
const RELATED = [1, 2, 1.5, 3, 4, 1.75, 2.25, 3.5, 6];

class Grain {
	constructor() {
		this.on = false;
		this.wait = 0;
		this.band = new SVF();
		this.band2 = new SVF();
	}
}

class MotesVoice extends Voice {
	constructor(sr, engine, seed) {
		super();
		this.sr = sr;
		this.engine = engine;
		this.noise = new Noise(seed);
		this.clock = 0;
		this.next = 0;
		this.left = 0;
		this.vel = 0;
	}

	level() {
		return this.released ? 0 : this.vel;
	}

	start(freq, vel) {
		this.freq = freq;
		this.vel = vel;
		this.clock = 0;
		// The first gesture comes with the note.
		this.next = 0;
		this.home = this.noise.next();
	}

	release() {
		// What has begun is finished; nothing new begins.
		this.active = false;
	}

	render(L, R, start, end) {
		const step = ((60 / (this.engine.ctx.bpm || 90)) * this.sr) / 4;
		for (let left = end - start; this.next < left; ) {
			this.engine.gesture(this, start + Math.max(0, Math.round(this.next)), step);
			// The next one, a whole number of steps away.
			const mean = 4 / this.engine.params.rate;
			const wait = Math.max(1, Math.round(mean * (0.45 + 1.1 * this.noise.unit())));
			this.next += wait * step;
		}
		this.next -= end - start;
	}
}

export class MotesEngine extends PolyEngine {
	constructor(sr, ctx) {
		const voices = [];
		super(sr, ctx, voices, instrumentDefaults('motes'));
		for (let i = 0; i < 6; i++) voices.push(new MotesVoice(sr, this, 0x30e5 + i * 6007));
		this.grains = Array.from({ length: MAX_GRAINS }, () => new Grain());
		this.noise = new Noise(0x9147);
		this.air = new Noise(0x5113);
		this.tail = sr;
		this.origin = 0;
	}

	process(L, R, start, end) {
		this.origin = start;
		super.process(L, R, start, end);
	}

	get busy() {
		if (super.busy) return true;
		for (const g of this.grains) if (g.on) return true;
		return false;
	}

	// Lays out one gesture from a sample of this block on.
	gesture(voice, at, step) {
		const p = this.params;
		const { noise, sr } = this;
		const quality = this.ctx.quality ?? 2;
		const kind = p.gesture === 'mixed' ? GESTURES[1 + Math.floor(noise.unit() * 3.999)] : p.gesture;
		const size = p.size * sr;
		const reach = 1 + Math.floor(p.spread * (RELATED.length - 1) * noise.unit() + 0.5 * p.spread);
		const relation = () => RELATED[Math.floor(noise.unit() * reach)];
		const root = relation();
		// Later grains come closer together or further apart.
		const rush = 2 ** ((p.rush - 0.5) * -1.1 + noise.next() * 0.12);
		const from = clamp(voice.home * 0.4 + noise.next() * 0.6, -1, 1) * p.width;
		const to = clamp(from + noise.next() * 0.9 * p.width, -1, 1);
		let count = 0;
		let gap = 0;
		let shape = null;
		let pitch = () => root;
		let jitter = 0;
		if (kind === 'flicker') {
			count = 6 + Math.floor(noise.unit() * 12 * (0.4 + p.density));
			gap = size * (0.55 + noise.unit() * 0.5);
			jitter = 0.7;
			shape = (x) => Math.sin(Math.PI * (0.06 + 0.9 * x)) ** 1.5 * (noise.unit() < 0.22 ? 0.15 : 0.65 + 0.35 * noise.unit());
		} else if (kind === 'stutter') {
			count = 3 + Math.floor(noise.unit() * 7 * (0.4 + p.density));
			gap = step / [1, 1.5, 2, 3, 4][Math.floor(noise.unit() * 5)];
			shape = (x) => (1 - x) ** 1.3 + 0.06;
		} else if (kind === 'spill') {
			count = 5 + Math.floor(noise.unit() * 9 * (0.4 + p.density));
			gap = size * (1.1 + noise.unit() * 1.3);
			jitter = 0.18;
			const up = noise.unit() < 0.5;
			pitch = (x) => RELATED[Math.min(RELATED.length - 1, Math.floor((up ? x : 1 - x) * (1 + reach)))];
			shape = (x) => 0.35 + 0.65 * (1 - x);
		} else {
			count = 4 + Math.floor(noise.unit() * 10 * (0.4 + p.density));
			gap = (step * (1 + noise.unit() * 2)) / count;
			jitter = 0.9;
			pitch = relation;
			shape = () => 0.3 + 0.7 * noise.unit() ** 1.6;
		}
		if (quality < 1) count = Math.ceil(count * 0.6);
		// More grains at once are each a little softer.
		const together = Math.max(1, (size * 1.2) / gap);
		const level = (voice.vel * 0.36) / Math.sqrt(together);
		let t = at;
		for (let k = 0; k < count; k++) {
			const g = this.grains.find((x) => !x.on);
			if (!g) return;
			const x = count > 1 ? k / (count - 1) : 0;
			let f = voice.freq * pitch(x);
			while (f > 6400) f *= 0.5;
			const breathy = noise.unit() < p.air;
			const len = Math.max(48, Math.round(size * (0.7 + 0.6 * noise.unit()) * clamp((900 / f) ** 0.2, 0.7, 1.4)));
			g.on = true;
			g.wait = Math.max(0, Math.round(t - this.origin));
			g.len = len;
			g.age = 0;
			g.rise = Math.max(24, Math.round(len * lerp(0.5, 0.07, p.edge)));
			const w = (2 * Math.PI * f * (1 + noise.next() * 0.0012)) / sr;
			g.cw = Math.cos(w);
			g.sw = Math.sin(w);
			g.c = 1;
			g.s = 0;
			g.color = f * 3 < sr * 0.4 ? p.color * 0.42 : 0;
			g.breathy = breathy;
			if (breathy) {
				g.band.reset();
				g.band2.reset();
				g.band.set(f, 26, sr);
				g.band2.set(f, 20, sr);
			}
			const [gl, gr] = panGains(clamp(lerp(from, to, x) + noise.next() * 0.12 * p.width, -1, 1));
			const amp = level * shape(x) * evenLevel(f) * (breathy ? 9 * Math.min(2, Math.sqrt(1400 / f)) : 1);
			g.gl = gl * amp;
			g.gr = gr * amp;
			t += gap * rush ** (k * 0.35) * (1 + jitter * noise.next() * 0.8);
		}
	}

	post(L, R, start, end) {
		for (const g of this.grains) {
			if (!g.on) continue;
			let i = start + g.wait;
			if (i >= end) {
				g.wait -= end - start;
				continue;
			}
			g.wait = 0;
			const { len, rise, cw, sw, gl, gr, color } = g;
			const fall = len - rise;
			let { c, s, age } = g;
			for (; i < end; i++) {
				if (age >= len) {
					g.on = false;
					break;
				}
				const u = age < rise ? age / rise : (len - age) / fall;
				const w = u * u * (3 - 2 * u);
				let y;
				if (g.breathy) y = g.band2.bpNorm(g.band.bpNorm(this.air.next()));
				else {
					const c2 = c * cw - s * sw;
					s = s * cw + c * sw;
					c = c2;
					// An odd partial from the same turn: sin 3x = 3 sin x − 4 sin³ x.
					y = s + color * s * (3 - 4 * s * s) * 0.5;
				}
				y *= w;
				L[i] += y * gl;
				R[i] += y * gr;
				age++;
			}
			g.c = c;
			g.s = s;
			g.age = age;
		}
	}
}

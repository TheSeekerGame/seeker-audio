// Bloom: a harmonic series opening one partial at a time, from below, from above,
// from the middle, or in no order, over as long as you like. And it frays: now and
// then, for a step or two, one region of the series comes loose, leaps forward, and
// trembles, like high strings in a wind, before it settles back. That is a glitch
// made of the harmony itself, so it is always in tune and never sharp.

import { PolyEngine, Voice } from '../poly.js';
import { Noise, clamp, lerp, panGains, sin1 } from '../core.js';
import { instrumentDefaults } from '../../../js/instruments.js';
import { Swell, evenLevel } from '../waves.js';
import { familyHarmonics } from './overtones.js';

const PARTIALS = 26;
const CHUNK = 32;
export const BLOOM_ORDERS = ['rising', 'falling', 'outward', 'scattered'];

class BloomVoice extends Voice {
	constructor(sr, engine, seed) {
		super();
		this.sr = sr;
		this.engine = engine;
		this.env = new Swell(sr);
		this.noise = new Noise(seed);
		const f64 = () => new Float64Array(PARTIALS);
		const f32 = () => new Float32Array(PARTIALS);
		this.c = f64();
		this.s = f64();
		this.cw = f64();
		this.sw = f64();
		this.g = f32();
		this.base = f32();
		this.when = f32();
		this.lfo = f32();
		this.lfoInc = f32();
		this.rough = f32();
		this.place = f32();
		this.pl = f32();
		this.pr = f32();
		this.count = 0;
		this.vel = 0;
		this.age = 0;
		// The place that has come loose, in octaves above the note, and for how long.
		this.loose = 0;
		this.looseAt = 0;
		this.looseLeft = 0;
		this.looseWidth = 0.5;
		this.looseGain = 0;
		this.nextLook = 0;
	}

	level() {
		return this.env.value * this.vel;
	}

	start(freq, vel) {
		const p = this.engine.params;
		const { sr, noise } = this;
		const fresh = !this.active;
		if (fresh) this.env.value = 0;
		this.freq = freq;
		this.vel = vel;
		const limit = Math.min(9500, sr * 0.4);
		const family = familyHarmonics(p.series, 64).filter((h) => h <= p.reach && freq * h < limit);
		// The low ones all, then as many of the high ones as there is room for, spread
		// evenly.
		const list = family.slice(0, 9);
		const rest = family.slice(9);
		const room = PARTIALS - list.length;
		if (rest.length <= room) list.push(...rest);
		else for (let k = 0; k < room; k++) list.push(rest[Math.floor((k * rest.length) / room)]);
		const tilt = lerp(1.75, 0.62, p.tone);
		const base = this.engine.ctx.base || 48;
		const n = list.length;
		let energy = 0;
		for (let k = 0; k < n; k++) {
			const h = list[k];
			const w = (2 * Math.PI * freq * h) / sr;
			const a = h ** -tilt * clamp((limit - freq * h) / 2500, 0, 1);
			energy += a * a;
			this.base[k] = a;
			this.cw[k] = Math.cos(w);
			this.sw[k] = Math.sin(w);
			this.place[k] = Math.log2(freq * h);
			const x = n > 1 ? k / (n - 1) : 0;
			const turn = p.order === 'falling' ? 1 - x : p.order === 'outward' ? Math.abs(x - 0.4) / 0.6 : p.order === 'scattered' ? noise.unit() : x;
			this.when[k] = turn * p.open;
			this.lfoInc[k] = (base * (2 * k + 5)) / 4096 / sr;
			if (fresh || k >= this.count) {
				const phase = noise.unit() * 2 * Math.PI;
				this.c[k] = Math.cos(phase);
				this.s[k] = Math.sin(phase);
				this.g[k] = 0;
				this.lfo[k] = noise.unit();
				this.rough[k] = 0;
			}
			[this.pl[k], this.pr[k]] = panGains(clamp((k % 2 ? 1 : -1) * p.width * Math.min(1, k / 4) * (0.5 + 0.5 * noise.unit()), -1, 1));
		}
		this.count = n;
		this.norm = (0.34 * vel * evenLevel(freq)) / Math.sqrt(energy || 1);
		this.age = 0;
		this.looseLeft = 0;
		this.nextLook = 0;
		this.env.set(0.05 + p.open * 0.25, p.release);
		this.env.start();
	}

	release() {
		const p = this.engine.params;
		this.env.set(0.05 + p.open * 0.25, p.release);
		this.env.leave();
	}

	render(L, R, start, end) {
		const { engine, sr, env, noise } = this;
		const p = engine.params;
		const step = ((60 / (engine.ctx.bpm || 90)) * sr) / 4;
		const rise = Math.max(0.03, p.open * 0.45) * sr;
		const top = this.place[this.count - 1] || 10;
		const still = engine.ctx.quality === 0;
		for (let from = start; from < end; ) {
			const n = Math.min(CHUNK, end - from);
			const e = env.step(n);
			this.age += n;
			// Once a step it is decided whether something comes loose, and where. The
			// upper half of the series goes most often.
			this.nextLook -= n;
			if (this.nextLook <= 0) {
				this.nextLook += step;
				if (this.looseLeft <= 0 && this.loose < 0.06 && noise.unit() < p.fray * 0.38) {
					this.looseAt = top - noise.unit() ** 1.4 * 2.6;
					this.looseLeft = step * (0.8 + Math.floor(noise.unit() * 3) * (0.5 + noise.unit() * 0.6));
					this.looseWidth = 0.35 + noise.unit() * 0.5;
					this.looseGain = 2 + noise.unit() * 3.4;
				}
			}
			const want = this.looseLeft > 0 ? 1 : 0;
			this.looseLeft -= n;
			this.loose += (want - this.loose) * (1 - Math.exp(-n / ((want ? 0.035 : 0.055) * sr)));
			const loose = this.loose > 0.004 ? this.loose : 0;
			for (let k = 0; k < this.count; k++) {
				const x = clamp((this.age - this.when[k] * sr) / rise, 0, 1);
				this.lfo[k] += this.lfoInc[k] * n;
				if (this.lfo[k] >= 1) this.lfo[k] -= 1;
				const drift = 1 - p.motion * 0.55 * (0.5 + 0.5 * sin1(this.lfo[k])) * Math.min(1, k / 2);
				let a = this.base[k] * x * x * (3 - 2 * x) * drift;
				// Every partial can be a little torn: fast, small, uneven.
				const near = loose ? loose * Math.exp(-(((this.place[k] - this.looseAt) / this.looseWidth) ** 2)) : 0;
				const torn = p.grain * 0.5 * Math.min(1, k / 5) + near * (0.75 + 0.25 * p.grain);
				if (torn > 0.01) {
					this.rough[k] += (noise.next() - this.rough[k]) * 0.16;
					a *= Math.max(0, 1 + this.rough[k] * 4.2 * torn);
				}
				a = a * (1 + near * this.looseGain) + near * 0.02 * this.looseGain;
				const target = a * e * this.norm;
				const g0 = this.g[k];
				if (target < 1e-6 && g0 < 1e-6) {
					this.g[k] = 0;
					continue;
				}
				if (still && k > 12) continue;
				const dg = (target - g0) / n;
				let g = g0;
				let c = this.c[k];
				let s = this.s[k];
				const cw = this.cw[k];
				const sw = this.sw[k];
				const pl = this.pl[k];
				const pr = this.pr[k];
				for (let i = from; i < from + n; i++) {
					const c2 = c * cw - s * sw;
					s = s * cw + c * sw;
					c = c2;
					g += dg;
					const y = s * g;
					L[i] += y * pl;
					R[i] += y * pr;
				}
				const mag = 1.5 - 0.5 * (c * c + s * s);
				this.c[k] = c * mag;
				this.s[k] = s * mag;
				this.g[k] = target;
			}
			from += n;
			if (!env.stage) {
				this.active = false;
				break;
			}
		}
	}
}

export class BloomEngine extends PolyEngine {
	constructor(sr, ctx) {
		const voices = [];
		super(sr, ctx, voices, instrumentDefaults('bloom'));
		for (let i = 0; i < 7; i++) voices.push(new BloomVoice(sr, this, 0x810a + i * 4751));
	}
}

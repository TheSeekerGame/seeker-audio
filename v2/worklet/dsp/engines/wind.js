// Wind: breath through narrow resonances on the note and its harmonics, with an
// optional reed: a soft tone in the middle of the breath that the same breath
// shakes. Every note begins with a short chiff, and a slow vibrato arrives late,
// as a player's does.

import { PolyEngine, Voice } from '../poly.js';
import { Env, Noise, SVF, OnePole, clamp, lerp, panGains, sin1 } from '../core.js';
import { instrumentDefaults } from '../../../js/instruments.js';

const CONTROL = 32;

class WindVoice extends Voice {
	constructor(sr, engine, seed) {
		super();
		this.sr = sr;
		this.engine = engine;
		this.env = new Env(sr);
		this.noise = new Noise(seed);
		// Two band-pass stages per partial: steep skirts keep the tone free of hiss.
		this.res = [new SVF(), new SVF(), new SVF()];
		this.res2 = [new SVF(), new SVF(), new SVF()];
		this.air = [new SVF(), new SVF()];
		this.flutter = new OnePole();
		this.shake = new OnePole();
		this.gains = new Float32Array(3);
		this.vel = 0;
		this.pl = 0.7;
		this.pr = 0.7;
		this.phase = 0;
		this.vib = (seed % 509) / 509;
		this.count = 0;
	}

	level() {
		return this.env.value * this.vel;
	}

	start(freq, vel) {
		const p = this.engine.params;
		this.freq = freq;
		this.vel = vel;
		this.age = 0;
		this.count = 0;
		this.chiff = p.noise * vel * 0.5;
		this.chiffMul = Math.exp(-1 / (0.016 * this.sr));
		this.flutter.setFreq(6, this.sr);
		this.shake.setFreq(90, this.sr);
		const pan = this.noise.next() * p.width * 0.7;
		[this.pl, this.pr] = panGains(pan);
		this.env.set(p.attack, 0.4, 0.9, p.release);
		this.env.trigger();
	}

	// Filters follow the vibrato and any knob that moves.
	configure() {
		const p = this.engine.params;
		const sr = this.sr;
		const base = this.engine.ctx.base || 48;
		// Vibrato at a harmonic rate, swelling in over the first second.
		this.vib += ((base * 7) / 64 / sr) * CONTROL;
		if (this.vib >= 1) this.vib -= 1;
		const depth = p.vibrato * 0.011 * Math.min(1, this.age / (sr * 0.9));
		const freq = this.freq * (1 + depth * sin1(this.vib));
		this.inc = freq / sr;
		const q = lerp(8, 90, p.purity);
		const partials = [1, p.harmonics * 0.55, p.harmonics * 0.3];
		for (let k = 0; k < 3; k++) {
			const f = freq * (k + 1);
			if (f > sr * 0.42) {
				this.gains[k] = 0;
				continue;
			}
			this.res[k].set(f, q, sr);
			this.res2[k].set(f, q, sr);
			// Normalize the narrow band's noise power so purity changes timbre, not level.
			this.gains[k] = partials[k] * Math.sqrt((q * sr) / (2 * f)) * 0.075;
		}
		const air = clamp(freq * lerp(2, 8, p.tone), 200, sr * 0.4);
		this.air[0].set(air * 0.94, 0.8, sr);
		this.air[1].set(air * 1.06, 0.8, sr);
	}

	release() {
		const p = this.engine.params;
		this.env.set(p.attack, 0.4, 0.9, p.release);
		this.env.release();
	}

	render(L, R, start, end) {
		const p = this.engine.params;
		const env = this.env;
		const [r0, r1, r2] = this.res;
		const [s0, s1, s2] = this.res2;
		const [aL, aR] = this.air;
		const air = p.noise * 0.022 * (0.4 + p.tone);
		const reed = p.reed;
		const level = this.vel * 1.5;
		for (let i = start; i < end; i++) {
			if (this.count-- <= 0) {
				this.count = CONTROL - 1;
				this.configure();
			}
			const g = this.gains;
			const x = this.noise.next();
			const wobble = 1 + this.flutter.lp(this.noise.next()) * 2.5;
			let y = s0.bpNorm(r0.bpNorm(x)) * g[0];
			if (g[1]) y += s1.bpNorm(r1.bpNorm(x)) * g[1];
			if (g[2]) y += s2.bpNorm(r2.bpNorm(x)) * g[2];
			y *= 1 - reed * 0.55;
			if (reed > 0.01) {
				const j = this.shake.lp(x);
				let c = this.phase + j * 0.09;
				c -= Math.floor(c);
				let d = this.phase * 2;
				if (d >= 1) d -= 1;
				let e3 = this.phase * 3;
				e3 -= e3 | 0;
				y += (sin1(c) + sin1(d) * p.harmonics * 0.3 + sin1(e3) * p.harmonics * 0.22) * reed * 0.11 * (1 + j * 1.5);
				this.phase += this.inc;
				if (this.phase >= 1) this.phase -= 1;
			}
			const breath = air + this.chiff * 0.05;
			this.chiff *= this.chiffMul;
			const e = env.next() * level * wobble;
			const a = aL.bp(x);
			L[i] += (y * this.pl + a * breath) * e;
			R[i] += (y * this.pr + (aR.bp(this.noise.next()) * p.width + a * (1 - p.width)) * breath) * e;
			this.age++;
		}
		if (!env.active) {
			this.active = false;
			for (const f of [...this.res, ...this.res2, ...this.air]) f.reset();
		}
	}
}

export class WindEngine extends PolyEngine {
	constructor(sr, ctx) {
		const voices = [];
		super(sr, ctx, voices, instrumentDefaults('wind'));
		for (let i = 0; i < 9; i++) voices.push(new WindVoice(sr, this, 0x3a1d + i * 4093));
	}
}

// Analog pad. Each side has its own oscillator, held a slowly changing fraction of
// a cycle away from the one in the middle: the pitch is exact on average, yet the
// sides move against each other as two drifting oscillators do. A second pair sits
// a harmonic interval above. Both pass a four-pole filter with a touch of
// saturation, which is what makes it sound warm rather than plain.

import { PolyEngine, Voice } from '../poly.js';
import { Env, Noise, SVF, Saturator, clamp, polyBlep, sin1 } from '../core.js';
import { instrumentDefaults } from '../../../js/instruments.js';

const INTERVALS = { unison: 1, octave: 2, '3/2': 1.5, 3: 3, '7/4': 1.75, '9/4': 2.25 };

function oscillator(phase, inc, shape) {
	// shape 0: triangle, 0.5: saw, 1: square.
	const saw = 2 * phase - 1 - polyBlep(phase, inc);
	if (shape <= 0.5) {
		const tri = 1 - 4 * Math.abs(phase - 0.5);
		const t = shape * 2;
		return tri * (1 - t) + saw * t;
	}
	let p2 = phase + 0.5;
	if (p2 >= 1) p2 -= 1;
	const square = (saw - (2 * p2 - 1 - polyBlep(p2, inc))) * 0.5;
	const t = (shape - 0.5) * 2;
	return saw * (1 - t) + square * t;
}

class PadVoice extends Voice {
	constructor(sr, engine, seed) {
		super();
		this.sr = sr;
		this.engine = engine;
		this.env = new Env(sr);
		this.noise = new Noise(seed);
		this.filters = [new SVF(), new SVF(), new SVF(), new SVF()];
		this.sat = [new Saturator(), new Saturator()];
		this.p1 = 0;
		this.p2 = 0;
		this.lfo = (seed % 997) / 997;
		this.drift = (seed % 773) / 773;
		this.off = 0;
		this.vel = 0;
	}

	level() {
		return this.env.value * this.vel;
	}

	start(freq, vel) {
		const p = this.engine.params;
		this.freq = freq;
		this.vel = vel;
		this.inc1 = freq / this.sr;
		this.ratio = INTERVALS[p.interval] || 1;
		this.inc2 = Math.min(0.45, this.inc1 * this.ratio);
		if (!this.active) {
			this.p1 = this.noise.unit();
			this.p2 = this.noise.unit();
			for (const f of this.filters) f.reset();
			for (const s of this.sat) s.reset();
		}
		this.env.set(p.attack, 1.2, 0.85, p.release);
		this.env.trigger();
	}

	release() {
		const p = this.engine.params;
		this.env.set(p.attack, 1.2, 0.85, p.release);
		this.env.release();
	}

	render(L, R, start, end) {
		const p = this.engine.params;
		const sr = this.sr;
		const n = end - start;
		const base = this.engine.ctx.base || 48;
		this.lfo += (base / 256 / sr) * n;
		if (this.lfo >= 1) this.lfo -= 1;
		this.drift += ((base * 5) / 2048 / sr) * n;
		if (this.drift >= 1) this.drift -= 1;
		const env = this.env;
		const track = (this.freq / 220) ** 0.45;
		const sweep = 2 ** (p.motion * 1.3 * sin1(this.lfo) + env.value * 0.8);
		const cutoff = clamp(105 * 2 ** (p.cutoff * 6.4) * track * sweep, 60, sr * 0.4);
		const q = 0.62 + p.resonance * 2.8;
		const [a1, a2, b1, b2] = this.filters;
		a1.set(cutoff, 0.55, sr);
		a2.set(cutoff, q, sr);
		b1.set(cutoff * 1.05, 0.55, sr);
		b2.set(cutoff * 1.05, q, sr);
		const [sa, sb] = this.sat;
		const shape = p.shape;
		const second = this.ratio === 1 ? 0 : 0.42;
		const level = this.vel * 0.15 * (1 - p.resonance * 0.3);
		const { inc1, inc2 } = this;
		let { p1, p2, off } = this;
		// The sides swing about a cycle and a half away and back.
		const target = p.ensemble * 1.6 * sin1(this.drift);
		const step = (target - off) / n;
		const middle = 0.75 - p.ensemble * 0.35;
		for (let i = start; i < end; i++) {
			off += step;
			let l = p1 + off;
			l -= Math.floor(l);
			let r = p1 - off;
			r -= Math.floor(r);
			const c = oscillator(p1, inc1, shape) * middle;
			let x = c + oscillator(l, inc1, shape) * 0.7;
			let y = c + oscillator(r, inc1, shape) * 0.7;
			if (second) {
				let u = p2 + off * 0.5;
				u -= Math.floor(u);
				const s = oscillator(p2, inc2, shape) * second;
				const v = oscillator(u, inc2, shape) * second;
				x += s;
				y += v;
			}
			p1 += inc1;
			if (p1 >= 1) p1 -= 1;
			p2 += inc2;
			if (p2 >= 1) p2 -= 1;
			const e = env.next() * level;
			L[i] += sa.process(a2.lp(a1.lp(x)) * 0.8) * e * 1.25;
			R[i] += sb.process(b2.lp(b1.lp(y)) * 0.8) * e * 1.25;
		}
		this.p1 = p1;
		this.p2 = p2;
		this.off = off;
		if (!env.active) this.active = false;
	}
}

export class PadEngine extends PolyEngine {
	constructor(sr, ctx) {
		const voices = [];
		super(sr, ctx, voices, instrumentDefaults('pad'));
		for (let i = 0; i < 9; i++) voices.push(new PadVoice(sr, this, 0x9ad1 + i * 3571));
	}
}

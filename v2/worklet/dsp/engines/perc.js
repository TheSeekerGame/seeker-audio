// Percussion: eight small tuned objects of one material. Each hit is a handful of
// modes struck once, with a little noise for the contact. The modes sit on the
// palette, so a busy pattern of these is also a chord. Loops of odd lengths over
// a straight beat are what this instrument is for.

import { PolyEngine, Voice } from '../poly.js';
import { Noise, SVF, clamp, lerp, panGains, decayCoef } from '../core.js';
import { instrumentDefaults } from '../../../js/instruments.js';
import { indexFrequency } from '../../../js/tuning.js';
import { orbitPan } from './drums.js';
import { TRIMS } from './trims.js';

const MODES = 5;

// ratios, amplitudes, and relative decays of the modes; ring is the lowest mode's
// decay in seconds; bend is how far the pitch starts from where it ends; contact
// noise has a level, a centre frequency, and a length.
const MATERIALS = {
	glass: { ratios: [1, 2.32, 4.25, 6.63, 9.38], amps: [1, 0.5, 0.3, 0.2, 0.1], fades: [1, 0.55, 0.35, 0.22, 0.15], ring: 0.7, bend: 0, noise: [0.1, 9000, 0.004], octave: 3 },
	wood: { ratios: [1, 2.71, 5.15, 8.4, 0], amps: [1, 0.42, 0.2, 0.08, 0], fades: [1, 0.4, 0.2, 0.12, 0], ring: 0.13, bend: 0.02, noise: [0.3, 2600, 0.006], octave: 2 },
	metal: { ratios: [1, 1.51, 2.63, 4.17, 6.21], amps: [0.8, 0.7, 0.5, 0.36, 0.2], fades: [1, 0.8, 0.6, 0.45, 0.3], ring: 0.42, bend: 0, noise: [0.2, 7000, 0.003], octave: 2 },
	water: { ratios: [1, 2, 0, 0, 0], amps: [1, 0.14, 0, 0, 0], fades: [1, 0.5, 0, 0, 0], ring: 0.16, bend: -0.42, noise: [0.06, 3500, 0.004], octave: 3 },
	electric: { ratios: [1, 1.5, 3.01, 0, 0], amps: [1, 0.35, 0.2, 0, 0], fades: [1, 0.35, 0.15, 0, 0], ring: 0.1, bend: 1.4, noise: [0.16, 6000, 0.002], octave: 2 },
	skin: { ratios: [1, 1.59, 2.14, 2.3, 2.65], amps: [1, 0.5, 0.34, 0.22, 0.16], fades: [1, 0.55, 0.4, 0.34, 0.3], ring: 0.26, bend: 0.12, noise: [0.32, 1900, 0.01], octave: 0 },
	dust: { ratios: [1, 0, 0, 0, 0], amps: [0.18, 0, 0, 0, 0], fades: [0.5, 0, 0, 0, 0], ring: 0.05, bend: 0, noise: [1, 5200, 0.03], octave: 4 },
	// Nothing in these sounds a note, so a loop of them never turns into a tune: a puff
	// in the middle, a pinch of ash, a dull knock behind a wall. soft: how long the
	// noise takes to arrive, in seconds.
	breath: { ratios: [0, 0, 0, 0, 0], amps: [0, 0, 0, 0, 0], fades: [0, 0, 0, 0, 0], ring: 0.05, bend: 0, noise: [1, 1350, 0.022], octave: 2, soft: 0.011 },
	ash: { ratios: [0, 0, 0, 0, 0], amps: [0, 0, 0, 0, 0], fades: [0, 0, 0, 0, 0], ring: 0.05, bend: 0, noise: [1, 3600, 0.009], octave: 2, soft: 0.0025 },
	thud: { ratios: [0, 0, 0, 0, 0], amps: [0, 0, 0, 0, 0], fades: [0, 0, 0, 0, 0], ring: 0.05, bend: 0, noise: [1, 230, 0.026], octave: 2, soft: 0.005 },
};

export const PERC_LOUDNESS = -18;
export const PERC_KITS = Object.keys(MATERIALS);
const ROW_PAN = [-0.15, 0.3, -0.5, 0.55, -0.75, 0.8, -0.35, 0.4];

class PercVoice extends Voice {
	constructor(sr, engine, seed) {
		super();
		this.sr = sr;
		this.engine = engine;
		this.noise = new Noise(seed);
		this.band = [new SVF(), new SVF()];
		// Each mode is a rotating pair (a sine whose pitch can bend).
		this.c = new Float64Array(MODES);
		this.s = new Float64Array(MODES);
		this.cw = new Float64Array(MODES);
		this.sw = new Float64Array(MODES);
		this.w = new Float64Array(MODES);
		this.a = new Float32Array(MODES);
		this.m = new Float32Array(MODES);
		this.pl = new Float32Array(MODES);
		this.pr = new Float32Array(MODES);
		this.count = 0;
		this.soft = 0;
		this.amp = 0;
	}

	level() {
		return this.amp;
	}

	start(freq, vel, row) {
		const { params: p, ctx } = this.engine;
		const sr = this.sr;
		const name = MATERIALS[p.kit] ? p.kit : 'glass';
		const mat = MATERIALS[name];
		const palette = ctx.palette || [1];
		let f = indexFrequency(palette, row + Math.round(p.tune) + (mat.octave - 2) * palette.length, ctx.root, ctx.base || 48) * (ctx.lift || 1);
		while (f > 3800) f *= 0.5;
		// Deep: the higher objects come down an octave, and everything is rounder.
		const { depth } = p;
		if (depth > 0.55 && f > 900) f *= 0.5;
		this.rise = 13 + Math.round(depth * sr * 0.0026);
		const vary = this.noise.next();
		const trim = TRIMS.perc[name]?.[row] ?? 1;
		const level = vel * 0.4 * trim;
		const pan = orbitPan(ROW_PAN[row], 0.75, ctx.step, p.orbit) * p.width;
		this.bend = mat.bend * (0.6 + p.snap * 0.8);
		this.bendMul = decayCoef(name === 'water' ? 0.12 : 0.03, sr);
		const ring = mat.ring * 2 ** ((p.decay - 0.5) * 3) * (1 + vary * 0.08) * clamp((700 / f) ** 0.25, 0.6, 1.4) * (1 + depth * 0.5);
		let count = 0;
		for (let k = 0; k < MODES; k++) {
			const ratio = mat.ratios[k];
			if (!ratio || f * ratio > sr * 0.42) continue;
			const w = (2 * Math.PI * f * ratio) / sr;
			this.w[count] = w;
			this.cw[count] = Math.cos(w);
			this.sw[count] = Math.sin(w);
			this.c[count] = 1;
			this.s[count] = 0;
			this.a[count] = level * mat.amps[k] * (k ? (0.35 + p.tone * 1.1) * (0.7 + vel * 0.4) * (1 - depth * 0.7) : 1);
			this.m[count] = decayCoef(Math.max(0.012, ring * mat.fades[k]), sr);
			const [gl, gr] = panGains(clamp(pan + (k % 2 ? 0.25 : -0.25) * p.width * Math.min(1, k), -1, 1));
			this.pl[count] = gl;
			this.pr[count] = gr;
			count++;
		}
		this.count = count;
		const [nl, nf, nt] = mat.noise;
		const loose = name === 'dust' || !!mat.soft;
		this.click = level * nl * (0.5 + p.snap * 1.4) * 1.6 * (1 - depth * (loose ? 0.2 : 0.65));
		this.soft = mat.soft ? mat.soft * (0.6 + depth) * sr : 0;
		this.clickMul = decayCoef(nt * (loose ? 2 ** ((p.decay - 0.5) * 3) : 1) * 3, sr);
		for (const b of this.band) b.reset();
		const center = clamp(nf * (0.7 + p.tone * 0.6) * (1 + vary * 0.1) * (name === 'dust' ? 0.6 + row * 0.16 : mat.soft ? 0.74 + row * 0.09 : 1) * (1 - depth * (mat.soft ? 0.25 : 0.5)), mat.soft ? 90 : 300, sr * 0.42);
		this.band[0].set(center * 0.96, 0.9, sr);
		this.band[1].set(center * 1.04, 0.9, sr);
		[this.nl, this.nr] = panGains(pan);
		this.amp = vel;
		this.attack = 0;
	}

	render(L, R, start, end) {
		const bending = Math.abs(this.bend) > 0.001;
		const from = this.attack;
		const n = end - start;
		const { rise } = this;
		let top = 0;
		for (let k = 0; k < this.count; k++) {
			let c = this.c[k];
			let s = this.s[k];
			let a = this.a[k];
			const m = this.m[k];
			const pl = this.pl[k];
			const pr = this.pr[k];
			let cw = this.cw[k];
			let sw = this.sw[k];
			let bend = this.bend;
			for (let i = 0; i < n; i++) {
				if (bending && (i & 7) === 0) {
					const w = Math.min(2.6, this.w[k] * (1 + bend));
					cw = Math.cos(w);
					sw = Math.sin(w);
				}
				if (bending) bend *= this.bendMul;
				const c2 = c * cw - s * sw;
				s = s * cw + c * sw;
				c = c2;
				a *= m;
				const age = from + i;
				const y = s * (age < rise - 1 ? (a * (age + 1)) / rise : a);
				L[start + i] += y * pl;
				R[start + i] += y * pr;
			}
			const mag = 1 / Math.sqrt(c * c + s * s);
			this.c[k] = c * mag;
			this.s[k] = s * mag;
			this.a[k] = a;
			if (a > top) top = a;
		}
		if (bending) this.bend *= this.bendMul ** n;
		if (this.click > 1e-5) {
			const [b0, b1] = this.band;
			const wide = this.engine.params.width;
			for (let i = start; i < end; i++) {
				const x = this.noise.next();
				const o = x * (1 - wide) + this.noise.next() * wide;
				const age = from + i - start;
				const g = age < this.soft ? this.click * (0.5 - 0.5 * Math.cos((Math.PI * age) / this.soft)) : this.click;
				L[i] += b0.bpNorm(x) * g * this.nl;
				R[i] += b1.bpNorm(o) * g * this.nr;
				this.click *= this.clickMul;
			}
		}
		this.attack = from + n;
		this.amp = Math.max(top, this.click);
		if (this.amp < 4e-5) this.active = false;
	}
}

export class PercEngine extends PolyEngine {
	constructor(sr, ctx) {
		const voices = [];
		super(sr, ctx, voices, instrumentDefaults('perc'));
		for (let i = 0; i < 14; i++) voices.push(new PercVoice(sr, this, 0x9e4c + i * 1777));
	}
}

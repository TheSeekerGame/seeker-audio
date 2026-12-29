// The two shared sends.
//
// Space is a feedback delay network: eight delay lines that feed one another
// through an orthogonal matrix, so energy spreads evenly and dies smoothly. The
// input first passes a chain of all-passes that turns every hit into a dense
// wash; long all-passes make the reverb bloom instead of starting at once,
// which keeps it off the dry sound. Lines drift slowly in length, so no two
// passes line up and nothing rings. Its pitch-shifted return ("shimmer") climbs
// by octaves and fifths, which are harmonics too.
//
// What makes a long reverb sit in a mix is what is taken out of it:
//   - nothing under 200 Hz goes in, and lows die faster than mids;
//   - the wet signal steps back while the dry one speaks (an envelope), and is
//     carved by the dry wave itself, sample by sample, where that is loud;
//   - its middle is lower than its sides, so the centre stays dry and clear.
//
// Echo is a ping-pong delay in time with the beat, softened on every repeat.

import { SVF, OnePole, clamp, lerp, sin1, softClip } from './core.js';
import { ECHO_TIMES } from '../../js/tuning.js';

const LINES = 8;
const LINE_MS = [43.7, 50.3, 58.9, 66.1, 74.9, 83.3, 95.9, 107.3];
const INNER_MS = [7.1, 8.9, 10.7, 6.3, 12.1, 9.7, 13.9, 11.3];
const DIFFUSE_L = [4.77, 7.31, 11.9, 17.3];
const DIFFUSE_R = [5.21, 6.89, 12.7, 16.1];
const ROOT8 = 1 / Math.sqrt(8);

// scale: size of the space at the knob's ends; time: decay in seconds at the
// ends; diffuse: length of the input wash; coef: how dense it is; high and low:
// decay of highs and lows against the mids; early: level of first reflections;
// pre: pre-delay in seconds; drift: movement of the lines in milliseconds, and rate
// how much faster than usual; spin: turns per second of the first reflections.
export const SPACES = {
	room: { scale: [0.22, 0.6], time: [0.35, 1.6], diffuse: 0.7, coef: 0.62, high: 0.5, low: 0.7, early: 0.9, pre: 0.004, drift: 0.12, gain: 1 },
	plate: { scale: [0.4, 1], time: [0.9, 4.5], diffuse: 1, coef: 0.7, high: 0.62, low: 0.5, early: 0.25, pre: 0.012, drift: 0.25, gain: 1 },
	hall: { scale: [0.8, 1.9], time: [1.6, 8], diffuse: 1.6, coef: 0.66, high: 0.4, low: 0.65, early: 0.35, pre: 0.024, drift: 0.4, gain: 1 },
	void: { scale: [1.4, 3], time: [4, 26], diffuse: 5.2, coef: 0.64, high: 0.3, low: 0.55, early: 0, pre: 0.045, drift: 0.9, gain: 0.9 },
	mist: { scale: [1, 2.4], time: [3, 14], diffuse: 8, coef: 0.7, high: 0.18, low: 0.4, early: 0, pre: 0.03, drift: 1.3, gain: 1 },
	// After the halls of Low Pass and Sieve: a long, dark tail that moves like a slow
	// chorus, and first reflections that turn around the listener.
	fog: { scale: [1, 2.1], time: [2.8, 13], diffuse: 3.4, coef: 0.68, high: 0.32, low: 0.5, early: 0.24, pre: 0.035, drift: 0.62, gain: 1, rate: 4.5, spin: 0.21 },
	// The same halls, measured again: their lows and highs last nearly as long as their
	// middle, and more of the lows go in. For dark sounds, which it leaves dark.
	depth: { scale: [1.2, 2.2], time: [7, 18], diffuse: 3.4, coef: 0.68, high: 0.9, low: 0.75, early: 0.24, pre: 0.035, drift: 0.62, gain: 1, rate: 4.5, spin: 0.21, hp: 110, rest: 1e-10 },
};
export const SPACE_ORDER = ['room', 'plate', 'hall', 'void', 'mist', 'fog', 'depth'];

function powerOfTwo(n) {
	let size = 1;
	while (size < n) size *= 2;
	return size;
}

// A chain of Schroeder all-passes on one channel.
class Diffuser {
	constructor(sr, times) {
		this.sr = sr;
		this.times = times;
		this.bufs = times.map((ms) => new Float32Array(powerOfTwo(Math.ceil((ms * 9 * sr) / 1000) + 4)));
		this.len = new Int32Array(times.length);
		this.w = 0;
		this.coef = 0.6;
	}

	set(scale, coef) {
		this.coef = coef;
		for (let k = 0; k < this.len.length; k++) this.len[k] = clamp(Math.round((this.times[k] * scale * this.sr) / 1000), 1, this.bufs[k].length - 2);
	}

	process(x, n) {
		const g = this.coef;
		let w = this.w;
		for (let k = 0; k < this.bufs.length; k++) {
			const buf = this.bufs[k];
			const mask = buf.length - 1;
			const len = this.len[k];
			w = this.w;
			for (let i = 0; i < n; i++) {
				const d = buf[(w - len) & mask];
				const v = x[i] + d * g;
				buf[w & mask] = v;
				x[i] = d - v * g;
				w++;
			}
		}
		this.w = w & 0xffffff;
	}

	clear() {
		for (const b of this.bufs) b.fill(0);
	}
}

// Two overlapping read heads replay the tail faster: an octave or fifth up.
class Lifter {
	constructor(sr) {
		this.size = 8192;
		this.buf = new Float32Array(this.size);
		this.w = 0;
		this.span = Math.round(sr * 0.075);
		this.p = 0;
		this.ratio = 2;
		this.lp = new OnePole();
		this.hp = new OnePole();
		this.lp.setFreq(5200, sr);
		this.hp.setFreq(420, sr);
	}

	tick(x) {
		const { buf, size, span } = this;
		const mask = size - 1;
		buf[this.w] = x;
		this.p += (this.ratio - 1) / span;
		if (this.p >= 1) this.p -= 1;
		let q = this.p + 0.5;
		if (q >= 1) q -= 1;
		const ga = 0.5 - 0.5 * sin1((this.p + 0.25) % 1);
		const da = (1 - this.p) * span + 2;
		const db = (1 - q) * span + 2;
		const ia = da | 0;
		const ib = db | 0;
		const fa = da - ia;
		const fb = db - ib;
		const w = this.w + size;
		const a = buf[(w - ia) & mask] * (1 - fa) + buf[(w - ia - 1) & mask] * fa;
		const b = buf[(w - ib) & mask] * (1 - fb) + buf[(w - ib - 1) & mask] * fb;
		this.w = (this.w + 1) & mask;
		return this.hp.hp(this.lp.lp(a * ga + b * (1 - ga)));
	}
}

export class Space {
	constructor(sr, ctx) {
		this.sr = sr;
		this.ctx = ctx;
		this.params = { kind: 'hall', size: 0.55, tone: 0.5, shimmer: 0, clear: 0.5 };
		const longest = Math.ceil((Math.max(...LINE_MS) * 3.1 * sr) / 1000) + 256;
		this.size = powerOfTwo(longest);
		this.lines = Array.from({ length: LINES }, () => new Float32Array(this.size));
		this.inner = INNER_MS.map((ms) => new Float32Array(powerOfTwo(Math.ceil((ms * 3.1 * sr) / 1000) + 4)));
		this.len = new Float32Array(LINES);
		this.innerLen = new Int32Array(LINES);
		this.gain = new Float32Array(LINES);
		this.lpZ = new Float32Array(LINES);
		this.hpZ = new Float32Array(LINES);
		this.lpA = 0.5;
		this.hpA = 0.01;
		this.hpMix = 0.3;
		this.phase = new Float32Array(LINES).map((_, i) => i / LINES);
		this.offset = new Float32Array(LINES);
		this.w = 0;
		this.preSize = powerOfTwo(Math.ceil(sr * 0.25));
		this.preL = new Float32Array(this.preSize);
		this.preR = new Float32Array(this.preSize);
		this.preW = 0;
		this.preLen = 1;
		this.diffL = new Diffuser(sr, DIFFUSE_L);
		this.diffR = new Diffuser(sr, DIFFUSE_R);
		this.inHpL = new SVF();
		this.inHpR = new SVF();
		this.inLpL = new OnePole();
		this.inLpR = new OnePole();
		this.lift = new Lifter(sr);
		this.lift5 = new Lifter(sr);
		this.lift5.ratio = 1.5;
		this.liftOut = 0;
		this.xL = new Float32Array(128);
		this.xR = new Float32Array(128);
		this.eL = new Float32Array(128);
		this.eR = new Float32Array(128);
		this.env = 0;
		this.attack = 1 - Math.exp(-1 / (0.006 * sr));
		this.release = 1 - Math.exp(-1 / (0.16 * sr));
		this.energy = 0;
		// A change of space is made while the wet signal is briefly faded out.
		this.fade = 1;
		this.pending = null;
		this.key = '';
		this.early = [];
		this.tap = new Float32Array(128);
		this.step = new Float32Array(LINES);
		this.turn = 0;
		this.lean = new Float32Array(5);
		this.configure();
	}

	set(params) {
		const next = { ...this.params, ...params };
		const key = JSON.stringify([next.kind, next.size, next.tone, this.ctx.base]);
		this.params.shimmer = next.shimmer;
		this.params.clear = next.clear;
		if (key === this.key) return;
		this.key = key;
		this.pending = next;
		if (this.energy < 1e-6) {
			this.params = next;
			this.pending = null;
			this.configure();
		}
	}

	configure() {
		const { kind, size, tone } = this.params;
		const sr = this.sr;
		const s = SPACES[kind] || SPACES.hall;
		this.space = s;
		const scale = lerp(s.scale[0], s.scale[1], size);
		const seconds = s.time[0] * (s.time[1] / s.time[0]) ** size;
		for (let k = 0; k < LINES; k++) {
			const len = Math.min((LINE_MS[k] * scale * sr) / 1000, this.size - 200);
			// Whole samples plus a little, so slow drift never lands two lines on one length.
			this.len[k] = Math.round(len) + 0.37;
			this.innerLen[k] = clamp(Math.round((INNER_MS[k] * scale * sr) / 1000), 1, this.inner[k].length - 2);
			this.gain[k] = 10 ** ((-3 * (len + this.innerLen[k])) / (seconds * sr)) * ROOT8;
		}
		// Highs lose more on every trip than mids; tone sets how much and from where.
		this.lpA = 1 - Math.exp((-2 * Math.PI * lerp(1600, 9500, tone) * (0.55 + s.high)) / sr);
		this.hpA = 1 - Math.exp((-2 * Math.PI * 160) / sr);
		this.hpMix = clamp((1 - s.low) * 0.16, 0, 0.4);
		this.preLen = clamp(Math.round((s.pre + size * 0.02) * sr), 1, this.preSize - 2);
		this.diffL.set(s.diffuse, s.coef);
		this.diffR.set(s.diffuse, s.coef);
		this.inHpL.set(s.hp || 210, 0.6, sr);
		this.inHpR.set(s.hp || 210, 0.6, sr);
		this.inLpL.setFreq(lerp(3800, 13000, tone), sr);
		this.inLpR.setFreq(lerp(3800, 13000, tone), sr);
		this.drift = (s.drift * sr) / 1000;
		// Level: a longer decay stores more energy, so it is played back quieter.
		this.level = (s.gain * 0.62) / Math.sqrt(0.35 + seconds * 0.42);
		// First reflections, a few taps per side of the pre-delay.
		this.early = s.early
			? [0.0031, 0.0067, 0.0113, 0.0171, 0.0239].map((t, i) => [
					Math.round(t * (0.6 + scale) * sr) + 1,
					Math.round(t * (0.6 + scale) * 1.17 * sr) + 9,
					s.early * 0.34 * 0.78 ** i * (i % 2 ? -1 : 1),
				])
			: [];
	}

	// inL and inR are the send; key is the dry sum that the reverb makes room
	// for; the wet signal is added to outL and outR.
	process(inL, inR, key, outL, outR, n) {
		let peak = 0;
		for (let i = 0; i < n; i++) {
			const a = Math.abs(inL[i]) + Math.abs(inR[i]);
			if (a > peak) peak = a;
		}
		if (peak < 1e-6 && this.energy < (this.space.rest || 1e-7) && !this.pending) {
			this.energy = 0;
			return;
		}
		const { xL, xR, eL, eR, sr } = this;
		const { shimmer, clear } = this.params;
		const pm = this.preSize - 1;
		const early = this.early;
		const spin = this.space.spin || 0;
		if (spin) {
			this.turn = (this.turn + (spin * n) / sr) % 1;
			for (let k = 0; k < early.length; k++) this.lean[k] = 0.85 * sin1((this.turn + k / early.length) % 1);
		}
		// Filters, pre-delay, first reflections.
		for (let i = 0; i < n; i++) {
			this.preL[this.preW] = this.inLpL.lp(this.inHpL.hp(inL[i]));
			this.preR[this.preW] = this.inLpR.lp(this.inHpR.hp(inR[i]));
			const w = this.preW + this.preSize;
			xL[i] = this.preL[(w - this.preLen) & pm];
			xR[i] = this.preR[(w - this.preLen) & pm];
			let l = 0;
			let r = 0;
			for (let k = 0; k < early.length; k++) {
				const e = early[k];
				const a = this.preL[(w - e[0]) & pm] * e[2];
				const b = this.preR[(w - e[1]) & pm] * e[2];
				if (spin) {
					l += (a + b * 0.5) * (1 - this.lean[k]);
					r += (b - a * 0.5) * (1 + this.lean[k]);
				} else {
					l += a + b * 0.5;
					r += b + a * -0.5;
				}
			}
			eL[i] = l;
			eR[i] = r;
			this.preW = (this.preW + 1) & pm;
		}
		if (shimmer > 0.005 && this.ctx.quality > 0) {
			// The lifted tail of the last block joins the input. Its level is kept
			// under what the network returns, so the climb always dies away.
			const g = shimmer * 0.42;
			for (let i = 0; i < n; i++) {
				const s = softClip(this.liftOut * 1.4) * g;
				const up = this.lift.tick(this.tap[i]) + this.lift5.tick(this.tap[i]) * 0.45;
				this.liftOut = up;
				xL[i] += s;
				xR[i] -= s * 0.8;
			}
		}
		this.diffL.process(xL, n);
		this.diffR.process(xR, n);

		// Line lengths drift at slow harmonic rates of the base, each its own.
		const base = this.ctx.base || 48;
		const still = this.ctx.quality === 0;
		const { lines, inner, len, innerLen, gain, lpZ, hpZ, lpA, hpA, hpMix, phase, offset } = this;
		const step = this.step;
		const quick = this.space.rate || 1;
		for (let k = 0; k < LINES; k++) {
			phase[k] += ((base * (2 * k + 3) * quick) / 4096 / sr) * n;
			if (phase[k] >= 1) phase[k] -= 1;
			const target = still ? 0 : this.drift * sin1(phase[k]);
			step[k] = (target - offset[k]) / n;
		}
		const mask = this.size - 1;
		const tap = this.tap;
		const release = this.release;
		const attack = this.attack;
		const level = this.level;
		const depth = clear * 3.2;
		const ring = clear * 0.7;
		const fadeStep = (this.pending ? -1 : 1) / (0.02 * sr);
		let w = this.w;
		let env = this.env;
		let energy = 0;
		for (let i = 0; i < n; i++) {
			let y0 = 0, y1 = 0, y2 = 0, y3 = 0, y4 = 0, y5 = 0, y6 = 0, y7 = 0;
			for (let k = 0; k < LINES; k++) {
				const o = (offset[k] += step[k]);
				const d = len[k] + o;
				const di = d | 0;
				const f = d - di;
				const line = lines[k];
				const at = w + this.size - di;
				let v = line[at & mask] * (1 - f) + line[(at - 1) & mask] * f;
				// Damping: highs, then lows.
				lpZ[k] += (v - lpZ[k]) * lpA;
				v = lpZ[k];
				hpZ[k] += (v - hpZ[k]) * hpA;
				v -= hpZ[k] * hpMix;
				// An all-pass inside each line multiplies the echoes.
				const ib = inner[k];
				const im = ib.length - 1;
				const id = ib[(w - innerLen[k]) & im];
				const iv = v + id * 0.5;
				ib[w & im] = iv;
				v = (id - iv * 0.5) * gain[k];
				if (k < 4) {
					if (k < 2) k === 0 ? (y0 = v) : (y1 = v);
					else k === 2 ? (y2 = v) : (y3 = v);
				} else if (k < 6) k === 4 ? (y4 = v) : (y5 = v);
				else k === 6 ? (y6 = v) : (y7 = v);
			}
			// Hadamard matrix by butterflies.
			const a0 = y0 + y1, a1 = y0 - y1, a2 = y2 + y3, a3 = y2 - y3, a4 = y4 + y5, a5 = y4 - y5, a6 = y6 + y7, a7 = y6 - y7;
			const b0 = a0 + a2, b1 = a1 + a3, b2 = a0 - a2, b3 = a1 - a3, b4 = a4 + a6, b5 = a5 + a7, b6 = a4 - a6, b7 = a5 - a7;
			const l = xL[i];
			const r = xR[i];
			const p = w & mask;
			lines[0][p] = b0 + b4 + l;
			lines[1][p] = b1 + b5 + r;
			lines[2][p] = b2 + b6 - l;
			lines[3][p] = b3 + b7 + r;
			lines[4][p] = b0 - b4 + l;
			lines[5][p] = b1 - b5 - r;
			lines[6][p] = b2 - b6 + l;
			lines[7][p] = b3 - b7 - r;
			w++;
			let wl = (y0 - y2 + y4 + y6 * 0.8 - y3 * 0.5) * 2.4;
			let wr = (y1 + y3 - y5 + y7 * 0.8 - y4 * 0.5) * 2.4;
			tap[i] = wl + wr;
			wl = wl * level + eL[i];
			wr = wr * level + eR[i];
			energy += wl * wl + wr * wr;

			// Making room for the dry sound.
			const dry = Math.abs(key[i]);
			env += (dry - env) * (dry > env ? attack : release);
			this.fade = clamp(this.fade + fadeStep, 0, 1);
			const g = (this.fade / (1 + depth * env)) * (1 - ring * (dry > 1 ? 1 : dry));
			const mid = (wl + wr) * 0.5 * (1 - 0.35 * clear);
			const side = (wl - wr) * 0.5 * (1 + 0.15 * clear);
			outL[i] += (mid + side) * g;
			outR[i] += (mid - side) * g;
		}
		this.w = w & 0xffffff;
		this.env = env;
		this.energy = this.energy * 0.9 + (energy / n) * 0.1;
		if (!(this.energy < 1e4)) this.clear();
		if (this.pending && this.fade <= 0) {
			this.params = { ...this.pending, shimmer: this.params.shimmer, clear: this.params.clear };
			this.pending = null;
			this.configure();
			this.clear();
		}
	}

	clear() {
		for (const b of this.lines) b.fill(0);
		for (const b of this.inner) b.fill(0);
		this.diffL.clear();
		this.diffR.clear();
		this.preL.fill(0);
		this.preR.fill(0);
		this.lpZ.fill(0);
		this.hpZ.fill(0);
		this.tap.fill(0);
		this.lift.buf.fill(0);
		this.lift5.buf.fill(0);
		this.liftOut = 0;
		this.energy = 0;
	}
}

export class Echo {
	constructor(sr, ctx) {
		this.sr = sr;
		this.ctx = ctx;
		this.params = { time: 2, feedback: 0.35, tone: 0.45 };
		this.size = powerOfTwo(Math.ceil(sr * 4.2));
		this.left = new Float32Array(this.size);
		this.right = new Float32Array(this.size);
		this.w = 0;
		this.delay = 0;
		this.hp = new SVF();
		this.hp.set(220, 0.6, sr);
		this.lpL = new OnePole();
		this.lpR = new OnePole();
		this.hpL = new OnePole();
		this.hpR = new OnePole();
		this.hpL.setFreq(180, sr);
		this.hpR.setFreq(180, sr);
		this.wobble = 0;
		this.env = 0;
		this.energy = 0;
		this.release = 1 - Math.exp(-1 / (0.2 * sr));
		this.attack = 1 - Math.exp(-1 / (0.006 * sr));
	}

	set(params) {
		Object.assign(this.params, params);
		const cutoff = 800 * 2 ** (this.params.tone * 3.6);
		this.lpL.setFreq(cutoff, this.sr);
		this.lpR.setFreq(cutoff, this.sr);
	}

	// Silences what is still repeating, for a new song.
	clear() {
		if (this.energy > 0) {
			this.left.fill(0);
			this.right.fill(0);
		}
		this.energy = 0;
		this.delay = 0;
		this.env = 0;
	}

	process(input, key, outL, outR, sendL, sendR, n) {
		let peak = 0;
		for (let i = 0; i < n; i++) if (Math.abs(input[i]) > peak) peak = Math.abs(input[i]);
		if (peak < 1e-6 && this.energy < 1e-8) return;
		const beats = ECHO_TIMES[this.params.time]?.beats ?? 0.5;
		const target = Math.min(4.1, (beats * 60) / this.ctx.bpm) * this.sr;
		if (!this.delay || this.energy < 1e-8) this.delay = target;
		const { left, right, size } = this;
		const mask = size - 1;
		const fb = this.params.feedback;
		const inc = (this.ctx.base || 48) / 256 / this.sr;
		let w = this.w;
		let env = this.env;
		let energy = 0;
		for (let i = 0; i < n; i++) {
			this.delay += (target - this.delay) * 0.0006;
			this.wobble += inc;
			if (this.wobble >= 1) this.wobble -= 1;
			const d = this.delay + 22 * sin1(this.wobble);
			const di = d | 0;
			const f = d - di;
			const at = w + size - di;
			const l = left[at & mask] * (1 - f) + left[(at - 1) & mask] * f;
			const r = right[at & mask] * (1 - f) + right[(at - 1) & mask] * f;
			const x = this.hp.hp(input[i]);
			left[w & mask] = x + this.hpR.hp(this.lpR.lp(softClip(r))) * fb;
			right[w & mask] = this.hpL.hp(this.lpL.lp(softClip(l))) * Math.max(fb, 0.5);
			w++;
			const dry = Math.abs(key[i]);
			env += (dry - env) * (dry > env ? this.attack : this.release);
			const g = 1 / (1 + 1.4 * env);
			outL[i] += l * g;
			outR[i] += r * g;
			sendL[i] += l * 0.3;
			sendR[i] += r * 0.3;
			energy += l * l + r * r;
		}
		this.w = w & 0xffffff;
		this.env = env;
		this.energy = energy / n;
	}
}

// Insert effects. All of them run inside the audio worklet with the
// instruments, so none adds a delay the mix does not know about and every one
// follows the song's beat, palette, and base exactly. They read those from `ctx`.

import { Noise, SVF, OnePole, DelayLine, Saturator, chanceAt, clamp, lerp, panGains, sin1, softClip } from './core.js';
import { Flutter } from './waves.js';
import { indexValue, oddPart, rootHz } from '../../js/tuning.js';
import { effectDefaults, RATE_BEATS } from '../../js/instruments.js';

// Effects run before the song moves on, so ctx.beat is the block's first sample.
const blockStart = (ctx) => ctx.beat;

// How often swept filters are retuned, in samples.
const CONTROL = 16;

// --- Resonator ---------------------------------------------------------------

const RES_COUNT = 6;
const RES_MODES = 6;
const LOOP_SIZE = 4096;
const LOOP_MASK = LOOP_SIZE - 1;

// Palette degrees ordered by harmonic simplicity: the root first, then the
// degrees whose harmonics are smallest.
function simpleDegrees(palette) {
	return palette
		.map((h, degree) => ({ degree, weight: degree === 0 ? 0 : oddPart(h) }))
		.sort((a, b) => a.weight - b.weight)
		.map((d) => d.degree);
}

export class ResonatorFx {
	constructor(sr, ctx) {
		this.sr = sr;
		this.ctx = ctx;
		this.params = effectDefaults('resonator');
		const size = RES_COUNT * RES_MODES;
		this.a1 = new Float32Array(size);
		this.a2 = new Float32Array(size);
		this.g = new Float32Array(size);
		this.y1 = new Float32Array(size);
		this.y2 = new Float32Array(size);
		this.loops = Array.from({ length: RES_COUNT }, () => ({
			buf: new Float32Array(LOOP_SIZE),
			w: 0,
			m: 100,
			eta: 0,
			apx: 0,
			apy: 0,
			lp: 0,
			gain: 0.99,
		}));
		this.pans = Array.from({ length: RES_COUNT }, (_, i) => panGains((i % 2 ? 0.6 : -0.6) * (0.4 + (i / RES_COUNT) * 0.6)));
		this.freqs = new Float32Array(RES_COUNT);
		this.inFilter = new SVF();
		this.inHp = new OnePole();
		this.mono = new Float32Array(128);
		this.wetL = new Float32Array(128);
		this.wetR = new Float32Array(128);
		this.signature = '';
		this.energy = 0;
		this.mix = this.params.mix;
		this.level = 0;
		this.levelAttack = 1 - Math.exp(-1 / (0.004 * sr));
		this.levelRelease = 1 - Math.exp(-1 / (0.25 * sr));
	}

	setParams(params) {
		Object.assign(this.params, params);
		this.dirty = true;
	}

	retune() {
		const { palette, root, base: bottom } = this.ctx;
		const p = this.params;
		if (palette === this.lastPalette && root === this.lastRoot && bottom === this.lastBase && !this.dirty) return;
		this.lastPalette = palette;
		this.lastRoot = root;
		this.lastBase = bottom;
		this.dirty = false;
		const signature = `${palette.join(',')}|${root}|${bottom}|${p.mode}|${p.decay}|${p.color}|${p.chord}`;
		if (signature === this.signature) return;
		this.signature = signature;
		const sr = this.sr;
		const n = palette.length;
		const order = simpleDegrees(palette);
		const k = Math.min(order.length, 2 + Math.round(p.chord * 3));
		const base = rootHz(root, bottom);
		for (let i = 0; i < RES_COUNT; i++) {
			const degree = order[i % k];
			const octave = Math.floor((i * 3) / RES_COUNT) - 1;
			this.freqs[i] = base * indexValue(palette, degree + octave * n);
		}
		const tilt = lerp(1.6, 0.4, p.color);
		for (let i = 0; i < RES_COUNT; i++) {
			const f0 = this.freqs[i];
			let energy = 0;
			for (let m = 0; m < RES_MODES; m++) {
				const idx = i * RES_MODES + m;
				const f = f0 * (m + 1);
				if (f > sr * 0.45) {
					this.g[idx] = 0;
					this.a1[idx] = 0;
					this.a2[idx] = 0;
					continue;
				}
				const t60 = Math.max(0.05, p.decay * (1 / (m + 1)) ** (0.8 - p.color * 0.5));
				const r = Math.exp(-6.907755 / (t60 * sr));
				const w = (2 * Math.PI * f) / sr;
				const amp = (m + 1) ** -tilt;
				this.a1[idx] = 2 * r * Math.cos(w);
				this.a2[idx] = r * r;
				// Between impulse normalization (rings loudly on transients) and
				// resonance normalization (never builds up on sustained tones).
				this.g[idx] = amp * (1 - r) ** 0.62 * Math.sin(w);
				energy += amp * amp;
			}
			const norm = 2.2 / Math.sqrt(Math.max(energy, 1e-6));
			for (let m = 0; m < RES_MODES; m++) this.g[i * RES_MODES + m] *= norm;
			// Karplus-Strong loop for the strings body.
			const loop = this.loops[i];
			const period = clamp(sr / f0, 4, LOOP_SIZE - 8);
			loop.m = Math.floor(period - 1.5);
			const d = period - 1 - loop.m;
			loop.eta = (1 - d) / (1 + d);
			loop.damp = lerp(0.55, 0.05, p.color);
			loop.gain = Math.min(0.9995, 10 ** (-3 / (Math.max(p.decay, 0.05) * f0)));
		}
		this.inFilter.set(lerp(1500, 9000, p.color), 0.5, sr);
		this.inHp.setFreq(60, sr);
	}

	process(inL, inR, outL, outR, n) {
		const p = this.params;
		this.retune();
		let inPeak = 0;
		const mono = this.mono;
		for (let i = 0; i < n; i++) {
			const x = (inL[i] + inR[i]) * 0.5;
			mono[i] = this.inHp.hp(this.inFilter.lp(x));
			const a = x < 0 ? -x : x;
			if (a > inPeak) inPeak = a;
		}
		const wetL = this.wetL;
		const wetR = this.wetR;
		wetL.fill(0, 0, n);
		wetR.fill(0, 0, n);
		if (inPeak > 1e-7 || this.energy > 1e-7) {
			let energy = 0;
			if (p.mode === 'strings') energy = this.processStrings(n);
			else energy = this.processModal(n);
			this.energy = energy;
		}
		// Level the wet signal: sustained tones on a resonator's own pitch would
		// otherwise build up far louder than the input.
		const target = p.mix;
		const attack = this.levelAttack;
		const release = this.levelRelease;
		let level = this.level;
		for (let i = 0; i < n; i++) {
			const a = Math.max(Math.abs(wetL[i]), Math.abs(wetR[i]));
			level += (a - level) * (a > level ? attack : release);
			const gain = level > 0.35 ? 0.35 / level : 1;
			this.mix += (target - this.mix) * 0.002;
			const dry = 1 - this.mix;
			const wet = this.mix * gain;
			outL[i] = inL[i] * dry + softClip(wetL[i] * wet * 1.2) * 0.85;
			outR[i] = inR[i] * dry + softClip(wetR[i] * wet * 1.2) * 0.85;
		}
		this.level = level;
	}

	processModal(n) {
		const mono = this.mono;
		let energy = 0;
		for (let r = 0; r < RES_COUNT; r++) {
			const [gl, gr] = this.pans[r];
			for (let m = 0; m < RES_MODES; m++) {
				const idx = r * RES_MODES + m;
				const g = this.g[idx];
				if (!g) continue;
				const a1 = this.a1[idx];
				const a2 = this.a2[idx];
				let y1 = this.y1[idx];
				let y2 = this.y2[idx];
				for (let i = 0; i < n; i++) {
					const y = a1 * y1 - a2 * y2 + g * mono[i];
					y2 = y1;
					y1 = y;
					this.wetL[i] += y * gl;
					this.wetR[i] += y * gr;
				}
				if (Math.abs(y1) < 1e-12) y1 = 0;
				if (Math.abs(y2) < 1e-12) y2 = 0;
				this.y1[idx] = y1;
				this.y2[idx] = y2;
				energy += Math.abs(y1) + Math.abs(y2);
			}
		}
		return energy;
	}

	processStrings(n) {
		const mono = this.mono;
		let energy = 0;
		for (let r = 0; r < RES_COUNT; r++) {
			const loop = this.loops[r];
			const [gl, gr] = this.pans[r];
			const buf = loop.buf;
			const { m, eta, gain, damp } = loop;
			let { w, apx, apy, lp } = loop;
			for (let i = 0; i < n; i++) {
				const rd = buf[(w - m) & LOOP_MASK];
				const ap = eta * rd + apx - eta * apy;
				apx = rd;
				apy = ap;
				lp += (ap - lp) * (1 - damp);
				buf[w] = lp * gain + mono[i] * 0.08;
				w = (w + 1) & LOOP_MASK;
				this.wetL[i] += ap * gl;
				this.wetR[i] += ap * gr;
				energy += ap < 0 ? -ap : ap;
			}
			loop.w = w;
			loop.apx = apx;
			loop.apy = apy;
			loop.lp = Math.abs(lp) < 1e-12 ? 0 : lp;
		}
		return energy / n;
	}
}

// --- Shifter -----------------------------------------------------------------

const LENGTH_BEATS = { '1/16': 0.25, '1/8': 0.5, '1/8t': 1 / 3, '1/4': 1, '1/2': 2 };

// Records one slice of the beat while replaying the previous slice at a
// palette ratio. Slices swap exactly on the beat grid.
export class ShifterFx {
	constructor(sr, ctx) {
		this.sr = sr;
		this.ctx = ctx;
		this.params = effectDefaults('shifter');
		const max = Math.ceil(sr * 2.4);
		this.max = max;
		this.bufs = [
			[new Float32Array(max), new Float32Array(max)],
			[new Float32Array(max), new Float32Array(max)],
		];
		this.rec = 0;
		this.recPos = 0;
		this.playLen = 0;
		this.playPos = 0;
		this.dir = 1;
		this.playing = false;
		this.slice = -1;
		this.flip = 1;
		this.freeBeat = 0;
		this.fbL = 0;
		this.fbR = 0;
		this.fbFilterL = new OnePole();
		this.fbFilterR = new OnePole();
		this.fbFilterL.setFreq(5000, sr);
		this.fbFilterR.setFreq(5000, sr);
		this.mix = this.params.mix;
		this.pan = [0.7071, 0.7071];
	}

	setParams(params) {
		Object.assign(this.params, params);
	}

	swap() {
		const played = this.rec;
		this.rec = 1 - this.rec;
		this.playBuf = this.bufs[played];
		this.playLen = this.recPos;
		this.recPos = 0;
		this.playPos = 0;
		this.dir = 1;
		this.playing = this.playLen > 64;
		this.flip = -this.flip;
		this.pan = panGains(this.flip * this.params.spread);
	}

	process(inL, inR, outL, outR, n) {
		const p = this.params;
		const ctx = this.ctx;
		const sr = this.sr;
		const lengthBeats = LENGTH_BEATS[p.length] || 0.5;
		const samplesPerBeat = (60 / ctx.bpm) * sr;
		const ratio = indexValue(ctx.palette, Math.round(p.shift));
		const startBeat = ctx.playing ? blockStart(ctx) : this.freeBeat;
		this.freeBeat = startBeat + n / samplesPerBeat;
		const feedback = p.feedback;
		const recL = this.bufs[this.rec][0];
		const recR = this.bufs[this.rec][1];
		let rl = recL;
		let rr = recR;
		for (let i = 0; i < n; i++) {
			const beat = startBeat + i / samplesPerBeat;
			const slice = Math.floor(beat / lengthBeats);
			if (slice !== this.slice) {
				this.slice = slice;
				this.swap();
				rl = this.bufs[this.rec][0];
				rr = this.bufs[this.rec][1];
			}
			let wl = 0;
			let wr = 0;
			if (this.playing) {
				const len = this.playLen;
				const pos = this.playPos;
				const idx = pos | 0;
				const frac = pos - idx;
				const next = Math.min(idx + 1, len - 1);
				const bl = this.playBuf[0];
				const br = this.playBuf[1];
				const fade = Math.max(48, len * 0.03);
				const env = Math.min(1, pos / fade, (len - pos) / fade);
				wl = (bl[idx] + (bl[next] - bl[idx]) * frac) * env;
				wr = (br[idx] + (br[next] - br[idx]) * frac) * env;
				this.playPos += ratio * this.dir;
				if (this.playPos >= len - 1 || this.playPos < 0) {
					if (p.mode === 'once') {
						this.playing = false;
					} else if (p.mode === 'bounce') {
						this.dir = -this.dir;
						this.playPos = clamp(this.playPos, 0, len - 1.001);
						this.flip = -this.flip;
						this.pan = panGains(this.flip * p.spread);
					} else {
						this.playPos -= (len - 1) * Math.sign(this.dir);
						this.flip = -this.flip;
						this.pan = panGains(this.flip * p.spread);
					}
				}
			}
			this.fbL = this.fbFilterL.lp(wl);
			this.fbR = this.fbFilterR.lp(wr);
			if (this.recPos < this.max) {
				rl[this.recPos] = inL[i] + this.fbL * feedback;
				rr[this.recPos] = inR[i] + this.fbR * feedback;
				this.recPos++;
			}
			this.mix += (p.mix - this.mix) * 0.002;
			const [gl, gr] = this.pan;
			const mono = (wl + wr) * 0.5;
			const wetL = lerp(wl, mono * gl * 1.4142, p.spread);
			const wetR = lerp(wr, mono * gr * 1.4142, p.spread);
			outL[i] = inL[i] * (1 - this.mix) + wetL * this.mix;
			outR[i] = inR[i] * (1 - this.mix) + wetR * this.mix;
		}
	}
}

// --- Lo-fi -------------------------------------------------------------------

export class LofiFx {
	constructor(sr, ctx) {
		this.sr = sr;
		this.ctx = ctx;
		this.params = effectDefaults('lofi');
		this.dl = new DelayLine(Math.ceil(sr * 0.03));
		this.dr = new DelayLine(Math.ceil(sr * 0.03));
		this.noise = new Noise(0x10f1);
		this.lpL = new SVF();
		this.lpR = new SVF();
		this.hpL = new OnePole();
		this.hpR = new OnePole();
		this.crackle = new OnePole();
		this.wow = 0;
		this.flutter = 0;
		this.holdL = 0;
		this.holdR = 0;
		this.holdCount = 0;
		this.tone = -1;
	}

	setParams(params) {
		Object.assign(this.params, params);
	}

	process(inL, inR, outL, outR, n) {
		const p = this.params;
		const sr = this.sr;
		if (p.tone !== this.tone) {
			this.tone = p.tone;
			const cutoff = lerp(2200, 14000, p.tone);
			this.lpL.set(cutoff, 0.6, sr);
			this.lpR.set(cutoff, 0.6, sr);
			this.hpL.setFreq(70, sr);
			this.hpR.setFreq(70, sr);
			this.crackle.setFreq(3000, sr);
		}
		const bits = lerp(15, 5, p.crush);
		const steps = 2 ** bits;
		const hold = p.crush > 0.66 ? 4 : p.crush > 0.33 ? 2 : 1;
		const depth = p.wobble * 0.0022 * sr;
		const rest = 0.004 * sr + depth;
		const base = this.ctx.base || 48;
		const wowInc = (base * 3) / 256 / sr;
		const flutterInc = (base * 9) / 64 / sr;
		const crackleChance = p.dust * p.dust * 0.0009;
		const hiss = p.dust * 0.006;
		const mix = p.mix;
		for (let i = 0; i < n; i++) {
			this.dl.write(inL[i]);
			this.dr.write(inR[i]);
			this.wow += wowInc;
			if (this.wow >= 1) this.wow -= 1;
			this.flutter += flutterInc;
			if (this.flutter >= 1) this.flutter -= 1;
			const mod = sin1(this.wow) * 0.85 + sin1(this.flutter) * 0.15;
			const delay = rest + depth * mod;
			let l = this.dl.read(delay);
			let r = this.dr.read(delay);
			if (++this.holdCount >= hold) {
				this.holdCount = 0;
				this.holdL = Math.round(l * steps) / steps;
				this.holdR = Math.round(r * steps) / steps;
			}
			l = this.holdL;
			r = this.holdR;
			let dust = this.noise.next() * hiss;
			if (this.noise.unit() < crackleChance) dust += this.noise.next() * p.dust * 0.5;
			dust = this.crackle.hp(dust);
			l = this.hpL.hp(this.lpL.lp(l)) + dust;
			r = this.hpR.hp(this.lpR.lp(r)) + dust;
			l = softClip(l * 1.1);
			r = softClip(r * 1.1);
			outL[i] = inL[i] * (1 - mix) + l * mix;
			outR[i] = inR[i] * (1 - mix) + r * mix;
		}
	}
}

// --- Pump ------------------------------------------------------------------------

const PUMP_BEATS = { '1/2': 2, '1/4': 1, '1/8': 0.5 };

// Sidechain-style ducking locked to the song's beat: the level drops at each
// beat (or half or double beat) and recovers exponentially. With the transport
// stopped the signal passes untouched.
export class PumpFx {
	constructor(sr, ctx) {
		this.sr = sr;
		this.ctx = ctx;
		this.params = effectDefaults('pump');
		this.gain = 1;
		this.smooth = 1 - Math.exp(-1 / (0.0015 * sr));
	}

	setParams(params) {
		Object.assign(this.params, params);
	}

	process(inL, inR, outL, outR, n) {
		const p = this.params;
		const ctx = this.ctx;
		const samplesPerBeat = (60 / ctx.bpm) * this.sr;
		const period = PUMP_BEATS[p.rate] || 1;
		const depth = p.depth;
		// Recovery time constant as a fraction of the period.
		const tau = lerp(0.06, 0.32, p.release);
		const start = blockStart(ctx);
		let gain = this.gain;
		for (let i = 0; i < n; i++) {
			let target = 1;
			if (ctx.playing) {
				let phase = (start + i / samplesPerBeat) / period;
				phase -= Math.floor(phase);
				target = 1 - depth * Math.exp(-phase / tau);
			}
			// A short slew keeps the drop at each beat from clicking.
			gain += (target - gain) * this.smooth;
			outL[i] = inL[i] * gain;
			outR[i] = inR[i] * gain;
		}
		this.gain = gain;
	}
}

// --- Squash --------------------------------------------------------------------
//
// Three-band upward and downward compression, the multiband trick of neuro and
// dubstep production: each band is pulled toward its own level, so quiet grit
// and fizz come up while peaks come down. The bands split at 120 Hz and 2.5 kHz
// with complementary filters, so untouched they add back to the input exactly.

const SQUASH_SPLITS = [120, 2500];
const SQUASH_TARGET = [0.15, 0.1, 0.06];
// Below this fraction of its target a band is left alone, so silence stays silent.
const SQUASH_FLOOR = 0.004;
const SQUASH_DOWN = 0.6;
const SQUASH_TRIM = 0.7;

export class SquashFx {
	constructor(sr) {
		this.sr = sr;
		this.params = effectDefaults('squash');
		this.split = [0, 1].map(() => SQUASH_SPLITS.map((f) => {
			const lp = new OnePole();
			lp.setFreq(f, sr);
			return lp;
		}));
		this.env = new Float32Array(3);
		this.gain = new Float32Array(3).fill(1);
		this.bandL = new Float32Array(3);
		this.bandR = new Float32Array(3);
		this.time = -1;
		this.count = 0;
	}

	setParams(params) {
		Object.assign(this.params, params);
	}

	// Splits one channel into low, mid, and high bands.
	bands(x, [lo, mid], out) {
		const low = lo.lp(x);
		const rest = x - low;
		const m = mid.lp(rest);
		out[0] = low;
		out[1] = m;
		out[2] = rest - m;
	}

	process(inL, inR, outL, outR, n) {
		const p = this.params;
		const sr = this.sr;
		if (p.time !== this.time) {
			this.time = p.time;
			this.attack = 1 - Math.exp(-1 / (lerp(0.0005, 0.01, p.time) * sr));
			this.release = 1 - Math.exp(-1 / (lerp(0.004, 0.12, p.time) * sr));
		}
		const up = p.upward * 0.8;
		const maxUp = 1 + p.upward * 15;
		const depth = p.depth;
		const { env, gain, bandL, bandR } = this;
		for (let i = 0; i < n; i++) {
			const xl = inL[i];
			const xr = inR[i];
			this.bands(xl, this.split[0], bandL);
			this.bands(xr, this.split[1], bandR);
			// Gains follow the envelopes every few samples, which is plenty at these
			// speeds, except that a sample louder than its envelope (a hit after
			// quiet) takes effect at once, so upward gain never spikes a transient.
			const update = ++this.count >= 4;
			if (update) this.count = 0;
			let yl = 0;
			let yr = 0;
			for (let b = 0; b < 3; b++) {
				const l = bandL[b];
				const r = bandR[b];
				const a = Math.max(l < 0 ? -l : l, r < 0 ? -r : r);
				const rising = a > env[b];
				env[b] += (a - env[b]) * (rising ? this.attack : this.release);
				if (update || rising) {
					const target = SQUASH_TARGET[b];
					const e = rising ? a : env[b];
					if (e > target) gain[b] = (target / e) ** SQUASH_DOWN;
					else if (e > target * SQUASH_FLOOR) gain[b] = Math.min(maxUp, (target / e) ** up);
					else gain[b] = 1;
				}
				yl += l * gain[b];
				yr += r * gain[b];
			}
			outL[i] = xl + (yl * SQUASH_TRIM - xl) * depth;
			outR[i] = xr + (yr * SQUASH_TRIM - xr) * depth;
		}
	}
}


// --- Filter --------------------------------------------------------------------

// One knob, as on a DJ mixer: a low-pass to the left, a high-pass to the right,
// nothing in the middle. The sweep is a slow wave over two bars.
export class FilterFx {
	constructor(sr, ctx) {
		this.sr = sr;
		this.ctx = ctx;
		this.params = effectDefaults('filter');
		this.f = [new SVF(), new SVF(), new SVF(), new SVF()];
		this.count = 0;
		this.free = 0;
		this.pos = this.params.position;
		this.fresh = true;
	}

	setParams(params) {
		Object.assign(this.params, params);
	}

	process(inL, inR, outL, outR, n) {
		const p = this.params;
		const ctx = this.ctx;
		const sr = this.sr;
		const [ll, lr, hl, hr] = this.f;
		const samplesPerBeat = (60 / ctx.bpm) * sr;
		const q = 0.6 + p.resonance * 5;
		if (this.fresh) {
			this.fresh = false;
			this.pos = p.position;
		}
		for (let i = 0; i < n; i++) {
			if (this.count-- <= 0) {
				this.count = CONTROL;
				this.pos += (p.position - this.pos) * 0.02;
				const pos = this.pos;
				if (ctx.playing) this.free = (ctx.beat + i / samplesPerBeat) / 8;
				else this.free += CONTROL / samplesPerBeat / 8;
				const sweep = 2 ** (p.sweep * 2 * sin1(this.free - Math.floor(this.free)));
				this.low = pos < -0.04;
				this.high = pos > 0.04;
				if (this.low || p.sweep > 0.02) {
					const fc = clamp(18000 * (110 / 18000) ** (Math.max(0, -pos - 0.04) / 0.96) * (this.low ? sweep : Math.min(1, sweep)), 40, sr * 0.44);
					ll.set(fc, q, sr);
					lr.set(fc, q, sr);
					this.low = true;
				}
				if (this.high) {
					const fc = clamp(20 * (7000 / 20) ** ((pos - 0.04) / 0.96) * sweep, 15, sr * 0.44);
					hl.set(fc, q, sr);
					hr.set(fc, q, sr);
				}
			}
			let l = inL[i];
			let r = inR[i];
			if (this.low) {
				l = ll.lp(l);
				r = lr.lp(r);
			}
			if (this.high) {
				l = hl.hp(l);
				r = hr.hp(r);
			}
			outL[i] = l;
			outR[i] = r;
		}
	}
}

// --- Drive ---------------------------------------------------------------------

export class DriveFx {
	constructor(sr) {
		this.sr = sr;
		this.params = effectDefaults('drive');
		this.sat = [new Saturator(), new Saturator()];
		this.tone = [new OnePole(), new OnePole()];
		this.dc = [new OnePole(), new OnePole()];
		for (const d of this.dc) d.setFreq(18, sr);
		this.setParams({});
	}

	setParams(params) {
		Object.assign(this.params, params);
		for (const t of this.tone) t.setFreq(1800 * 2 ** (this.params.tone * 3.4), this.sr);
	}

	process(inL, inR, outL, outR, n) {
		const { amount, mix } = this.params;
		const k = 1 + amount * 11;
		const makeup = 1.5 / (1 + amount * 3.6);
		const bias = 0.09 * amount;
		const [sl, sr] = this.sat;
		const [tl, tr] = this.tone;
		const [dl, dr] = this.dc;
		const dry = 1 - mix;
		for (let i = 0; i < n; i++) {
			const l = inL[i];
			const r = inR[i];
			// A little asymmetry adds even harmonics, as tape does.
			outL[i] = l * dry + tl.lp(dl.hp(sl.process(l * k + bias))) * makeup * mix;
			outR[i] = r * dry + tr.lp(dr.hp(sr.process(r * k + bias))) * makeup * mix;
		}
	}
}

// --- Chorus --------------------------------------------------------------------

const CHORUS_RATES = [1 / 256, 3 / 512, 1 / 128, 3 / 256, 9 / 512, 3 / 128];

export class ChorusFx {
	constructor(sr, ctx) {
		this.sr = sr;
		this.ctx = ctx;
		this.params = effectDefaults('chorus');
		this.dl = new DelayLine(Math.ceil(sr * 0.04));
		this.dr = new DelayLine(Math.ceil(sr * 0.04));
		this.hp = [new OnePole(), new OnePole()];
		for (const h of this.hp) h.setFreq(160, sr);
		this.phase = 0;
	}

	setParams(params) {
		Object.assign(this.params, params);
	}

	process(inL, inR, outL, outR, n) {
		const p = this.params;
		const sr = this.sr;
		const rate = CHORUS_RATES[Math.min(5, Math.round(p.rate * 5))] * (this.ctx.base || 48);
		const depth = (0.0005 + p.depth * 0.0034) * sr;
		const wet = p.mix * 0.8;
		const dry = 1 - p.mix * 0.35;
		const inc = rate / sr;
		const [hl, hr] = this.hp;
		for (let i = 0; i < n; i++) {
			const l = inL[i];
			const r = inR[i];
			// Lows stay out of the chorus, so it never blurs the bottom.
			this.dl.write(hl.hp(l));
			this.dr.write(hr.hp(r));
			this.phase += inc;
			if (this.phase >= 1) this.phase -= 1;
			let q = this.phase + 0.25;
			if (q >= 1) q -= 1;
			const a = sin1(this.phase) * depth;
			const b = sin1(q) * depth;
			outL[i] = l * dry + (this.dl.readCubic(0.011 * sr + a) - this.dr.readCubic(0.017 * sr + b) * 0.4) * wet;
			outR[i] = r * dry + (this.dr.readCubic(0.013 * sr - a) - this.dl.readCubic(0.019 * sr - b) * 0.4) * wet;
		}
	}
}

// --- Tremolo -------------------------------------------------------------------

export class TremoloFx {
	constructor(sr, ctx) {
		this.sr = sr;
		this.ctx = ctx;
		this.params = effectDefaults('tremolo');
		this.free = 0;
	}

	setParams(params) {
		Object.assign(this.params, params);
	}

	process(inL, inR, outL, outR, n) {
		const p = this.params;
		const ctx = this.ctx;
		const beats = RATE_BEATS[p.rate] ?? 0.5;
		const inc = ctx.bpm / 60 / beats / this.sr;
		let ph = ctx.playing ? ctx.beat / beats : this.free;
		ph -= Math.floor(ph);
		const volume = p.mode === 'volume';
		const d = p.depth;
		for (let i = 0; i < n; i++) {
			const s = sin1(ph);
			ph += inc;
			if (ph >= 1) ph -= 1;
			if (volume) {
				const g = 1 - d * (0.5 - 0.5 * s);
				outL[i] = inL[i] * g;
				outR[i] = inR[i] * g;
			} else {
				outL[i] = inL[i] * (1 - d * 0.8 * (s > 0 ? s : 0));
				outR[i] = inR[i] * (1 + d * 0.8 * (s < 0 ? s : 0));
			}
		}
		this.free = ph;
	}
}

// --- Phaser --------------------------------------------------------------------

// Six all-pass stages per side sweep notches through the sound, a quarter turn
// apart, so the movement also crosses the stereo field.
export class PhaserFx {
	constructor(sr, ctx) {
		this.sr = sr;
		this.ctx = ctx;
		this.params = effectDefaults('phaser');
		this.z = new Float32Array(12);
		this.fb = [0, 0];
		this.a = [0, 0];
		this.count = 0;
		this.free = 0;
	}

	setParams(params) {
		Object.assign(this.params, params);
	}

	process(inL, inR, outL, outR, n) {
		const p = this.params;
		const { ctx, sr, z, fb, a } = this;
		const beats = [32, 16, 8, 4, 2][Math.min(4, Math.round(p.rate * 4))];
		const samplesPerBeat = (60 / ctx.bpm) * sr;
		const feedback = p.feedback * 0.82;
		const wet = p.mix * 0.5;
		const dry = 1 - wet;
		const mid = 220 * 2 ** (p.center * 4.2);
		for (let i = 0; i < n; i++) {
			if (this.count-- <= 0) {
				this.count = CONTROL;
				if (ctx.playing) this.free = (ctx.beat + i / samplesPerBeat) / beats;
				else this.free += CONTROL / samplesPerBeat / beats;
				const ph = this.free - Math.floor(this.free);
				for (let c = 0; c < 2; c++) {
					const f = clamp(mid * 2 ** (p.depth * 1.8 * sin1((ph + c * 0.25) % 1)), 60, sr * 0.4);
					const t = Math.tan((Math.PI * f) / sr);
					a[c] = (t - 1) / (t + 1);
				}
			}
			for (let c = 0; c < 2; c++) {
				const input = c ? inR[i] : inL[i];
				let x = input + fb[c] * feedback;
				const g = a[c];
				for (let k = c * 6; k < c * 6 + 6; k++) {
					const y = g * x + z[k];
					z[k] = x - g * y;
					x = y;
				}
				fb[c] = softClip(x);
				(c ? outR : outL)[i] = input * dry + x * wet;
			}
		}
		for (let k = 0; k < 12; k++) if (Math.abs(z[k]) < 1e-15) z[k] = 0;
	}
}

// --- Gate ----------------------------------------------------------------------

// Chops a sound into a rhythm: `hits` spread as evenly as they go over `steps`. A step count other than 16 makes the rhythm turn against the bar.
export class GateFx {
	constructor(sr, ctx) {
		this.sr = sr;
		this.ctx = ctx;
		this.params = effectDefaults('gate');
		this.env = 1;
		this.free = 0;
	}

	setParams(params) {
		Object.assign(this.params, params);
	}

	process(inL, inR, outL, outR, n) {
		const p = this.params;
		const ctx = this.ctx;
		const rate = 1 / (RATE_BEATS[p.rate] || 0.25);
		const samplesPerStep = ((60 / ctx.bpm) * this.sr) / rate;
		const steps = Math.round(p.steps);
		const hits = Math.min(steps, Math.round(p.hits));
		const open = lerp(0.18, 0.95, p.length);
		const floor = 1 - p.depth;
		const up = 1 - Math.exp(-1 / (0.0018 * this.sr));
		const down = 1 - Math.exp(-1 / (lerp(0.004, 0.07, p.soft) * this.sr));
		const start = ctx.playing ? ctx.beat * rate : this.free;
		let env = this.env;
		for (let i = 0; i < n; i++) {
			const at = start + i / samplesPerStep;
			const whole = Math.floor(at);
			const step = whole % steps;
			// Bresenham's line: the same spread as a Euclidean rhythm.
			const on = (step * hits) % steps < hits && at - whole < open;
			const target = on ? 1 : floor;
			env += (target - env) * (target > env ? up : down);
			outL[i] = inL[i] * env;
			outR[i] = inR[i] * env;
		}
		this.env = env;
		this.free = start + n / samplesPerStep;
	}
}

// --- Ring ----------------------------------------------------------------------

// Multiplies the sound by a wave from the same harmonic series. Set to "sub" it
// is the bass's own sine, cycle for cycle, so everything purrs with the low end.
const RING_RATIOS = { sub: 0, '1/2': 0.5, 1: 1, 3: 3, 5: 5, 7: 7, 9: 9 };

export class RingFx {
	constructor(sr, ctx) {
		this.sr = sr;
		this.ctx = ctx;
		this.params = effectDefaults('ring');
		this.phase = 0;
	}

	setParams(params) {
		Object.assign(this.params, params);
	}

	process(inL, inR, outL, outR, n) {
		const p = this.params;
		const ctx = this.ctx;
		const ratio = RING_RATIOS[p.harmonic] ?? 1;
		const cycles = ctx.low?.cycles;
		const mix = p.mix;
		const sub = !ratio && !!cycles;
		const inc = ((ctx.base || 48) * (ratio || 1) * 2 ** Math.round(p.octave)) / this.sr;
		const spread = p.spread * 0.25;
		for (let i = 0; i < n; i++) {
			let ph;
			if (sub) ph = cycles[i] - Math.floor(cycles[i]);
			else {
				ph = this.phase;
				this.phase += inc;
				if (this.phase >= 1) this.phase -= 1;
			}
			let q = ph + spread;
			if (q >= 1) q -= 1;
			const a = sub ? Math.abs(sin1(ph)) : sin1(ph);
			const b = sub ? Math.abs(sin1(q)) : sin1(q);
			outL[i] = inL[i] * (1 - mix + mix * a * 1.3);
			outR[i] = inR[i] * (1 - mix + mix * b * 1.3);
		}
	}
}

// --- Smear ---------------------------------------------------------------------

// A cascade of long all-passes with feedback: attacks dissolve into a cloud while
// the pitch and colour stay.
const SMEAR_MS = [13.7, 23.9, 37.3, 53.1, 71.9];

export class SmearFx {
	constructor(sr) {
		this.sr = sr;
		this.params = effectDefaults('smear');
		this.bufs = [0, 1].map((c) => SMEAR_MS.map((ms) => new DelayLine(Math.ceil((ms * 2.3 * (c ? 1.07 : 1) * sr) / 1000))));
		this.fb = [0, 0];
		this.lp = [new OnePole(), new OnePole()];
		this.hp = [new OnePole(), new OnePole()];
		for (const h of this.hp) h.setFreq(140, sr);
	}

	setParams(params) {
		Object.assign(this.params, params);
	}

	process(inL, inR, outL, outR, n) {
		const p = this.params;
		const scale = lerp(0.35, 2.2, p.size);
		const fb = p.feedback * 0.78;
		const g = 0.62;
		for (let c = 0; c < 2; c++) {
			const input = c ? inR : inL;
			const out = c ? outR : outL;
			const lp = this.lp[c];
			const hp = this.hp[c];
			lp.setFreq(lerp(1800, 12000, p.tone), this.sr);
			let last = this.fb[c];
			const lines = this.bufs[c];
			const lens = SMEAR_MS.map((ms) => Math.round((ms * scale * (c ? 1.07 : 1) * this.sr) / 1000));
			for (let i = 0; i < n; i++) {
				const dry = input[i];
				let x = hp.hp(dry) + softClip(last) * fb;
				for (let k = 0; k < lines.length; k++) {
					const line = lines[k];
					const d = line.buf[(line.w - lens[k]) & line.mask];
					const v = x + d * g;
					line.buf[line.w] = v;
					line.w = (line.w + 1) & line.mask;
					x = d - v * g;
				}
				last = lp.lp(x);
				out[i] = dry * (1 - p.mix) + last * p.mix * 1.15;
			}
			this.fb[c] = last;
		}
	}
}

// --- Scatter -------------------------------------------------------------------

// Keeps the last seconds of the sound and throws small grains of it back, some
// an octave or a fifth away, some backwards, spread across the stereo field.
const SCATTER_GRAINS = 14;
const HANN = new Float32Array(1025);
for (let i = 0; i <= 1024; i++) HANN[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / 1024);

export class ScatterFx {
	constructor(sr, ctx) {
		this.sr = sr;
		this.ctx = ctx;
		this.params = effectDefaults('scatter');
		this.size = 131072;
		this.buf = new Float32Array(this.size);
		this.w = 0;
		this.noise = new Noise(0x5ca7);
		this.grains = Array.from({ length: SCATTER_GRAINS }, () => ({ on: false, pos: 0, inc: 1, age: 0, len: 1, gl: 0, gr: 0 }));
		this.wait = 0;
		this.level = 0;
		this.wetL = new Float32Array(128);
		this.wetR = new Float32Array(128);
	}

	setParams(params) {
		Object.assign(this.params, params);
	}

	process(inL, inR, outL, outR, n) {
		const p = this.params;
		const { buf, size, noise, sr, wetL, wetR } = this;
		const mask = size - 1;
		let peak = 0;
		for (let i = 0; i < n; i++) {
			const x = (inL[i] + inR[i]) * 0.5;
			buf[(this.w + i) & mask] = x;
			if (Math.abs(x) > peak) peak = Math.abs(x);
		}
		this.level = Math.max(peak, this.level * 0.9995);
		wetL.fill(0, 0, n);
		wetR.fill(0, 0, n);
		if (this.level > 1e-5) {
			const len = Math.round(lerp(0.03, 0.42, p.size * p.size) * sr);
			this.wait -= n;
			while (this.wait <= 0) {
				this.wait += (len / lerp(1.2, 6, p.density)) * (0.7 + 0.6 * noise.unit());
				const g = this.grains.find((x) => !x.on);
				if (!g) break;
				const roll = noise.unit();
				const pitch = roll < p.pitch * 0.45 ? 2 : roll < p.pitch * 0.7 ? 1.5 : roll < p.pitch * 0.85 ? 0.5 : 1;
				const back = noise.unit() < p.reverse;
				const reach = len * Math.abs(pitch) + 256;
				const behind = reach + noise.unit() * lerp(0.02, 1.4, p.spray) * sr;
				g.on = true;
				g.len = len;
				g.age = 0;
				g.inc = back ? -pitch : pitch;
				g.pos = this.w - Math.min(behind, size - reach - 512) + (back ? len * pitch : 0);
				const pan = noise.next() * p.width;
				const [gl, gr] = panGains(pan);
				g.gl = gl;
				g.gr = gr;
			}
			const amp = 1.15 / Math.sqrt(lerp(1.2, 6, p.density));
			for (const g of this.grains) {
				if (!g.on) continue;
				const scale = 1024 / g.len;
				const end = Math.min(n, g.len - g.age);
				let pos = g.pos;
				for (let i = 0; i < end; i++) {
					const k = Math.floor(pos);
					const f = pos - k;
					const a = buf[k & mask];
					const y = (a + (buf[(k + 1) & mask] - a) * f) * HANN[((g.age + i) * scale) | 0] * amp;
					wetL[i] += y * g.gl;
					wetR[i] += y * g.gr;
					pos += g.inc;
				}
				g.pos = pos;
				g.age += n;
				if (g.age >= g.len) g.on = false;
			}
		}
		this.w = (this.w + n) & 0x3fffffff;
		const dry = 1 - p.mix * 0.75;
		for (let i = 0; i < n; i++) {
			outL[i] = inL[i] * dry + wetL[i] * p.mix;
			outR[i] = inR[i] * dry + wetR[i] * p.mix;
		}
	}
}

// --- Tape ----------------------------------------------------------------------

// An old machine: its speed leans slowly and shivers a little, loud moments are
// rounded, the highs are soft, and here and there the tape has worn thin.
export class TapeFx {
	constructor(sr, ctx) {
		this.sr = sr;
		this.ctx = ctx;
		this.params = effectDefaults('tape');
		this.dl = new DelayLine(Math.ceil(sr * 0.05));
		this.dr = new DelayLine(Math.ceil(sr * 0.05));
		this.lean = new Flutter(sr, 0x7a9e, 0.7);
		this.shiver = new Flutter(sr, 0x19d3, 7);
		this.worn = new Flutter(sr, 0x5b21, 2.2);
		this.sat = [new Saturator(), new Saturator()];
		this.lp = [new SVF(), new SVF()];
		this.lp1 = [new OnePole(), new OnePole()];
		this.count = 0;
		this.delay = 0.016 * sr;
		this.to = this.delay;
		this.gain = this.gainTo = 1;
		this.cut = -1;
	}

	setParams(params) {
		Object.assign(this.params, params);
	}

	process(inL, inR, outL, outR, n) {
		const p = this.params;
		const { sr, dl, dr } = this;
		const [sa, sb] = this.sat;
		const [fa, fb] = this.lp;
		const [ga, gb] = this.lp1;
		const drive = 0.6 + p.warmth * 2.2;
		const norm = (1 + p.warmth * 0.35) / drive;
		const { mix } = p;
		let { delay, gain } = this;
		for (let i = 0; i < n; i++) {
			if (this.count-- <= 0) {
				this.count = 31;
				const lean = this.lean.step();
				const shiver = this.shiver.step();
				const worn = this.worn.step();
				this.to = (0.016 + p.age * (0.0042 * lean + 0.00022 * shiver)) * sr;
				// Where it is worn, level and highs go together, and come back.
				const loss = p.losses * Math.max(0, worn - 0.35) * 1.3;
				this.gainTo = 1 - Math.min(0.8, loss);
				const cut = lerp(2400, 13000, p.tone) * (1 - Math.min(0.75, loss * 1.1));
				fa.set(cut, 0.58, sr);
				fb.set(cut, 0.58, sr);
				ga.setFreq(cut * 1.6, sr);
				gb.setFreq(cut * 1.6, sr);
			}
			delay += (this.to - delay) * 0.0016;
			gain += (this.gainTo - gain) * 0.002;
			dl.write(inL[i]);
			dr.write(inR[i]);
			const l = ga.lp(fa.lp(sa.process(dl.readCubic(delay) * drive))) * norm * gain;
			const r = gb.lp(fb.lp(sb.process(dr.readCubic(delay * 1.004) * drive))) * norm * gain;
			outL[i] = inL[i] * (1 - mix) + l * mix;
			outR[i] = inR[i] * (1 - mix) + r * mix;
		}
		this.delay = delay;
		this.gain = gain;
	}
}

// --- Slip ----------------------------------------------------------------------

// Holds the last seconds, and on some steps lets a moment slip: it repeats and
// fades, turns back on itself, sinks in speed, or answers from an octave or a fifth
// above. The rest of the sound steps aside for it and closes over it again; every
// edge is a crossfade, so it is heard as something the music did, not something
// done to it. Which steps slip depends only on where they are in the song.
const SLIP_KINDS = ['repeat', 'repeat', 'back', 'above', 'sink'];

export class SlipFx {
	constructor(sr, ctx) {
		this.sr = sr;
		this.ctx = ctx;
		this.params = effectDefaults('slip');
		this.size = 262144;
		this.l = new Float32Array(this.size);
		this.r = new Float32Array(this.size);
		this.w = 0;
		this.on = false;
		this.last = -1;
		this.rest = 0;
		this.wet = 0;
		this.lp = [new OnePole(), new OnePole()];
		for (const f of this.lp) f.setFreq(6500, sr);
	}

	setParams(params) {
		Object.assign(this.params, params);
	}

	begin(k, step) {
		const p = this.params;
		const roll = (j) => chanceAt(k, j, 0x51);
		this.kind = p.kind === 'mixed' ? SLIP_KINDS[Math.floor(roll(1) * SLIP_KINDS.length)] : p.kind;
		const long = Math.round(1 + p.length * 5 * roll(2) + p.length);
		this.on = true;
		this.age = 0;
		this.edge = lerp(0.006, 0.045, p.smooth) * this.sr;
		if (this.kind === 'repeat') {
			// A slice, over and over, each time further away.
			this.slice = Math.max(this.edge * 2.2, (step * [1, 0.75, 0.5, 0.5, 1 / 3][Math.floor(roll(3) * 5)]) * (roll(4) < 0.3 ? 2 : 1));
			this.total = Math.max(this.slice * 2, step * (long + 1));
			this.ratio = 1;
		} else {
			this.slice = this.total = step * (long + 1);
			this.ratio = this.kind === 'above' ? (roll(5) < 0.55 ? 2 : 1.5) : this.kind === 'back' ? -1 : 1;
		}
		this.edge = Math.min(this.edge, this.slice * 0.4);
		// Where in the past it begins: enough back that it never runs into the present.
		this.from = this.w - 2 - (this.ratio > 1 ? this.total * (this.ratio - 1) + this.edge * 2 : this.kind === 'back' ? 0 : this.slice);
		this.rest = 2 + Math.floor(roll(6) * 5);
	}

	// The held sound at a moment of the slip.
	hear(buf, at) {
		const k = Math.floor(at);
		const f = at - k;
		const m = this.size - 1;
		const a = buf[k & m];
		return a + (buf[(k + 1) & m] - a) * f;
	}

	process(inL, inR, outL, outR, n) {
		const p = this.params;
		const { l, r, ctx, sr } = this;
		const mask = this.size - 1;
		const step = ((60 / (ctx.bpm || 90)) * sr) / 4;
		const k = Math.ceil(blockStart(ctx) * 4 - 1e-6);
		// The step that starts in this block, if one does.
		const until = (k / 4 - blockStart(ctx)) * step * 4;
		const starts = ctx.playing && k !== this.last && until < n + 0.5 ? Math.min(n - 1, Math.max(0, Math.round(until))) : -1;
		const [fa, fb] = this.lp;
		for (let i = 0; i < n; i++) {
			l[this.w & mask] = inL[i];
			r[this.w & mask] = inR[i];
			this.w++;
			if (i === starts) {
				this.last = k;
				if (this.rest > 0) this.rest--;
				else if (!this.on && k > 7 && chanceAt(k, 0, 0x51) < p.often * 0.3) this.begin(k, step);
			}
			if (!this.on) {
				outL[i] = inL[i];
				outR[i] = inR[i];
				continue;
			}
			const { age, edge, total, slice } = this;
			let x = 0;
			let y = 0;
			if (this.kind === 'repeat') {
				const turn = Math.floor(age / slice);
				const u = age - turn * slice;
				const g = 0.86 ** turn;
				// The end of one time round melts into the start of the next.
				const a = u < edge ? u / edge : 1;
				const at = this.from + u;
				x = this.hear(l, at) * Math.sin(a * Math.PI * 0.5) * g;
				y = this.hear(r, at) * Math.sin(a * Math.PI * 0.5) * g;
				if (a < 1 && turn > 0) {
					const b = Math.cos(a * Math.PI * 0.5) * g * 1.16;
					x += this.hear(l, at + slice) * b;
					y += this.hear(r, at + slice) * b;
				}
			} else {
				// Sinking: the speed falls to half; the others keep theirs.
				const v = age / total;
				const at = this.kind === 'sink' ? this.from + slice * (v - 0.25 * v * v) : this.from + age * this.ratio;
				x = this.hear(l, at);
				y = this.hear(r, at);
			}
			x = fa.lp(x);
			y = fb.lp(y);
			const into = age < edge ? age / edge : total - age < edge ? (total - age) / edge : 1;
			const g = into * into * (3 - 2 * into) * p.mix;
			outL[i] = inL[i] * (1 - g) + x * g;
			outR[i] = inR[i] * (1 - g) + y * g;
			if (++this.age >= total) this.on = false;
		}
	}
}

export const WORKLET_EFFECTS = {
	resonator: ResonatorFx,
	shifter: ShifterFx,
	filter: FilterFx,
	drive: DriveFx,
	chorus: ChorusFx,
	lofi: LofiFx,
	tremolo: TremoloFx,
	pump: PumpFx,
	squash: SquashFx,
	phaser: PhaserFx,
	gate: GateFx,
	ring: RingFx,
	smear: SmearFx,
	scatter: ScatterFx,
	tape: TapeFx,
	slip: SlipFx,
};

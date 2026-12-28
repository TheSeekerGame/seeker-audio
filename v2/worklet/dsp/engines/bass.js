// Bass. The sub belongs to the low end (../lowend.js); this instrument is
// everything above it. Its oscillators have no phase of their own: they are read
// from the low end's count of cycles, so every harmonic is locked to the sub and
// starts from zero on every kick. Notes therefore begin the same way each time
// and nothing between 40 Hz and 10 kHz fights over phase.
//
//   deep     a sine with a few warm harmonics
//   twin     one saw on each side, 127/128 and 129/128 of the note, both starting
//            together on every kick and slowly drifting apart until the next
//   analog   saw to square through a resonant ladder filter
//   acid     a resonant ladder with accents and slides
//   square   a hollow pulse whose width breathes
//   fm       two sines, one bending the other
//   reese    three saws, two drifting apart and back, one to each side
//   liquid   the same in triangles, dark and soft
//   grit     a reese with noise running through its distortion
//   fold     a sine folded over itself, opening with the note
//   pulsar   bursts at vowel frequencies, one per cycle of the note
//   neuro    a reese through folding, moving notches, and a sweeping band
//
// Distortion is anti-aliased, and only what is above about 100 Hz leaves here.

import { PolyEngine, Voice } from '../poly.js';
import { Env, Noise, OnePole, SVF, Saturator, Folder, SINE, SINE_SIZE, clamp, lerp, polyBlep, softClip, decayCoef } from '../core.js';
import { instrumentDefaults } from '../../../js/instruments.js';
import { subFrequency } from '../lowend.js';
import { TRIMS } from './trims.js';

const INV_TAU = 1 / (2 * Math.PI);
const CONTROL = 16;
const DRIFTED = 0.7;

// The loudness every model's upper layer is brought to at the default settings,
// so switching models never changes the balance with the sub (trims.js).
export const BASS_TOP_LOUDNESS = -22;
// Models that stand further forward: the twin saws are half the sound of a deep mix.
export const BASS_TOP_LIFT = { twin: 4.5, neuro: 2, pulsar: 1 };

// Movements for pulsar and neuro, in beats per swing, repeating over a bar or two.
const MOVES = [
	[2, 2],
	[1, 1, 0.5, 0.5, 1],
	[1.5, 1.5, 1],
	[0.5, 0.5, 0.25, 0.25, 0.5],
	[0.75, 0.75, 0.5],
	[1 / 3, 1 / 3, 1 / 3, 0.5, 0.5],
];
const VOWELS = [
	[290, 780],
	[460, 900],
	[760, 1240],
	[520, 1850],
	[330, 2300],
];

function wave(ph) {
	const x = ph * SINE_SIZE;
	const k = x | 0;
	return SINE[k] + (SINE[k + 1] - SINE[k]) * (x - k);
}

function saw(phase, inc) {
	return 2 * phase - 1 - polyBlep(phase, inc);
}

function tri(phase) {
	return phase < 0.5 ? 4 * phase - 1 : 3 - 4 * phase;
}

function pulse(phase, inc, w) {
	let p2 = phase - w;
	if (p2 < 0) p2 += 1;
	return saw(phase, inc) - saw(p2, inc);
}

function coef(fc, sr) {
	const w = (2 * Math.PI * Math.min(fc, sr * 0.3)) / sr;
	return w / (1 + w);
}

class Ladder {
	constructor() {
		this.reset();
	}

	reset() {
		this.s1 = this.s2 = this.s3 = this.s4 = 0;
	}

	process(x, g, k) {
		const u = softClip(x - k * this.s4);
		this.s1 += g * (u - this.s1);
		this.s2 += g * (this.s1 - this.s2);
		this.s3 += g * (this.s2 - this.s3);
		this.s4 += g * (this.s3 - this.s4);
		return this.s4;
	}
}

class BassVoice extends Voice {
	constructor(sr, engine, seed) {
		super();
		this.sr = sr;
		this.engine = engine;
		this.env = new Env(sr);
		this.noise = new Noise(seed);
		this.ladder = [new Ladder(), new Ladder()];
		this.sat = [new Saturator(), new Saturator()];
		this.fold = [new Folder(), new Folder()];
		this.band = [new SVF(), new SVF()];
		this.notch = [new SVF(), new SVF(), new SVF(), new SVF()];
		this.tone = [new OnePole(), new OnePole()];
		this.grain = new SVF();
		this.model = 'deep';
		this.ratio = 1;
		this.prev = 0;
		this.fenv = 0;
		this.fenvMul = 1;
		this.index = 0;
		this.indexMul = 1;
		this.accent = 0;
		this.vel = 0;
		this.count = 0;
		this.R1 = 4;
		this.R2 = 8;
	}

	level() {
		return this.env.value * this.vel;
	}

	start(freq, vel, row, legato = false) {
		const p = this.engine.params;
		const sr = this.sr;
		const fresh = !this.active;
		this.model = p.model;
		this.freq = freq;
		this.vel = vel;
		// The bass plays its note; the sub plays it an octave or two lower.
		this.ratio = freq / subFrequency(freq, this.engine.ctx.base || 48);
		this.accent = this.model === 'acid' && vel > 0.82 ? 1 : 0;
		if (legato && !fresh) {
			this.fenv = Math.max(this.fenv, 0.4);
			this.env.trigger();
			return;
		}
		if (fresh) {
			for (const f of [...this.ladder, ...this.sat, ...this.fold, ...this.band, ...this.notch, ...this.tone]) f.reset();
			this.grain.reset();
			this.prev = 0;
			this.count = 0;
		}
		const d = p.decay;
		const sustain = { deep: 0.8, twin: 0.95, analog: 0.55, acid: 0.8, square: 0.6, fm: 0.55, reese: 0.85, liquid: 0.9, grit: 0.8, fold: 0.6, pulsar: 0.75, neuro: 0.85 }[this.model];
		this.env.set(0.003, d * 2, lerp(sustain, sustain * 0.45, p.envelope), lerp(0.04, 0.14, clamp(d, 0, 1)));
		this.env.trigger();
		this.fenv = 1;
		this.fenvMul = decayCoef(this.model === 'acid' ? d * 1.2 + 0.05 : d * 1.6, sr);
		this.index = 1;
		this.indexMul = decayCoef(d * 0.9 + 0.05, sr);
	}

	release() {
		this.env.release();
	}

	render(L, R, start, end) {
		const p = this.engine.params;
		const ctx = this.engine.ctx;
		const low = ctx.low;
		const cycles = low.cycles;
		const sr = this.sr;
		const model = this.model;
		const ratio = this.ratio;
		const env = this.env;
		const character = p.character;
		const drive = p.drive;
		const level = this.vel * (TRIMS.bass[model] ?? 1) * p.top;
		const inc = (low.freq * ratio) / sr;
		const freq = low.freq * ratio;
		const bpm = ctx.bpm || 90;
		const samplesPerBeat = (60 / bpm) * sr;
		const beat = ctx.playing ? ctx.beat : low.clock / samplesPerBeat;
		const [la, lb] = this.ladder;
		const [sa, sb] = this.sat;
		const fe0 = this.fenvMul;

		if (model === 'reese' || model === 'liquid' || model === 'grit' || model === 'neuro') {
			const soft = model === 'liquid';
			const grit = model === 'grit';
			const neuro = model === 'neuro';
			// The outer waves' offset swings by whole cycles over eight beats, so the
			// beating belongs to the song's time and comes round with the bar.
			const reach = soft ? 0.5 + character * 1.5 : 0.8 + character * 3.2;
			const m0 = soft ? 1.4 + p.cutoff * 7 : 1.6 + p.cutoff * 14;
			const amount = p.envelope * (soft ? 3 : 6);
			const k = soft ? 0.3 : neuro ? 0.2 : 0.8;
			const comp = 1 + k * 0.8;
			const pre = 0.6 + drive * (grit ? 5 : neuro ? 4 : 2.6);
			const post = 1.45 / (1 + drive * (grit ? 2.4 : 1.5));
			const noise = grit ? 0.35 + character * 0.7 : 0;
			const [fa, fb] = this.fold;
			const [ba, bb] = this.band;
			const [n1, n2, n3, n4] = this.notch;
			for (let i = start; i < end; i++) {
				const c0 = cycles[i] * ratio;
				const c = c0 - Math.floor(c0);
				let q = (beat + i / samplesPerBeat) / 8;
				q -= Math.floor(q);
				const off = reach * (1 - 4 * Math.abs(q - 0.5));
				let a = c + off;
				a -= Math.floor(a);
				let b = c - off;
				b -= Math.floor(b);
				let l;
				let r;
				if (soft) {
					const m = tri(c);
					l = (m + tri(a) * DRIFTED) * 0.6;
					r = (m + tri(b) * DRIFTED) * 0.6;
				} else {
					let d = c * 2;
					if (d >= 1) d -= 1;
					const m = saw(c, inc) + saw(d, inc * 2) * 0.22;
					l = (m + saw(a, inc) * DRIFTED) * 0.5;
					r = (m + saw(b, inc) * DRIFTED) * 0.5;
				}
				if (grit) {
					const n = this.noise.next() * noise;
					l += n * Math.abs(l);
					r += n * Math.abs(r);
				}
				if (this.count-- <= 0) {
					this.count = CONTROL;
					if (neuro) {
						const w = this.move(beat + i / samplesPerBeat, character);
						const f = clamp(freq * (2.5 + p.cutoff * 10) * 2 ** (w * (1 + p.envelope * 2.2)), 90, sr * 0.4);
						ba.set(f, 2.6, sr);
						bb.set(f * 1.08, 2.6, sr);
						n1.set(f * 1.9, 1.2, sr);
						n2.set(f * 2.05, 1.2, sr);
						n3.set(clamp(f * 0.52, 60, sr * 0.4), 1.4, sr);
						n4.set(clamp(f * 0.49, 60, sr * 0.4), 1.4, sr);
					}
				}
				if (neuro) {
					const dp = 0.22 + drive * 0.5;
					l = fa.process(l * dp) * 0.9;
					r = fb.process(r * dp) * 0.9;
					l = ba.bpNorm(l) * 1.2 + n3.notch(n1.notch(l)) * 0.6;
					r = bb.bpNorm(r) * 1.2 + n4.notch(n2.notch(r)) * 0.6;
				}
				l = sa.process(l * pre);
				r = sb.process(r * pre);
				const fe = this.fenv;
				this.fenv *= fe0;
				const g = coef(freq * m0 * (1 + amount * fe * fe) * (neuro ? 2.4 : 1), sr);
				const v = env.next() * level * post;
				L[i] += la.process(l, g, k) * comp * v;
				R[i] += lb.process(r, g, k) * comp * v;
			}
		} else if (model === 'twin') {
			const apart = 0.0078125 * (0.35 + character * 1.5);
			const m0 = 1.7 + p.cutoff * 9;
			const amount = p.envelope * 5;
			const k = 0.35;
			const pre = 0.7 + drive * 2;
			const post = 1.5 / (1 + drive * 1.2);
			for (let i = start; i < end; i++) {
				const c0 = cycles[i] * ratio;
				let a = c0 * (1 - apart);
				a -= Math.floor(a);
				let b = c0 * (1 + apart);
				b -= Math.floor(b);
				const fe = this.fenv;
				this.fenv *= fe0;
				const g = coef(freq * m0 * (1 + amount * fe * fe), sr);
				const v = env.next() * level * post;
				L[i] += la.process(sa.process(saw(a, inc) * 0.8 * pre), g, k) * v;
				R[i] += lb.process(sb.process(saw(b, inc) * 0.8 * pre), g, k) * v;
			}
		} else if (model === 'pulsar') {
			const from = Math.min(3, Math.floor(character * 3.999));
			const pre = 0.8 + drive * 3.2;
			const post = 1.3 / (1 + drive * 1.6);
			const scale = 0.7 + p.cutoff * 1.1;
			for (let i = start; i < end; i++) {
				if (this.count-- <= 0) {
					this.count = CONTROL;
					const w = 0.5 + 0.5 * this.move(beat + i / samplesPerBeat, character);
					const t = clamp(w * (0.35 + p.envelope * 0.65), 0, 1);
					this.R1 = (lerp(VOWELS[from][0], VOWELS[from + 1][0], t) * scale) / freq;
					this.R2 = (lerp(VOWELS[from][1], VOWELS[from + 1][1], t) * scale) / freq;
				}
				const c0 = cycles[i] * ratio;
				const c = c0 - Math.floor(c0);
				const w = 1 - c;
				const w2 = w * w;
				let a = c * this.R1;
				a -= Math.floor(a);
				let b = c * this.R2;
				b -= Math.floor(b);
				let d = c * this.R2 * 1.035;
				d -= Math.floor(d);
				const body = wave(a) * w2 * 1.2;
				const v = env.next() * level * post;
				L[i] += sa.process((body + wave(b) * w2 * w * 0.9) * pre) * v;
				R[i] += sb.process((body + wave(d) * w2 * w * 0.9) * pre) * v;
			}
		} else {
			const acid = model === 'acid';
			const square = model === 'square';
			const k = acid ? clamp(1.4 + character * 2.2 + this.accent * 0.3, 0, 3.8) : square ? 0.5 : 0.4 + character * 1.4;
			const m0 = acid ? 1 + p.cutoff * 9 : 1.6 + p.cutoff * 16;
			const amount = acid ? p.envelope * 24 + this.accent * 12 : p.envelope * (square ? 8 : 14) * (0.4 + this.vel * 0.6);
			const comp = 1 + k * (acid ? 0.5 : 0.8);
			const pre = 0.7 + drive * (acid ? 5 : 3);
			const post = 1.35 / (1 + drive * (acid ? 2 : 1.4));
			const modRatio = character < 0.34 ? 1 : character < 0.67 ? 2 : 3;
			const bite = 0.4 + p.envelope * 5;
			const back = drive * 0.8 * INV_TAU;
			const [f1] = this.fold;
			const [t1] = this.tone;
			t1.setFreq(clamp(freq * (3 + p.cutoff * 26), 90, sr * 0.4), sr);
			for (let i = start; i < end; i++) {
				const c0 = cycles[i] * ratio;
				const c = c0 - Math.floor(c0);
				const e = env.next();
				let y;
				if (model === 'deep') {
					// Sine driven gently: harmonics fall off fast and stay in phase.
					const s = wave(c);
					y = t1.lp(sa.process(s * (0.7 + drive * 2.6 + character) + 0.12 * character)) * (1.2 / (1 + drive * 0.9));
				} else if (model === 'fm') {
					let m = c * modRatio + this.prev * back;
					m -= Math.floor(m);
					const mod = wave(m);
					this.prev = mod;
					let x = c + (bite * this.index + 0.35) * mod * INV_TAU;
					this.index *= this.indexMul;
					x -= Math.floor(x);
					y = t1.lp(wave(x));
				} else if (model === 'fold') {
					const depth = 0.24 + (0.15 + drive * 0.9) * (0.35 + 0.65 * this.fenv) + character * 0.2;
					this.fenv *= fe0;
					let d = c * 2;
					if (d >= 1) d -= 1;
					y = t1.lp(f1.process(wave(c) * depth + wave(d) * character * 0.16));
				} else {
					let osc;
					if (square) {
						let q = (beat + i / samplesPerBeat) / 4;
						q -= Math.floor(q);
						osc = pulse(c, inc, 0.5 - character * 0.38 * (0.5 + 0.5 * wave(q))) * 0.55;
					} else if (acid) osc = saw(c, inc);
					else osc = saw(c, inc) * (1 - character) + pulse(c, inc, 0.5) * 0.6 * character;
					const fe = this.fenv;
					this.fenv *= fe0;
					const g = coef(freq * m0 * (1 + amount * fe * fe), sr);
					y = sa.process(la.process(osc * 0.8, g, k) * comp * pre) * post;
				}
				y *= e * level;
				L[i] += y;
				R[i] += y;
			}
		}
		if (!env.active) this.active = false;
	}

	// Where a movement is, from -1 to 1, at a beat: a smooth swing up and back in
	// each of its spans.
	move(beat, character) {
		const spans = MOVES[Math.min(MOVES.length - 1, Math.floor(character * MOVES.length))];
		let total = 0;
		for (const s of spans) total += s;
		let t = beat % total;
		for (const s of spans) {
			if (t < s) {
				const u = t / s;
				return -Math.cos(2 * Math.PI * Math.sqrt(u));
			}
			t -= s;
		}
		return -1;
	}
}

export class BassEngine extends PolyEngine {
	constructor(sr, ctx) {
		const voices = [];
		super(sr, ctx, voices, instrumentDefaults('bass'));
		for (let i = 0; i < 3; i++) voices.push(new BassVoice(sr, this, 0xba55 + i * 389));
		this.liveKey = -1;
	}

	// How the low end should play this bass's sub.
	subShape() {
		const p = this.params;
		const plucked = p.model === 'deep' ? p.envelope : p.envelope * 0.35;
		return {
			level: p.sub * 0.62,
			sustain: lerp(1, 0.12, plucked),
			decay: p.decay * 0.9 + 0.06,
			release: lerp(0.03, 0.09, clamp(p.decay, 0, 1)),
			harmonics: 0.1 + p.warmth * 0.5,
			duck: 1,
			glide: p.glide,
			dive: p.dive,
		};
	}

	// One note at a time: the last one fades while the next begins.
	noteOn(freq, vel, gate, key = -1, row = 0) {
		let held = null;
		for (const v of this.voices) if (v.active && !v.released && (!held || v.age > held.age)) held = v;
		if (held && this.params.glide > 0.001) {
			held.key = key;
			held.gate = gate;
			held.age = this.clock++;
			held.start(freq, vel, row, true);
			return;
		}
		if (held) {
			held.released = true;
			held.release();
		}
		super.noteOn(freq, vel, gate, key, row);
	}
}

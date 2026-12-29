// Matter: long tones made of something. There are no attacks here; every note
// swells like something breathing or a bow on glass, and leaves like a room
// emptying. Each material is a tone, the air around it, and an unsteadiness of its
// own. As a note leaves it can come apart: the tone goes first and what is left is
// a breath at the same pitch that slowly loses it.

import { PolyEngine, Voice, MAX_BLOCK } from '../poly.js';
import { Noise, SVF, clamp, lerp, sin1 } from '../core.js';
import { instrumentDefaults } from '../../../js/instruments.js';
import { Air, Flutter, Swell, addWave, waveTable, evenLevel, mouthAt, mouthLoudness } from '../waves.js';

const CHUNK = 32;

// osc: [Hz apart, cents apart, level, side, ratio] for each oscillator; shake: how much its
// unsteadiness moves the level; cents: how much a slow vibrato moves the pitch;
// air: breath that belongs to it, with the width of its resonance.
const MATERIALS = {
	stone: { wave: 'hum', osc: [[0, 0, 1, -0.3], [0.06, 0, 0.5, 0.5]], shake: 0.06, cents: 0, cut: 0, air: 0, q: 30, level: 0.86 },
	water: { wave: 'pad', osc: [[0, -1, 1, -0.45], [0, 5, 0.6, 0.45]], shake: 0.08, cents: 2, cut: 1, sway: 1, air: 0.05, q: 20, level: 0.9 },
	voice: { wave: 'voice', osc: [[0, -5, 0.4, -0.7], [0, 6, 0.36, 0.7], [0, 0.5, 0.85, 0]], shake: 0.1, cents: 5, mouth: true, cut: 1, air: 0.12, q: 16, level: 1 },
	breath: { wave: null, osc: [], shake: 0.2, cents: 0, air: 1, q: 24, level: 1 },
	wind: { wave: 'pure', osc: [[0, 0, 0.5, 0.1]], shake: 0.55, cents: 0, lean: 0.014, air: 0.85, q: 42, level: 1 },
	glass: { wave: 'pure', osc: [[0, 0, 0.86, -0.25], [0.3, 0, 0.44, 0.6], [0, 0, 0.08, 0.2, 2]], shake: 0.3, cents: 0, air: 0.16, q: 30, overtone: true, level: 0.9 },
	gut: { wave: 'gut', osc: [[0, -1, 1, -0.35], [0, 7, 0.45, 0.6]], shake: 0.26, cents: 3, cut: 0.8, air: 0.1, q: 10, level: 0.95 },
	static: { wave: 'soft', osc: [[0, 0, 0.8, -0.5], [0, 6, 0.55, 0.5]], shake: 0.85, quick: true, cents: 0, air: 0.06, q: 20, level: 1.05 },
};
export const MATTER = Object.keys(MATERIALS);

const TL = new Float32Array(CHUNK);
const TR = new Float32Array(CHUNK);
const mouth = [0, 0, 0];

class MatterVoice extends Voice {
	constructor(sr, engine, seed) {
		super();
		this.sr = sr;
		this.engine = engine;
		this.env = new Swell(sr);
		this.noise = new Noise(seed);
		this.slow = new Flutter(sr, seed ^ 0x51ed, 5);
		this.quick = new Flutter(sr, seed ^ 0x2b7e, 11);
		this.phase = new Float64Array(3);
		this.f = Array.from({ length: 8 }, () => new SVF());
		this.n = Array.from({ length: 6 }, () => new SVF());
		this.vib = (seed % 499) / 499;
		this.sway = (seed % 733) / 733;
		this.last = 0;
		this.vel = 0;
		this.back = 0;
	}

	level() {
		return this.env.value * this.vel;
	}

	start(freq, vel) {
		const p = this.engine.params;
		if (!this.active) {
			for (let k = 0; k < 3; k++) this.phase[k] = this.noise.unit();
			for (const f of this.f) f.reset();
			for (const f of this.n) f.reset();
			this.env.value = 0;
			this.last = 0;
			this.back = Math.floor(this.noise.unit() * 9000) + 300;
		}
		this.freq = freq;
		this.vel = vel;
		this.material = MATERIALS[p.material] || MATERIALS.stone;
		// Which way this note leans, and how open its mouth is: never twice the same.
		this.side = this.noise.next();
		this.open = this.noise.next() * 0.14;
		this.near = 0.7 + 0.6 * this.noise.unit();
		this.env.set(p.attack, p.release);
		this.env.start();
	}

	release() {
		const p = this.engine.params;
		this.env.set(p.attack, p.release);
		this.env.leave();
	}

	render(L, R, start, end) {
		const { engine, sr, env } = this;
		const p = engine.params;
		const m = this.material;
		const base = engine.ctx.base || 48;
		const cheap = engine.ctx.quality === 0;
		const spread = p.width;
		const even = evenLevel(this.freq) * this.vel * m.level * 0.3;
		for (let from = start; from < end; ) {
			const n = Math.min(CHUNK, end - from);
			const e = env.step(n);
			const slow = this.slow.step();
			const quick = this.quick.step();
			this.vib += (((base * 7) / 64) * n) / sr;
			if (this.vib >= 1) this.vib -= 1;
			this.sway += (((base * 5) / 2048) * n) / sr;
			if (this.sway >= 1) this.sway -= 1;
			const swing = sin1(this.sway);
			// How far the note has come apart: only while it leaves, and only if asked.
			const gone = env.stage === 3 ? Math.min(1, env.x * 1.5) * p.dissolve : 0;
			const shake = 1 + (m.quick ? quick : slow) * m.shake * (0.25 + p.motion * 1.3);
			const level = e * even * (shake > 0.02 ? shake : 0.02);
			const step = (level - this.last) / n;
			TL.fill(0, 0, n);
			TR.fill(0, 0, n);

			const tone = 1 - gone * 0.92;
			if (m.wave && tone > 0.01) {
				// A leaning note arrives from a little under its pitch, and sinks back.
				const cents = m.cents * p.motion * sin1(this.vib) + (m.lean ? 1200 * Math.log2(1 - m.lean * (1 - e) * 0.8) : 0);
				const freq = this.freq * 2 ** (cents / 1200);
				const table = waveTable(m.wave, freq * (m.overtone ? 2 : 1), sr);
				for (let k = 0; k < m.osc.length; k++) {
					if (cheap && k) break;
					const [apart, off, gain, side, ratio = 1] = m.osc[k];
					const pan = clamp((side + this.side * 0.25) * spread, -1, 1);
					const g = gain * tone * (k === 0 && cheap ? 1.3 : 1);
					this.phase[k] = addWave(table, this.phase[k], ((freq * ratio + apart * this.near) * 2 ** ((off * (0.4 + p.motion)) / 1200)) / sr, TL, TR, g * Math.sqrt(1 - pan), g * Math.sqrt(1 + pan), n);
				}
				if (m.mouth) this.speak(p, e, slow, n);
				else if (m.cut) {
					const [a, b] = this.f;
					// Its colour opens as it swells, and closes after.
					const bright = 420 * 2 ** (p.color * 3.4) * (0.45 + 0.55 * e) * 2 ** ((m.sway || 0.25) * swing * p.motion * 0.9);
					const cut = clamp(Math.max(bright * m.cut, this.freq * 1.3), 120, sr * 0.4);
					a.set(cut, 0.62, sr);
					b.set(cut * 1.05, 0.62, sr);
					for (let k = 0; k < n; k++) {
						TL[k] = a.lp(TL[k]);
						TR[k] = b.lp(TR[k]);
					}
				}
			}
			const air = m.air * (m.wave ? 0.5 + p.air * 1.6 : 1) + p.air * 0.3 * (1 - m.air) + gone * 0.9;
			if (air > 0.01) this.breathe(p, m, air, gone, engine.until - from, n);

			let g = this.last;
			for (let k = 0; k < n; k++) {
				g += step;
				L[from + k] += TL[k] * g;
				R[from + k] += TR[k] * g;
			}
			this.last = level;
			from += n;
			if (!env.stage) {
				this.active = false;
				break;
			}
		}
	}

	// A mouth, far away: what the throat makes, through two resonances.
	speak(p, e, slow, n) {
		const { sr, f } = this;
		mouthAt(clamp(p.color * 0.85 + this.open + (e - 0.6) * 0.16 + slow * 0.05 * p.motion, 0, 0.95), mouth);
		const trim = 1.5 / mouthLoudness(this.freq, mouth);
		const body = Math.max(240, this.freq * 1.15);
		const lid = Math.max(this.freq * 1.6, 900 * 2 ** (p.color * 2));
		for (let c = 0; c < 2; c++) {
			const T = c ? TR : TL;
			const [a, b, d, l] = c ? [f[4], f[5], f[6], f[7]] : f;
			const k = c ? 1.03 : 1;
			a.set(body, 0.5, sr);
			b.set(mouth[0] * k, 2.2, sr);
			d.set(mouth[1] * k, 5, sr);
			l.set(lid, 0.6, sr);
			for (let i = 0; i < n; i++) {
				const x = T[i] * trim;
				T[i] = l.lp(a.lp(x) * 0.5 + b.bpNorm(x) * 0.95 + d.bpNorm(x) * mouth[2]);
			}
		}
	}

	// Air with a pitch in it: noise through two narrow places, looser as it goes.
	breathe(p, m, amount, gone, ago, n) {
		const { sr, engine } = this;
		const { air } = engine;
		const [a, b, c, d, u, v] = this.n;
		const q = lerp(m.q, 1.3, gone ** 0.7);
		const freq = this.freq * (1 + gone * 0.12);
		a.set(freq * 0.998, q, sr);
		b.set(freq * 1.002, q, sr);
		c.set(freq * 1.001, q * 0.6, sr);
		d.set(freq * 0.999, q * 0.6, sr);
		const upper = freq * 2 < sr * 0.4 && !gone ? 0.18 + p.air * 0.3 : 0;
		if (upper) {
			u.set(freq * 2, 18, sr);
			v.set(freq * 2.004, 18, sr);
		}
		const g = amount * 1.55 * Math.sqrt(q);
		const mask = air.size - 1;
		const at = air.w + air.size - this.back - ago;
		const cross = (1 - p.width) * 0.5;
		for (let k = 0; k < n; k++) {
			const i = (at + k) & mask;
			const l = air.l[i];
			const r = air.r[i];
			let x = c.bpNorm(a.bpNorm(l)) * g;
			let y = d.bpNorm(b.bpNorm(r)) * g;
			if (upper) {
				x += u.bpNorm(l) * upper;
				y += v.bpNorm(r) * upper;
			}
			TL[k] += x + (y - x) * cross;
			TR[k] += y + (x - y) * cross;
		}
	}
}

export class MatterEngine extends PolyEngine {
	constructor(sr, ctx) {
		const voices = [];
		super(sr, ctx, voices, instrumentDefaults('matter'));
		for (let i = 0; i < 10; i++) voices.push(new MatterVoice(sr, this, 0x3a77 + i * 3571));
		this.air = new Air(0x7a1f);
		this.until = 0;
	}

	process(L, R, start, end) {
		if (end - start <= MAX_BLOCK && this.busy) {
			this.air.fill(end - start);
			this.until = end;
		}
		super.process(L, R, start, end);
	}
}

// Omen: two things that happen about once a minute. An undertow is a chord heard
// backwards: it grows out of nothing for as long as the note lasts, opening, and is shut.
// A pressure is the floor moving: no blow, the sub leans in and a long roll of dark noise
// goes off into the space. In "both", one leads into the other: the note grows, and the
// floor moves as it ends. After the anomalies and the thunder of Low Pass, and the
// backward notes of Sieve.

import { PolyEngine, Voice, withHall } from '../poly.js';
import { Noise, SVF, clamp } from '../core.js';
import { instrumentDefaults } from '../../../js/instruments.js';
import { indexValue } from '../../../js/tuning.js';
import { readWave, waveTable } from '../waves.js';

const CHUNK = 32;
export const OMENS = ['both', 'undertow', 'pressure'];
const half = (x) => Math.sin(clamp(x, 0, 1) * Math.PI * 0.5) ** 2;

class OmenVoice extends Voice {
	constructor(sr, engine, seed) {
		super();
		this.sr = sr;
		this.engine = engine;
		this.noise = new Noise(seed);
		this.f = Array.from({ length: 6 }, () => new SVF());
		this.tones = [1, 1, 1];
		this.p = new Float64Array(4);
		this.vel = 0;
		this.last = this.lastSub = this.lastRoll = 0;
	}

	level() {
		return this.vel;
	}

	start(freq, vel) {
		const { params: p, ctx } = this.engine;
		for (let k = 0; k < 4; k++) this.p[k] = k < 3 ? this.noise.unit() : 0;
		for (const f of this.f) f.reset();
		this.freq = freq;
		this.vel = vel;
		this.last = this.lastSub = this.lastRoll = 0;
		// The note, the one two above it in the palette, and one below.
		const { palette = [1], base = 48 } = ctx;
		const values = palette.map((_, i) => indexValue(palette, i));
		const at = Math.log2(freq / base);
		const here = values.reduce((best, v, i) => (Math.abs(((at - Math.log2(v) + 100.5) % 1) - 0.5) < Math.abs(((at - Math.log2(values[best]) + 100.5) % 1) - 0.5) ? i : best), 0);
		const other = (by) => {
			const n = values.length;
			const i = here + by;
			return (freq * values[((i % n) + n) % n] * 2 ** Math.floor(i / n)) / values[here];
		};
		this.tones = [freq, other(2), other(-3)];
		// The floor sits on the base, or a fifth above it where a sub is already there.
		const low = ctx.low?.active || base < 41;
		this.floor = base * (low ? 1.5 : 1);
		this.grows = p.event !== 'pressure';
		this.falls = p.event !== 'undertow';
		this.t = 0;
		this.grow = this.gate ? clamp(this.gate / this.sr, 1.5, 24) : 7;
		this.since = this.grows ? -1 : 0;
	}

	release() {
		if (this.grows && this.t < this.grow) this.grow = this.t;
		if (this.falls && this.since < 0) this.since = 0;
	}

	render(L, R, start, end) {
		const { engine, sr, f, noise } = this;
		const { params: p, hallL, hallR } = engine;
		const shut = 0.35;
		const top = 620 * 2 ** (p.color * 2);
		const fall = 4 + 6 * p.weight;
		const roll = 2 + p.length * 5;
		const dry = 1 - p.far * 0.9;
		const tables = this.tones.map((x) => waveTable('pad', x, sr));
		const deep = waveTable('sub', this.floor, sr);
		for (let from = start; from < end; ) {
			const n = Math.min(CHUNK, end - from);
			const dt = n / sr;
			this.t += dt;
			let g = 0;
			if (this.grows && this.t < this.grow + shut) {
				const x = clamp(this.t / Math.max(0.1, this.grow), 0, 1);
				g = (this.t < this.grow ? 10 ** ((-34 * (1 - x)) / 20) * Math.min(1, x * 12) : 0.5 + 0.5 * Math.cos((Math.PI * (this.t - this.grow)) / shut)) * this.vel * 0.4;
				const cut = top * (0.28 + 0.72 * x * x);
				f[0].set(cut, 0.8, sr);
				f[1].set(cut * 1.03, 0.8, sr);
				f[2].set(Math.min(this.freq * (2 + 3 * x), sr * 0.3), 2.5, sr);
			}
			let sub = 0;
			let wind = 0;
			let floor = this.floor;
			if (this.since >= 0) {
				this.since += dt;
				const t = this.since;
				const lean = 0.8 + p.length * 1.8;
				sub = (t < lean ? half(t / lean) : 10 ** ((-54 * (t - lean)) / fall / 20)) * this.vel * p.weight * 0.9;
				const z = Math.max(0, t - 0.03);
				wind = (z < 0.3 ? half(z / 0.3) : z < 0.42 ? 1 : 10 ** ((-54 * (z - 0.42)) / roll / 20)) * this.vel * p.roll * 1.6;
				floor *= 1 + 0.16 * Math.exp(-t / 0.28);
				const cut = 700 * (110 / 700) ** clamp(z / (0.42 + roll), 0, 1);
				f[3].set(cut, 0.72, sr);
				f[4].set(cut * 1.02, 0.72, sr);
				f[5].set(180, 0.8, sr);
			}
			const stepG = (g - this.last) / n;
			const stepSub = (sub - this.lastSub) / n;
			const stepRoll = (wind - this.lastRoll) / n;
			const sounding = g > 0 || this.last > 0;
			const rolling = this.since >= 0;
			for (let i = from; i < from + n; i++) {
				let l = 0;
				let r = 0;
				let hl = 0;
				let hr = 0;
				if (sounding) {
					this.last += stepG;
					let a = 0;
					let b = 0;
					for (let k = 0; k < 3; k++) {
						const y = readWave(tables[k], this.p[k]) * 0.577;
						this.p[k] += this.tones[k] / sr;
						if (this.p[k] >= 1) this.p[k] -= 1;
						a += k % 2 ? y * 0.45 : y;
						b += k % 2 ? y : y * 0.45;
					}
					const q = f[2].bpNorm(noise.next()) * p.air * 0.5;
					a = (f[0].lp(a) + q) * this.last;
					b = (f[1].lp(b) + q) * this.last;
					l += a * dry;
					r += b * dry;
					hl += a * p.far;
					hr += b * p.far;
				}
				if (rolling) {
					this.lastSub += stepSub;
					this.lastRoll += stepRoll;
					const y = f[5].lp(readWave(deep, this.p[3])) * this.lastSub;
					this.p[3] += floor / sr;
					if (this.p[3] >= 1) this.p[3] -= 1;
					const a = f[3].lp(noise.next()) * this.lastRoll;
					const b = f[4].lp(noise.next()) * this.lastRoll;
					l += y + a * 0.15;
					r += y + b * 0.15;
					hl += y * 0.3 + a;
					hr += y * 0.3 + b;
				}
				L[i] += l;
				R[i] += r;
				hallL[i] += hl;
				hallR[i] += hr;
			}
			this.last = g;
			this.lastSub = sub;
			this.lastRoll = wind;
			from += n;
			const grown = !this.grows || this.t > this.grow + shut;
			if (grown && (!this.falls || this.since > Math.max(fall, roll) + 1.6)) {
				this.active = false;
				break;
			}
		}
	}
}

export class OmenEngine extends withHall(PolyEngine) {
	constructor(sr, ctx) {
		const voices = [];
		super(sr, ctx, voices, instrumentDefaults('omen'));
		for (let i = 0; i < 3; i++) voices.push(new OmenVoice(sr, this, 0x7e15 + i * 4243));
	}
}

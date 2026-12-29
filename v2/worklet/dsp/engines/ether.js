// Ether: the air between things. A wind that gusts at slow rates of the base, two narrow
// places in it that lean toward tones of the palette and move on, and once in a while a
// flurry of static that is only ever heard as its echo. After the wind and the
// discharges of Low Pass.

import { PolyEngine, Voice, withHall, MAX_BLOCK } from '../poly.js';
import { Noise, SVF, clamp, lerp, sin1 } from '../core.js';
import { instrumentDefaults } from '../../../js/instruments.js';
import { indexValue } from '../../../js/tuning.js';
import { Air, Swell } from '../waves.js';

const CHUNK = 32;
const GUSTS = [1 / 512, 1 / 1536, 3 / 4096, 5 / 8192];

class EtherVoice extends Voice {
	constructor(sr, engine, seed) {
		super();
		this.sr = sr;
		this.engine = engine;
		this.noise = new Noise(seed);
		this.env = new Swell(sr);
		this.f = Array.from({ length: 10 }, () => new SVF());
		this.p = new Float64Array(GUSTS.length);
		this.hz = [0, 0];
		this.want = [0, 0];
		this.vel = 0;
		this.last = 0;
		this.back = (seed * 13) % 9000;
	}

	level() {
		return this.env.value * this.vel;
	}

	start(freq, vel) {
		const p = this.engine.params;
		const { noise } = this;
		const fresh = !this.active;
		this.freq = freq;
		this.vel = vel;
		this.want = [freq, this.near(freq)];
		if (fresh) {
			for (let k = 0; k < GUSTS.length; k++) this.p[k] = noise.unit();
			for (const f of this.f) f.reset();
			this.hz = this.want.slice();
			this.env.value = 0;
			this.last = 0;
			this.crack = 0;
			this.crackIn = 0;
			this.fall = 0.999;
			this.colour = 3000;
			this.nextCrack = 2 + noise.unit() * 9;
			this.next = 10 + noise.unit() * 12;
		}
		this.env.set(p.attack, p.release);
		this.env.start();
	}

	release() {
		this.env.set(this.engine.params.attack, this.engine.params.release);
		this.env.leave();
	}

	// Another tone of the palette, at most an octave above the note.
	near(freq) {
		const { palette = [1], base = 48 } = this.engine.ctx;
		let f = base * indexValue(palette, Math.floor(this.noise.unit() * palette.length));
		while (f < freq) f *= 2;
		return f;
	}

	render(L, R, start, end) {
		const { engine, sr, noise, f } = this;
		const { params: p, hallL, hallR, air } = engine;
		const base = engine.ctx.base || 48;
		const mask = air.size - 1;
		for (let from = start; from < end; ) {
			const n = Math.min(CHUNK, end - from);
			const dt = n / sr;
			const level = this.env.step(n) * this.vel * 0.9;
			const step = (level - this.last) / n;
			for (let k = 0; k < GUSTS.length; k++) this.p[k] = (this.p[k] + base * GUSTS[k] * dt) % 1;
			const s1 = sin1(this.p[0]);
			const s2 = sin1(this.p[1]);
			const gust = Math.max(0.05, 0.6 + p.gust * (0.5 * s1 + 0.36 * s2));
			const cut = 260 * 2 ** (p.color * 2.6) * (1 + 0.45 * p.gust * 2 * 0.5 * s2);
			f[0].set(cut, 0.95, sr);
			f[1].set(cut * 1.02, 0.95, sr);
			f[2].set(140, 0.7, sr);
			f[3].set(140, 0.7, sr);
			this.next -= dt;
			if (this.next <= 0) {
				this.next = 14 + 20 * noise.unit();
				this.want[noise.unit() < 0.5 ? 0 : 1] = noise.unit() < 0.4 ? this.freq : this.near(this.freq);
			}
			for (let k = 0; k < 2; k++) {
				this.hz[k] += (this.want[k] * (1 + 0.012 * sin1(this.p[2 + k])) - this.hz[k]) * (1 - Math.exp(-dt / 3));
				const at = clamp(this.hz[k], 60, sr * 0.3);
				f[4 + k].set(at, 14, sr);
				f[6 + k].set(at * 1.004, 14, sr);
			}
			const b1 = (0.5 + 0.5 * sin1(this.p[2])) ** 2 * 2.2;
			const b2 = (0.5 + 0.5 * sin1(this.p[3])) ** 2 * 1.4;
			this.nextCrack -= dt;
			if (this.nextCrack <= 0) {
				if (p.static > 0.01) this.crack = 2.6 * p.static * (0.35 + 0.65 * noise.unit());
				this.crackIn = 0;
				this.fall = Math.exp(-6.9 / ((0.05 + 0.12 * noise.unit()) * sr));
				this.nextCrack = noise.unit() < 0.7 ? 0.06 + 0.5 * noise.unit() : 12 + 25 * noise.unit();
				this.colour = 1500 + 1700 * noise.unit();
				f[8].set(this.colour, 0.8, sr);
				f[9].set(4600, 0.7, sr);
			}
			const wg = p.wind * 0.64 * gust;
			const tg = p.tones * 0.5;
			const ago = air.w + air.size - this.back - (engine.until - from);
			const cross = (1 - p.width) * 0.5;
			let g = this.last;
			for (let k = 0; k < n; k++) {
				g += step;
				const at = (ago + k) & mask;
				const l0 = air.l[at];
				const r0 = air.r[at];
				const l = l0 + (r0 - l0) * cross;
				const r = r0 + (l0 - r0) * cross;
				const a = f[2].hp(f[0].lp(l)) * wg;
				const b = f[3].hp(f[1].lp(r)) * wg;
				const ta = (f[4].bpNorm(l) * b1 + f[5].bpNorm(l) * b2) * tg;
				const tb = (f[6].bpNorm(r) * b1 + f[7].bpNorm(r) * b2) * tg;
				let q = 0;
				if (this.crack > 1e-5) {
					this.crackIn += (this.crack - this.crackIn) * 0.004;
					q = f[9].lp(f[8].hp(noise.next())) * this.crackIn;
					this.crack *= this.fall;
				}
				const i = from + k;
				L[i] += (a + ta * 0.4) * g;
				R[i] += (b + tb * 0.4) * g;
				hallL[i] += (ta + q) * g;
				hallR[i] += (tb + q) * g;
			}
			this.last = level;
			from += n;
			if (!this.env.stage) {
				this.active = false;
				break;
			}
		}
	}
}

export class EtherEngine extends withHall(PolyEngine) {
	constructor(sr, ctx) {
		const voices = [];
		super(sr, ctx, voices, instrumentDefaults('ether'));
		for (let i = 0; i < 3; i++) voices.push(new EtherVoice(sr, this, 0x1be7 + i * 6151));
		this.air = new Air(0x26a5);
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

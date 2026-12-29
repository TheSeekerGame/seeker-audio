// Drift: the notes of a chord that takes minutes. Each comes in over many seconds and
// darkens for as long as it sounds. What becomes of it is decided when it begins: most
// simply leave, some turn to breath at the same pitch, and some are never heard at all,
// only their echo is. Before they leave they pass a slow, wide sway of four copies.
// After the pads, ghosts, and far tones of Low Pass.

import { PolyEngine, Voice, withHall, MAX_BLOCK } from '../poly.js';
import { Noise, SVF, clamp, panGains, sin1 } from '../core.js';
import { instrumentDefaults } from '../../../js/instruments.js';
import { Air, Swell, evenLevel, readWave, waveTable } from '../waves.js';

const CHUNK = 32;
const WAVES = { warm: 'pad', soft: 'far', hum: 'hum' };
export const DRIFT_TONES = Object.keys(WAVES);
// Where the four copies sit: delay in seconds, turns as a fraction of the base, how far
// they swing, side.
const COPIES = [
	[0.013, 1 / 256, 0.0034, -0.85],
	[0.021, 1 / 160, 0.0042, 0.85],
	[0.031, 1 / 384, 0.0029, 0],
	[0.017, 1 / 224, 0.0038, -0.35],
];
// The longest a note takes to fall by e in its release, against the control.
const FALL = 6.2;

class DriftVoice extends Voice {
	constructor(sr, engine, seed) {
		super();
		this.sr = sr;
		this.engine = engine;
		this.noise = new Noise(seed);
		this.env = new Swell(sr);
		this.f = [new SVF(), new SVF(), new SVF()];
		this.p = [0, 0];
		this.vel = 0;
		this.last = 0;
		this.lastAir = 0;
		this.life = 0;
	}

	level() {
		return this.active ? this.vel * Math.max(this.env.value, this.lastAir) : 0;
	}

	start(freq, vel) {
		const { params: p } = this.engine;
		const { noise } = this;
		if (!this.active) {
			this.p[0] = noise.unit();
			this.p[1] = noise.unit();
			for (const f of this.f) f.reset();
			this.env.value = 0;
			this.last = 0;
			this.lastAir = 0;
			this.back = Math.floor(noise.unit() * 9000) + 300;
		}
		this.freq = freq;
		this.vel = vel * evenLevel(freq) * 0.42;
		this.life = 0;
		this.left = -1;
		this.dark = 1;
		this.loose = 0;
		// Its fate.
		this.breath = noise.unit() < p.breath;
		this.ghost = !this.breath && noise.unit() < p.ghost;
		this.apart = (0.03 + 0.5 * p.beating ** 1.5) * (0.7 + 0.6 * noise.unit());
		[this.gl, this.gr] = panGains(clamp(noise.next() * p.width, -1, 1));
		// How long it holds is not known while it is held by hand; then it sinks slowly.
		this.hold = this.gate ? this.gate / this.sr : 16;
		// A note shorter than its swell still arrives.
		this.rise = Math.min(p.attack, Math.max(0.03, this.hold * 0.9));
		this.env.set(this.rise, p.release);
		this.env.start();
	}

	release() {
		const { params: p } = this.engine;
		this.left = this.life;
		this.env.set(p.attack, p.release * (this.breath ? 0.55 : 1));
		this.env.leave();
	}

	render(L, R, start, end) {
		const { engine, sr, env, f } = this;
		const { params: p, hallL, hallR, air } = engine;
		const table = waveTable(WAVES[p.tone] || 'pad', this.freq * 1.2, sr);
		const mask = air.size - 1;
		const top = 460 * 2 ** (p.color * 2.6);
		// The second tone only stirs the first: more of it and every partial would come and
		// go like a note.
		const under = 0.1 + 0.3 * p.beating;
		const dry = this.ghost ? 0 : 1;
		const hall = this.ghost ? 1.1 : this.breath ? 0.5 : 0.25;
		for (let from = start; from < end; ) {
			const n = Math.min(CHUNK, end - from);
			const dt = n / sr;
			this.life += dt;
			const e = env.step(n);
			// It darkens from the moment it has arrived.
			const sunk = clamp((this.life - this.rise) / (this.hold + p.release * 0.6), 0, 1);
			f[0].set(clamp(Math.max(top * 2 ** (-2.4 * p.sink * sunk), this.freq * 0.8), 110, sr * 0.4), 0.72, sr);
			let level = e * this.vel;
			let breath = 0;
			if (this.breath) {
				// The tone lets go in its second half while air at its pitch takes over, and
				// the air slowly loses it.
				const x = clamp((this.life - this.rise * 0.7) / Math.max(2, this.hold * 0.8), 0, 1);
				level *= 1 - x * x * (3 - 2 * x);
				const over = this.left >= 0 ? Math.exp((-(this.life - this.left) * FALL) / Math.max(1, p.release)) : 1;
				breath = this.vel * 1.5 * x * x * over;
				this.loose = clamp((this.life - this.rise * 0.7) / (this.hold + p.release), 0, 1);
				const q = 30 * (1.6 / 30) ** this.loose;
				const at = Math.min(this.freq * 1.4 ** this.loose, sr * 0.3);
				f[1].set(at, q, sr);
				f[2].set(at * 1.003, q, sr);
				breath *= Math.sqrt(q) * 0.8;
			}
			const step = (level - this.last) / n;
			const stepAir = (breath - this.lastAir) / n;
			const inc = this.freq / sr;
			const inc2 = (this.freq + this.apart) / sr;
			const ago = air.w + air.size - this.back - (engine.until - from);
			let g = this.last;
			let ga = this.lastAir;
			const airy = breath > 1e-6 || this.lastAir > 1e-6;
			for (let k = 0; k < n; k++) {
				const i = from + k;
				g += step;
				ga += stepAir;
				const y = f[0].lp(readWave(table, this.p[0]) * 0.86 + readWave(table, this.p[1]) * under) * g;
				this.p[0] += inc;
				if (this.p[0] >= 1) this.p[0] -= 1;
				this.p[1] += inc2;
				if (this.p[1] >= 1) this.p[1] -= 1;
				let a = y * this.gl;
				let b = y * this.gr;
				if (airy) {
					const at = (ago + k) & mask;
					a += f[1].bpNorm(air.l[at]) * ga * this.gl;
					b += f[2].bpNorm(air.r[at]) * ga * this.gr;
				}
				L[i] += a * dry;
				R[i] += b * dry;
				hallL[i] += a * hall;
				hallR[i] += b * hall;
			}
			this.last = level;
			this.lastAir = breath;
			from += n;
			if (!env.stage && breath < 2e-5) {
				this.active = false;
				break;
			}
		}
	}
}

export class DriftEngine extends withHall(PolyEngine) {
	constructor(sr, ctx) {
		const voices = [];
		super(sr, ctx, voices, instrumentDefaults('drift'));
		for (let i = 0; i < 10; i++) voices.push(new DriftVoice(sr, this, 0x6d21 + i * 2957));
		this.air = new Air(0x3f1d);
		this.until = 0;
		this.dl = new Float32Array(MAX_BLOCK);
		this.dr = new Float32Array(MAX_BLOCK);
		this.line = new Float32Array(4096);
		this.w = 0;
		this.turns = COPIES.map((_, k) => k * 0.21);
	}

	process(L, R, start, end) {
		if (end - start > MAX_BLOCK) return super.process(L, R, start, end);
		if (this.busy) {
			this.air.fill(end - start);
			this.until = end;
		}
		this.dl.fill(0, start, end);
		this.dr.fill(0, start, end);
		super.process(this.dl, this.dr, start, end);
		if (this.idle > this.tail) return;
		// The sway: half as it is, and four copies that lean in and out of tune.
		const { dl, dr, line, sr } = this;
		const base = this.ctx.base || 48;
		const amount = this.params.sway;
		const plain = 1 - 0.5 * amount;
		const wet = 0.3 * amount;
		const at = COPIES.map(([delay, turn, swing, side], k) => {
			const [gl, gr] = panGains(side * this.params.width);
			const from = (delay + swing * sin1(this.turns[k])) * sr;
			this.turns[k] = (this.turns[k] + (base * turn * (end - start)) / sr) % 1;
			return { from, step: ((delay + swing * sin1(this.turns[k])) * sr - from) / (end - start), gl, gr };
		});
		for (let i = start; i < end; i++) {
			line[this.w & 4095] = (dl[i] + dr[i]) * 0.5;
			let l = dl[i] * plain;
			let r = dr[i] * plain;
			for (const c of at) {
				const d = c.from;
				const j = d | 0;
				const x = d - j;
				const y = (line[(this.w - j) & 4095] * (1 - x) + line[(this.w - j - 1) & 4095] * x) * wet;
				l += y * c.gl;
				r += y * c.gr;
				c.from += c.step;
			}
			L[i] += l;
			R[i] += r;
			this.w = (this.w + 1) & 0xffffff;
		}
	}
}

// Abyss: one low tone that is always there and never still. Its first few harmonics
// lean on each other at three slow rates of the base. A narrow place in the tone, a
// throat, moves from one harmonic to another every ten or twenty seconds, fades while
// it moves, and is heard only in the space. Under it all, a noise too low to have a
// name. After the drones of Low Pass and Sieve.

import { PolyEngine, Voice, withHall } from '../poly.js';
import { Noise, SVF, clamp, lerp, panGains, sin1 } from '../core.js';
import { instrumentDefaults } from '../../../js/instruments.js';
import { Flutter, Swell, readWave, waveTable } from '../waves.js';

const CHUNK = 32;
// [ratio, level, which sway it follows, side]; under 41 Hz the octave carries the tone.
const TONES = [
	[1, 0.5, 0, 0],
	[1.0012, 0.12, 1, 0],
	[2, 0.16, 2, -0.3],
	[2.0017, 0.05, 0, 0.3],
	[3, 0.05, 0, 0.35],
	[4, 0.03, 1, 0],
];
const LOW = [0.275, 0.066, 0.4, 0.16, 0.05, 0.03];
const SWAYS = [7, 9, 5];
const PATHS = [-2, -1, 1, 1, 2, 3];

class AbyssVoice extends Voice {
	constructor(sr, engine, seed) {
		super();
		this.sr = sr;
		this.engine = engine;
		this.noise = new Noise(seed);
		this.env = new Swell(sr);
		this.shake = new Flutter(sr, seed ^ 0x51ed, 0.7);
		this.p = new Float64Array(TONES.length);
		this.pl = new Float32Array(TONES.length);
		this.pr = new Float32Array(TONES.length);
		this.g = new Float32Array(TONES.length);
		this.sway = new Float64Array(SWAYS.length);
		this.f = [new SVF(), new SVF(), new SVF(), new SVF()];
		this.slow = 0;
		this.throatPhase = 0;
		this.vel = 0;
		this.last = 0;
		this.brown = 0;
	}

	level() {
		return this.env.value * this.vel;
	}

	start(freq, vel) {
		const p = this.engine.params;
		if (!this.active) {
			for (let k = 0; k < TONES.length; k++) this.p[k] = this.noise.unit();
			for (let k = 0; k < SWAYS.length; k++) this.sway[k] = this.noise.unit();
			for (const f of this.f) f.reset();
			this.env.value = 0;
			this.last = 0;
			this.brown = 0;
			this.slow = this.noise.unit();
			this.harmonic = 5 + Math.floor(this.noise.unit() * 3);
			this.throat = freq * this.harmonic;
			this.wait = 3 + this.noise.unit() * 5;
			this.open = 0;
			this.want = 0.5;
		} else this.throat *= freq / this.freq;
		this.freq = freq;
		this.vel = vel;
		this.env.set(p.attack, p.release);
		this.env.start();
	}

	release() {
		this.env.set(this.engine.params.attack, this.engine.params.release);
		this.env.leave();
	}

	render(L, R, start, end) {
		const { engine, sr, noise, f } = this;
		const { params: p, hallL, hallR } = engine;
		const base = engine.ctx.base || 48;
		const { freq } = this;
		const deep = freq < 41;
		const low = waveTable('sub', freq, sr);
		const upper = waveTable('hum', freq * 2, sr);
		const throat = waveTable('throat', freq, sr);
		for (let k = 0; k < TONES.length; k++) [this.pl[k], this.pr[k]] = panGains(TONES[k][3] * p.width * 1.4);
		for (let from = start; from < end; ) {
			const n = Math.min(CHUNK, end - from);
			const dt = n / sr;
			const level = this.env.step(n) * this.vel * 0.62;
			const step = (level - this.last) / n;
			for (let k = 0; k < SWAYS.length; k++) this.sway[k] = (this.sway[k] + ((base * SWAYS[k]) / 4096) * dt * (0.4 + p.motion * 1.2)) % 1;
			this.slow = (this.slow + 0.0048 * dt) % 1;
			const cut = clamp(freq * (2.4 + 6.5 * p.color) * (1 + 0.22 * p.motion * 2 * sin1(this.slow)), 60, 4000);
			f[0].set(cut, 0.78, sr);
			f[1].set(cut, 0.78, sr);
			// The throat goes to another harmonic, or closes for a while.
			this.wait -= dt * (0.5 + p.motion);
			if (this.wait <= 0) {
				this.harmonic = clamp(this.harmonic + PATHS[Math.floor(noise.unit() * 5.999)], 4, 12);
				this.wait = 9 + 15 * noise.unit();
				this.want = noise.unit() < 0.35 ? 0.08 : 0.45 + 0.55 * noise.unit();
			}
			this.throat += (freq * this.harmonic - this.throat) * (1 - Math.exp(-dt / 1.6));
			this.open += (this.want - this.open) * (1 - Math.exp(-dt / 3));
			f[2].set(clamp(this.throat, 80, sr * 0.4), 22, sr);
			f[3].set(140, 0.9, sr);
			for (let k = 0; k < TONES.length; k++) this.g[k] = (deep ? LOW[k] : TONES[k][1]) * (1 + 0.6 * p.motion * sin1(this.sway[TONES[k][2]]));
			const tg = this.open * p.throat * 0.3;
			const ng = p.rumble * 1.2 * (1 + 0.5 * this.shake.step());
			const inc = freq / sr;
			let g = this.last;
			for (let i = from; i < from + n; i++) {
				g += step;
				let a = 0;
				let b = 0;
				for (let k = 0; k < TONES.length; k++) {
					const y = readWave(k < 2 ? low : upper, this.p[k]) * this.g[k];
					a += y * this.pl[k];
					b += y * this.pr[k];
					this.p[k] += inc * TONES[k][0];
					this.p[k] -= this.p[k] | 0;
				}
				a = f[0].lp(a);
				b = f[1].lp(b);
				const y = f[2].bpNorm(readWave(throat, this.throatPhase)) * tg;
				this.throatPhase += inc;
				if (this.throatPhase >= 1) this.throatPhase -= 1;
				this.brown += 0.02 * (noise.next() - this.brown);
				const q = f[3].lp(this.brown) * ng;
				L[i] += (a + q + y * 0.12) * g;
				R[i] += (b + q + y * 0.12) * g;
				hallL[i] += y * g;
				hallR[i] += y * g;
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

export class AbyssEngine extends withHall(PolyEngine) {
	constructor(sr, ctx) {
		const voices = [];
		super(sr, ctx, voices, instrumentDefaults('abyss'));
		for (let i = 0; i < 6; i++) voices.push(new AbyssVoice(sr, this, 0x2b11 + i * 4409));
	}
}

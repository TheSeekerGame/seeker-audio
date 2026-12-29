// Strand: a bed that hangs still in the light. Every note is five copies of one tone, a
// beat or so apart in a whole second, not in cents, so they lean on each other in time
// with the song. Each ear has a copy of its own that leads there and only traces of the
// rest: very wide, and yet each side by itself hardly moves. A steep filter keeps the
// first two thousand hertz and little above. With `settle` it closes a while after the
// note has arrived, which turns the same tones into single far lamps.

import { PolyEngine, Voice } from '../poly.js';
import { Noise, SVF, clamp, sin1 } from '../core.js';
import { instrumentDefaults } from '../../../js/instruments.js';
import { Swell, evenLevel, readWave, waveTable } from '../waves.js';

const CHUNK = 32;
const WAVES = { strands: 'strand', hollow: 'hollow', glass: 'octaves', lamp: 'lamp' };
// How far each copy stands from the pitch, in sixteenths of the base per second: the
// leader on the left, on the right, the middle, and a trace for each side.
const APART = [-0.5, 0.56, 0.03, 0.93, -1.12];
// Slow movements of the filter, as fractions of the base.
const TURNS = [1 / 512, 1 / 352];

class StrandVoice extends Voice {
	constructor(sr, engine, seed) {
		super();
		this.sr = sr;
		this.engine = engine;
		this.noise = new Noise(seed);
		this.env = new Swell(sr);
		this.f = [new SVF(), new SVF(), new SVF(), new SVF()];
		this.p = new Float64Array(APART.length);
		this.inc = new Float64Array(APART.length);
		this.turn = new Float64Array(TURNS.length);
		this.vel = 0;
		this.last = 0;
		this.life = 0;
	}

	level() {
		return this.active ? this.env.value * this.vel : 0;
	}

	start(freq, vel) {
		const { params: p } = this.engine;
		if (!this.active) {
			for (let k = 0; k < APART.length; k++) this.p[k] = this.noise.unit();
			for (let k = 0; k < TURNS.length; k++) this.turn[k] = this.noise.unit();
			for (const f of this.f) f.reset();
			this.env.value = 0;
			this.last = 0;
		}
		this.freq = freq;
		this.vel = vel * evenLevel(freq) * 0.4;
		this.life = 0;
		// A note shorter than its swell still arrives.
		const hold = this.gate ? this.gate / this.sr : 16;
		this.rise = Math.min(p.attack, Math.max(0.02, hold * 0.9));
		this.env.set(this.rise, p.release);
		this.env.start();
	}

	release() {
		this.env.set(this.rise, this.engine.params.release);
		this.env.leave();
	}

	render(L, R, start, end) {
		const { engine, sr, env, f, p: phase, inc } = this;
		const { params: p } = engine;
		const base = engine.ctx.base || 48;
		const table = waveTable(WAVES[p.tone] || 'strand', this.freq * 1.05, sr);
		const apart = (base / 16) * (0.15 + 1.5 * p.spread);
		for (let k = 0; k < APART.length; k++) inc[k] = (this.freq + APART[k] * apart) / sr;
		// From one tone in the middle to one for each ear.
		const own = 0.78 * Math.sqrt(p.width);
		const mid = Math.sqrt(Math.max(0, 0.68 - own * own));
		const trace = 0.05 + 0.13 * p.spread;
		const top = 480 * 2 ** (p.color * 3);
		for (let from = start; from < end; ) {
			const n = Math.min(CHUNK, end - from);
			this.life += n / sr;
			for (let k = 0; k < TURNS.length; k++) this.turn[k] = (this.turn[k] + (base * TURNS[k] * n) / sr) % 1;
			const settled = 1 - Math.exp(-Math.max(0, this.life - this.rise * 0.6) / 1.6);
			const cut = top * 2 ** (-2.6 * p.settle * settled);
			const sway = 0.5 * p.motion;
			const cl = clamp(Math.max(cut * 2 ** (sway * sin1(this.turn[0])), this.freq * 1.1), 120, sr * 0.4);
			const cr = clamp(Math.max(cut * 2 ** (sway * sin1(this.turn[1])), this.freq * 1.1), 120, sr * 0.4);
			f[0].set(cl, 0.54, sr);
			f[1].set(cl, 1.1, sr);
			f[2].set(cr, 0.54, sr);
			f[3].set(cr, 1.1, sr);
			const level = env.step(n) * this.vel;
			const step = (level - this.last) / n;
			let g = this.last;
			for (let i = from; i < from + n; i++) {
				g += step;
				const c = readWave(table, phase[2]) * mid;
				const l = readWave(table, phase[0]) * own + c + readWave(table, phase[3]) * trace;
				const r = readWave(table, phase[1]) * own + c + readWave(table, phase[4]) * trace;
				for (let k = 0; k < 5; k++) {
					phase[k] += inc[k];
					if (phase[k] >= 1) phase[k] -= 1;
				}
				L[i] += f[1].lp(f[0].lp(l)) * g;
				R[i] += f[3].lp(f[2].lp(r)) * g;
			}
			this.last = level;
			from += n;
			if (!env.stage) {
				this.active = false;
				break;
			}
		}
	}
}

export class StrandEngine extends PolyEngine {
	constructor(sr, ctx) {
		const voices = [];
		super(sr, ctx, voices, instrumentDefaults('strand'));
		for (let i = 0; i < 10; i++) voices.push(new StrandVoice(sr, this, 0x57a1 + i * 3191));
	}
}

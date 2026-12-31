// Saws: a few saws a little apart, each note cut off where it ends. Short, they are the
// line that runs through a night of music: no click and no ring, only a filter that
// falls in a twentieth of a second and a detuning that keeps equal notes from being the
// same. Long, they are the bed under it. The filter also makes the song's journeys:
// where the kick leaves it closes, and it is open again by the time the kick is back.

import { PolyEngine, Voice } from '../poly.js';
import { Noise, SVF, clamp, polyBlep } from '../core.js';
import { instrumentDefaults } from '../../../js/instruments.js';
import { evenLevel, readWave, waveTable } from '../waves.js';

const CHUNK = 32;
// Where each copy stands between the lowest and the highest, and in which ear.
const PLACES = [-1, 1 / 3, -1 / 3, 1];
const COPIES = PLACES.length;
const TABLES = { hollow: 'hollow', glass: 'octaves', soft: 'soft' };
// How far the filter closes at the start of a journey, in octaves.
const FAR = 3.2;

const reach = (seconds, sr) => 1 - Math.exp(-1 / (Math.max(seconds, 0.0004) * sr));

class SawsVoice extends Voice {
	constructor(sr, engine, seed) {
		super();
		this.sr = sr;
		this.engine = engine;
		this.noise = new Noise(seed);
		this.low = [new SVF(), new SVF()];
		this.high = [new SVF(), new SVF()];
		this.p = new Float64Array(COPIES);
		this.inc = new Float64Array(COPIES);
		this.vel = 0;
		// The swell in, the fall to the body, and the end of the note.
		this.rise = 0;
		this.fall = 0;
		this.end = 1;
		this.bright = 0;
	}

	level() {
		return this.active ? this.rise * this.end * this.vel : 0;
	}

	start(freq, vel) {
		const { params: p } = this.engine;
		if (!this.active) {
			for (let k = 0; k < COPIES; k++) this.p[k] = this.noise.unit();
			for (const f of [...this.low, ...this.high]) f.reset();
			this.rise = 0;
		}
		// A voice taken from a note that is leaving swells from where that one was.
		else this.rise *= this.end;
		this.freq = freq;
		this.vel = vel * evenLevel(freq) * 0.3;
		this.fall = 1;
		this.end = 1;
		this.bright = p.stray * 1.6 * this.noise.next();
	}

	release() {}

	render(L, R, start, end) {
		const { engine, sr, p: phase, inc, freq } = this;
		const { params: p } = engine;
		const table = TABLES[p.wave] ? waveTable(TABLES[p.wave], freq * 1.05, sr) : null;
		const apart = 3 + 57 * p.spread ** 1.3;
		for (let k = 0; k < COPIES; k++) inc[k] = (freq * 2 ** ((apart * PLACES[k]) / 1200)) / sr;
		const near = Math.sqrt(0.5 + 0.5 * p.width);
		const far = Math.sqrt(0.5 - 0.5 * p.width);
		const up = reach(p.attack / 2.5, sr);
		const down = Math.exp(-1 / (p.decay * sr));
		const out = Math.exp(-1 / ((p.release / 3) * sr));
		const rest = 340 * 2 ** (p.color * 4.6) * 2 ** (this.bright - FAR * p.journey * (1 - (engine.ctx.open ?? 1)));
		const [ll, lr] = this.low;
		const [hl, hr] = this.high;
		const hp = Math.min(190, freq * 0.6);
		hl.set(hp, 0.6, sr);
		hr.set(hp, 0.6, sr);
		const { body } = p;
		const loud = table ? 0.85 : 1;
		let { rise, fall, end: tail } = this;
		for (let from = start; from < end; ) {
			const to = Math.min(end, from + CHUNK);
			const cut = clamp(Math.max(rest * 2 ** (p.bite * 3.6 * fall), freq * 1.02), 90, sr * 0.42);
			ll.set(cut, 0.78, sr);
			lr.set(cut, 0.78, sr);
			for (let i = from; i < to; i++) {
				let l = 0;
				let r = 0;
				for (let k = 0; k < COPIES; k++) {
					let x = phase[k];
					const y = table ? readWave(table, x) : 2 * x - 1 - polyBlep(x, inc[k]);
					x += inc[k];
					phase[k] = x >= 1 ? x - 1 : x;
					if (k & 1) {
						l += y * far;
						r += y * near;
					} else {
						l += y * near;
						r += y * far;
					}
				}
				rise += (1.002 - rise) * up;
				if (rise > 1) rise = 1;
				fall *= down;
				if (this.released) tail *= out;
				const g = rise * (body + (1 - body) * fall) * tail * this.vel * loud;
				L[i] += hl.hp(ll.lp(l)) * g;
				R[i] += hr.hp(lr.lp(r)) * g;
			}
			from = to;
		}
		this.rise = rise;
		this.fall = fall;
		this.end = tail;
		if (tail < 1e-4) this.active = false;
	}
}

export class SawsEngine extends PolyEngine {
	constructor(sr, ctx) {
		const voices = [];
		super(sr, ctx, voices, instrumentDefaults('saws'));
		for (let i = 0; i < 10; i++) voices.push(new SawsVoice(sr, this, 0x5a35 + i * 2917));
	}
}

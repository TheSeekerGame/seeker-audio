// Pluck: a complex oscillator behind a low-pass gate, after Don Buchla. The gate
// is a vactrol: one slow light-sensitive control opens the level and the
// brightness together, so a note starts bright, darkens first, and then fades,
// the way struck things do. Its decay slows as it falls, which leaves a soft
// tail. Four oscillators: a folded sine, two-sine FM, a formant burst locked to
// the pitch, and a thin pulse.

import { PolyEngine, Voice } from '../poly.js';
import { SVF, Folder, Noise, clamp, lerp, panGains, sin1, polyBlep } from '../core.js';
import { instrumentDefaults } from '../../../js/instruments.js';

const HARMONICS = { '1/2': 0.5, 1: 1, 2: 2, 3: 3, 5: 5, 7: 7, 9: 9 };
const INV_TAU = 1 / (2 * Math.PI);

class PluckVoice extends Voice {
	constructor(sr, engine, seed) {
		super();
		this.sr = sr;
		this.engine = engine;
		this.noise = new Noise(seed);
		this.folder = new Folder();
		this.lp = new SVF();
		this.lp2 = new SVF();
		this.light = 0;
		this.target = 0;
		this.p1 = 0;
		this.p2 = 0;
		this.click = 0;
		this.count = 0;
		this.vel = 0;
		this.pl = 0.7;
		this.pr = 0.7;
	}

	level() {
		return this.light * this.vel;
	}

	start(freq, vel) {
		const p = this.engine.params;
		const sr = this.sr;
		this.freq = freq;
		this.vel = vel;
		this.model = p.model;
		this.ratio = HARMONICS[p.harmonic] || 1;
		if (!this.active) {
			this.p1 = 0;
			this.p2 = 0;
			this.light = 0;
			this.lp.reset();
			this.lp2.reset();
			this.folder.reset();
		}
		this.lit = Math.round(sr * lerp(0.004, 0.0012, p.snap));
		this.count = 0;
		this.age = 0;
		this.rise = 1 - Math.exp(-1 / (lerp(0.0035, 0.0006, p.snap) * sr));
		// The vactrol falls quickly while bright and ever more slowly as it dims.
		const t = p.decay * clamp((260 / freq) ** 0.28, 0.5, 1.7);
		this.fall = 1 / (t * 0.3 * sr);
		this.click = p.snap * vel * 0.32;
		this.clickMul = Math.exp(-1 / (0.0011 * sr));
		const spread = this.engine.nextPan() * p.width;
		[this.pl, this.pr] = panGains(clamp(spread, -1, 1));
	}

	release() {
		const p = this.engine.params;
		this.fall *= lerp(5, 1, p.ring);
	}

	render(L, R, start, end) {
		const p = this.engine.params;
		const sr = this.sr;
		const inc = this.freq / sr;
		const inc2 = Math.min(0.42, inc * this.ratio);
		const timbre = p.timbre * (0.6 + this.vel * 0.5);
		const track = clamp((900 / this.freq) ** 0.35, 0.35, 1.5);
		const q = 0.62 + p.resonance * 3.4;
		const level = this.vel * 0.42;
		let { light, p1, p2, click } = this;
		for (let i = start; i < end; i++) {
			if (this.age < this.lit) {
				light += (1.12 - light) * this.rise;
				if (light > 1) light = 1;
			} else light -= light * this.fall * (0.32 + 2.1 * light);
			this.age++;
			if (this.count-- <= 0) {
				this.count = 8;
				// Brightness follows the light much faster than level does.
				const open = light * light;
				const fc = this.freq * (0.9 + (3 + p.bright * 26) * open * track);
				this.lp.set(clamp(fc, 40, sr * 0.44), q, sr);
				this.lp2.set(clamp(fc * 1.7, 60, sr * 0.44), 0.6, sr);
			}
			let y;
			const m = sin1(p2);
			if (this.model === 'fold') {
				// Folding deepens with the light, so overtones die before the note does.
				const depth = 0.2 + timbre * 1.25 * light;
				y = this.folder.process(sin1(p1) * depth + m * 0.1 * timbre) * 0.95;
			} else if (this.model === 'fm') {
				let c = p1 + m * (0.25 + timbre * 4.2 * light) * INV_TAU;
				c -= Math.floor(c);
				y = sin1(c);
			} else if (this.model === 'formant') {
				// A sine burst restarted every cycle: vowels and glass from one formula.
				const r = this.ratio * (1 + timbre * 6 * (0.4 + 0.6 * light)) + 1;
				let c = p1 * Math.min(r, 0.42 / inc);
				c -= Math.floor(c);
				const w = 1 - p1;
				y = sin1(c) * w * w * 1.5 + sin1(p1) * 0.4;
			} else {
				const w = 0.5 - timbre * 0.42;
				let b = p1 + w;
				if (b >= 1) b -= 1;
				y = (2 * p1 - 1 - polyBlep(p1, inc) - (2 * b - 1 - polyBlep(b, inc))) * 0.7 + m * 0.12;
			}
			p1 += inc;
			if (p1 >= 1) p1 -= 1;
			p2 += inc2;
			if (p2 >= 1) p2 -= 1;
			if (click > 1e-5) {
				y += this.noise.next() * click;
				click *= this.clickMul;
			}
			y = this.lp2.lp(this.lp.lp(y)) * light * level;
			L[i] += y * this.pl;
			R[i] += y * this.pr;
		}
		this.light = light;
		this.p1 = p1;
		this.p2 = p2;
		this.click = click;
		if (light < 2e-4 && this.age > this.lit) this.active = false;
	}
}

export class PluckEngine extends PolyEngine {
	constructor(sr, ctx) {
		const voices = [];
		super(sr, ctx, voices, instrumentDefaults('pluck'));
		for (let i = 0; i < 12; i++) voices.push(new PluckVoice(sr, this, 0x91c4 + i * 613));
		this.turn = 0;
	}

	// Notes step around the stereo field in a pattern of five, so an arpeggio
	// never settles on one side.
	nextPan() {
		this.turn = (this.turn + 2) % 5;
		return (this.turn - 2) * 0.42;
	}
}

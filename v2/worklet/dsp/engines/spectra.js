// Spectra: long, wide, breathing tones read from tables made of hundreds of
// partials (js/audio/tables.js). Each voice reads a table from two places, one
// per side, and crossfades between the source's dark and bright spectrum. The
// expensive part happens once, off the audio thread, so a dense chord costs less
// than one voice of an ordinary synth.

import { PolyEngine, Voice } from '../poly.js';
import { Env, Noise, SVF, clamp, sin1 } from '../core.js';
import { instrumentDefaults } from '../../../js/instruments.js';
import { TABLE_SIZE, tableZone, tableId } from '../../../js/audio/tables.js';

const MASK = TABLE_SIZE - 1;

class SpectraVoice extends Voice {
	constructor(sr, engine, seed) {
		super();
		this.sr = sr;
		this.engine = engine;
		this.env = new Env(sr);
		this.noise = new Noise(seed);
		this.lp = [new SVF(), new SVF()];
		this.pos = 0;
		this.pos2 = 0;
		this.lfo = (seed % 991) / 991;
		this.lfo2 = (seed % 787) / 787;
		this.vel = 0;
		this.layer = 0;
		this.pan = 0;
	}

	level() {
		return this.env.value * this.vel;
	}

	start(freq, vel) {
		const p = this.engine.params;
		if (!this.active) {
			this.pos = this.noise.unit() * TABLE_SIZE;
			this.pos2 = this.noise.unit() * TABLE_SIZE;
			for (const f of this.lp) f.reset();
			this.mix = -1;
		}
		this.freq = freq;
		this.vel = vel;
		this.zone = tableZone(freq);
		// Low notes sit in the middle; higher ones spread.
		this.pan = this.noise.next() * 0.3 * p.width * clamp(Math.log2(freq / 90), 0, 1);
		this.env.set(p.attack, 1.5, 0.88, p.release);
		this.env.trigger();
	}

	release() {
		const p = this.engine.params;
		this.env.set(p.attack, 1.5, 0.88, p.release);
		this.env.release();
	}

	render(L, R, start, end) {
		const p = this.engine.params;
		const ctx = this.engine.ctx;
		const sr = this.sr;
		const n = end - start;
		const table = ctx.sources.get(tableId(p.source, this.zone));
		if (!table) {
			// Its table is still being made: keep time so the note joins in place.
			for (let i = start; i < end; i++) this.env.next();
			if (!this.env.active) this.active = false;
			return;
		}
		const base = ctx.base || 48;
		this.lfo += (base / 512 / sr) * n;
		if (this.lfo >= 1) this.lfo -= 1;
		this.lfo2 += ((base * 3) / 2048 / sr) * n;
		if (this.lfo2 >= 1) this.lfo2 -= 1;
		const dark = table.data;
		const bright = table.right;
		const inc = ((this.freq / table.rootHz) * table.sr) / sr;
		// Colour drifts with the voice's own slow wave and opens as the note swells.
		const wave = sin1(this.lfo);
		const target = clamp(p.color + p.motion * 0.34 * wave + (this.env.value - 0.5) * 0.12 + (this.vel - 0.7) * 0.2, 0, 1);
		let mix = this.mix < 0 ? target : this.mix;
		const dm = (target - mix) / n;
		const cutoff = clamp(220 * 2 ** (p.cutoff * 6.4) * (this.freq / 220) ** 0.35 * 2 ** (p.motion * 0.9 * sin1(this.lfo2) + this.env.value * 0.7 - 0.3), 80, sr * 0.42);
		const [fl, fr] = this.lp;
		fl.set(cutoff, 0.62, sr);
		fr.set(cutoff * 1.04, 0.62, sr);
		const level = this.vel * 0.62;
		const gl = level * (1 - this.pan);
		const gr = level * (1 + this.pan);
		const cross = 1 - p.width;
		// The second reading is an octave or a fifth above, quietly.
		const upper = p.halo * 0.5;
		const inc2 = inc * (p.interval === '3/2' ? 1.5 : p.interval === '7/4' ? 1.75 : p.interval === '1/2' ? 0.5 : 2);
		let pos = this.pos;
		let pos2 = this.pos2;
		const env = this.env;
		for (let i = start; i < end; i++) {
			const k = pos | 0;
			const f = pos - k;
			const j = (k + 48611) & MASK;
			const a = dark[k] + (dark[k + 1] - dark[k]) * f;
			const b = bright[k] + (bright[k + 1] - bright[k]) * f;
			const c = dark[j] + (dark[j + 1] - dark[j]) * f;
			const d = bright[j] + (bright[j + 1] - bright[j]) * f;
			let l = a + (b - a) * mix;
			let r = c + (d - c) * mix;
			if (upper > 0.01) {
				const q = pos2 | 0;
				const g = pos2 - q;
				const o = (q + 71993) & MASK;
				l += (dark[q] + (dark[q + 1] - dark[q]) * g) * upper;
				r += (dark[o] + (dark[o + 1] - dark[o]) * g) * upper;
				pos2 += inc2;
				if (pos2 >= TABLE_SIZE) pos2 -= TABLE_SIZE;
			}
			mix += dm;
			pos += inc;
			if (pos >= TABLE_SIZE) pos -= TABLE_SIZE;
			const e = env.next();
			const mono = (l + r) * 0.5 * cross;
			L[i] += fl.lp(l * p.width + mono) * e * gl;
			R[i] += fr.lp(r * p.width + mono) * e * gr;
		}
		this.pos = pos;
		this.pos2 = pos2;
		this.mix = mix;
		if (!env.active) this.active = false;
	}
}

export class SpectraEngine extends PolyEngine {
	constructor(sr, ctx) {
		const voices = [];
		super(sr, ctx, voices, instrumentDefaults('spectra'));
		for (let i = 0; i < 12; i++) voices.push(new SpectraVoice(sr, this, 0x5bec + i * 2731));
	}
}

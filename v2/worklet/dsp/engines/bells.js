// Modal synthesis: something strikes, brushes, or bows an object, and the object
// rings in its own modes. Each material is a list of modes: ratios, levels, and
// how long each lasts. Some of them (bell, prism, kalimba) have modes that are
// themselves ratios of the tuning, so their whole spectrum is in the scale.

import { PolyEngine, Voice } from '../poly.js';
import { Noise, SVF, Env, clamp, lerp, panGains } from '../core.js';
import { instrumentDefaults } from '../../../js/instruments.js';
import { foldValue } from '../../../js/tuning.js';

const MAX_MODES = 12;

const MATERIALS = {
	wood: { ratios: [1, 4, 10, 16, 3], amps: [1, 0.5, 0.2, 0.06, 0.05], decays: [1, 0.35, 0.14, 0.06, 0.3], scale: 0.35, level: 1.3 },
	metal: { ratios: [1, 4, 10, 2, 7], amps: [1, 0.32, 0.12, 0.05, 0.04], decays: [1, 0.5, 0.25, 0.7, 0.3], scale: 1, level: 1.2 },
	glass: { ratios: [1, 2.756, 5.404, 8.933, 13.34], amps: [1, 0.45, 0.3, 0.16, 0.08], decays: [1, 0.6, 0.4, 0.28, 0.18], scale: 0.8, level: 1.1 },
	bell: {
		ratios: [0.5, 1, 19 / 16, 3 / 2, 2, 21 / 8, 3, 4, 6],
		amps: [0.4, 1, 0.5, 0.3, 0.6, 0.25, 0.2, 0.14, 0.07],
		decays: [1.6, 1, 0.75, 0.6, 0.55, 0.4, 0.35, 0.25, 0.15],
		scale: 1.2,
		level: 1,
	},
	bowl: { ratios: [1, 1.0035, 2.71, 2.722, 5.1, 8.3], amps: [0.7, 0.7, 0.45, 0.45, 0.25, 0.12], decays: [1, 1, 0.7, 0.7, 0.45, 0.3], scale: 1.6, level: 1 },
	// A thumb piano: a pure reed, its short upper mode, and the box under it.
	kalimba: { ratios: [1, 1.002, 6, 17.5, 0.5], amps: [0.8, 0.35, 0.16, 0.06, 0.12], decays: [1, 1.2, 0.16, 0.06, 0.12], scale: 0.42, level: 1.3 },
	// A steel shell tuned to octave and twelfth, the two sides beating slowly.
	handpan: { ratios: [1, 1.0016, 2, 2.003, 3, 3.004, 5.02], amps: [0.9, 0.5, 0.42, 0.3, 0.24, 0.15, 0.05], decays: [1, 1.1, 0.7, 0.72, 0.45, 0.46, 0.2], scale: 0.7, level: 1.15 },
	// A long suspended tube. The note is heard an octave under its strongest modes.
	tube: { ratios: [1, 2.02, 3.02, 4.05, 5.1, 6.2, 7.32], amps: [0.42, 1, 0.8, 0.5, 0.3, 0.18, 0.1], decays: [1.2, 1, 0.8, 0.62, 0.45, 0.34, 0.25], scale: 1.1, level: 0.95 },
	// Bronze: a deep, dense cluster whose upper modes arrive late when bowed.
	gong: { ratios: [0.5, 1, 1.006, 1.498, 1.68, 2.01, 2.52, 2.97, 3.6, 4.49, 5.9], amps: [0.7, 1, 0.6, 0.55, 0.4, 0.45, 0.35, 0.3, 0.2, 0.16, 0.1], decays: [1.4, 1, 1, 0.8, 0.7, 0.7, 0.55, 0.5, 0.4, 0.3, 0.2], scale: 2, level: 0.85 },
	// Modes taken from the song's own palette, a chord frozen into one object.
	prism: { palette: true, amps: [1, 0.5, 0.42, 0.36, 0.3, 0.24, 0.2, 0.16, 0.12], decays: [1, 0.8, 0.7, 0.62, 0.55, 0.48, 0.4, 0.34, 0.28], scale: 1, level: 1 },
};
export const BELL_MATERIALS = Object.keys(MATERIALS);

const PRISM = new Float32Array(9);
function prismRatios(palette) {
	const list = palette.length > 1 ? palette.filter((h) => h !== 1) : [3];
	PRISM[0] = 1;
	for (let k = 1; k < 9; k++) PRISM[k] = foldValue(list[(k - 1) % list.length]) * 2 ** (1 + Math.floor((k - 1) / 2));
	return PRISM;
}

const EXCITE = new Float32Array(128);

class BellVoice extends Voice {
	constructor(sr, engine, seed) {
		super();
		this.sr = sr;
		this.engine = engine;
		this.noise = new Noise(seed);
		const f32 = () => new Float32Array(MAX_MODES);
		this.count = 0;
		this.a1 = new Float64Array(MAX_MODES);
		this.a2 = new Float64Array(MAX_MODES);
		this.g = f32();
		this.y1 = new Float64Array(MAX_MODES);
		this.y2 = new Float64Array(MAX_MODES);
		this.pl = f32();
		this.pr = f32();
		this.cosw = f32();
		this.t60 = f32();
		this.pulsePos = 0;
		this.pulseLen = 0;
		this.pulseAmp = 0;
		this.clickLen = 0;
		this.clickAmp = 0;
		this.energy = 0;
		this.bow = new Env(sr);
		this.rub = new SVF();
		this.rubPhase = 0;
		this.exciter = 'mallet';
	}

	level() {
		return this.energy;
	}

	start(freq, vel) {
		const p = this.engine.params;
		const sr = this.sr;
		const mat = MATERIALS[p.material] || MATERIALS.bell;
		const ratios = mat.palette ? prismRatios(this.engine.ctx.palette || [1, 3]) : mat.ratios;
		const retune = Math.abs(freq - this.freq) > 0.01 || !this.active;
		this.freq = freq;
		this.vel = vel;
		this.exciter = p.exciter || 'mallet';
		const bowed = this.exciter === 'bow';
		const tilt = lerp(-1.3, 0.25, p.tone) - (bowed ? 0.25 : 0);
		const posRatio = lerp(0.08, 0.5, p.position);
		const damp = 0.5 + p.damping * 1.6;
		const width = p.width;
		// The first modes lean a little off centre, by note, so chords open up.
		const lean = clamp(Math.log2(freq / 380) * 0.3, -0.5, 0.5) * width;

		let count = 0;
		let energy = 0;
		for (let m = 0; m < ratios.length && count < MAX_MODES; m++) {
			const f = freq * ratios[m];
			if (f > sr * 0.42 || f < 20) continue;
			let amp = mat.amps[m] * Math.max(ratios[m], 1) ** tilt;
			amp *= 0.4 + 0.6 * Math.abs(Math.sin(Math.PI * (m + 1) * posRatio));
			const w = (2 * Math.PI * f) / sr;
			const t60 = Math.max(0.03, p.decay * mat.scale * mat.decays[m] ** damp * clamp((220 / freq) ** 0.25, 0.6, 1.6));
			const r = Math.exp(-6.907755 / (t60 * sr));
			this.cosw[count] = Math.cos(w);
			this.t60[count] = t60;
			this.a1[count] = 2 * r * Math.cos(w);
			this.a2[count] = r * r;
			this.g[count] = Math.sin(w) * amp;
			const pan = clamp(lean + (m % 2 === 0 ? -1 : 1) * width * 0.6 * Math.min(1, m / 2), -1, 1);
			const [gl, gr] = panGains(pan);
			this.pl[count] = gl;
			this.pr[count] = gr;
			if (retune) {
				this.y1[count] = 0;
				this.y2[count] = 0;
			}
			energy += amp * amp;
			count++;
		}
		this.count = count;
		const norm = (mat.level * 0.32) / Math.sqrt(Math.max(energy, 1e-6));
		for (let m = 0; m < count; m++) this.g[m] *= norm;

		// A half-sine mallet pulse of unit area. Its width scales with the period,
		// so a soft mallet rounds off upper partials on every note.
		const hardness = clamp(p.hardness * 0.8 + vel * 0.25, 0, 1);
		this.hardness = hardness;
		this.pulsePos = 0;
		if (bowed) {
			this.pulseLen = this.clickLen = 0;
			this.bow.set(lerp(0.9, 0.12, hardness), 0.6, 0.8, 0.5);
			this.bow.trigger();
			this.rub.set(clamp(freq * lerp(1.6, 7, hardness), 80, sr * 0.4), 0.6, sr);
			// A long ring stores more of the bow, so it needs less.
			this.rubLevel = (vel * 0.5) / Math.sqrt(sr * Math.min(3, p.decay * mat.scale)) / Math.max(0.25, Math.sqrt((2 * Math.PI * freq) / sr)) ** 0.5;
		} else {
			const brush = this.exciter === 'brush';
			const periods = lerp(0.9, 0.06, hardness);
			this.pulseLen = Math.round(clamp((periods * sr) / freq, 2, sr * 0.012));
			this.pulseAmp = (vel * Math.PI * (brush ? 0.35 : 1)) / (2 * this.pulseLen);
			this.clickLen = Math.round(sr * (brush ? lerp(0.05, 0.02, hardness) : 0.0009));
			this.clickAmp = brush ? vel * (0.02 + hardness * 0.03) : vel * hardness * hardness * 0.07;
		}
		this.energy = 1;
	}

	release() {
		const p = this.engine.params;
		if (this.exciter === 'bow') this.bow.release();
		if (p.sustain >= 0.99) return;
		const sr = this.sr;
		const choke = lerp(0.06, 1, p.sustain * p.sustain);
		for (let m = 0; m < this.count; m++) {
			const t60 = Math.max(0.03, this.t60[m] * choke);
			const r = Math.exp(-6.907755 / (t60 * sr));
			this.a1[m] = 2 * r * this.cosw[m];
			this.a2[m] = r * r;
		}
	}

	render(L, R, start, end) {
		const n = end - start;
		const exc = EXCITE;
		let exciting = false;
		if (this.exciter === 'bow') {
			exciting = this.bow.active;
			if (exciting) {
				// Stick and slip: noise that grips once per cycle of the note.
				const inc = this.freq / this.sr;
				const g = this.rubLevel;
				for (let i = 0; i < n; i++) {
					this.rubPhase += inc;
					if (this.rubPhase >= 1) this.rubPhase -= 1;
					const grip = 1 - this.rubPhase;
					exc[i] = this.rub.lp(this.noise.next() * (0.35 + grip * grip * 1.3) + (grip - 0.5) * 0.4) * this.bow.next() * g;
				}
			}
		} else if (this.pulsePos < Math.max(this.pulseLen, this.clickLen)) {
			exciting = true;
			for (let i = 0; i < n; i++) {
				let x = 0;
				const k = this.pulsePos++;
				if (k < this.pulseLen) x = this.pulseAmp * Math.sin((Math.PI * (k + 0.5)) / this.pulseLen);
				if (k < this.clickLen) x += this.noise.next() * this.clickAmp * (1 - k / this.clickLen);
				exc[i] = x;
			}
		}

		let energy = 0;
		for (let m = 0; m < this.count; m++) {
			const a1 = this.a1[m];
			const a2 = this.a2[m];
			const g = this.g[m];
			const pl = this.pl[m];
			const pr = this.pr[m];
			let y1 = this.y1[m];
			let y2 = this.y2[m];
			if (exciting) {
				for (let i = 0; i < n; i++) {
					const y = a1 * y1 - a2 * y2 + g * exc[i];
					y2 = y1;
					y1 = y;
					L[start + i] += y * pl;
					R[start + i] += y * pr;
				}
			} else {
				for (let i = 0; i < n; i++) {
					const y = a1 * y1 - a2 * y2;
					y2 = y1;
					y1 = y;
					L[start + i] += y * pl;
					R[start + i] += y * pr;
				}
			}
			this.y1[m] = y1;
			this.y2[m] = y2;
			energy += Math.abs(y1) + Math.abs(y2);
		}
		this.energy = energy;
		if (!exciting && energy < 3e-5) {
			this.active = false;
			for (let m = 0; m < this.count; m++) {
				this.y1[m] = 0;
				this.y2[m] = 0;
			}
		}
	}
}

export class BellsEngine extends PolyEngine {
	constructor(sr, ctx) {
		const voices = [];
		super(sr, ctx, voices, instrumentDefaults('bells'));
		for (let i = 0; i < 14; i++) voices.push(new BellVoice(sr, this, 0x1234 + i * 977));
	}
}

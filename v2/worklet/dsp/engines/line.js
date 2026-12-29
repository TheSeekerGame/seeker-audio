// Line: one voice that goes from note to note without letting go. It slides, it
// breathes, it leans into long notes and only then begins to sing. Notes that
// follow each other closely are one gesture; a pause ends the breath.

import { PolyEngine, Voice, MAX_BLOCK } from '../poly.js';
import { Noise, SVF, clamp, sin1 } from '../core.js';
import { instrumentDefaults } from '../../../js/instruments.js';
import { Air, Flutter, Swell, addWave, waveTable, evenLevel, mouthAt, mouthLoudness } from '../waves.js';

const CHUNK = 32;
const VOICES = {
	hum: { wave: 'line', air: 0.7, cut: 1, level: 1 },
	reed: { wave: 'reed', air: 0.5, cut: 0.8, level: 0.8 },
	gut: { wave: 'gut', air: 0.35, cut: 0.7, level: 0.85, grip: 0.24 },
	mouth: { wave: 'voice', air: 0.6, cut: 1, level: 0.9, mouth: true },
	whistle: { wave: 'pure', air: 1.5, cut: 0, level: 1 },
};
export const LINE_VOICES = Object.keys(VOICES);

const TL = new Float32Array(CHUNK);
const TR = new Float32Array(CHUNK);
const mouth = [0, 0, 0];

class LineVoice extends Voice {
	constructor(sr, engine, seed) {
		super();
		this.sr = sr;
		this.engine = engine;
		this.env = new Swell(sr);
		this.noise = new Noise(seed);
		this.slow = new Flutter(sr, seed ^ 0x77e1, 4);
		this.f = Array.from({ length: 8 }, () => new SVF());
		this.n = [new SVF(), new SVF()];
		this.phase = [0, 0.37];
		this.pitch = 0;
		this.vib = 0;
		this.last = 0;
		this.held = 0;
		this.press = 0;
		this.vowel = 0.4;
		this.vowelTo = 0.4;
		this.vel = this.velTo = 0;
	}

	level() {
		return this.env.value * this.vel;
	}

	start(freq, vel) {
		const p = this.engine.params;
		const joined = this.active && this.env.value > 0.12;
		if (!joined) {
			// The first note of a breath starts a little under itself.
			this.pitch = Math.log2(freq * 0.985);
			this.env.value *= this.active ? 1 : 0;
			this.vel = vel;
			if (!this.active) {
				for (const f of [...this.f, ...this.n]) f.reset();
				this.last = 0;
			}
			this.press = 0.5;
		}
		this.freq = freq;
		this.velTo = vel;
		this.held = 0;
		this.span = Math.max(1, this.gate || this.sr);
		// Every note is another word.
		this.vowelTo = clamp(p.color * 0.8 + this.noise.next() * 0.3, 0, 0.95);
		this.env.set(p.attack, p.release);
		if (!joined || this.env.stage === 3) this.env.start();
	}

	release() {
		const p = this.engine.params;
		this.env.set(p.attack, p.release);
		this.env.leave();
	}

	render(L, R, start, end) {
		const { engine, sr, env } = this;
		const p = engine.params;
		const v = VOICES[p.voice] || VOICES.hum;
		const base = engine.ctx.base || 48;
		const { air } = engine;
		const mask = air.size - 1;
		const target = Math.log2(this.freq);
		const glide = 0.006 + p.slide * p.slide * 0.42;
		for (let from = start; from < end; ) {
			const n = Math.min(CHUNK, end - from);
			const e = env.step(n);
			const slow = this.slow.step();
			this.held += n;
			this.pitch += (target - this.pitch) * (1 - Math.exp(-n / (glide * sr)));
			this.vel += (this.velTo - this.vel) * (1 - Math.exp(-n / (0.09 * sr)));
			this.vowel += (this.vowelTo - this.vowel) * (1 - Math.exp(-n / (0.22 * sr)));
			// A long note is leaned into, and eased off before it ends.
			const x = Math.min(1, this.held / this.span);
			const lean = 0.55 + 0.45 * Math.sin(Math.PI * Math.min(1, 0.12 + x * 0.8));
			this.press += (lean - this.press) * (1 - Math.exp(-n / (0.16 * sr)));
			this.vib += (((base * 27) / 256) * n) / sr;
			if (this.vib >= 1) this.vib -= 1;
			const sing = p.vibrato * clamp((this.held / sr - 0.45) / 0.8, 0, 1);
			const freq = 2 ** (this.pitch + (sing * 17 * sin1(this.vib) + slow * 5 * p.drift) / 1200);
			const grip = v.grip ? 1 + slow * v.grip : 1 + slow * 0.12 * p.drift;
			const level = e * this.vel * this.press * grip * evenLevel(freq) * v.level * 0.34;
			const step = (level - this.last) / n;
			TL.fill(0, 0, n);
			TR.fill(0, 0, n);

			const table = waveTable(v.wave, freq, sr);
			const wide = p.width * 0.75;
			const near = Math.sqrt(1 - wide);
			const far = Math.sqrt(1 + wide);
			const tone = 1 - p.air * 0.55;
			this.phase[0] = addWave(table, this.phase[0], (freq * 2 ** (-3.5 / 1200)) / sr, TL, TR, far * tone * 0.72, near * tone * 0.72, n);
			this.phase[1] = addWave(table, this.phase[1], (freq * 2 ** (4 / 1200)) / sr, TL, TR, near * tone * 0.5, far * tone * 0.5, n);
			const f = this.f;
			if (v.mouth) {
				mouthAt(clamp(this.vowel + (e * this.press - 0.6) * 0.2, 0, 0.95), mouth);
				const trim = 1.5 / mouthLoudness(freq, mouth);
				for (let c = 0; c < 2; c++) {
					const T = c ? TR : TL;
					const o = c * 4;
					f[o].set(Math.max(240, freq * 1.15), 0.5, sr);
					f[o + 1].set(mouth[0], 2.4, sr);
					f[o + 2].set(mouth[1] * (c ? 1.03 : 1), 5, sr);
					f[o + 3].set(Math.max(freq * 1.7, 1000 * 2 ** (p.color * 1.8)), 0.6, sr);
					for (let k = 0; k < n; k++) {
						const y = T[k] * trim;
						T[k] = f[o + 3].lp(f[o].lp(y) * 0.5 + f[o + 1].bpNorm(y) * 0.95 + f[o + 2].bpNorm(y) * mouth[2]);
					}
				}
			} else if (v.cut) {
				const cut = clamp(Math.max(freq * 1.4, 520 * 2 ** (p.color * 3) * v.cut * (0.4 + 0.75 * e * this.press)), 120, sr * 0.4);
				f[0].set(cut, 0.6, sr);
				f[1].set(cut * 1.04, 0.6, sr);
				for (let k = 0; k < n; k++) {
					TL[k] = f[0].lp(TL[k]);
					TR[k] = f[1].lp(TR[k]);
				}
			}
			if (p.air > 0.01) {
				// Air that follows the pitch a moment late.
				const [a, b] = this.n;
				a.set(freq, 9, sr);
				b.set(freq * 1.003, 9, sr);
				const g = p.air * v.air * 4.2;
				const at = air.w + air.size - 900 - (engine.until - from);
				for (let k = 0; k < n; k++) {
					TL[k] += a.bpNorm(air.l[(at + k) & mask]) * g;
					TR[k] += b.bpNorm(air.r[(at + k) & mask]) * g;
				}
			}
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
}

export class LineEngine extends PolyEngine {
	constructor(sr, ctx) {
		const voices = [];
		super(sr, ctx, voices, instrumentDefaults('line'));
		voices.push(new LineVoice(sr, this, 0x11ae));
		this.air = new Air(0x3c5d);
		this.until = 0;
	}

	// One voice: whatever it was singing, it goes on from there.
	allocate() {
		return this.voices[0];
	}

	process(L, R, start, end) {
		if (end - start <= MAX_BLOCK && this.busy) {
			this.air.fill(end - start);
			this.until = end;
		}
		super.process(L, R, start, end);
	}
}

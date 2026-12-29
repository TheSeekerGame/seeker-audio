// Felt: strings struck softly, somewhere else in the building. Two strings to a
// note, a hair apart; a hammer so soft that there is no edge to it, only wood and
// cloth; a quick fall and then a long one. It can be prepared the way pianos have
// been since the thirties: a finger on the string's node, a bolt between the
// strings, paper laid across them. And it can be old, played back from a tape that
// is not quite steady.

import { PolyEngine, Voice } from '../poly.js';
import { Noise, SVF, clamp, decayCoef, lerp, panGains, sin1 } from '../core.js';
import { instrumentDefaults } from '../../../js/instruments.js';
import { Flutter, evenLevel } from '../waves.js';

const MODES = 14;
// Extra modes of a bolted string, against the note.
const BOLT = [2.41, 3.87, 5.34, 6.91];

class FeltVoice extends Voice {
	constructor(sr, engine, seed) {
		super();
		this.sr = sr;
		this.engine = engine;
		this.noise = new Noise(seed);
		const f64 = () => new Float64Array(MODES);
		const f32 = () => new Float32Array(MODES);
		this.c = f64();
		this.s = f64();
		this.w = f64();
		this.fast = f32();
		this.slow = f32();
		this.fastMul = f32();
		this.slowMul = f32();
		this.beat = f32();
		this.beatInc = f32();
		this.pl = f32();
		this.pr = f32();
		this.count = 0;
		this.amp = 0;
		this.cloth = new SVF();
		this.rattle = new SVF();
		this.damp = 1;
	}

	level() {
		return this.amp;
	}

	start(freq, vel) {
		const p = this.engine.params;
		const { sr } = this;
		this.freq = freq;
		this.vel = vel;
		const soft = 1 - p.hammer;
		const roll = lerp(340, 2600, p.color) * (0.7 + vel * 0.5);
		const touch = p.prepared === 'node 2' ? 2 : p.prepared === 'node 3' ? 3 : 1;
		const bolt = p.prepared === 'bolt';
		const lean = clamp(Math.log2(freq / 330) * 0.32, -0.55, 0.55) * p.width;
		const life = p.decay * clamp((260 / freq) ** 0.35, 0.5, 1.7);
		const level = vel * evenLevel(freq) * 0.42;
		let count = 0;
		let energy = 0;
		const add = (f, a, t, pan) => {
			if (count >= MODES || f > sr * 0.4 || a < 0.002) return;
			this.w[count] = (2 * Math.PI * f) / sr;
			// Each partial starts where it likes, so nothing clicks together.
			const phase = this.noise.unit() * 2 * Math.PI;
			this.c[count] = Math.cos(phase);
			this.s[count] = Math.sin(phase);
			this.fast[count] = a * 0.68;
			this.slow[count] = a * 0.32;
			energy += a * a;
			this.fastMul[count] = Math.exp(-1 / (t * 0.42 * sr));
			this.slowMul[count] = Math.exp(-1 / (t * 1.6 * sr));
			this.beat[count] = this.noise.unit();
			this.beatInc[count] = ((0.17 + count * 0.06) * (0.4 + p.strings * 2.4)) / sr;
			[this.pl[count], this.pr[count]] = panGains(clamp(pan, -1, 1));
			count++;
		};
		const partials = bolt ? 7 : 9;
		for (let n = 1; n <= partials * touch; n++) {
			const f = freq * n * Math.sqrt(1 + 0.00012 * n * n);
			let a = n ** -1.55 * Math.exp(-Math.max(0, f - 420) / roll);
			// A finger on a node leaves only what does not move there.
			if (touch > 1) a = n % touch ? a * 0.06 : a * touch ** 1.2;
			if (bolt) a *= n === 1 ? 0.8 : 0.55;
			add(f, a, (life * 0.55) / (1 + 0.4 * (n - 1)), lean + (n % 2 ? -1 : 1) * p.width * 0.35 * Math.min(1, n / 3));
		}
		if (bolt) BOLT.forEach((r, k) => add(freq * r * (1 + this.noise.next() * 0.012), (0.34 / (k + 1)) * Math.exp(-Math.max(0, freq * r - 900) / (roll * 1.6)), life * 0.2, lean + (k % 2 ? 0.5 : -0.5) * p.width));
		this.count = count;
		// Whatever the preparation takes away, the note is as loud as any other.
		const scale = level / Math.sqrt(energy || 1);
		for (let k = 0; k < count; k++) {
			this.fast[k] *= scale;
			this.slow[k] *= scale;
		}
		// The hammer: a slow start, cloth, and the wood it all hangs in.
		this.rise = 1 / ((0.0018 + soft * soft * 0.02) * sr);
		this.up = 0;
		this.clothAmp = vel * lerp(0.05, 0.2, p.felt) * (0.5 + p.hammer);
		this.clothMul = decayCoef(0.05 + 0.05 * soft, sr);
		this.cloth.reset();
		this.cloth.set(clamp(lerp(260, 1100, p.color) * (freq / 300) ** 0.3, 120, 2400), 0.8, sr);
		this.woodAmp = vel * p.felt * 0.16;
		this.woodMul = decayCoef(0.11, sr);
		this.woodInc = ((this.engine.ctx.base || 48) * 2) / sr;
		this.woodPhase = 0;
		this.paper = p.prepared === 'paper';
		this.swing = 0;
		this.swingInc = freq / sr;
		this.rattle.reset();
		this.rattle.set(clamp(freq * 7, 900, 5200), 1.6, sr);
		this.damp = 1;
		this.amp = vel;
		[this.gl, this.gr] = panGains(lean * 0.6);
	}

	release() {
		// Ring lets the strings go on; without it the dampers fall, softly.
		const ring = this.engine.params.ring;
		this.damp = ring > 0.98 ? 1 : Math.exp(-1 / (lerp(0.09, 2.6, ring * ring) * this.sr));
	}

	render(L, R, start, end) {
		const n = end - start;
		const bend = this.engine.bend;
		const damp = this.damp;
		const from = this.up;
		let top = 0;
		for (let k = 0; k < this.count; k++) {
			const w = this.w[k] * bend;
			const cw = Math.cos(w);
			const sw = Math.sin(w);
			let c = this.c[k];
			let s = this.s[k];
			let a = this.fast[k];
			let b = this.slow[k];
			const am = this.fastMul[k] * damp;
			const bm = this.slowMul[k] * damp;
			// The second string, as the slow beating it makes with the first.
			const depth = 0.3;
			const from0 = 1 - depth + depth * sin1(this.beat[k]);
			this.beat[k] = (this.beat[k] + this.beatInc[k] * n) % 1;
			const slope = (1 - depth + depth * sin1(this.beat[k]) - from0) / n;
			let g = from0;
			let up = from;
			const pl = this.pl[k];
			const pr = this.pr[k];
			for (let i = start; i < end; i++) {
				const c2 = c * cw - s * sw;
				s = s * cw + c * sw;
				c = c2;
				a *= am;
				b *= bm;
				g += slope;
				let y = s * (a + b) * g;
				if (up < 1) {
					up += this.rise;
					const u = up < 1 ? up : 1;
					y *= u * u * (3 - 2 * u);
				}
				L[i] += y * pl;
				R[i] += y * pr;
			}
			const mag = 1 / Math.sqrt(c * c + s * s);
			this.c[k] = c * mag;
			this.s[k] = s * mag;
			this.fast[k] = a;
			this.slow[k] = b;
			if (a + b > top) top = a + b;
		}
		this.up = Math.min(1, from + this.rise * n);
		if (this.clothAmp > 1e-5 || this.woodAmp > 1e-5) {
			let up = from;
			for (let i = start; i < end; i++) {
				up = up < 1 ? up + this.rise : 1;
				let y = this.cloth.bpNorm(this.noise.next()) * this.clothAmp * up + sin1(this.woodPhase) * this.woodAmp * up;
				this.clothAmp *= this.clothMul;
				this.woodAmp *= this.woodMul;
				this.woodPhase += this.woodInc;
				if (this.woodPhase >= 1) this.woodPhase -= 1;
				y *= 0.7;
				L[i] += y * this.gl;
				R[i] += y * this.gr;
			}
		}
		if (this.paper && top > 1e-4) {
			// Paper buzzes only where the string swings furthest.
			const g = (this.fast[0] + this.slow[0]) * 3.2;
			for (let i = start; i < end; i++) {
				const x = sin1(this.swing);
				this.swing += this.swingInc;
				if (this.swing >= 1) this.swing -= 1;
				const y = this.rattle.bpNorm(x > 0.5 ? this.noise.next() * (x - 0.5) * g : 0);
				L[i] += y * this.gl;
				R[i] += y * this.gr;
			}
		}
		this.amp = top;
		if (top < 3e-5 && this.clothAmp < 1e-5) this.active = false;
	}
}

export class FeltEngine extends PolyEngine {
	constructor(sr, ctx) {
		const voices = [];
		super(sr, ctx, voices, instrumentDefaults('felt'));
		for (let i = 0; i < 10; i++) voices.push(new FeltVoice(sr, this, 0x6e1f + i * 2203));
		this.flutter = new Flutter(sr, 0x4417, 1.4);
		this.bend = 1;
		this.count = 0;
	}

	process(L, R, start, end) {
		// The tape: a slow lean and a faster shiver, the same for every string.
		this.count += end - start;
		while (this.count >= 32) {
			this.count -= 32;
			this.flutter.step();
		}
		this.bend = 2 ** ((this.flutter.value * this.params.age * 16) / 1200);
		super.process(L, R, start, end);
	}
}

// Call: something with a throat, very far away. It begins a little under a note, holds
// it, slides to a neighbour in the palette, and gives up, sagging. Nearly all of it is
// the space answering. After the whale of Low Pass and the voices of Sieve.

import { PolyEngine, Voice, withHall } from '../poly.js';
import { Noise, SVF, clamp, panGains, sin1 } from '../core.js';
import { instrumentDefaults } from '../../../js/instruments.js';
import { indexValue } from '../../../js/tuning.js';
import { Flutter, evenLevel, mouthAt, mouthLoudness, readWave, waveTable } from '../waves.js';

const CHUNK = 32;
const mouth = [0, 0, 0];

class CallVoice extends Voice {
	constructor(sr, engine, seed) {
		super();
		this.sr = sr;
		this.engine = engine;
		this.noise = new Noise(seed);
		this.slow = new Flutter(sr, seed ^ 0x77e1, 3);
		this.f = Array.from({ length: 4 }, () => new SVF());
		this.e = 0;
		this.pre = 0;
		this.phase = 0;
		this.vel = 0;
	}

	level() {
		return this.e * this.vel;
	}

	start(freq, vel) {
		const { params: p, ctx } = this.engine;
		const { noise } = this;
		if (!this.active) {
			this.e = this.pre = 0;
			this.phase = 0;
			for (const f of this.f) f.reset();
		}
		this.vel = vel * evenLevel(freq) * 0.5;
		this.t = 0;
		this.turned = 0;
		// A call has a length of its own; a short note does not cut it short.
		this.dur = clamp(this.gate ? this.gate / this.sr : 6, 3.6, 11);
		// The neighbour it goes to: usually the next one down.
		const palette = ctx.palette || [1];
		const values = palette.map((_, i) => indexValue(palette, i));
		const steps = [];
		for (const v of values) for (const u of values) {
			const x = Math.log2(u / v);
			for (const y of [x, x - 1, x + 1]) if (Math.abs(y) > 0.07 && Math.abs(y) < 0.36) steps.push(y);
		}
		// Only steps that land on the palette from this very note.
		const here = values.findIndex((v) => Math.abs(((Math.log2(freq / (ctx.base || 48) / v) % 1) + 1.0005) % 1) < 0.002);
		const own = here < 0 ? steps : steps.filter((y) => values.some((u) => Math.abs((((Math.log2(u / values[here]) - y) % 1) + 1.0005) % 1) < 0.002));
		const down = own.filter((y) => y < 0);
		const list = down.length && noise.unit() < 0.72 ? down : own;
		const by = list.length && noise.unit() < 0.25 + p.slide ? list[Math.floor(noise.unit() * list.length)] : 0;
		this.from = Math.log2(freq);
		this.to = this.from + by;
		this.pitch = this.from + Math.log2(0.985);
		this.vib = 0;
		[this.gl, this.gr] = panGains(clamp(noise.next() * p.width * 0.8, -1, 1));
	}

	release() {
		this.t = Math.max(this.t, this.dur * 0.6);
	}

	render(L, R, start, end) {
		const { engine, sr, dur, f } = this;
		const { params: p, hallL, hallR } = engine;
		const dry = 1 - p.far * 0.93;
		const lid = 700 * 2 ** (p.color * 2.4);
		for (let from = start; from < end; ) {
			const n = Math.min(CHUNK, end - from);
			const dt = n / sr;
			this.t += dt;
			const { t } = this;
			const slow = this.slow.step();
			const on = t < dur * 0.6;
			const tau = on ? dur * 0.22 : dur * 0.26;
			const before = this.e;
			this.pre += ((on ? 1 : 0) - this.pre) * (1 - Math.exp(-dt / (tau * 0.5)));
			this.e += (this.pre - this.e) * (1 - Math.exp(-dt / tau));
			const early = t < 0.32 * dur;
			this.pitch += ((early ? this.from : this.to) - this.pitch) * (1 - Math.exp(-dt / (early ? 0.35 : dur * 0.13)));
			this.vib = (this.vib + 4.1 * dt) % 1;
			const sag = -35 * clamp((t - dur * 0.75) / dur, 0, 1);
			const cents = p.vibrato * 20 * clamp((t - 1.2) / 1.5, 0, 1) * sin1(this.vib) + 6 * slow + sag;
			const freq = 2 ** (this.pitch + cents / 1200);
			const table = waveTable('voice', freq, sr);
			mouthAt(clamp(p.vowel + 0.3 * this.e - 0.1 + 0.06 * slow, 0, 0.95), mouth);
			const trim = 1.5 / mouthLoudness(freq, mouth);
			f[0].set(Math.max(240, freq * 1.15), 0.5, sr);
			f[1].set(mouth[0], 2.2, sr);
			f[2].set(mouth[1], 5, sr);
			f[3].set(Math.max(freq * 1.7, lid), 0.7, sr);
			const inc = freq / sr;
			const step = ((this.e - before) * this.vel) / n;
			let g = before * this.vel;
			for (let i = from; i < from + n; i++) {
				g += step;
				const x = readWave(table, this.phase) * trim;
				this.phase += inc;
				if (this.phase >= 1) this.phase -= 1;
				const y = f[3].lp(f[0].lp(x) * 0.5 + f[1].bpNorm(x) * 0.95 + f[2].bpNorm(x) * mouth[2]) * g;
				const a = y * this.gl;
				const b = y * this.gr;
				L[i] += a * dry;
				R[i] += b * dry;
				hallL[i] += a * p.far;
				hallR[i] += b * p.far;
			}
			from += n;
			if (t > dur * 0.6 && this.e < 2e-4) {
				this.active = false;
				break;
			}
		}
	}
}

export class CallEngine extends withHall(PolyEngine) {
	constructor(sr, ctx) {
		const voices = [];
		super(sr, ctx, voices, instrumentDefaults('call'));
		for (let i = 0; i < 4; i++) voices.push(new CallVoice(sr, this, 0x4e0b + i * 5003));
	}
}

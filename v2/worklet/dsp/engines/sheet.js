// Sheet: a plate of metal a long way off, moved by water. Eight partials on high odd
// harmonics, so it sounds like metal and is still in tune, each with a tide of its own:
// the low ones come first and stay longest, and all of them flicker. Nothing hits it.
// After the glass and the deep bells of Low Pass.

import { PolyEngine, Voice, withHall } from '../poly.js';
import { Noise, clamp, lerp, panGains, TAU } from '../core.js';
import { instrumentDefaults } from '../../../js/instruments.js';
import { Flutter, evenLevel } from '../waves.js';

const CHUNK = 32;
const PARTIALS = [
	[1, 0.8],
	[19 / 16, 0.8],
	[23 / 16, 0.65],
	[57 / 32, 0.75],
	[77 / 32, 0.6],
	[91 / 32, 0.5],
	[115 / 32, 0.36],
	[153 / 32, 0.24],
];

class SheetVoice extends Voice {
	constructor(sr, engine, seed) {
		super();
		this.sr = sr;
		this.engine = engine;
		this.noise = new Noise(seed);
		this.o = PARTIALS.map((_, i) => ({ s: 0, c: 1, cw: 1, sw: 0, g: 0, up: 1, down: 1, last: 0, value: 0, l: 1, r: 1, flicker: new Flutter(sr, seed * 31 + i * 977, 2.2) }));
		this.t = 0;
		this.vel = 0;
		this.high = 0;
	}

	level() {
		return this.high * this.vel;
	}

	start(freq, vel) {
		const p = this.engine.params;
		const { noise, sr } = this;
		const fresh = !this.active;
		this.vel = vel * 0.3;
		this.t = 0;
		// A note shorter than its swell still arrives.
		const rise = this.gate ? Math.min(p.attack, Math.max(0.05, (this.gate / sr) * 1.1)) : p.attack;
		this.o.forEach((o, i) => {
			const f = Math.min(freq * PARTIALS[i][0], sr * 0.4);
			const w = (TAU * f) / sr;
			if (fresh) {
				const phase = TAU * noise.unit();
				o.s = Math.sin(phase);
				o.c = Math.cos(phase);
				o.last = 0;
				o.value = 0;
			}
			o.from = o.value;
			o.cw = Math.cos(w);
			o.sw = Math.sin(w);
			o.g = PARTIALS[i][1] * evenLevel(f) * 2 ** (i * lerp(-0.9, 0.12, p.color));
			o.up = rise * (0.75 + 0.09 * i + 0.25 * noise.unit());
			o.down = p.release / (1 + 0.3 * i);
			o.away = -1;
			[o.l, o.r] = panGains(clamp((i % 2 ? 1 : -1) * p.width * (0.35 + 0.65 * noise.unit()), -1, 1));
		});
	}

	release() {
		// What has not risen yet stays down.
		for (const o of this.o) if (o.away < 0) o.away = this.t;
	}

	render(L, R, start, end) {
		const { engine, sr } = this;
		const { params: p, hallL, hallR } = engine;
		const dry = 1 - p.far * 0.95;
		for (let from = start; from < end; ) {
			const n = Math.min(CHUNK, end - from);
			this.t += n / sr;
			let alive = false;
			let high = 0;
			for (const o of this.o) {
				if (o.away < 0 && this.t >= o.up) o.away = this.t;
				if (o.away < 0) o.value = o.from + (1 - o.from) * Math.sin((this.t / o.up) * Math.PI * 0.5) ** 3;
				else o.value *= Math.exp((-5 * n) / sr / o.down);
				if (o.away < 0 || o.value > 4e-4) alive = true;
				if (o.value > high) high = o.value;
				const g = o.value * o.g * this.vel * Math.max(0.05, 1 + 1.1 * p.shake * o.flicker.step());
				const step = (g - o.last) / n;
				let { s, c, last } = o;
				const { cw, sw } = o;
				for (let i = from; i < from + n; i++) {
					const c2 = c * cw - s * sw;
					s = s * cw + c * sw;
					c = c2;
					last += step;
					const a = s * last * o.l;
					const b = s * last * o.r;
					L[i] += a * dry;
					R[i] += b * dry;
					hallL[i] += a * p.far;
					hallR[i] += b * p.far;
				}
				const mag = 1.5 - 0.5 * (s * s + c * c);
				o.s = s * mag;
				o.c = c * mag;
				o.last = g;
			}
			this.high = high;
			from += n;
			if (!alive) {
				this.active = false;
				break;
			}
		}
	}
}

export class SheetEngine extends withHall(PolyEngine) {
	constructor(sr, ctx) {
		const voices = [];
		super(sr, ctx, voices, instrumentDefaults('sheet'));
		for (let i = 0; i < 5; i++) voices.push(new SheetVoice(sr, this, 0x5c3d + i * 3301));
	}
}

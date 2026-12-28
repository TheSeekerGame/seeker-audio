// Keys: a struck metal tine in front of a pickup. The tine is a pure tone with two
// short, high partials; the pickup hears it off centre, so a soft note is almost a
// sine and a hard one barks. A slow tremolo moves it across the stereo field.

import { PolyEngine, Voice } from '../poly.js';
import { sin1, clamp, lerp, panGains, decayCoef, Noise, OnePole } from '../core.js';
import { instrumentDefaults } from '../../../js/instruments.js';

class KeysVoice extends Voice {
	constructor(sr, engine, seed) {
		super();
		this.sr = sr;
		this.engine = engine;
		this.noise = new Noise(seed);
		this.lp = new OnePole();
		this.dc = new OnePole();
		this.dc.setFreq(30, sr);
		this.p1 = this.p2 = this.p3 = 0;
		this.amp = 0;
		this.a2 = this.a3 = 0;
		this.thump = 0;
		this.attack = 0;
		this.pl = this.pr = 0.7;
	}

	level() {
		return this.amp;
	}

	start(freq, vel) {
		const p = this.engine.params;
		const sr = this.sr;
		this.freq = freq;
		this.p1 = this.p2 = this.p3 = 0;
		const t60 = p.decay * clamp((220 / freq) ** 0.45, 0.35, 2);
		this.ampMul = decayCoef(t60, sr);
		this.amp = vel;
		this.vel = vel;
		// The tine's own partials: harmonics 7 and 20 of the note.
		this.a2 = freq * 7 < sr * 0.4 ? p.bell * vel * 0.3 : 0;
		this.a3 = freq * 20 < sr * 0.4 ? p.bell * vel * vel * 0.12 : 0;
		this.m2 = decayCoef(0.55 * Math.min(1, t60), sr);
		this.m3 = decayCoef(0.12, sr);
		this.thump = vel * 0.22 * p.hammer;
		this.thumpMul = decayCoef(0.03, sr);
		this.lp.setFreq(420, sr);
		this.attack = 0;
		this.attackInc = 1 / (sr * lerp(0.006, 0.0012, vel * p.color));
		const pan = clamp(Math.log2(freq / 330) * 0.35, -1, 1) * p.width;
		[this.pl, this.pr] = panGains(pan);
	}

	release() {
		this.ampMul = Math.min(this.ampMul, decayCoef(lerp(0.12, 2.2, this.engine.params.sustain), this.sr));
	}

	render(L, R, start, end) {
		const p = this.engine.params;
		const inc = this.freq / this.sr;
		const inc2 = inc * 7;
		const inc3 = inc * 20;
		// How close the pickup sits: closer bends the wave more.
		const near = 0.25 + p.color * 1.5;
		const offset = 0.35 + p.color * 0.35;
		const rest = offset / (1 + near * offset * offset);
		let { p1, p2, p3, amp, a2, a3, thump, attack } = this;
		for (let i = start; i < end; i++) {
			const x = sin1(p1) * amp + sin1(p2) * a2 * amp + offset;
			let y = (x / (1 + near * x * x) - rest) * (1 + near * 0.9);
			y += sin1(p3) * a3;
			y = this.dc.hp(y);
			if (thump > 1e-5) {
				y += this.lp.lp(this.noise.next()) * thump * 2;
				thump *= this.thumpMul;
			}
			if (attack < 1) {
				attack += this.attackInc;
				y *= attack < 1 ? attack : 1;
			}
			p1 += inc;
			if (p1 >= 1) p1 -= 1;
			p2 += inc2;
			if (p2 >= 1) p2 -= 1;
			p3 += inc3;
			if (p3 >= 1) p3 -= 1;
			amp *= this.ampMul;
			a2 *= this.m2;
			a3 *= this.m3;
			y *= 0.34;
			L[i] += y * this.pl;
			R[i] += y * this.pr;
		}
		Object.assign(this, { p1, p2, p3, amp, a2, a3, thump, attack });
		if (amp < 1e-5) this.active = false;
	}
}

export class KeysEngine extends PolyEngine {
	constructor(sr, ctx) {
		const voices = [];
		super(sr, ctx, voices, instrumentDefaults('keys'));
		for (let i = 0; i < 12; i++) voices.push(new KeysVoice(sr, this, 0x6e15 + i * 97));
		this.lfo = 0;
	}

	// Auto-pan at a harmonic rate, 3/32 of the base.
	post(L, R, start, end) {
		const depth = this.params.motion * 0.8;
		if (depth < 0.01) return;
		const inc = ((this.ctx.base || 48) * 3) / 32 / this.sr;
		let phase = this.lfo;
		for (let i = start; i < end; i++) {
			const s = sin1(phase);
			const l = L[i];
			const r = R[i];
			L[i] = l * (1 - depth * (0.5 + 0.5 * s)) + r * depth * (0.5 - 0.5 * s) * 0.25;
			R[i] = r * (1 - depth * (0.5 - 0.5 * s)) + l * depth * (0.5 + 0.5 * s) * 0.25;
			phase += inc;
			if (phase >= 1) phase -= 1;
		}
		this.lfo = phase;
	}
}

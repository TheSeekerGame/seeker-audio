// Rattle: things in the room that shake because the sub is loud. Noise, already
// cut to a narrow band, is let through in time with the bass's own wave, cycle
// for cycle, so the ear hears one huge low note that moves the furniture.
//
//   shake    two bursts per cycle, where the wave crosses zero and moves fastest,
//            the falling one stronger: what a loose thing on a speaker does
//   growl    one burst per cycle that pings whatever it hits
//   tick     only every Nth cycle strikes, briefly: fast hats that are locked to
//            the pitch instead of the beat, so they speed up when the note rises
//   blades   a soft chop with a tone that sweeps past, like a rotor
//   chain    irregular strikes, some cycles left out, no two alike
//
// Each strike also hits a few small resonances, the object that rattles. The
// count of cycles comes from the low end and restarts on every kick, so the
// pattern is the same after each one. With no bass playing it hums on the base.

import { PolyEngine, Voice } from '../poly.js';
import { Env, Noise, SVF, chanceAt, clamp, lerp, sin1 } from '../core.js';
import { instrumentDefaults } from '../../../js/instruments.js';
import { subFrequency } from '../lowend.js';

// How far the noise is open over one cycle of the sub, measured from a record
// where a room rattles: peaks just before the falling zero crossing and, weaker,
// just before the rising one.
const SHAKE = new Float32Array(257);
for (let i = 0; i <= 256; i++) {
	let p = (i / 256 - 0.25) * 360;
	if (p < 0) p += 360;
	SHAKE[i] = 0.06 + 0.94 * Math.exp(-(((p - 80) / 25) ** 2)) + 0.45 * Math.exp(-(((p - 250) / 35) ** 2));
}
// Where in the cycle a strike falls: just before the falling zero crossing.
const STRIKE_AT = 0.47;

// Resonances of each object, in Hz, with their quality; noise says how much of
// the bare noise band is heard beside them.
const OBJECTS = {
	air: { f: [], q: 1, noise: 1 },
	wires: { f: [2350, 3910, 5230], q: 5, noise: 0.6 },
	glass: { f: [2790, 4620, 6880], q: 38, noise: 0.12 },
	sheet: { f: [640, 1130, 1870], q: 9, noise: 0.35 },
	wood: { f: [410, 890, 1420], q: 7, noise: 0.25 },
	sand: { f: [5200, 7400], q: 1.6, noise: 0.8 },
};

class RattleVoice extends Voice {
	constructor(sr, engine, seed) {
		super();
		this.sr = sr;
		this.engine = engine;
		this.env = new Env(sr);
		this.nl = new Noise(seed);
		this.nr = new Noise(seed ^ 0x5a5a5a);
		this.hp = [new SVF(), new SVF()];
		this.lp = [new SVF(), new SVF()];
		this.res = [0, 1, 2].map(() => [new SVF(), new SVF()]);
		this.strike = 0;
		this.accent = 1;
		this.last = -1;
		this.count = 0;
		this.free = 0;
		this.follow = 0;
	}

	level() {
		return this.env.value * this.vel;
	}

	start(freq, vel) {
		const p = this.engine.params;
		this.freq = freq;
		this.vel = vel;
		if (!this.active) {
			this.strike = 0;
			this.last = -1;
			for (const f of [...this.hp, ...this.lp, ...this.res.flat()]) f.reset();
		}
		this.env.set(p.attack, 1, 1, p.release);
		this.env.trigger();
		this.count = 0;
	}

	release() {
		this.env.release();
	}

	render(L, R, start, end) {
		const p = this.engine.params;
		const ctx = this.engine.ctx;
		const sr = this.sr;
		const low = ctx.low;
		const linked = !!low && low.active;
		const every = Math.round(p.every);
		const object = OBJECTS[p.object] || OBJECTS.air;
		const center = 500 * 2 ** (p.tone * 3.6);
		const mode = p.mode;
		// A strike's length as a share of the time to the next one.
		const f = linked ? low.freq : subFrequency(this.freq, ctx.base || 48);
		const span = every / f;
		const fall = Math.exp(-1 / (clamp(lerp(0.0012, 0.4 * span, p.length), 0.0008, 0.09) * sr));
		const growl = Math.exp(-1 / (lerp(0.0035, 0.011, p.length) * sr));
		const ringing = object.f.length;
		const wide = p.width;
		const level = this.vel * 0.55;
		const env = this.env;
		for (let i = start; i < end; i++) {
			if (this.count-- <= 0) {
				this.count = 32;
				const sweep = mode === 'blades' ? 2 ** (0.9 * sin1((((linked ? low.cycles[i] : this.free) / every) * 0.5) % 1)) : 1;
				for (let c = 0; c < 2; c++) {
					const side = c ? 1.06 : 0.95;
					this.hp[c].set(center * 0.62 * sweep * side, 0.6, sr);
					this.lp[c].set(Math.min(center * 2.1 * sweep * side, 11500), 0.7, sr);
					for (let k = 0; k < ringing; k++) this.res[k][c].set(object.f[k] * 2 ** ((p.tone - 0.5) * 0.9) * side, object.q, sr);
				}
			}
			this.free += f / sr;
			const cycles = linked ? low.cycles[i] : this.free;
			// How hard the sub is working decides how hard things shake.
			const push = linked ? Math.min(1, low.subLevel[i] * 1.8 + low.kickEnvelope[i] * 0.5) : 0.7;
			this.follow += (push - this.follow) * 0.002;
			const drive = lerp(0.6, this.follow, p.follow);
			const whole = Math.floor((cycles - STRIKE_AT) / every);
			let gate;
			if (mode === 'shake') {
				const n = Math.floor(cycles);
				// Every Nth cycle is let through harder when N is above one.
				gate = SHAKE[((cycles - n) * 256) | 0] * (every > 1 && n % every ? 0.35 : 1);
			} else if (mode === 'growl') {
				const n = Math.floor(cycles - 0.42);
				if (n !== this.last) {
					this.last = n;
					this.strike = every > 1 && n % every ? 0.4 : 1;
				}
				gate = this.strike;
				this.strike *= growl;
			} else if (mode === 'blades') {
				const u = cycles / every - whole;
				const w = 0.5 + 0.5 * sin1((u + 0.25) % 1);
				gate = w * w * w;
			} else {
				if (whole !== this.last) {
					this.last = whole;
					const roll = chanceAt(whole, every, 11);
					if (mode === 'chain') this.accent = roll < 0.28 ? 0 : 0.35 + 0.65 * roll;
					else this.accent = whole % 4 === 0 ? 1 : 0.45 + 0.35 * roll;
					this.strike = this.accent;
				}
				gate = this.strike;
				this.strike *= fall;
			}
			const e = env.next() * gate * drive * level;
			const a = this.nl.next();
			const b = this.nr.next() * wide + a * (1 - wide);
			let l = this.lp[0].lp(this.hp[0].hp(a * e));
			let r = this.lp[1].lp(this.hp[1].hp(b * e));
			if (ringing) {
				let rl = 0;
				let rr = 0;
				for (let k = 0; k < ringing; k++) {
					rl += this.res[k][0].bpNorm(l);
					rr += this.res[k][1].bpNorm(r);
				}
				const g = Math.sqrt(object.q) * 0.9;
				l = l * object.noise + rl * g;
				r = r * object.noise + rr * g;
			}
			L[i] += l;
			R[i] += r;
		}
		if (!env.active) this.active = false;
	}
}

export class RattleEngine extends PolyEngine {
	constructor(sr, ctx) {
		const voices = [];
		super(sr, ctx, voices, instrumentDefaults('rattle'));
		for (let i = 0; i < 2; i++) voices.push(new RattleVoice(sr, this, 0x4a77 + i * 9161));
	}

	// One rattle at a time: a new note takes over from the last.
	noteOn(freq, vel, gate, key = -1, row = 0) {
		for (const v of this.voices) {
			if (v.active && !v.released) {
				v.released = true;
				v.release();
			}
		}
		super.noteOn(freq, vel, gate, key, row);
	}
}

// The low end: one oscillator that is both the kick and the sub.
//
// A kick and a sub made by two oscillators meet at a different phase on every
// beat, so they sometimes add and sometimes cancel. Here they are one sine. A
// kick is that sine swept down from high above; when the sweep has landed, the
// same sine simply carries on as the sub note. Three things keep it exact:
//
//   whole turns   The sweep adds a whole number of cycles, so after it lands
//                 the phase is what it would have been without a sweep. The
//                 bass's upper layers count the same cycles and stay in step.
//   steering      The sequencer knows when the next kick comes. The sub's
//                 pitch is bent by a few cents on the way there (never more
//                 than MAX_STEER) so that it completes a cycle on the exact
//                 sample where the kick starts. Nothing is reset or cut, so
//                 nothing clicks.
//   zero stop     Where that bend would be too large, the sub stops at its last
//                 zero crossing before the kick, leaving a gap shorter than a
//                 cycle instead of a cut-off wave.
//
// Because it is a single sine, saturating kick and sub together makes harmonics
// but no intermodulation. A high-pass half an octave or more below the note
// removes the slow thump that any ducking leaves under the fundamental.

import { SINE, SINE_SIZE, SVF, clamp, softClip } from './core.js';
import { MIN_HZ } from '../../js/tuning.js';

export const MAX_BLOCK_LOW = 128;
const MAX_STEER = 0.014;
const FAR = 1e9;

// The sub plays every note within an octave around the base, wherever the bass
// itself is, so its weight never moves out of the way.
export function subFrequency(freq, base) {
	let f = freq;
	const top = Math.max(base * 1.51, 47);
	while (f > top) f *= 0.5;
	while (f < MIN_HZ) f *= 2;
	return f;
}

export class LowEnd {
	constructor(sr, ctx) {
		this.sr = sr;
		this.ctx = ctx;
		// Outputs, valid for the block just rendered.
		this.kick = new Float32Array(MAX_BLOCK_LOW);
		this.sub = new Float32Array(MAX_BLOCK_LOW);
		// The kick's own wave, rectified, 0 to 1: what other layers are carved by.
		this.wave = new Float32Array(MAX_BLOCK_LOW);
		// The kick's envelope, 0 to 1.
		this.kickEnvelope = new Float32Array(MAX_BLOCK_LOW);
		// Cycles of the sub since it was last started, and how loud it is (0 to 1).
		this.cycles = new Float64Array(MAX_BLOCK_LOW);
		this.subLevel = new Float32Array(MAX_BLOCK_LOW);
		this.freq = 48;
		this.target = 48;
		this.glide = 1;
		this.psi = 0;
		// Remaining cycles of the two sweep stages.
		this.sweep1 = 0;
		this.sweep2 = 0;
		this.mul1 = 0;
		this.mul2 = 0;
		// Kick amplitude.
		this.kickAmp = 0;
		this.kickPeak = 0;
		this.kickHold = 0;
		this.kickMul = 0;
		this.kickDrive = 1;
		this.kickNorm = 1;
		// The kick's fader, for its wave and for the room others make for it alike.
		this.kickGain = 1;
		this.kickOwn = 48;
		// Sub amplitude.
		this.gate = 0;
		this.held = false;
		this.subAmp = 0;
		this.subPeak = 0;
		this.stage = 0;
		this.sustain = 1;
		this.attackCoef = 0;
		this.decayCoef = 0;
		this.releaseCoef = 0;
		this.stopped = false;
		this.swells = false;
		this.harmonics = 0.2;
		this.duck = 1;
		// Less than one while a performer holds the kick back (stage.js).
		this.yields = 1;
		// Samples until the next kick, counted from the block's first sample.
		this.kickIn = FAR;
		this.steerFor = -1;
		this.steerError = 0;
		this.steerSpan = 1;
		this.steerAt = 0;
		this.hpKick = new SVF();
		this.hpSub = new SVF();
		this.hpFor = 0;
		this.quiet = true;
		this.clock = 0;
		// Kicks and notes queued for this block.
		this.queue = [];
	}

	get active() {
		return this.kickAmp > 1e-5 || this.subAmp > 1e-5 || this.stage > 0;
	}

	// Queues a kick or note at a sample of the coming block.
	queueKick(offset, vel, recipe) {
		this.queue.push({ offset, kind: 0, vel, recipe });
	}

	queueNote(offset, freq, vel, gate, shape) {
		this.queue.push({ offset, kind: 1, freq, vel, gate, shape });
	}

	release(offset = 0) {
		this.queue.push({ offset, kind: 2 });
	}

	reset() {
		this.kickAmp = this.subAmp = 0;
		this.stage = 0;
		this.held = false;
		this.queue.length = 0;
		this.sweep1 = this.sweep2 = 0;
		this.hpKick.reset();
		this.hpSub.reset();
	}

	startKick(vel, r) {
		const sr = this.sr;
		this.kickOwn = subFrequency(r.freq, this.ctx.base || 48);
		const singing = this.subAmp > 1e-4 || this.stage === 1 || this.stage === 2;
		if (!singing) this.freq = this.target = this.kickOwn;
		// Every kick starts the sine from zero. The steering has already brought
		// a sounding sub there.
		this.psi = 0;
		this.stopped = false;
		const turns1 = r.drop * r.dropTime;
		const turns2 = r.zap * r.zapTime;
		const total = turns1 + turns2;
		const whole = Math.max(1, Math.round(total));
		const scale = total > 0 ? whole / total : 0;
		this.sweep1 = turns1 * scale;
		this.sweep2 = turns2 * scale;
		this.mul1 = Math.exp(-1 / (r.dropTime * sr));
		this.mul2 = Math.exp(-1 / (r.zapTime * sr));
		this.kickAmp = vel * r.level;
		this.kickPeak = Math.max(this.kickAmp, 1e-6);
		this.kickHold = Math.round(r.hold * sr);
		this.kickMul = Math.exp(-1 / (r.decay * sr));
		this.kickDrive = 1 + r.drive;
		this.kickGain = r.gain ?? 1;
		// Under a kick a slow note has to be there by the time the kick lets go.
		if (this.swells && this.stage === 1) this.attackCoef = Math.max(this.attackCoef, 1 - Math.exp(-1 / (0.02 * sr)));
		this.steerFor = -1;
		this.quiet = false;
	}

	startNote(freq, vel, gate, s) {
		const sr = this.sr;
		const f = subFrequency(freq, this.ctx.base || 48);
		this.target = f;
		const singing = this.subAmp > 1e-3 || this.kickAmp > 1e-3;
		if (!singing) {
			this.freq = f;
			this.psi = 0;
			this.sweep1 = this.sweep2 = 0;
		}
		this.glide = 1 - Math.exp(-1 / (Math.max(s.glide || 0.004, 0.0015) * sr * 0.4));
		this.stopped = false;
		this.subPeak = vel * s.level;
		this.sustain = s.sustain;
		this.harmonics = s.harmonics;
		this.duck = s.duck;
		this.attackCoef = 1 - Math.exp(-1 / ((s.swell || 0.0025) * sr));
		this.swells = !!s.swell;
		this.decayCoef = 1 - Math.exp(-1 / (Math.max(s.decay, 0.02) * sr));
		this.releaseCoef = 1 - Math.exp(-1 / (Math.max(s.release, 0.012) * sr));
		this.stage = 1;
		this.gate = gate;
		this.held = gate <= 0;
		// A rolling note dives into place, again in whole turns, and swells as it falls
		// so its start makes no click.
		if (s.dive > 0.02 && this.kickAmp < 0.05) {
			this.sweep1 = Math.max(1, Math.round(s.dive * 9));
			this.mul1 = Math.exp(-1 / (0.031 * sr));
			this.sweep2 = Math.round(s.dive * 2);
			this.mul2 = Math.exp(-1 / (0.0043 * sr));
			this.attackCoef = 1 - Math.exp(-1 / (0.018 * sr));
		}
		this.steerFor = -1;
		this.quiet = false;
	}

	// Plans the bend that lands the sub on a whole cycle at the next kick.
	plan(samples) {
		this.steerFor = this.clock + samples;
		const cycles = (this.target / this.sr) * samples;
		const end = this.psi + cycles;
		const wanted = Math.round(end) - end;
		const most = cycles * MAX_STEER;
		this.steerError = clamp(wanted, -most, most);
		this.steerSpan = Math.max(1, samples);
		this.steerAt = 0;
	}

	render(n, kickIn) {
		const { kick, sub, wave, kickEnvelope, cycles, subLevel, sr } = this;
		if (this.quiet && !this.queue.length) {
			kick.fill(0, 0, n);
			sub.fill(0, 0, n);
			wave.fill(0, 0, n);
			kickEnvelope.fill(0, 0, n);
			subLevel.fill(0, 0, n);
			// Keep counting cycles, so textures that follow the sub never freeze.
			const inc = this.freq / sr;
			for (let i = 0; i < n; i++) cycles[i] = this.psi += inc;
			this.clock += n;
			return;
		}
		const queue = this.queue;
		if (queue.length > 1) queue.sort((a, b) => a.offset - b.offset || b.kind - a.kind);
		let q = 0;
		let next = queue.length ? queue[0].offset : n;
		const inv = 1 / sr;
		for (let i = 0; i < n; i++) {
			while (i === next) {
				const e = queue[q++];
				// Notes that start with a kick are set first, so the kick lands on them.
				if (e.kind === 1) this.startNote(e.freq, e.vel, e.gate, e.shape);
				else if (e.kind === 0) this.startKick(e.vel, e.recipe);
				else this.stage = this.stage ? 3 : 0;
				next = q < queue.length ? Math.max(i, queue[q].offset) : n;
			}
			const ahead = kickIn - i;
			// Pitch, with the bend toward the next kick.
			if (this.freq !== this.target) {
				this.freq += (this.target - this.freq) * this.glide;
				if (Math.abs(this.freq - this.target) < 1e-3) this.freq = this.target;
			}
			let inc = this.freq * inv;
			if (ahead > 0 && ahead < FAR && this.subAmp > 1e-4) {
				if (this.steerFor < 0 && this.freq === this.target) this.plan(ahead);
				if (this.steerFor > 0) {
					const u = this.steerAt++ / this.steerSpan;
					// Ramps over a tenth of the way at each end, level between.
					const shape = u < 0.1 ? u * 10 : u > 0.9 ? (1 - u) * 10 : 1;
					if (shape > 0) inc += (this.steerError * shape) / (0.9 * this.steerSpan);
				}
			}
			const before = this.psi;
			cycles[i] = before;
			let ph = before - this.sweep1 - this.sweep2;
			ph -= Math.floor(ph);
			this.psi = before + inc;
			// The last cycle that cannot finish before the kick is left out.
			if (ahead > 0 && ahead < FAR && Math.floor(this.psi + 1e-6) !== Math.floor(before + 1e-6) && ahead * inc < 0.94) this.stopped = true;
			this.sweep1 *= this.mul1;
			this.sweep2 *= this.mul2;

			// Envelopes.
			if (this.kickHold > 0) this.kickHold--;
			else this.kickAmp *= this.kickMul;
			if (this.stage === 1) {
				this.subAmp += (this.subPeak * 1.05 - this.subAmp) * this.attackCoef;
				if (this.subAmp >= this.subPeak) {
					this.subAmp = this.subPeak;
					this.stage = 2;
				}
			} else if (this.stage === 2) {
				this.subAmp += (this.subPeak * this.sustain - this.subAmp) * this.decayCoef;
			} else if (this.stage === 3) {
				this.subAmp -= this.subAmp * this.releaseCoef;
				if (this.subAmp < 1e-5) {
					this.subAmp = 0;
					this.stage = 0;
				}
			}
			if (this.gate > 0 && --this.gate === 0 && this.stage) this.stage = 3;

			const x = ph * SINE_SIZE;
			const k = x | 0;
			const s = SINE[k] + (SINE[k + 1] - SINE[k]) * (x - k);
			const ka = this.kickAmp;
			const ke = ka / this.kickPeak;
			const sa = this.stopped ? 0 : this.subAmp * (1 - (ka > 1e-5 ? Math.min(1, ke * 1.15) : 0) * this.duck * this.yields);
			let ky = 0;
			if (ka > 1e-5) {
				const d = this.kickDrive;
				ky = (softClip(s * ka * d * 1.25) / softClip(d * 1.25)) * 0.98 * this.kickGain;
			}
			let sy = 0;
			if (sa > 1e-6) {
				// The second and third harmonics in phase with the sine: they fill in
				// the note on small speakers without touching the fundamental.
				const h = this.harmonics;
				let p2 = ph * 2;
				p2 -= p2 | 0;
				let p3 = ph * 3;
				p3 -= p3 | 0;
				sy = sa * (s + h * (0.5 * SINE[(p2 * SINE_SIZE) | 0] + 0.32 * SINE[(p3 * SINE_SIZE) | 0]));
			}
			kick[i] = ky;
			sub[i] = sy;
			wave[i] = ka > 1e-5 ? Math.min(1, Math.abs(s) * ka * 1.12 * this.kickGain) : 0;
			kickEnvelope[i] = ka > 1e-5 ? Math.min(1, ka * this.kickGain) : 0;
			subLevel[i] = this.stopped ? 0 : this.subAmp;
		}
		// Notes whose cycles have been counted keep the count small enough to stay exact.
		if (this.psi > 1e7) this.psi -= 1e7;
		this.queue.length = 0;
		this.clock += n;

		const corner = Math.min(this.target, this.kickOwn) * 0.5;
		if (Math.abs(corner - this.hpFor) > 0.5) {
			this.hpFor = corner;
			this.hpKick.set(corner, 0.62, sr);
			this.hpSub.set(corner, 0.62, sr);
		}
		const hk = this.hpKick;
		const hs = this.hpSub;
		for (let i = 0; i < n; i++) {
			kick[i] = hk.hp(kick[i]);
			sub[i] = hs.hp(sub[i]);
		}
		if (!this.active) {
			this.kickAmp = this.subAmp = 0;
			if (Math.abs(hk.ic1) + Math.abs(hk.ic2) + Math.abs(hs.ic1) + Math.abs(hs.ic2) < 1e-6) this.quiet = true;
		}
	}
}

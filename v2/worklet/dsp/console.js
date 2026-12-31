// The mix. Every layer has a strip; the strips run in order of importance, so
// each one can make room for what has already been heard in the same block:
//
//   drums → percussion → bass → melody → arpeggio → chords → drone → texture
//
// Room is made in five ways, all sample by sample and without delay:
//   ring-mod   A layer is multiplied by one minus the kick's own rectified wave,
//              and by the snare's. It is cut exactly where the hit has level and
//              passes where the hit crosses zero, so the sum never exceeds full
//              scale. The kick is on the palette, so the sidebands this makes are
//              harmonics too.
//   shape      Under that lies the kick's envelope: down within a few
//              milliseconds, held, and gone with the kick. The sides follow it
//              more closely than the middle, so a hit seems to pull the walls in.
//   gap        A silence of a few milliseconds opens just before a kick or snare,
//              and a longer one in the sub around the snare.
//   sub        Everything above the lows dips by up to 2 dB at the peaks of the
//              sub's wave, twice a cycle: room for it without any pumping.
//   centre     Beds step back in the middle of the stereo field while something
//              in front of them speaks, and less at the sides, so they open up
//              around it.
// On the whole mix, the side signal also gives way where the middle is loud
// (master.js), so left and right never pile up on a hit.
//
// Kick and sub come from the low end (one oscillator) and join their strips after
// inserts and equalizer, so nothing ever shifts their phase against each other.
// Everything else is high-passed above them.

import { clamp, panGains, sin1 } from './core.js';
import { WORKLET_EFFECTS } from './effects.js';
import { Space, Echo } from './space.js';
import { MAX_LAYERS } from './song.js';

const ORDER = ['drums', 'perc', 'bass', 'melody', 'arp', 'chords', 'drone', 'rattle', 'texture'];

// Per role: where its lows end, how much of a snare it lets through, whether it
// is a bed that steps back for the front, whether it is part of that front, and
// how wide it is.
const ROLE_MIX = {
	drums: { hp: 24, snare: 0, bed: 0, front: 0.7, width: 1 },
	perc: { hp: 190, snare: 0.35, bed: 0, front: 0.4, width: 1.15 },
	bass: { hp: 74, snare: 0.55, bed: 0, front: 0, width: 1 },
	melody: { hp: 170, snare: 0.35, bed: 0, front: 1, width: 1 },
	arp: { hp: 180, snare: 0.4, bed: 0.35, front: 0.6, width: 1.1 },
	chords: { hp: 165, snare: 0.5, bed: 0.8, front: 0, width: 1.15 },
	drone: { hp: 120, snare: 0.4, bed: 0.8, front: 0, width: 1.15 },
	rattle: { hp: 300, snare: 0.3, bed: 0.3, front: 0, width: 1.2 },
	texture: { hp: 260, snare: 0.5, bed: 1, front: 0, width: 1.25 },
};

const TAU = Math.PI * 2;

// Instruments with a floor of their own: where a song has no sub, their lows are it.
const FLOORED = new Set(['abyss', 'omen']);

// The tide: beds rise and recede over a minute and a half and over four minutes, two
// slow turns of the base, so the music is sometimes hardly there. The ground sinks
// less than what lies on it. It starts high, and stands still while nothing plays.
const TIDAL = { chords: [0.15, 0.85, 1], texture: [0.15, 0.85, 1], drone: [0.3, 0.7, 1.6] };
export function tideAt(role, seconds, base, amount) {
	const shape = TIDAL[role];
	if (!shape || !amount) return 1;
	const a = sin1((0.14 + (seconds * base) / 4096) % 1);
	const b = sin1((0.17 + (seconds * base * 3) / 32768) % 1);
	const x = clamp((0.5 + 0.5 * a * b - 0.3) / 0.5, 0, 1);
	const k = x * x * (3 - 2 * x);
	return 1 - amount * (1 - (shape[0] + shape[1] * Math.min(1, k * shape[2])));
}

// A chain of second-order filters on a stereo pair: high-pass, bells, shelf.
class Equalizer {
	constructor(sr) {
		this.sr = sr;
		this.stages = [];
		this.key = '';
	}

	// bands: [[type, frequency, gain in dB, q], ...]
	set(bands) {
		const key = JSON.stringify(bands);
		if (key === this.key) return;
		this.key = key;
		const kept = this.stages;
		this.stages = bands.map(([type, freq, gain, q], i) => {
			const c = this.design(type, freq, gain, q);
			// Filters keep their state while they are retuned, so nothing clicks.
			const old = kept[i];
			return { ...c, l1: old?.l1 || 0, l2: old?.l2 || 0, r1: old?.r1 || 0, r2: old?.r2 || 0 };
		});
	}

	design(type, freq, gain, q) {
		const w = (TAU * clamp(freq, 10, this.sr * 0.45)) / this.sr;
		const cos = Math.cos(w);
		const alpha = Math.sin(w) / (2 * q);
		const A = 10 ** (gain / 40);
		let b0, b1, b2, a0, a1, a2;
		if (type === 'hp') {
			b0 = (1 + cos) / 2;
			b1 = -(1 + cos);
			b2 = b0;
			a0 = 1 + alpha;
			a1 = -2 * cos;
			a2 = 1 - alpha;
		} else if (type === 'shelf' || type === 'low') {
			const s = type === 'shelf' ? 1 : -1;
			const k = 2 * Math.sqrt(A) * alpha;
			b0 = A * (A + 1 + s * (A - 1) * cos + k);
			b1 = -s * 2 * A * (A - 1 + s * (A + 1) * cos);
			b2 = A * (A + 1 + s * (A - 1) * cos - k);
			a0 = A + 1 - s * (A - 1) * cos + k;
			a1 = s * 2 * (A - 1 - s * (A + 1) * cos);
			a2 = A + 1 - s * (A - 1) * cos - k;
		} else {
			b0 = 1 + alpha * A;
			b1 = -2 * cos;
			b2 = 1 - alpha * A;
			a0 = 1 + alpha / A;
			a1 = -2 * cos;
			a2 = 1 - alpha / A;
		}
		return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
	}

	process(L, R, n) {
		for (const s of this.stages) {
			const { b0, b1, b2, a1, a2 } = s;
			let { l1, l2, r1, r2 } = s;
			for (let i = 0; i < n; i++) {
				const x = L[i];
				const y = b0 * x + l1;
				l1 = b1 * x - a1 * y + l2;
				l2 = b2 * x - a2 * y;
				L[i] = y;
				const u = R[i];
				const v = b0 * u + r1;
				r1 = b1 * u - a1 * v + r2;
				r2 = b2 * u - a2 * v;
				R[i] = v;
			}
			s.l1 = Math.abs(l1) < 1e-15 ? 0 : l1;
			s.l2 = Math.abs(l2) < 1e-15 ? 0 : l2;
			s.r1 = Math.abs(r1) < 1e-15 ? 0 : r1;
			s.r2 = Math.abs(r2) < 1e-15 ? 0 : r2;
		}
	}
}

class Strip {
	constructor(sr, ctx) {
		this.sr = sr;
		this.ctx = ctx;
		this.role = 'melody';
		this.fx = [];
		this.fxKey = '';
		this.eq = new Equalizer(sr);
		this.trim = 1;
		this.bands = [];
		// Fader, pan, and sends glide from their last value to these.
		this.target = { gain: 0, l: 1, r: 1, space: 0, echo: 0 };
		this.now = { gain: 0, l: 1, r: 1, space: 0, echo: 0 };
		this.volume = 0;
		this.carve = 0;
		this.lowGain = 1;
		this.floored = false;
		this.overSub = false;
		// The first settings apply at once; later ones glide.
		this.fresh = true;
		// Samples of effect tail still to come after the instrument falls silent.
		this.tail = 0;
		this.level = 0;
	}

	set(spec) {
		this.role = ROLE_MIX[spec.role] ? spec.role : 'melody';
		this.floored = FLOORED.has(spec.engine);
		this.volume = spec.audible ? spec.volume * spec.volume * 1.2 : 0;
		const pan = clamp(spec.pan || 0, -1, 1);
		const [l, r] = panGains(pan);
		const t = this.target;
		t.l = Math.min(1.12, l * Math.SQRT2);
		t.r = Math.min(1.12, r * Math.SQRT2);
		t.space = (spec.space || 0) ** 2 * 1.1;
		t.echo = (spec.echo || 0) ** 2 * 0.9;
		t.gain = this.volume * this.trim;
		this.settle();
		this.carve = spec.sidechain || 0;
		this.setEffects(spec.fx || []);
		this.retune();
	}

	settle() {
		if (this.fresh) Object.assign(this.now, this.target);
	}

	// The automatic mix: level and equalizer bands found by measuring the song.
	setMix({ gain, bands }) {
		if (gain !== undefined) {
			this.trim = gain;
			this.target.gain = this.volume * gain;
			this.settle();
		}
		if (bands) this.bands = bands;
		this.retune();
	}

	retune() {
		const base = this.ctx.base || 48;
		const { hp } = ROLE_MIX[this.role];
		// Low corners move down with the base, so a deeper song keeps its proportions.
		const corner = this.role === 'drums' ? hp : this.floored && !this.overSub ? 22 : hp * (0.55 + (0.45 * base) / 48);
		this.eq.set([['hp', corner, 0, 0.62], ...this.bands]);
	}

	setEffects(fx) {
		const on = fx.filter((f) => f.on);
		const key = on.map((f) => f.type).join();
		if (key !== this.fxKey) {
			this.fxKey = key;
			this.fx = on.filter((f) => WORKLET_EFFECTS[f.type]).map((f) => ({ type: f.type, unit: new WORKLET_EFFECTS[f.type](this.sr, this.ctx) }));
		}
		this.lowGain = 1;
		on.forEach((f, i) => {
			this.fx[i]?.unit.setParams(f.params);
			// Opening a high-pass on the bass also lets go of the sub.
			if (f.type === 'filter' && f.params.position > 0.05) this.lowGain = Math.max(0, 1 - (f.params.position - 0.05) * 5);
		});
	}
}

export class Console {
	constructor(sr, ctx, song) {
		this.sr = sr;
		this.ctx = ctx;
		this.song = song;
		this.strips = Array.from({ length: MAX_LAYERS }, () => new Strip(sr, ctx));
		this.order = [];
		this.space = new Space(sr, ctx);
		this.echo = new Echo(sr, ctx);
		const block = () => new Float32Array(128);
		this.cut = block();
		this.cutSide = block();
		this.breath = block();
		this.hole = block();
		this.snare = block();
		this.front = block();
		this.frontEnv = block();
		this.spaceL = block();
		this.spaceR = block();
		this.echoIn = block();
		this.wetL = block();
		this.wetR = block();
		this.env = 0;
		this.frontAttack = 1 - Math.exp(-1 / (0.005 * sr));
		this.frontRelease = 1 - Math.exp(-1 / (0.13 * sr));
		// The gap before hits.
		this.gapEnv = 0;
		this.gapUp = 1 - Math.exp(-1 / (0.0007 * sr));
		this.gapDown = 1 - Math.exp(-1 / (0.0014 * sr));
		this.holeEnv = 0;
		this.sinceSnare = 1e9;
		this.duck = 0;
		this.duckUp = 1 - Math.exp(-1 / (0.0022 * sr));
		this.duckDown = 1 - Math.exp(-1 / (0.009 * sr));
		this.snareEnv = 0;
		this.snareFall = Math.exp(-1 / (0.0022 * sr));
		this.taps = null;
		// Leaves out space and echo, for measuring the layers alone.
		this.dry = false;
		// Everything but the space fades out before a new song begins.
		this.fade = 1;
		this.fadeStep = 0;
		// Gains of the space and echo returns, set by the automatic mix.
		this.returns = { space: 1, echo: 1 };
		// How far the beds rise and recede.
		this.tide = 0;
		// For measuring: a distant instrument's tap is all of it, not only its dry part.
		this.tapWhole = false;
		// What a performer does on top of the song (stage.js); most songs never have one.
		this.stage = null;
		this.wanted = { space: 1, echo: 1 };
		this.sort();
	}

	// Starts over with a new song. The space keeps ringing.
	begin(song) {
		this.song = song;
		this.strips = Array.from({ length: MAX_LAYERS }, () => new Strip(this.sr, this.ctx));
		this.echo.clear();
		this.fade = 1;
		this.fadeStep = 0;
		this.env = this.gapEnv = this.snareEnv = this.holeEnv = this.duck = 0;
		this.sinceSnare = 1e9;
		this.stage?.clear();
		this.sort();
	}

	setReturns({ space, echo }) {
		this.wanted = { space, echo };
	}

	sort() {
		this.order = this.strips.map((s, i) => [ORDER.indexOf(s.role), i]).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[1]);
	}

	setStrip(index, spec) {
		const strip = this.strips[index];
		if (!strip) return;
		strip.set(spec);
		this.sort();
	}

	clearStrip(index) {
		const strip = this.strips[index];
		if (!strip) return;
		strip.set({ role: strip.role, audible: false, volume: 0, fx: [] });
	}

	// How far ahead of a hit the gap opens, in samples: the drum kit's setting.
	gapLength() {
		let gap = 0;
		for (const layer of this.song.layers) if (layer?.kit && layer.active) gap = Math.max(gap, layer.engine.params.gap || 0);
		return Math.round(gap * 0.012 * this.sr);
	}

	// Mixes the block the song has just rendered into outL and outR.
	process(outL, outR, n) {
		const { song, cut, snare, front, frontEnv, spaceL, spaceR, echoIn, wetL, wetR } = this;
		const low = song.low;
		outL.fill(0, 0, n);
		outR.fill(0, 0, n);
		spaceL.fill(0, 0, n);
		spaceR.fill(0, 0, n);
		echoIn.fill(0, 0, n);
		snare.fill(0, 0, n);
		front.fill(0, 0, n);
		wetL.fill(0, 0, n);
		wetR.fill(0, 0, n);

		// What everything else is cut by: the kick's wave over the kick's shape, or an
		// open gap.
		const gap = this.gapLength();
		const { cutSide, breath, hole } = this;
		let ge = this.gapEnv;
		let du = this.duck;
		let ho = this.holeEnv;
		// The sub leaves the snare alone from a little before it until its body is out.
		const holeBefore = gap ? Math.min(0.026, 0.008 + (gap / this.sr) * 1.8) * this.sr : 0;
		const holeAfter = 0.024 * this.sr;
		for (let i = 0; i < n; i++) {
			let open = 0;
			const s = song.snareIn - i;
			if (gap) {
				const k = song.kickIn - i;
				if ((k > 0 && k <= gap) || (s > 0 && s <= gap)) open = 1;
			}
			ge += (open - ge) * (open > ge ? this.gapUp : this.gapDown);
			const w = low.wave[i];
			const env = low.kickEnvelope[i];
			du += (env - du) * (env > du ? this.duckUp : this.duckDown);
			const m = w > du * 0.72 ? w : du * 0.72;
			const d = du * 0.9 > m ? du * 0.9 : m;
			cut[i] = m > ge ? m : ge;
			cutSide[i] = d > ge ? d : ge;
			// The sub's own wave, rectified, scaled by how loud it is.
			const c = low.cycles[i];
			breath[i] = 1 - 0.24 * Math.min(1, low.subLevel[i] * 1.6) * Math.abs(sin1(c - Math.floor(c)));
			if (s === 0) this.sinceSnare = 0;
			const h = holeBefore && ((s > 0 && s <= holeBefore) || this.sinceSnare < holeAfter) ? 1 : 0;
			this.sinceSnare++;
			ho += (h - ho) * 0.006;
			hole[i] = 1 - ho;
		}
		this.gapEnv = ge < 1e-6 ? 0 : ge;
		this.duck = du < 1e-6 ? 0 : du;
		this.holeEnv = ho < 1e-6 ? 0 : ho;

		const { stage } = this;
		if (stage) {
			stage.begin(n);
			stage.unduck(song, this, n);
		}

		let bedsReady = false;
		const tide = song.ctx.playing ? this.tide : 0;
		const seconds = tide ? (song.ctx.beat * 60) / song.ctx.bpm : 0;
		for (const index of this.order) {
			const strip = this.strips[index];
			const [L, R] = song.out[index];
			const mix = ROLE_MIX[strip.role];
			const layer = song.layers[index];
			const now = strip.now;
			const target = strip.target;
			const lowHere = (index === song.kickLayer || index === song.subLayer) && low.active;
			if (!layer || (!song.sounding[index] && strip.tail <= 0 && !lowHere)) {
				now.gain = stage ? target.gain * stage.gain(index) : target.gain;
				if (this.taps) this.tap(index, null, null, n);
				continue;
			}
			strip.fresh = false;
			if (strip.floored && strip.overSub !== song.subLayer >= 0) {
				strip.overSub = song.subLayer >= 0;
				strip.retune();
			}
			strip.tail = song.sounding[index] ? this.sr * 6 : strip.tail - n;
			// Before the effects, so that what they still ring with rings out as it was.
			if (stage) stage.filter(index, L, R, layer.engine, n);
			if (strip.fx.length || strip.tail > 0) {
				for (const { unit } of strip.fx) unit.process(L, R, L, R, n);
				strip.eq.process(L, R, n);
			}

			// Beds wait until everything in front of them is known.
			if (mix.bed && !bedsReady) {
				bedsReady = true;
				let e = this.env;
				for (let i = 0; i < n; i++) {
					const a = Math.abs(front[i]);
					e += (a - e) * (a > e ? this.frontAttack : this.frontRelease);
					frontEnv[i] = e;
				}
				this.env = e < 1e-9 ? 0 : e;
			}

			const step = 1 / n;
			let g = now.gain;
			let pl = now.l;
			let pr = now.r;
			let sp = now.space;
			let ec = now.echo;
			// Faders glide over about 25 ms.
			const glide = Math.min(1, (n / this.sr) * 40);
			const held = stage ? stage.gain(index) : 1;
			const dg = (target.gain * (tide ? tideAt(strip.role, seconds, song.ctx.base, tide) : 1) * held - g) * glide * step;
			const dl = (target.l - pl) * glide * step;
			const dr = (target.r - pr) * glide * step;
			const ds = (target.space - sp) * glide * step;
			const de = (target.echo - ec) * glide * step;
			// What a performer throws goes a way of its own, where it loses its lows.
			const toss = stage?.throws(index) ? stage.places[index].toss : null;
			const [tossL, tossR, tossE] = toss ? stage.tossed : [];
			let ts = toss ? toss.space : 0;
			let te = toss ? toss.echo : 0;
			const dts = toss ? (stage.send(index, 'space') - ts) * glide * step : 0;
			const dte = toss ? (stage.send(index, 'echo') - te) * glide * step : 0;
			const carve = strip.role === 'drums' ? 0 : strip.carve;
			const bySnare = carve * mix.snare;
			const bed = mix.bed * 1.7;
			const width = mix.width;
			let kickLow = index === song.kickLayer ? low.kick : null;
			let subLow = index === song.subLayer ? low.sub : null;
			if (stage && (kickLow || subLow)) [kickLow, subLow] = stage.lows(index, kickLow, subLow, n);
			const lowGain = strip.lowGain;
			const isDrums = strip.role === 'drums';
			// The bass's own upper layer is locked to the sub already.
			const breathes = !isDrums && strip.role !== 'bass' && strip.role !== 'rattle';
			const frontShare = mix.front;
			const { hallL, hallR } = layer.engine;
			const whole = hallL && this.tapWhole;
			let peak = 0;
			for (let i = 0; i < n; i++) {
				g += dg;
				pl += dl;
				pr += dr;
				sp += ds;
				ec += de;
				let mid = (L[i] + R[i]) * 0.5;
				let side = (L[i] - R[i]) * 0.5 * width;
				if (carve) {
					const c = 1 - bySnare * snare[i];
					mid *= (1 - carve * cut[i]) * c;
					side *= (1 - carve * cutSide[i]) * c;
				}
				if (bed) {
					// About 4 dB in the middle and 1 dB at the sides when the front is loud.
					const e = frontEnv[i] * bed;
					mid /= 1 + e;
					side /= 1 + e * 0.25;
				}
				if (breathes) {
					mid *= breath[i];
					side *= breath[i];
				}
				let l = (mid + side) * g * pl;
				let r = (mid - side) * g * pr;
				if (isDrums) {
					// The snare and everything else in the kit but the kick.
					const a = Math.abs(l + r) * 0.8;
					let s = this.snareEnv * this.snareFall;
					if (a > s) s = a;
					this.snareEnv = s;
					const v = s > 1 ? 1 : s;
					if (v > snare[i]) snare[i] = v;
				}
				if (frontShare) front[i] += (l + r) * frontShare;
				if (toss) {
					ts += dts;
					te += dte;
					tossL[i] += (l + (hallL ? hallL[i] * g * pl : 0)) * ts;
					tossR[i] += (r + (hallR ? hallR[i] * g * pr : 0)) * ts;
					tossE[i] += (l + r) * 0.5 * te;
				}
				spaceL[i] += l * sp;
				spaceR[i] += r * sp;
				if (hallL) {
					const hl = hallL[i] * g * pl;
					const hr = hallR[i] * g * pr;
					spaceL[i] += hl * sp;
					spaceR[i] += hr * sp;
					if (whole) {
						hallL[i] = hl + l;
						hallR[i] = hr + r;
					}
				}
				echoIn[i] += (l + r) * 0.5 * ec;
				if (kickLow) {
					const k = kickLow[i] * g;
					l += k;
					r += k;
				}
				if (subLow) {
					// The sub gives way to the kick inside the low end; here it only makes
					// room for the snare.
					const k = subLow[i] * g * lowGain * hole[i];
					l += k;
					r += k;
				}
				outL[i] += l;
				outR[i] += r;
				L[i] = l;
				R[i] = r;
				const p = l < 0 ? -l : l;
				if (p > peak) peak = p;
			}
			now.gain = g;
			now.l = pl;
			now.r = pr;
			now.space = sp;
			now.echo = ec;
			if (toss) {
				toss.space = ts;
				toss.echo = te;
			}
			strip.level = peak;
			// Once an effect's tail has died away the strip rests.
			if (!song.sounding[index] && peak < 1e-6) strip.tail = 0;
			if (this.taps) this.tap(index, whole ? hallL : L, whole ? hallR : R, n);
		}

		stage?.land(spaceL, spaceR, echoIn, n);
		stage?.play(outL, outR, spaceL, spaceR, echoIn, cut, n);
		if (this.dry) return;
		// The key for the wet signals: the dry mix without its lowest octave.
		const key = front;
		const kickHere = stage ? stage.kickHeard : 1;
		const subHere = stage ? stage.subHeard : 1;
		for (let i = 0; i < n; i++) key[i] = (outL[i] + outR[i]) * 0.5 - (low.kick[i] * kickHere + low.sub[i] * subHere) * 0.35;
		const { returns, wanted } = this;
		const glide = Math.min(1, (n / this.sr) * 8);
		returns.space += (wanted.space - returns.space) * glide;
		returns.echo += (wanted.echo - returns.echo) * glide;
		this.echo.process(echoIn, key, wetL, wetR, spaceL, spaceR, n);
		for (let i = 0; i < n; i++) {
			wetL[i] *= returns.echo;
			wetR[i] *= returns.echo;
		}
		if (this.taps) this.tap(MAX_LAYERS + 1, wetL, wetR, n);
		for (let i = 0; i < n; i++) {
			outL[i] += wetL[i];
			outR[i] += wetR[i];
		}
		if (this.fadeStep) for (let i = 0; i < n; i++) {
			const g = this.fade * this.fade;
			outL[i] *= g;
			outR[i] *= g;
			spaceL[i] *= g;
			spaceR[i] *= g;
			this.fade = Math.max(0, this.fade - this.fadeStep);
		}
		wetL.fill(0, 0, n);
		wetR.fill(0, 0, n);
		this.space.process(spaceL, spaceR, key, wetL, wetR, n);
		for (let i = 0; i < n; i++) {
			const c = (1 - 0.62 * cutSide[i]) * this.returns.space;
			wetL[i] *= c;
			wetR[i] *= c;
			outL[i] += wetL[i];
			outR[i] += wetR[i];
		}
		if (this.taps) this.tap(MAX_LAYERS, wetL, wetR, n);
	}

	// Copies a strip's or return's output for stem export and measuring.
	tap(index, L, R, n) {
		const t = this.taps[index];
		if (!t) return;
		if (L) {
			t[0].set(L.subarray(0, n), 0);
			t[1].set(R.subarray(0, n), 0);
		} else {
			t[0].fill(0, 0, n);
			t[1].fill(0, 0, n);
		}
	}
}

export { Equalizer, ROLE_MIX };

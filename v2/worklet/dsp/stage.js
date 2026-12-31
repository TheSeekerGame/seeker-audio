// The stage: what a performer does on top of a song while it plays, and nothing the song
// knows about. It sits between the layers and the mix (console.js):
//
//   gains      Muting and soloing. The layer plays on unheard, so a long tone is there
//              again the moment it is let back in, and a kick nobody hears makes no
//              room for itself.
//   filters    One slider for each layer and one for all of them: to the left the highs
//              go, to the right the lows, and in the middle nothing at all happens to
//              the sound, sample for sample. It is the first thing in a layer's chain.
//   throws     More of a layer into the space and the echo, for as long as it is held, and
//              without its lows.
//   the keys   An instrument of its own, played by hand. It is no layer: it is never
//              measured, saved, or shared.
//
// Everything glides, so nothing clicks however suddenly it is let go. A song played
// without a performer never makes one of these, so it sounds as it always has.

import { createEngine } from './engines/index.js';
import { SVF, clamp } from './core.js';
import { Equalizer } from './console.js';
import { indexFrequency, foldFrequency } from '../../js/tuning.js';

const BLOCK = 128;
// The place of the keys behind the layers, in what is reported and in `set`.
export const KEYS = 8;
const CHUNK = 8;
// Within this much of the middle the filter blends in from nothing.
const EDGE = 0.07;
const WARM = 6;
// The most the blend may change in one chunk.
const FADE = 0.05;
const DARKEST = 110;
const THINNEST = 5200;
// How much a full throw sends, against what a layer can send by itself (about 1). All
// layers together send less each.
const THROW = { space: 1.3, echo: 3.2 };
const TOGETHER = 0.6;
// Nothing under these goes into the space or the echo: thrown basses only blur the song.
const THROW_FLOOR = { space: 240, echo: 300 };
// What is let go on a beat has to be gone by then, so it starts this much before, in seconds.
const LEAD = 0.045;
const PARTS = ['filter', 'space', 'echo'];
const nothing = () => ({ filter: 0, space: 0, echo: 0 });

// The shortest a key sounds, in seconds. A tap on a trackpad is over in a few milliseconds,
// long before most of these sounds have begun.
const SHORTEST = 0.3;

const smooth = (x) => x * x * (3 - 2 * x);

// Low-pass on one side of the middle, high-pass on the other, four poles each.
export class Sweep {
	constructor(sr) {
		this.sr = sr;
		this.position = 0;
		this.target = 0;
		this.side = 0;
		// How far the filter is blended in, and what that comes to.
		this.blend = 0;
		this.wet = 0;
		// Chunks a filter that starts from nothing runs unheard, until it has found the sound.
		this.warm = 0;
		this.stages = [new SVF(), new SVF(), new SVF(), new SVF()];
		this.pull = 1 - Math.exp(-CHUNK / (0.015 * sr));
	}

	get idle() {
		return this.target === 0 && this.position === 0 && this.wet === 0;
	}

	// How much of the lows is let through: a kick the filter has taken away is not there.
	get lows() {
		return this.position <= 0 ? 1 : 1 - smooth(Math.min(1, this.position / 0.35));
	}

	process(L, R, n) {
		if (this.idle) return;
		const { stages, sr } = this;
		const [a, b, c, d] = stages;
		for (let from = 0; from < n; from += CHUNK) {
			const to = Math.min(n, from + CHUNK);
			let next = this.position + (this.target - this.position) * this.pull;
			if (this.target === 0 && Math.abs(next) < 1e-3) next = 0;
			// The other side begins once nothing is heard of this one.
			if (next * this.side < 0 && this.wet > 0) next = 0;
			this.position = next;
			const side = next < 0 ? -1 : next > 0 ? 1 : this.side;
			if (side !== this.side) {
				this.side = side;
				this.warm = WARM;
				for (const f of stages) f.reset();
			}
			const x = Math.min(1, Math.abs(next));
			const cut = side < 0 ? 17000 * (DARKEST / 17000) ** x : 22 * (THINNEST / 22) ** x;
			const q = 0.95 + 0.55 * x;
			a.set(cut, 0.56, sr);
			b.set(cut, q, sr);
			if (R) {
				c.set(cut, 0.56, sr);
				d.set(cut, q, sr);
			}
			const near = this.warm > 0 ? 0 : Math.min(1, x / EDGE);
			if (this.warm > 0) this.warm--;
			this.blend += clamp(near - this.blend, -FADE, FADE);
			const wet = smooth(this.blend);
			const step = (wet - this.wet) / (to - from);
			let w = this.wet;
			for (let i = from; i < to; i++) {
				w += step;
				const l = L[i];
				L[i] = l + ((side < 0 ? b.lp(a.lp(l)) : b.hp(a.hp(l))) - l) * w;
				if (!R) continue;
				const r = R[i];
				R[i] = r + ((side < 0 ? d.lp(c.lp(r)) : d.hp(c.hp(r))) - r) * w;
			}
			this.wet = wet;
		}
		if (this.idle) this.side = 0;
	}
}

// One layer's place on the stage.
class Place {
	constructor(sr) {
		this.main = new Sweep(sr);
		// Kick and sub, and what an instrument plays into the space, pass by themselves.
		this.low = new Sweep(sr);
		this.hall = new Sweep(sr);
		this.gain = 1;
		this.heard = 1;
		this.own = nothing();
		// How much of it is thrown now.
		this.toss = { space: 0, echo: 0 };
		this.kick = new Float32Array(BLOCK);
		this.sub = new Float32Array(BLOCK);
	}
}

// The instrument under the keys.
class Keys {
	constructor(sr, ctx) {
		this.sr = sr;
		this.ctx = ctx;
		this.engine = null;
		this.id = '';
		this.tilt = 0;
		// Sounds on their way out: [engine, gain].
		this.leaving = [];
		this.L = new Float32Array(BLOCK);
		this.R = new Float32Array(BLOCK);
		this.eq = new Equalizer(sr);
		this.eq.set([['hp', 60, 0, 0.7]]);
		this.want = { gain: 0, space: 0.4, echo: 0.2 };
		this.now = { ...this.want };
		this.busy = false;
		this.played = false;
		this.rest = 0;
		// Samples each key has still to sound, and those already let go.
		this.young = new Map();
		this.up = new Set();
	}

	set({ engine, params, gain = 1, level = 1, tilt = 0, space = 0.4, echo = 0.2 }) {
		if (engine !== this.id) {
			if (this.engine) {
				this.off();
				this.leaving.push([this.engine, 1]);
			}
			this.engine = createEngine(engine, this.sr, this.ctx);
			this.id = engine;
			this.played = false;
		}
		this.engine.setParams(params);
		this.tilt = tilt;
		this.want = { gain: gain * level * level, space, echo };
		if (!this.busy) this.now = { ...this.want };
	}

	note({ on, index, vel = 0.8, key }) {
		if (!this.engine) return null;
		if (!on) {
			if (this.young.has(key)) this.up.add(key);
			else this.engine.noteOff(key);
			return null;
		}
		const { palette, root, base, lift = 1 } = this.ctx;
		const freq = foldFrequency(indexFrequency(palette, index, root, base) * lift);
		// High keys of a dark sound are played harder, low ones softer.
		const even = clamp(-this.tilt * 0.8 * Math.log2(freq / 200), -3.5, 3.5);
		this.engine.noteOn(freq, vel * 10 ** (even / 20), 0, key, index);
		this.played = true;
		this.young.set(key, SHORTEST * this.sr);
		return freq;
	}

	off() {
		this.young.clear();
		this.up.clear();
		this.engine?.allOff();
	}

	// Lets go of the keys that were only waiting to have sounded.
	age(n) {
		for (const [key, left] of this.young) {
			if (left > n) this.young.set(key, left - n);
			else {
				this.young.delete(key);
				if (this.up.delete(key)) this.engine.noteOff(key);
			}
		}
	}

	render(n) {
		if (this.young.size) this.age(n);
		const { L, R, engine } = this;
		L.fill(0, 0, n);
		R.fill(0, 0, n);
		this.busy = false;
		const play = (e, g, fall) => {
			e.hallL?.fill(0, 0, n);
			e.hallR?.fill(0, 0, n);
			if (fall) {
				const { l, r } = (this.spare ||= { l: new Float32Array(BLOCK), r: new Float32Array(BLOCK) });
				l.fill(0, 0, n);
				r.fill(0, 0, n);
				e.process(l, r, 0, n);
				for (let i = 0; i < n; i++) {
					const k = g - (fall * i) / n;
					L[i] += l[i] * k;
					R[i] += r[i] * k;
				}
			} else e.process(L, R, 0, n);
			this.busy = true;
		};
		engine?.hallL?.fill(0, 0, n);
		engine?.hallR?.fill(0, 0, n);
		if (engine && (engine.busy || (this.played && engine.idle <= engine.tail))) play(engine, 1, 0);
		const fall = n / (0.25 * this.sr);
		this.leaving = this.leaving.filter((x) => {
			play(x[0], x[1], Math.min(x[1], fall));
			x[1] -= fall;
			return x[1] > 0;
		});
		if (this.rest > 0 || this.busy) {
			this.rest = this.busy ? this.sr * 0.3 : this.rest - n;
			this.eq.process(L, R, n);
			for (let i = 0; i < n; i++) {
				if (Math.abs(L[i]) + Math.abs(R[i]) < 64) continue;
				// Never a number that would stay in the space for good.
				L.fill(0, 0, n);
				R.fill(0, 0, n);
				const { id } = this;
				const { params } = this.engine;
				this.engine = createEngine(id, this.sr, this.ctx);
				this.engine.setParams(params);
				this.eq = new Equalizer(this.sr);
				this.eq.set([['hp', 60, 0, 0.7]]);
				break;
			}
			return true;
		}
		return false;
	}
}

export class Stage {
	constructor(sr, ctx) {
		this.sr = sr;
		this.ctx = ctx;
		this.places = Array.from({ length: KEYS }, () => new Place(sr));
		this.all = nothing();
		// The beats at which something held lets go by itself: [whose, what, beat].
		this.ends = [];
		// What is thrown into the space (left, right) and into the echo, before its lows go.
		this.tossed = Array.from({ length: 3 }, () => new Float32Array(BLOCK));
		this.floors = [THROW_FLOOR.space, THROW_FLOOR.space, THROW_FLOOR.echo].map((hz) =>
			[0.54, 1.31].map((q) => {
				const f = new SVF();
				f.set(hz, q, sr);
				return f;
			}),
		);
		this.tossing = 0;
		this.keys = new Keys(sr, ctx);
		// How much of the kick and of the sub is heard, as it was at the last block.
		this.kickHeard = 1;
		this.subHeard = 1;
	}

	handle(msg, song) {
		switch (msg.type) {
			case 'stage': {
				const mine = msg.index < 0 ? this.all : this.places[msg.index]?.own;
				if (!mine) break;
				for (const part of PARTS) {
					if (!(part in msg)) continue;
					mine[part] = clamp(msg[part], part === 'filter' ? -1 : 0, 1);
					this.ends = this.ends.filter((x) => x[0] !== mine || x[1] !== part);
					if (msg.until !== undefined && mine[part]) this.ends.push([mine, part, msg.until]);
				}
				this.aim();
				break;
			}
			case 'stage-gains':
				msg.gains.forEach((g, i) => this.places[i] && (this.places[i].gain = g));
				break;
			case 'stage-keys':
				this.keys.set(msg);
				break;
			case 'stage-note': {
				const freq = this.keys.note(msg);
				if (freq) song.pushNote(KEYS, msg.index, freq, msg.vel ?? 0.8, 0);
				break;
			}
			case 'stage-off':
				this.clear();
				break;
			default:
				break;
		}
	}

	aim() {
		for (const place of this.places) place.main.target = place.low.target = place.hall.target = place.own.filter || this.all.filter;
	}

	// Everything let go. What still sounds glides back.
	clear() {
		this.keys.off();
		this.all = nothing();
		this.ends = [];
		for (const place of this.places) {
			place.gain = 1;
			place.own = nothing();
		}
		this.aim();
	}

	// Once for each block, before the layers are mixed.
	begin(n) {
		if (this.ends.length && this.ctx.playing) {
			const beat = this.ctx.beat + (LEAD * this.ctx.bpm) / 60;
			const due = this.ends.filter((x) => x[2] <= beat);
			if (due.length) {
				for (const [mine, part] of due) mine[part] = 0;
				this.ends = this.ends.filter((x) => x[2] > beat);
				this.aim();
			}
		}
		const glide = Math.min(1, (n / this.sr) * 60);
		for (const place of this.places) {
			place.heard += (place.gain - place.heard) * glide;
			if (Math.abs(place.gain - place.heard) < 1e-4) place.heard = place.gain;
		}
	}

	// Takes back the room a kick or a sub makes that is not heard now.
	unduck(song, { cut, cutSide, breath }, n) {
		const at = (index) => (index < 0 ? 1 : this.places[index].heard * this.places[index].low.lows);
		const kick = at(song.kickLayer);
		const sub = at(song.subLayer);
		song.low.yields = kick;
		if (kick === 1 && sub === 1 && this.kickHeard === 1 && this.subHeard === 1) return;
		for (let i = 0; i < n; i++) {
			const k = this.kickHeard + ((kick - this.kickHeard) * i) / n;
			const s = this.subHeard + ((sub - this.subHeard) * i) / n;
			cut[i] *= k;
			cutSide[i] *= k;
			breath[i] = 1 - (1 - breath[i]) * s;
		}
		this.kickHeard = kick;
		this.subHeard = sub;
	}

	gain(index) {
		return this.places[index].gain;
	}

	send(index, part) {
		return Math.max(this.places[index].own[part] ** 1.5, this.all[part] ** 1.5 * TOGETHER) * THROW[part];
	}

	// Whether anything of a layer is thrown now, or still on its way back.
	throws(index) {
		const { toss } = this.places[index];
		const on = toss.space > 1e-5 || toss.echo > 1e-5 || this.send(index, 'space') > 0 || this.send(index, 'echo') > 0;
		if (on) this.tossing = this.sr * 0.2;
		else toss.space = toss.echo = 0;
		return on;
	}

	// What the layers threw joins what they send by themselves.
	land(spaceL, spaceR, echoIn, n) {
		if (this.tossing <= 0) return;
		this.tossing -= n;
		[spaceL, spaceR, echoIn].forEach((out, k) => {
			const from = this.tossed[k];
			const [a, b] = this.floors[k];
			for (let i = 0; i < n; i++) out[i] += b.hp(a.hp(from[i]));
			from.fill(0, 0, n);
		});
	}

	// The layer as its instrument plays it, before its effects.
	filter(index, L, R, engine, n) {
		const { main, hall } = this.places[index];
		main.process(L, R, n);
		if (engine.hallL) hall.process(engine.hallL, engine.hallR, n);
	}

	// Its kick and sub, on a copy: others read the same buffers. Both pass one filter each.
	lows(index, kick, sub, n) {
		const place = this.places[index];
		if (place.low.idle) return [kick, sub];
		const out = [null, null];
		// A layer has one or the other; the other half of the filter carries it.
		if (kick) {
			place.kick.set(kick.subarray(0, n));
			out[0] = place.kick;
		}
		if (sub) {
			place.sub.set(sub.subarray(0, n));
			out[1] = place.sub;
		}
		if (kick && sub) place.low.process(place.kick, place.sub, n);
		else place.low.process(kick ? place.kick : place.sub, null, n);
		return out;
	}

	// The keys join the mix behind the layers, giving a little way to the kick.
	play(outL, outR, spaceL, spaceR, echoIn, cut, n) {
		const { keys } = this;
		if (!keys.render(n)) return;
		const { L, R, now, want } = keys;
		const hallL = keys.engine?.hallL;
		const hallR = keys.engine?.hallR;
		const glide = Math.min(1, (n / this.sr) * 40) / n;
		const dg = (want.gain - now.gain) * glide;
		const ds = (want.space - now.space) * glide;
		const de = (want.echo - now.echo) * glide;
		for (let i = 0; i < n; i++) {
			now.gain += dg;
			now.space += ds;
			now.echo += de;
			const g = now.gain * (1 - 0.5 * cut[i]);
			const l = L[i] * g;
			const r = R[i] * g;
			outL[i] += l;
			outR[i] += r;
			spaceL[i] += (l + (hallL ? hallL[i] * g : 0)) * now.space;
			spaceR[i] += (r + (hallR ? hallR[i] * g : 0)) * now.space;
			echoIn[i] += (l + r) * 0.5 * now.echo;
		}
	}
}

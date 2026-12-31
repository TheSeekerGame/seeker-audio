// The master: a tonal balance equalizer, a mono bottom, sides that give way to a
// loud middle and never outweigh it for long; then a clean clipper that takes the tips
// off, and a look-ahead limiter that leans on everything together and glues it. How hard
// both are driven is set by measuring the song's loudest section (js/audio/automix.js),
// not by chasing it, so quiet passages stay quieter. The output reaches 0 dBFS and never
// passes it.

import { SVF, clamp } from './core.js';
import { Equalizer } from './console.js';

export const CEILING = 0.999;
// The clipper's full scale: 3 dB over the ceiling, which is what is left for the limiter.
export const CLIP = CEILING * 1.41;
const KNEE = 0.62;
const SPAN = 1 - KNEE;
// The most the sides may weigh against the middle, so a song survives in mono.
export const WIDEST = 0.84;

// A soft clipper that leaves everything below the knee untouched, sample for
// sample. Above it the curve bends smoothly to full scale. Only what the clipper
// takes away is averaged through its integral, which removes the aliasing a
// plain clipper adds without dulling the signal itself.
export class Clipper {
	constructor() {
		this.x1 = 0;
		this.r1 = 0;
	}

	process(x) {
		const a = x < 0 ? -x : x;
		if (a <= KNEE) {
			if (this.r1 === 0) {
				this.x1 = x;
				return x;
			}
		}
		const u = a - KNEE;
		const end = 2 * SPAN;
		let r = 0;
		if (u > 0) r = u < end ? (u * u * u) / (12 * SPAN) : (8 * SPAN * SPAN * SPAN) / (12 * SPAN) + (a * a - (KNEE + end) ** 2) / 2 - (a - KNEE - end);
		const d = x - this.x1;
		let cut;
		if (d > 1e-4 || d < -1e-4) cut = (r - this.r1) / d;
		else {
			const m = (x + this.x1) * 0.5;
			const b = Math.abs(m) - KNEE;
			cut = b <= 0 ? 0 : (b < end ? (b * b) / (4 * SPAN) : b + KNEE - 1) * Math.sign(m);
		}
		this.x1 = x;
		this.r1 = r;
		return x - cut;
	}
}

// Look-ahead peak limiter: the gain is the sliding minimum of the required gain,
// smoothed by a moving average over the same window, applied to audio delayed by
// that window.
export class Limiter {
	constructor(sr, ceiling = CEILING) {
		this.ceiling = ceiling;
		const look = Math.max(16, Math.round(sr * 0.002));
		this.look = look;
		this.delayL = new Float32Array(look);
		this.delayR = new Float32Array(look);
		this.pos = 0;
		this.qv = new Float32Array(look + 2);
		this.qt = new Float64Array(look + 2);
		this.head = 0;
		this.tail = 0;
		this.t = 0;
		this.release = 1 - Math.exp(-1 / (0.09 * sr));
		this.smooth = 1;
		this.avgBuf = new Float32Array(look).fill(1);
		this.avgSum = look;
		this.avgPos = 0;
		this.reduction = 1;
	}

	process(L, R, n) {
		const look = this.look;
		const size = look + 2;
		let least = 1;
		for (let i = 0; i < n; i++) {
			const l = L[i];
			const r = R[i];
			const peak = Math.max(l < 0 ? -l : l, r < 0 ? -r : r);
			const need = peak > this.ceiling ? this.ceiling / peak : 1;
			const t = this.t++;
			while (this.tail !== this.head) {
				const back = (this.tail - 1 + size) % size;
				if (this.qv[back] >= need) this.tail = back;
				else break;
			}
			this.qv[this.tail] = need;
			this.qt[this.tail] = t + look + 1;
			this.tail = (this.tail + 1) % size;
			while (this.qt[this.head] <= t) this.head = (this.head + 1) % size;
			const lowest = this.qv[this.head];
			if (lowest < this.smooth) this.smooth = lowest;
			else this.smooth += (lowest - this.smooth) * this.release;
			this.avgSum += this.smooth - this.avgBuf[this.avgPos];
			this.avgBuf[this.avgPos] = this.smooth;
			this.avgPos = (this.avgPos + 1) % look;
			const gain = Math.min(1, this.avgSum / look);
			const dl = this.delayL[this.pos];
			const dr = this.delayR[this.pos];
			this.delayL[this.pos] = l;
			this.delayR[this.pos] = r;
			this.pos = (this.pos + 1) % look;
			L[i] = clamp(dl * gain, -this.ceiling, this.ceiling);
			R[i] = clamp(dr * gain, -this.ceiling, this.ceiling);
			if (gain < least) least = gain;
		}
		this.reduction = least;
	}
}

export class Master {
	constructor(sr) {
		this.sr = sr;
		this.eq = new Equalizer(sr);
		// The mix's own level, the listener's volume, and where their product is now.
		this.level = 1;
		this.volume = 1;
		this.gain = 1;
		// How hard the clipper and the limiter are driven, and where that is now.
		this.push = 1;
		this.drive = 1;
		// Measuring wants to hear what comes before them.
		this.open = false;
		this.sideHp = [new SVF(), new SVF()];
		this.setBase(48);
		this.clipL = new Clipper();
		this.clipR = new Clipper();
		this.limiter = new Limiter(sr);
		// Slow power of the middle and the sides, and the width they allow.
		this.midPower = 0;
		this.sidePower = 0;
		this.width = 1;
		this.fresh = true;
	}

	// The sides end just above the sub, so it stays mono whatever the base is.
	setBase(base) {
		this.sideHp[0].set(base * 1.55, 0.54, this.sr);
		this.sideHp[1].set(base * 1.55, 1.31, this.sr);
	}

	// A new song takes its level at once.
	begin() {
		this.fresh = true;
	}

	set({ gain, drive, bands, volume }) {
		if (gain !== undefined) this.level = gain;
		if (drive !== undefined) this.push = drive;
		// 0.85 is the level the mix is made for; above it the limiter works harder.
		if (volume !== undefined) this.volume = (volume / 0.85) ** 2;
		if (this.fresh) {
			this.gain = this.level * this.volume;
			this.drive = this.push;
		}
		if (bands) this.eq.set(bands);
	}

	process(L, R, n) {
		this.fresh = false;
		if (this.eq.stages.length) this.eq.process(L, R, n);
		const [h1, h2] = this.sideHp;
		const step = ((this.level * this.volume - this.gain) * Math.min(1, (n / this.sr) * 6)) / n;
		let g = this.gain;
		const lean = ((this.push - this.drive) * Math.min(1, (n / this.sr) * 6)) / n;
		let d = this.drive;
		const allowed = this.sidePower > 1e-9 ? Math.min(1, WIDEST * Math.sqrt(this.midPower / this.sidePower)) : 1;
		const widen = (clamp(allowed, 0.35, 1) - this.width) / n;
		let width = this.width;
		let midSum = 0;
		let sideSum = 0;
		for (let i = 0; i < n; i++) {
			g += step;
			width += widen;
			const mid = (L[i] + R[i]) * 0.5 * g;
			// Around the sub the mix is mono.
			let side = h2.hp(h1.hp((L[i] - R[i]) * 0.5)) * g;
			midSum += mid * mid;
			sideSum += side * side;
			const m = mid < 0 ? -mid : mid;
			side *= width * (1 - 0.45 * (m > 1 ? 1 : m));
			d += lean;
			L[i] = (mid + side) * d;
			R[i] = (mid - side) * d;
		}
		this.gain = g;
		this.drive = d;
		this.width = width;
		const slow = Math.min(1, n / (0.4 * this.sr));
		this.midPower += (midSum / n - this.midPower) * slow;
		this.sidePower += (sideSum / n - this.sidePower) * slow;
		if (!this.open) this.squeeze(L, R, n);
	}

	squeeze(L, R, n) {
		for (let i = 0; i < n; i++) {
			L[i] = this.clipL.process(L[i] / CLIP) * CLIP;
			R[i] = this.clipR.process(R[i] / CLIP) * CLIP;
		}
		this.limiter.process(L, R, n);
	}
}

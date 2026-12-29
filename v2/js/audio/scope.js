// The last second of sound, as the listener hears it now: the worklet sends what it
// plays (engine.show), and this hands out the stretch that is just leaving the
// speakers, later than the audio clock by the output's latency.

import { makeFft } from './fft.js';

const SIZE = 1 << 16;
const MASK = SIZE - 1;
// Sound arrives in lumps of a thirtieth of a second. Pictures run at least this far
// behind the clock, so the next lump is always there in time.
const LAG = 0.045;
const QUIET = 2e-4;

const fft = makeFft(4096);
export const BINS = 1200;

export class Scope {
	constructor(audio) {
		this.audio = audio;
		this.l = new Float32Array(SIZE);
		this.r = new Float32Array(SIZE);
		this.end = 0;
		this.loudUntil = 0;
		// Level of every bin in dB, 0 for a full-scale sine.
		this.db = new Float32Array(BINS).fill(-120);
	}

	get sr() {
		return this.audio.ctx?.sampleRate || 48000;
	}

	get binHz() {
		return this.sr / fft.size;
	}

	push({ frame, l, r }) {
		let peak = 0;
		for (let i = 0; i < l.length; i++) {
			const at = (frame + i) & MASK;
			this.l[at] = l[i];
			this.r[at] = r[i];
			const x = Math.abs(l[i]) + Math.abs(r[i]);
			if (x > peak) peak = x;
		}
		this.end = frame + l.length;
		if (peak > QUIET) this.loudUntil = this.end;
	}

	// The moment being heard, in seconds of the audio clock.
	get time() {
		const { ctx, latency } = this.audio;
		return ctx ? ctx.currentTime - Math.max(latency, LAG) : 0;
	}

	// The same moment as a frame that has arrived.
	get now() {
		return Math.max(0, Math.min(this.end, Math.floor(this.time * this.sr)));
	}

	// Whether anything can still be heard, or is about to be.
	get sounding() {
		return this.loudUntil > 0 && this.time * this.sr < this.loudUntil + this.sr * 0.3;
	}

	// The middle of the two channels over `length` frames from `start`, as `out.length`
	// averages: a smooth line, however fine the sound. Returns its highest point.
	trace(out, start, length) {
		const step = length / out.length;
		let peak = 0;
		for (let i = 0; i < out.length; i++) {
			const from = Math.floor(start + i * step);
			const to = Math.max(from + 1, Math.floor(start + (i + 1) * step));
			let sum = 0;
			for (let k = from; k < to; k++) sum += this.l[k & MASK] + this.r[k & MASK];
			const x = sum / (2 * (to - from));
			out[i] = x;
			const size = Math.abs(x);
			if (size > peak) peak = size;
		}
		return peak;
	}

	// Left and right without their lows, which are the same in both ears and would hide
	// the rest. Pairs of frames are averaged. Returns the highest point.
	pairs(L, R, end) {
		const n = L.length;
		const k = (2 * Math.PI * 130) / this.sr;
		let a = 0;
		let b = 0;
		let peak = 0;
		let at = end - 2 * n - 400;
		for (; at < end - 2 * n; at++) {
			a += k * (this.l[at & MASK] - a);
			b += k * (this.r[at & MASK] - b);
		}
		for (let i = 0; i < n; i++, at += 2) {
			const l = (this.l[at & MASK] + this.l[(at + 1) & MASK]) / 2;
			const r = (this.r[at & MASK] + this.r[(at + 1) & MASK]) / 2;
			a += 2 * k * (l - a);
			b += 2 * k * (r - b);
			L[i] = l - a;
			R[i] = r - b;
			peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
		}
		return peak;
	}

	// Fills `db` from the sound around now, both channels in one transform.
	analyse() {
		const { size, re, im, window, reversed, transform } = fft;
		const start = Math.min(this.end, this.now + size / 4) - size;
		for (let i = 0; i < size; i++) {
			const j = reversed[i];
			const at = (start + i) & MASK;
			re[j] = this.l[at] * window[i];
			im[j] = this.r[at] * window[i];
		}
		transform();
		const scale = 4 / (size * size);
		for (let i = 1; i < BINS; i++) {
			const j = size - i;
			this.db[i] = 10 * Math.log10((re[i] * re[i] + im[i] * im[i] + re[j] * re[j] + im[j] * im[j]) * scale + 1e-12);
		}
	}

	// Level at any frequency, with the fall of music towards the highs evened out, as
	// 0 (nothing) to 1 (as strong as it gets).
	level(hz) {
		const x = Math.min(BINS - 2, hz / this.binHz);
		const i = Math.floor(x);
		const db = this.db[i] + (this.db[i + 1] - this.db[i]) * (x - i);
		return Math.max(0, Math.min(1, (db + 4 * Math.log2(hz / 60) + 52) / 50));
	}
}

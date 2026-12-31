// How loud a single hit is. The tools and tests use it to calibrate the kits, and a
// worker uses it to bring every piece found by rolling the dice to the level of the one
// it stands in for.

import { DrumsEngine } from '../../worklet/dsp/engines/drums.js';
import { PercEngine } from '../../worklet/dsp/engines/perc.js';
import { LowEnd } from '../../worklet/dsp/lowend.js';
import { PIECE_VOLUME, rollSound } from '../pieces.js';
import { Rng } from '../rng.js';
import { KWeight } from './loudness.js';
import { createEngine } from '../../worklet/dsp/engines/index.js';

const SR = 48000;
const BLOCK = 128;

// One hit, block by block: `each` gets the left and the right of it.
function strike(engineId, params, row, vel, pieces, seconds, each) {
	const ctx = { palette: [1, 9, 19, 21, 3, 7], root: 2, base: 48, bpm: 90, beat: 0, playing: false, sources: new Map(), quality: 2 };
	const low = new LowEnd(SR, ctx);
	ctx.low = low;
	const engine = engineId === 'drums' ? new DrumsEngine(SR, ctx) : new PercEngine(SR, ctx);
	engine.setParams(params);
	if (pieces) engine.setPieces(pieces);
	if (engineId === 'drums' && row === 0) low.queueKick(0, vel, engine.kickRecipe());
	engine.noteOn(0, vel, 0, -1, row);
	const L = new Float32Array(BLOCK);
	const R = new Float32Array(BLOCK);
	for (let b = 0; b < (seconds * SR) / BLOCK; b++) {
		low.render(BLOCK, 1e9);
		L.fill(0);
		R.fill(0);
		engine.process(L, R, 0, BLOCK);
		for (let i = 0; i < BLOCK; i++) {
			L[i] += low.kick[i];
			R[i] += low.kick[i];
		}
		each(L, R);
	}
}

// The loudest eighth of a second of one drum hit, K-weighted, in dB. The kick
// includes its body from the low end.
export function hitLoudness(engineId, params, row, vel = 0.85, { pieces = null, seconds = 1 } = {}) {
	const kl = new KWeight(SR);
	const kr = new KWeight(SR);
	const blocks = [];
	strike(engineId, params, row, vel, pieces, seconds, (L, R) => {
		let sum = 0;
		for (let i = 0; i < BLOCK; i++) sum += kl.process(L[i]) ** 2 + kr.process(R[i]) ** 2;
		blocks.push(sum / BLOCK);
	});
	const span = Math.round((SR * 0.125) / BLOCK);
	let best = 0;
	for (let b = 0; b + span < blocks.length; b++) {
		let s = 0;
		for (let k = 0; k < span; k++) s += blocks[b + k];
		best = Math.max(best, s / span);
	}
	return 10 * Math.log10(best + 1e-12);
}

// --- Telling two hits apart -----------------------------------------------------------

const BANDS = [60, 120, 250, 500, 1200, 3000, 6500, 12000];
// Moments of a hit, in seconds: its attack in detail, its tail in a stroke.
const MOMENTS = [0.01, 0.03, 0.07, 0.15, 0.3, 0.48];
const FAINT = 36;

// What a hit looks like: how loud each band is at each moment, in dB.
export function hitPicture(params, row, piece) {
	const bands = BANDS.map((hz) => {
		const w = (2 * Math.PI * hz) / SR;
		const a = Math.sin(w) / 2.8;
		return { b: a / (1 + a), c: (2 * Math.cos(w)) / (1 + a), d: (1 - a) / (1 + a), x1: 0, x2: 0, y1: 0, y2: 0, sum: 0, out: [] };
	});
	const ends = MOMENTS.map((t) => Math.round((t * SR) / BLOCK));
	let block = 0;
	let k = 0;
	strike('drums', params, row, 0.85, piece ? { [row]: { ...piece, volume: PIECE_VOLUME.default } } : null, MOMENTS[MOMENTS.length - 1], (L, R) => {
		for (const f of bands) {
			for (let i = 0; i < BLOCK; i++) {
				const x = L[i] + R[i];
				const y = f.b * (x - f.x2) + f.c * f.y1 - f.d * f.y2;
				f.x2 = f.x1;
				f.x1 = x;
				f.y2 = f.y1;
				f.y1 = y;
				f.sum += y * y;
			}
		}
		if (++block < ends[k]) return;
		const n = (ends[k] - (ends[k - 1] || 0)) * BLOCK;
		for (const f of bands) {
			f.out.push(10 * Math.log10(f.sum / n + 1e-9));
			f.sum = 0;
		}
		k++;
	});
	return bands.flatMap((f) => f.out);
}

// How far apart two hits are, in dB, over everything loud enough in either to be heard.
export function hitDistance(a, b) {
	const floor = Math.max(...a, ...b) - FAINT;
	let sum = 0;
	let n = 0;
	a.forEach((x, i) => {
		if (x <= floor && b[i] <= floor) return;
		sum += Math.abs(Math.max(x, floor) - Math.max(b[i], floor));
		n++;
	});
	return n ? sum / n : 0;
}

// Far enough apart that nobody has to ask whether anything has changed.
const PLAIN = 6;
const TRIES = 7;

// Another sound for a piece, at the level of the kit's own: the first of a few that is
// plainly not the one before, or the one furthest from it.
export function anotherPiece(params, row, now, seed) {
	const rng = new Rng(seed);
	const before = hitPicture(params, row, now);
	let best = null;
	for (let i = 0; i < TRIES; i++) {
		const sound = rollSound(row, rng, now);
		sound.trim = weighPiece(params, row, sound);
		const far = hitDistance(before, hitPicture(params, row, sound));
		if (!best || far > best.far) best = { sound, far };
		if (far >= PLAIN) break;
	}
	return best.sound;
}

// The gain that makes a piece as loud as what the kit has in its row. Kicks are made to
// one level already. Smooth hats have a level of their own, so they are weighed as struck.
export function weighPiece(params, row, piece) {
	if (row === 0) return 0;
	const plain = { ...params, smooth: 0 };
	const quick = { seconds: 0.5 };
	const target = hitLoudness('drums', plain, row, 0.85, quick);
	let trim = 1.5;
	// The drum bus is not linear, so the gain is found by trying.
	for (let k = 0; k < 5; k++) {
		const now = hitLoudness('drums', plain, row, 0.85, { ...quick, pieces: { [row]: { ...piece, trim, volume: PIECE_VOLUME.default, hold: null } } });
		const step = 10 ** ((target - now) / 20);
		trim = Math.min(24, Math.max(0.05, trim * step));
		if (Math.abs(target - now) < 0.2) break;
	}
	return Math.round(trim * 100) / 100;
}

// The level a held note of the instrument under the keys (js/perform.js) comes to in the
// mix, in K-weighted dB: a little before the melody of a song.
const KEYS_LOUDNESS = -17.5;

// The gain that brings an instrument there, and how its level tilts from low to high notes,
// in dB for each octave. Only the first second counts: under a finger there is rarely more.
export function weighKeys({ engine: id, params }) {
	const levels = [110, 300, 900].map((hz) => {
		const ctx = { palette: [1, 9, 19, 21, 3, 7], root: 2, base: 48, bpm: 90, beat: 0, playing: false, sources: new Map(), quality: 2 };
		const engine = createEngine(id, SR, ctx);
		engine.setParams(params);
		engine.noteOn(hz, 0.8, 0, 1, 0);
		const [l, r] = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
		const [kl, kr] = [new KWeight(SR), new KWeight(SR)];
		const parts = [];
		let sum = 0;
		for (let b = 1; b <= SR / BLOCK; b++) {
			l.fill(0);
			r.fill(0);
			engine.hallL?.fill(0);
			engine.hallR?.fill(0);
			engine.process(l, r, 0, BLOCK);
			for (let i = 0; i < BLOCK; i++) sum += kl.process(l[i] + (engine.hallL?.[i] || 0) * 0.5) ** 2 + kr.process(r[i] + (engine.hallR?.[i] || 0) * 0.5) ** 2;
			if (b % 75) continue;
			parts.push(sum / (75 * BLOCK));
			sum = 0;
		}
		// The louder half of it: what stands out, not what it swells from.
		parts.sort((a, b) => b - a);
		const half = parts.slice(0, Math.ceil(parts.length / 2));
		return 10 * Math.log10(half.reduce((a, b) => a + b, 0) / half.length + 1e-9);
	});
	const loud = (levels[0] + levels[1]) / 2;
	return { gain: Math.round(Math.min(24, Math.max(0.05, 10 ** ((KEYS_LOUDNESS - loud) / 20))) * 1000) / 1000, tilt: Math.round(((levels[2] - levels[0]) / Math.log2(900 / 110)) * 10) / 10 };
}

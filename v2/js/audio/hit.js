// How loud a single hit is. The tools and tests use it to calibrate the kits, and a
// worker uses it to bring every piece found by rolling the dice to the level of the one
// it stands in for.

import { DrumsEngine } from '../../worklet/dsp/engines/drums.js';
import { PercEngine } from '../../worklet/dsp/engines/perc.js';
import { LowEnd } from '../../worklet/dsp/lowend.js';
import { PIECE_VOLUME } from '../pieces.js';
import { KWeight } from './loudness.js';
import { createEngine } from '../../worklet/dsp/engines/index.js';

const SR = 48000;
const BLOCK = 128;

// The loudest eighth of a second of one drum hit, K-weighted, in dB. The kick
// includes its body from the low end.
export function hitLoudness(engineId, params, row, vel = 0.85, { pieces = null, seconds = 1 } = {}) {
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
	const kl = new KWeight(SR);
	const kr = new KWeight(SR);
	const blocks = [];
	for (let b = 0; b < (seconds * SR) / BLOCK; b++) {
		low.render(BLOCK, 1e9);
		L.fill(0);
		R.fill(0);
		engine.process(L, R, 0, BLOCK);
		let sum = 0;
		for (let i = 0; i < BLOCK; i++) sum += kl.process(L[i] + low.kick[i]) ** 2 + kr.process(R[i] + low.kick[i]) ** 2;
		blocks.push(sum / BLOCK);
	}
	const span = Math.round((SR * 0.125) / BLOCK);
	let best = 0;
	for (let b = 0; b + span < blocks.length; b++) {
		let s = 0;
		for (let k = 0; k < span; k++) s += blocks[b + k];
		best = Math.max(best, s / span);
	}
	return 10 * Math.log10(best + 1e-12);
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
		trim = Math.min(16, Math.max(0.05, trim * step));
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

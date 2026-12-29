// Plays single sounds of the instruments offline and measures them. Used by
// calibrate.mjs and by the tests.

import { createEngine } from '../worklet/dsp/engines/index.js';
import { LowEnd } from '../worklet/dsp/lowend.js';
import { KWeight } from '../js/audio/loudness.js';
import { INSTRUMENTS } from '../js/instruments.js';

export { hitLoudness } from '../js/audio/hit.js';

export const SR = 48000;
const BLOCK = 128;

// The loudness of a bass model's upper layer, and of its sub, over a held note.
export function bassLoudness(params, freq = 96) {
	const ctx = { palette: [1, 9, 19, 21, 3, 7], root: 2, base: 48, bpm: 90, beat: 0, playing: false, sources: new Map(), quality: 2 };
	const low = new LowEnd(SR, ctx);
	ctx.low = low;
	const engine = createEngine('bass', SR, ctx);
	engine.setParams(params);
	const L = new Float32Array(BLOCK);
	const R = new Float32Array(BLOCK);
	const meters = [new KWeight(SR), new KWeight(SR), new KWeight(SR)];
	let top = 0;
	let sub = 0;
	const total = Math.round((SR * 6) / BLOCK);
	const every = Math.round((SR * 0.75) / BLOCK);
	for (let b = 0; b < total; b++) {
		if (b % every === 0) {
			low.queueNote(0, freq, 0.85, Math.round(SR * 0.6), engine.subShape());
			engine.noteOn(freq, 0.85, Math.round(SR * 0.6), -1, 0);
		}
		low.render(BLOCK, 1e9);
		L.fill(0);
		R.fill(0);
		engine.process(L, R, 0, BLOCK);
		for (let i = 0; i < BLOCK; i++) {
			top += meters[0].process(L[i]) ** 2 + meters[1].process(R[i]) ** 2;
			sub += 2 * meters[2].process(low.sub[i]) ** 2;
		}
	}
	const db = (x) => 10 * Math.log10(x / (total * BLOCK) + 1e-12);
	return { top: db(top), sub: db(sub) };
}

export const DRUM_STYLES = INSTRUMENTS.drums.params[0].options;
export const PERC_KITS = INSTRUMENTS.perc.params[0].options;
export const BASS_MODELS = INSTRUMENTS.bass.params[0].options;

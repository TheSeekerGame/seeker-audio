// The song: up to eight layers, each an instrument playing a looping step
// pattern. The sequencer runs inside the audio callback, so every note starts
// on its exact sample. Pitches come only from the palette, which keeps every
// note a harmonic of the base.
//
// Nothing here is decided by chance at the moment it plays: whether a "sometimes"
// note sounds, and how hard, depends only on where it is in the song. So a link
// plays the same performance every time, and the song always knows which kicks
// and snares are coming. The low end uses that to land the sub on each kick, and
// the mix uses it to open a short gap just before a hit.

import { createEngine } from './engines/index.js';
import { LowEnd } from './lowend.js';
import { clamp, chanceAt } from './core.js';
import { indexFrequency, foldFrequency, tempoBpm, normalizePalette, nearestStep, DEFAULT_ROOT, DEFAULT_TEMPO, FUNDAMENTAL_HZ } from '../../js/tuning.js';
import { INSTRUMENTS } from '../../js/instruments.js';

export const MAX_LAYERS = 8;
export const BLOCK = 128;
const MAX_EVENTS = 128;
const FADE_SECONDS = 0.04;
export const KICK_ROW = 0;
export const SNARE_ROW = 1;
// No instrument comes near this level; a sample beyond it (or not a number) is broken.
const BROKEN_LEVEL = 64;
const FAR = 1e9;
// How far ahead the next kick is looked for, in beats.
const HORIZON = 8;
// "No hit in sight" is stored as this plus the beat at which to look again.
const NONE = 1e8;

class Layer {
	constructor(engineId, engine) {
		this.engineId = engineId;
		this.engine = engine;
		const def = INSTRUMENTS[engineId];
		this.drums = !!def?.drums;
		this.kit = engineId === 'drums';
		this.bass = engineId === 'bass';
		this.rate = 4;
		this.length = 16;
		this.steps = [];
		this.pattern = null;
		// Which rows of a kit are heard, one bit each.
		this.rows = -1;
		this.follow = true;
		this.octave = 0;
		this.gate = 0.9;
		this.active = true;
		// Which sections of the song this layer plays in, one bit each.
		this.sections = -1;
		this.live = [];
		this.retired = null;
		this.retiredGain = 0;
		this.evOffset = new Int32Array(MAX_EVENTS);
		this.evFreq = new Float32Array(MAX_EVENTS);
		this.evVel = new Float32Array(MAX_EVENTS);
		this.evGate = new Int32Array(MAX_EVENTS);
		this.evRow = new Int32Array(MAX_EVENTS);
		this.evStep = new Int32Array(MAX_EVENTS);
		this.evCount = 0;
		// The beat of the next kick and snare, found once and kept until it passes.
		this.nextKick = -1;
		this.nextSnare = -1;
		this.hasKick = false;
		this.hasSnare = false;
	}

	setPattern(pattern) {
		this.pattern = pattern;
		this.rate = pattern?.rate || 4;
		this.length = clamp(Math.round(pattern?.length || 16), 1, 128);
		const steps = Array.from({ length: this.length }, () => []);
		this.hasKick = this.hasSnare = false;
		for (const note of pattern?.notes || []) {
			const [step, row, len = 1, vel = 0.8, chance = 1] = note;
			if (step < 0 || step >= this.length) continue;
			// A silent piece is not played at all, so nothing makes room for it either.
			if (this.kit && !((this.rows >> row) & 1)) continue;
			steps[step].push({ row, len, vel, chance });
			if (this.kit && row === KICK_ROW) this.hasKick = true;
			if (this.kit && row === SNARE_ROW) this.hasSnare = true;
		}
		this.steps = steps;
		this.nextKick = this.nextSnare = -1;
	}
}

export class Song {
	constructor(sr, shared = {}) {
		this.sr = sr;
		this.ctx = shared;
		const ctx = this.ctx;
		ctx.palette = normalizePalette([1, 9, 19, 21, 3, 7]);
		ctx.root = DEFAULT_ROOT;
		ctx.base = FUNDAMENTAL_HZ;
		ctx.bpm = tempoBpm(DEFAULT_TEMPO);
		ctx.beat = 0;
		ctx.meter = 4;
		ctx.playing = false;
		ctx.open = 1;
		ctx.sources = ctx.sources || new Map();
		ctx.quality = ctx.quality ?? 2;
		this.tempo = DEFAULT_TEMPO;
		this.layers = new Array(MAX_LAYERS).fill(null);
		this.harmony = [0];
		this.swing = 0;
		// Beats in a bar.
		this.meter = 4;
		this.form = { bars: 8, count: 1, fills: false };
		// What each section's pitches are multiplied by, in turn, and whether the kick
		// and sub stay where they are meanwhile.
		this.steps = [1];
		this.ground = true;
		this.notes = [];
		this.levels = new Float32Array(MAX_LAYERS);
		this.fadeStep = 1 / (FADE_SECONDS * sr);
		this.out = Array.from({ length: MAX_LAYERS }, () => [new Float32Array(BLOCK), new Float32Array(BLOCK)]);
		this.sounding = new Uint8Array(MAX_LAYERS);
		this.scratch = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
		this.low = new LowEnd(sr, ctx);
		ctx.low = this.low;
		this.oldLow = null;
		this.oldLowGain = 0;
		// The layers whose notes the low end is playing.
		this.kickLayer = -1;
		this.subLayer = -1;
		// Samples from the block's start to the next kick and snare, for the mix.
		this.kickIn = FAR;
		this.snareIn = FAR;
		this.kickStrength = 0;
	}

	// --- Messages from the interface --------------------------------------------

	handle(msg) {
		switch (msg.type) {
			case 'tuning':
				this.ctx.palette = normalizePalette(msg.palette);
				this.ctx.root = msg.root;
				this.ctx.base = msg.base || FUNDAMENTAL_HZ;
				this.ctx.bpm = tempoBpm(this.tempo, this.ctx.base);
				break;
			case 'tempo':
				this.tempo = msg.tempo;
				this.ctx.bpm = tempoBpm(msg.tempo, this.ctx.base);
				this.swing = clamp(msg.swing || 0, 0, 0.75);
				this.meter = this.ctx.meter = msg.meter || 4;
				this.forget();
				break;
			case 'harmony':
				this.harmony = msg.shifts?.length ? msg.shifts.slice() : [0];
				break;
			case 'form':
				this.form = { bars: msg.bars || 8, count: Math.max(1, msg.count || 1), fills: !!msg.fills };
				this.steps = (msg.tones?.length ? msg.tones : [1]).map((h) => nearestStep(h).reduce((a, b) => a / b));
				this.ground = msg.ground !== false;
				this.forget();
				break;
			case 'layer':
				this.setLayer(msg.index, msg.layer);
				break;
			case 'params':
				this.layers[msg.index]?.engine.setParams(msg.params);
				break;
			case 'pieces': {
				const layer = this.layers[msg.index];
				if (layer) this.setPieces(layer, msg);
				break;
			}
			case 'pattern':
				this.layers[msg.index]?.setPattern(msg.pattern);
				break;
			case 'flags': {
				const layer = this.layers[msg.index];
				if (layer) this.applyFlags(layer, msg);
				break;
			}
			case 'remove':
				this.removeLayer(msg.index);
				break;
			case 'play':
				this.ctx.beat = 0;
				this.ctx.playing = true;
				this.forget();
				break;
			case 'restart':
				this.restart();
				break;
			case 'stop':
				this.stop();
				break;
			case 'live':
				this.layers[msg.index]?.live.push(msg);
				break;
			case 'source':
				this.ctx.sources.set(msg.id, { data: msg.data, right: msg.right || null, rootHz: msg.rootHz, sr: msg.sr, gain: msg.gain || 1 });
				break;
			case 'forget-source':
				this.ctx.sources.delete(msg.id);
				break;
			default:
				break;
		}
	}

	// The next hits are looked up again after anything moves them.
	forget() {
		for (const layer of this.layers) if (layer) layer.nextKick = layer.nextSnare = -1;
	}

	applyFlags(layer, spec) {
		if ('follow' in spec) layer.follow = !!spec.follow;
		if ('octave' in spec) layer.octave = Math.round(spec.octave || 0);
		if ('gate' in spec) layer.gate = clamp(spec.gate ?? 0.9, 0.05, 1);
		if ('sections' in spec) layer.sections = spec.sections ?? -1;
		if ('active' in spec) {
			const was = layer.active;
			layer.active = !!spec.active;
			if (!layer.active) {
				layer.engine.allOff();
				if (was && layer.bass) this.low.release(0);
			}
		}
		layer.nextKick = layer.nextSnare = -1;
	}

	// Its own sound, level, mute, and solo for every piece of a kit.
	setPieces(layer, { pieces, rows = -1 }) {
		if (!layer.kit) return;
		layer.engine.setPieces(pieces);
		if (rows === layer.rows) return;
		layer.rows = rows;
		if (layer.pattern) layer.setPattern(layer.pattern);
	}

	// A fresh instrument set up like another one.
	twin(layer) {
		const fresh = createEngine(layer.engineId, this.sr, this.ctx);
		fresh.setParams(layer.engine.params);
		if (layer.kit) fresh.setPieces(layer.engine.asked);
		return fresh;
	}

	setLayer(index, spec) {
		if (index < 0 || index >= MAX_LAYERS) return;
		let layer = this.layers[index];
		if (!layer || layer.engineId !== spec.engine) {
			const next = new Layer(spec.engine, createEngine(spec.engine, this.sr, this.ctx));
			if (layer) {
				layer.engine.allOff();
				if (layer.bass) this.low.release(0);
				next.retired = layer.engine;
				next.retiredGain = 1;
			}
			layer = next;
			this.layers[index] = layer;
		}
		layer.engine.setParams(spec.params || {});
		this.setPieces(layer, spec);
		layer.setPattern(spec.pattern);
		this.applyFlags(layer, spec);
	}

	// Plays from the first beat again. Whatever was sounding fades out within
	// FADE_SECONDS instead of ringing into the new start.
	restart() {
		for (const layer of this.layers) {
			// A layer already fading an old instrument has a fresh, silent one.
			if (!layer || layer.removing || layer.retired) continue;
			const fresh = this.twin(layer);
			layer.engine.allOff();
			layer.retired = layer.engine;
			layer.retiredGain = 1;
			layer.engine = fresh;
		}
		if (this.low.active) {
			this.oldLow = this.low;
			this.oldLowGain = 1;
			this.low = new LowEnd(this.sr, this.ctx);
			this.ctx.low = this.low;
		}
		this.ctx.beat = 0;
		this.ctx.playing = true;
		this.forget();
	}

	removeLayer(index) {
		const layer = this.layers[index];
		if (!layer) return;
		layer.engine.allOff();
		if (layer.bass) this.low.release(0);
		layer.active = false;
		layer.steps = [];
		layer.hasKick = layer.hasSnare = false;
		layer.removing = true;
	}

	stop() {
		this.ctx.playing = false;
		this.ctx.beat = 0;
		for (const layer of this.layers) layer?.engine.allOff();
		this.low.release(0);
		this.forget();
	}

	// --- What plays when -----------------------------------------------------------

	section(bar) {
		return Math.floor(bar / this.form.bars) % this.form.count;
	}

	// How open the filters that follow the song are: fully while there is a kick. Where the
	// kick rests they begin closed and open until it is back. Without one they breathe
	// over two sections.
	opening(beat) {
		const { bars, count } = this.form;
		let kicks = 0;
		for (const layer of this.layers) if (layer?.active && layer.hasKick) kicks |= layer.sections;
		const long = bars * this.meter;
		if (!kicks) return 0.5 + 0.5 * Math.cos((Math.PI * beat) / long);
		const has = (s) => (kicks >> (((s % count) + count) % count)) & 1;
		const block = Math.floor(beat / long + 1e-9);
		if (count <= 1 || has(block)) return 1;
		let from = block;
		let to = block + 1;
		while (block - from < count && !has(from - 1)) from--;
		while (to - block < count && !has(to)) to++;
		// The last bar is as open as what follows it.
		return Math.min(1, (beat / long - from) / Math.max(0.5, to - from - 1 / bars));
	}

	// What a bar's pitches are multiplied by.
	stepAt(bar) {
		const { steps } = this;
		return steps.length > 1 ? steps[Math.floor(bar / this.form.bars) % steps.length] : steps[0];
	}

	moves(layer) {
		return this.steps.length > 1 && !layer.drums && layer.engineId !== 'rattle' && !(layer.bass && this.ground);
	}

	// The beat at which the ground next changes under a moment.
	nextTurn(beat) {
		const { steps } = this;
		const span = this.form.bars * this.meter;
		const block = Math.floor(beat / span + 1e-9);
		for (let k = 1; k <= steps.length; k++) {
			if (steps[(block + k) % steps.length] !== steps[block % steps.length]) return (block + k) * span;
		}
		return Infinity;
	}

	// Whether a layer's note at a beat is played. The layer must be part of the
	// section. With fills on, the last bar before a new section drops the kick for a
	// beat or two, and some sections open with one hit and then hold the low end
	// back for most of a bar before the groove lands.
	plays(layer, row, beat) {
		const { bars, count, fills } = this.form;
		if (count <= 1) return true;
		const { meter } = this;
		const bar = Math.floor(beat / meter);
		const section = this.section(bar);
		if (layer.sections !== -1 && !((layer.sections >> section) & 1)) return false;
		const low = layer.bass || (layer.kit && row === KICK_ROW);
		if (!fills || !low) return true;
		const block = Math.floor(bar / bars);
		const at = beat - bar * meter;
		if (bar % bars === bars - 1 && layer.kit) return at < meter - (chanceAt(block, 7, 3) < 0.5 ? 1 : 2);
		if (bar % bars === 0 && section > 0 && chanceAt(block, 5, 9) < 0.4) return at < 0.01 || at >= Math.min(3, meter - 1);
		return true;
	}

	stepBeat(layer, k) {
		const rate = layer.rate;
		const swingable = rate === 2 || rate === 4 || rate === 8;
		return k / rate + (swingable && k % 2 === 1 ? (this.swing * 0.5) / rate : 0);
	}

	// The beat of the first hit on a row at or after `from`, or Infinity.
	nextHit(layer, index, row, from) {
		const rate = layer.rate;
		const last = Math.ceil((from + HORIZON) * rate);
		for (let k = Math.max(0, Math.floor(from * rate) - 1); k <= last; k++) {
			const beat = this.stepBeat(layer, k);
			if (beat < from - 1e-9) continue;
			for (const note of layer.steps[k % layer.length]) {
				if (note.row !== row) continue;
				if (note.chance < 1 && chanceAt(k, row, index) >= note.chance) continue;
				if (this.plays(layer, row, beat)) return beat;
			}
		}
		return Infinity;
	}

	// A hit already found is kept until it passes. Where none was found within the
	// horizon, the search starts again twice a horizon.
	upcoming(layer, index, row, known, from) {
		if (known >= from && known < NONE) return known;
		if (known >= NONE && from < known - NONE) return known;
		const beat = this.nextHit(layer, index, row, from);
		return beat < NONE ? beat : NONE + from + HORIZON / 2;
	}

	frequencyFor(layer, row, bar) {
		const ctx = this.ctx;
		const n = ctx.palette.length;
		const shift = layer.follow ? this.harmony[((bar % this.harmony.length) + this.harmony.length) % this.harmony.length] : 0;
		const step = this.moves(layer) ? this.stepAt(bar) : 1;
		return foldFrequency(indexFrequency(ctx.palette, row + shift + layer.octave * n, ctx.root, ctx.base) * step);
	}

	// Collects the pattern notes that start within this block.
	collect(layer, index, startBeat, endBeat, samplesPerBeat, n) {
		layer.evCount = 0;
		if (!layer.active || !layer.steps.length) return;
		const rate = layer.rate;
		const stepSamples = samplesPerBeat / rate;
		const first = Math.max(0, Math.floor(startBeat * rate) - 1);
		const last = Math.ceil(endBeat * rate);
		const turn = this.moves(layer) ? this.nextTurn(Math.max(0, startBeat - 1e-6)) : Infinity;
		if (turn >= startBeat && turn < endBeat) this.carryOver(layer, index, turn, clamp(Math.floor((turn - startBeat) * samplesPerBeat), 0, n - 1), stepSamples);
		for (let k = first; k <= last; k++) {
			const notes = layer.steps[k % layer.length];
			if (!notes.length) continue;
			const t = this.stepBeat(layer, k);
			if (t < startBeat || t >= endBeat) continue;
			const offset = clamp(Math.floor((t - startBeat) * samplesPerBeat), 0, n - 1);
			const bar = Math.floor(t / this.meter);
			for (const note of notes) {
				if (note.chance < 1 && chanceAt(k, note.row, index) >= note.chance) continue;
				if (layer.evCount >= MAX_EVENTS) return;
				if (!this.plays(layer, note.row, t)) continue;
				const e = layer.evCount++;
				layer.evOffset[e] = offset;
				layer.evFreq[e] = layer.drums ? 0 : this.frequencyFor(layer, note.row, bar);
				layer.evVel[e] = clamp(note.vel * (0.96 + 0.08 * chanceAt(k, note.row + 31, index)), 0.02, 1);
				layer.evGate[e] = Math.max(1, Math.round((note.len - 1 + layer.gate) * stepSamples));
				layer.evRow[e] = note.row;
				layer.evStep[e] = k;
				// A note never holds on where the ground has moved: it is taken over there.
				if (turn < Infinity) {
					const until = (t < turn ? turn : this.nextTurn(t)) - t;
					if (until > 0) layer.evGate[e] = Math.min(layer.evGate[e], Math.max(1, Math.round(until * samplesPerBeat)));
				}
			}
		}
	}

	// Notes that would sound through a change of ground start again on the new one,
	// for the rest of their length.
	carryOver(layer, index, turn, offset, stepSamples) {
		const { rate } = layer;
		const bar = Math.floor(turn / this.meter + 1e-9);
		const at = turn * rate;
		for (let k = Math.max(0, Math.ceil(at) - layer.length); k < at - 1e-6; k++) {
			for (const note of layer.steps[k % layer.length]) {
				const left = k + note.len - 1 + layer.gate - at;
				if (left < 0.5 || layer.evCount >= MAX_EVENTS) continue;
				if (note.chance < 1 && chanceAt(k, note.row, index) >= note.chance) continue;
				if (!this.plays(layer, note.row, this.stepBeat(layer, k)) || !this.plays(layer, note.row, turn + 1e-6)) continue;
				const e = layer.evCount++;
				layer.evOffset[e] = offset;
				layer.evFreq[e] = this.frequencyFor(layer, note.row, bar);
				layer.evVel[e] = clamp(note.vel, 0.02, 1);
				layer.evGate[e] = Math.max(1, Math.round(left * stepSamples));
				layer.evRow[e] = note.row;
				layer.evStep[e] = k;
			}
		}
	}

	pushNote(index, row, freq, vel, offset) {
		if (this.notes.length < 256) this.notes.push({ layer: index, row, freq, vel, offset });
	}

	liveFrequency(layer, row) {
		const { palette, root, base } = this.ctx;
		const step = this.moves(layer) ? this.stepAt(Math.floor(this.ctx.beat / this.meter)) : 1;
		return foldFrequency(indexFrequency(palette, row + layer.octave * palette.length, root, base) * step);
	}

	// --- Audio -------------------------------------------------------------------

	// Renders one block of every layer into this.out, and kick and sub into this.low.
	render(n) {
		const ctx = this.ctx;
		const samplesPerBeat = (60 / ctx.bpm) * this.sr;
		const startBeat = ctx.beat;
		const endBeat = startBeat + n / samplesPerBeat;
		this.samplesPerBeat = samplesPerBeat;
		let kick = Infinity;
		let snare = Infinity;
		this.kickStrength = 0;
		// Tuned percussion follows the ground too.
		ctx.lift = this.stepAt(Math.floor(startBeat / this.meter + 1e-9));
		ctx.open = ctx.playing ? this.opening(startBeat) : 1;

		for (let i = 0; i < MAX_LAYERS; i++) {
			const layer = this.layers[i];
			if (!layer) continue;
			if (!ctx.playing) layer.evCount = 0;
			else {
				this.collect(layer, i, startBeat, endBeat, samplesPerBeat, n);
				if (layer.active && layer.hasKick) {
					layer.nextKick = this.upcoming(layer, i, KICK_ROW, layer.nextKick, startBeat);
					if (layer.nextKick < kick) kick = layer.nextKick;
				}
				if (layer.active && layer.hasSnare) {
					layer.nextSnare = this.upcoming(layer, i, SNARE_ROW, layer.nextSnare, startBeat);
					if (layer.nextSnare < snare) snare = layer.nextSnare;
				}
			}
			this.trigger(i, layer);
		}
		this.kickIn = kick >= NONE ? FAR : Math.floor((kick - startBeat) * samplesPerBeat);
		this.snareIn = snare >= NONE ? FAR : Math.floor((snare - startBeat) * samplesPerBeat);
		this.low.render(n, this.kickIn);

		for (let i = 0; i < MAX_LAYERS; i++) {
			const layer = this.layers[i];
			const [L, R] = this.out[i];
			this.sounding[i] = 0;
			if (!layer) continue;
			L.fill(0, 0, n);
			R.fill(0, 0, n);
			layer.engine.hallL?.fill(0, 0, n);
			layer.engine.hallR?.fill(0, 0, n);
			this.renderLayer(i, layer, L, R, n);
			if (layer.removing && !layer.engine.busy && !layer.retired) this.layers[i] = null;
		}
		if (this.oldLow) this.fadeOldLow(n);
		if (ctx.playing) ctx.beat = endBeat;
	}

	// Hands kicks and bass notes to the low end before anything renders.
	trigger(index, layer) {
		if (!layer.kit && !layer.bass) return;
		const low = this.low;
		const engine = layer.engine;
		for (const msg of layer.live) {
			if (layer.kit) {
				if (msg.on && msg.row === KICK_ROW) this.kickAt(index, engine, 0, msg.vel ?? 0.8);
			} else if (msg.on) {
				this.subLayer = index;
				low.queueNote(0, this.liveFrequency(layer, msg.row), msg.vel ?? 0.8, msg.gate || 0, engine.subShape());
				engine.liveKey = msg.key;
			} else if (msg.key === engine.liveKey) low.release(0);
		}
		for (let e = 0; e < layer.evCount; e++) {
			if (layer.kit) {
				if (layer.evRow[e] === KICK_ROW) this.kickAt(index, engine, layer.evOffset[e], layer.evVel[e]);
			} else {
				this.subLayer = index;
				low.queueNote(layer.evOffset[e], layer.evFreq[e], layer.evVel[e], layer.evGate[e], engine.subShape());
			}
		}
	}

	kickAt(index, engine, offset, vel) {
		this.kickLayer = index;
		this.kickStrength = Math.max(this.kickStrength, vel);
		this.low.queueKick(offset, vel, engine.kickRecipe());
	}

	renderLayer(index, layer, L, R, n) {
		const engine = layer.engine;
		for (const msg of layer.live) {
			if (msg.on) {
				const freq = layer.drums ? 0 : this.liveFrequency(layer, msg.row);
				engine.noteOn(freq, msg.vel ?? 0.8, msg.gate || 0, msg.key, msg.row);
				this.pushNote(index, msg.row, freq, msg.vel ?? 0.8, 0);
			} else engine.noteOff(msg.key);
		}
		layer.live.length = 0;

		let pos = 0;
		for (let e = 0; e < layer.evCount; e++) {
			const offset = layer.evOffset[e];
			if (offset > pos) {
				engine.process(L, R, pos, offset);
				pos = offset;
			}
			this.ctx.step = layer.evStep[e];
			engine.noteOn(layer.evFreq[e], layer.evVel[e], layer.evGate[e], -1, layer.evRow[e]);
			this.pushNote(index, layer.evRow[e], layer.evFreq[e], layer.evVel[e], offset);
		}
		if (pos < n) engine.process(L, R, pos, n);

		if (layer.retired) {
			const [sl, sr] = this.scratch;
			sl.fill(0, 0, n);
			sr.fill(0, 0, n);
			layer.retired.process(sl, sr, 0, n);
			let g = layer.retiredGain;
			for (let i = 0; i < n; i++) {
				L[i] += sl[i] * g;
				R[i] += sr[i] * g;
				g = Math.max(0, g - this.fadeStep);
			}
			layer.retiredGain = g;
			if (g <= 0) layer.retired = null;
		}

		let peak = 0;
		let broken = false;
		for (let i = 0; i < n; i++) {
			const a = Math.abs(L[i]);
			const b = Math.abs(R[i]);
			if (a > peak) peak = a;
			if (b > peak) peak = b;
			if (!(a + b < BROKEN_LEVEL)) broken = true;
		}
		const { hallL, hallR } = engine;
		if (hallL) {
			for (let i = 0; i < n; i++) {
				const a = Math.abs(hallL[i]) + Math.abs(hallR[i]);
				if (a > peak) peak = a;
				if (!(a < BROKEN_LEVEL)) broken = true;
			}
		}
		// An invalid sample would stay in every filter after it for good. Drop the
		// block and start the instrument afresh instead.
		if (broken) {
			L.fill(0, 0, n);
			R.fill(0, 0, n);
			hallL?.fill(0, 0, n);
			hallR?.fill(0, 0, n);
			this.renew(layer);
			peak = 0;
		}
		if (peak > 1e-6) this.sounding[index] = 1;
		if (index === this.kickLayer || index === this.subLayer) {
			const low = index === this.kickLayer ? this.low.kick : this.low.sub;
			for (let i = 0; i < n; i += 4) if (Math.abs(low[i]) > peak) peak = Math.abs(low[i]);
		}
		if (peak > this.levels[index]) this.levels[index] = peak;
	}

	// The low end that was sounding before a restart, fading out.
	fadeOldLow(n) {
		const old = this.oldLow;
		old.release(0);
		old.render(n, FAR);
		let g = this.oldLowGain;
		const { kick, sub } = this.low;
		for (let i = 0; i < n; i++) {
			kick[i] += old.kick[i] * g;
			sub[i] += old.sub[i] * g;
			g = Math.max(0, g - this.fadeStep);
		}
		this.oldLowGain = g;
		if (g <= 0) this.oldLow = null;
	}

	// Replaces a layer's instrument with a fresh one of the same kind and settings.
	renew(layer) {
		layer.engine = this.twin(layer);
		layer.retired = null;
	}

	takeNotes() {
		const notes = this.notes;
		this.notes = [];
		return notes;
	}

	takeLevels() {
		const out = Array.from(this.levels);
		this.levels.fill(0);
		return out;
	}
}

// Built-in sources for the cloud instrument, synthesized from the app's own
// instruments and tables, so a shared link reproduces them exactly. Each is four
// seconds of one note at 192 Hz that changes from start to end; grains replay it
// at Seeker ratios of that root. Made in a worker (see engine.js).

import { createEngine } from '../../worklet/dsp/engines/index.js';
import { Noise, SVF } from '../../worklet/dsp/core.js';
import { renderTable, SPECTRA_ORDER, TABLE_NOTES, tableZone, tableId } from './tables.js';
import { foldFrequency, indexFrequency, nearestStep } from '../tuning.js';

export const SOURCE_ROOT_HZ = 192;
export const SOURCE_IDS = ['voices', 'glass', 'strings', 'air', 'metal', 'felt', 'rain', 'organum'];
const SECONDS = 4;
const BLOCK = 128;

function renderWith(engineId, sr, params, script) {
	const ctx = { palette: [1, 3, 7], root: 2, base: 48, sources: new Map(), bpm: 90, beat: 0, playing: false, quality: 2 };
	const engine = createEngine(engineId, sr, ctx);
	if (engineId === 'spectra') {
		const table = renderTable(params.source, tableZone(SOURCE_ROOT_HZ), sr);
		ctx.sources.set(table.id, table);
	}
	engine.setParams(params);
	const total = Math.round(SECONDS * sr);
	const L = new Float32Array(BLOCK);
	const R = new Float32Array(BLOCK);
	const data = new Float32Array(total);
	for (let pos = 0; pos < total; pos += BLOCK) {
		const n = Math.min(BLOCK, total - pos);
		script(engine, pos / sr);
		L.fill(0);
		R.fill(0);
		engine.process(L, R, 0, n);
		for (let i = 0; i < n; i++) data[pos + i] = (L[i] + R[i]) * 0.5;
	}
	return data;
}

// Strikes at even intervals, changing the instrument on the way.
const strikes = (every, vel, change) => {
	let next = 0;
	return (engine, t) => {
		if (t < next) return;
		engine.setParams(change(t / SECONDS));
		engine.noteOn(SOURCE_ROOT_HZ, vel, 0, -1);
		next += every;
	};
};
// One held note, its sound moving from start to end.
const held = (change) => {
	let on = false;
	return (engine, t) => {
		engine.setParams(change(t / SECONDS));
		if (!on) engine.noteOn(SOURCE_ROOT_HZ, 0.9, 0, 1);
		on = true;
	};
};

const RECIPES = {
	voices: (sr) => renderWith('spectra', sr, { source: 'voices', cutoff: 0.8, motion: 0.1, halo: 0, attack: 0.1, release: 0.5, width: 0 }, held((x) => ({ color: x }))),
	glass: (sr) => renderWith('bells', sr, { material: 'glass', tone: 0.6, decay: 3, position: 0.3, width: 0 }, strikes(0.5, 0.85, (x) => ({ hardness: 0.2 + x * 0.7 }))),
	strings: (sr) => renderWith('strings', sr, { tone: 0.55, decay: 4, sympathy: 0.6, body: 0.4, width: 0 }, strikes(0.62, 0.8, (x) => ({ position: 0.1 + x * 0.35 }))),
	air: (sr) => renderWith('wind', sr, { harmonics: 0.5, noise: 0.6, tone: 0.5, attack: 0.3, release: 0.5, width: 0, reed: 0 }, held((x) => ({ purity: 0.15 + x * 0.8 }))),
	metal: (sr) => renderWith('bells', sr, { material: 'gong', exciter: 'bow', tone: 0.6, decay: 5, hardness: 0.6, width: 0 }, held((x) => ({ position: 0.1 + x * 0.5 }))),
	felt: (sr) => renderWith('strings', sr, { touch: 'hammer', stiffness: 0.35, decay: 5, sympathy: 0.5, body: 0.5, width: 0, position: 0.16 }, strikes(0.8, 0.7, (x) => ({ tone: 0.15 + x * 0.45 }))),
	// Drops of the note's own octaves, falling thicker and thicker.
	rain(sr) {
		const total = Math.round(SECONDS * sr);
		const out = new Float32Array(total);
		const noise = new Noise(0x4a1f);
		const band = new SVF();
		for (let t = 0; t < SECONDS; ) {
			t += (0.09 - 0.07 * (t / SECONDS)) * (0.4 + noise.unit() * 1.2);
			const at = Math.round(t * sr);
			const f = SOURCE_ROOT_HZ * [2, 4, 4, 6, 8, 12][Math.floor(noise.unit() * 6)];
			const level = 0.3 + noise.unit() * 0.7;
			const length = Math.round(sr * (0.02 + noise.unit() * 0.06));
			let phase = 0;
			for (let i = 0; i < length * 5 && at + i < total; i++) {
				phase += (f * (1 + 0.5 * Math.exp((-i * 6) / length) * -0.6)) / sr;
				out[at + i] += Math.sin(2 * Math.PI * phase) * Math.exp(-i / length) * level * Math.min(1, i / 20);
			}
		}
		band.set(3200, 0.6, sr);
		for (let i = 0; i < total; i++) out[i] += band.bpNorm(noise.next()) * 0.05;
		return out;
	},
	organum: (sr) => renderWith('spectra', sr, { source: 'organum', cutoff: 0.7, motion: 0.4, halo: 0.6, interval: '3/2', attack: 0.4, release: 0.5, width: 0 }, held((x) => ({ color: x * 0.8 }))),
};

// Low-passes a source at 6.5 kHz (two poles), so grains replayed several times
// faster still stay below Nyquist, and sets its peak.
function finish(data, sr) {
	const a = 1 - Math.exp((-2 * Math.PI * 6500) / sr);
	let z1 = 0;
	let z2 = 0;
	let sum = 0;
	let peak = 1e-9;
	for (let i = 0; i < data.length; i++) {
		z1 += (data[i] - z1) * a;
		z2 += (z1 - z2) * a;
		data[i] = z2;
		sum += z2 * z2;
		if (Math.abs(z2) > peak) peak = Math.abs(z2);
	}
	// Even loudness between sources, without letting a spiky one clip.
	const gain = Math.min(0.24 / Math.sqrt(sum / data.length + 1e-12), 1.6 / peak);
	const fade = Math.round(sr * 0.02);
	for (let i = 0; i < data.length; i++) {
		let g = gain;
		if (i < fade) g *= i / fade;
		if (i > data.length - fade) g *= (data.length - i) / fade;
		data[i] *= g;
	}
	return data;
}

export function renderSource(id, sr) {
	const recipe = RECIPES[id];
	if (!recipe) return null;
	return { id, data: finish(recipe(sr), sr), rootHz: SOURCE_ROOT_HZ, sr, gain: 1 };
}

// Which tables and sources a song needs, as ids. A table covers an octave, so only
// the octaves its notes reach are made, unless `all` of them are wanted for playing
// along.
export function neededSources(comp, all = false) {
	const ids = new Set();
	const n = comp.palette.length;
	for (const layer of comp.layers) {
		if (layer.engine === 'cloud') ids.add(layer.params.source);
		if (layer.engine !== 'spectra') continue;
		if (all) for (let zone = 0; zone < TABLE_NOTES.length; zone++) ids.add(tableId(layer.params.source, zone));
		const shifts = layer.follow ? comp.harmony : [0];
		const steps = new Set((comp.form?.tones || [1]).map((h) => nearestStep(h).reduce((a, b) => a / b)));
		for (const [, row] of layer.pattern.notes)
			for (const shift of shifts)
				for (const step of steps) ids.add(tableId(layer.params.source, tableZone(foldFrequency(indexFrequency(comp.palette, row + shift + layer.octave * n, comp.root, comp.base) * step))));
	}
	return [...ids];
}

// Makes one source or table by id.
export function makeSource(id, sr) {
	const [source, zone] = id.split(':');
	return zone === undefined ? renderSource(source, sr) : SPECTRA_ORDER.includes(source) ? renderTable(source, Number(zone), sr) : null;
}

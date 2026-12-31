// Performing: a song played along with. Everything here is only for as long as someone
// plays: who is muted, what is filtered or thrown into the space, and which instrument is
// under the keys. None of it is part of the song, its link, or its undo.

import { Rng } from './rng.js';
import { foldValue, harmonicWeight } from './tuning.js';
import { INSTRUMENTS, snapParam } from './instruments.js';
import { audibleLayers, isDrums } from './state.js';

export const COLUMNS = 6;
export const ROWS = 4;
// The lowest row starts this many octaves above the base.
const LOWEST = 1;

// What can lie under the keys: sounds that answer a finger at once and sit in this music.
// Each parameter is a range to draw from or a list to choose from; anything not named is as
// the instrument comes. `gain` is what each usually needs, until it has been measured.
const SOUNDS = {
	strand: { gain: 0.52, weight: 3, space: 0.55, echo: 0.15, params: { tone: ['strands', 'hollow', 'glass', 'lamp'], color: [0.45, 0.72], spread: [0.25, 0.6], motion: [0.2, 0.6], settle: [0, 0.2], attack: [0.03, 0.14], release: [1.2, 3.2], width: [0.6, 0.95] } },
	pad: { gain: 2.5, weight: 2, space: 0.4, echo: 0.2, params: { shape: [0.1, 0.55], interval: ['unison', 'octave', '3/2', '3'], cutoff: [0.24, 0.48], motion: [0.15, 0.6], resonance: [0, 0.35], ensemble: [0.4, 0.9], attack: [0.012, 0.09], release: [0.6, 2.2] } },
	line: { gain: 0.95, weight: 3, space: 0.5, echo: 0.3, params: { voice: ['hum', 'mouth', 'whistle', 'reed'], color: [0.2, 0.6], air: [0.15, 0.6], slide: [0.25, 0.7], vibrato: [0.15, 0.5], drift: [0.2, 0.6], attack: [0.03, 0.12], release: [0.7, 1.8], width: [0.3, 0.7] } },
	wind: { gain: 2.4, weight: 2, space: 0.5, echo: 0.25, params: { purity: [0.4, 0.8], reed: [0, 0.5], harmonics: [0.1, 0.55], noise: [0.15, 0.45], tone: [0.25, 0.6], vibrato: [0.1, 0.4], attack: [0.03, 0.12], release: [0.5, 1.6], width: [0.4, 0.8] } },
	overtones: { gain: 3.4, weight: 2, space: 0.45, echo: 0.25, params: { family: ['odd', 'seeker', 'primes', 'fifths', 'sevens'], sweep: [0.3, 0.9], tone: [0.2, 0.55], partials: [8, 22], motion: [0.3, 0.8], width: [0.5, 1], attack: [0.012, 0.08], release: [0.8, 2.4] } },
	matter: { gain: 0.67, weight: 2, space: 0.5, echo: 0.1, params: { material: ['stone', 'water', 'voice', 'breath', 'glass', 'gut'], color: [0.2, 0.6], air: [0.1, 0.5], motion: [0.3, 0.8], dissolve: [0.1, 0.6], attack: [0.03, 0.16], release: [1, 3], width: [0.5, 0.9] } },
	bloom: { gain: 0.73, weight: 2, space: 0.5, echo: 0.2, params: { order: ['rising', 'outward', 'scattered'], open: [0.06, 0.35], fray: [0.2, 0.7], tone: [0.2, 0.55], reach: [14, 44], grain: [0, 0.4], motion: [0.3, 0.8], release: [1, 3], width: [0.6, 1] } },
	felt: { gain: 1, weight: 1, space: 0.5, echo: 0.3, params: { prepared: ['open', 'node 2', 'node 3', 'bolt'], color: [0.1, 0.45], decay: [1.6, 5], hammer: [0.05, 0.4], felt: [0.2, 0.7], strings: [0.2, 0.6], age: [0.2, 0.7], ring: [0, 0.4], width: [0.4, 0.8] } },
};

export function drawSound(rng, not = null) {
	const engine = rng.weighted(Object.entries(SOUNDS).filter(([id]) => id !== not).map(([id, s]) => [id, s.weight]));
	const { params: ranges, space, echo, gain } = SOUNDS[engine];
	const params = {};
	for (const param of INSTRUMENTS[engine].params) {
		const range = ranges[param.id];
		if (range === undefined) params[param.id] = param.default;
		else if (param.type === 'choice') params[param.id] = rng.pick(range);
		else {
			const [lo, hi] = range;
			params[param.id] = snapParam(param, param.curve === 'exp' ? lo * (hi / lo) ** rng.next() : rng.range(lo, hi));
		}
	}
	return { engine, params, space, echo, gain, tilt: 0 };
}

// The six tones of a song that suit playing along with it best: the ones it plays most,
// the first of them always its own. Lowest first; with fewer than six, all there are.
export function tonesOf(comp) {
	const n = comp.palette.length;
	const played = new Array(n).fill(0);
	for (const layer of comp.layers) {
		if (isDrums(layer) || layer.engine === 'rattle') continue;
		for (const [, row, len, vel] of layer.pattern.notes) played[((row % n) + n) % n] += (Math.min(len, 16) * vel) / layer.pattern.rate;
	}
	const most = Math.max(1e-9, ...played);
	const score = comp.palette.map((x, i) => (i === 0 ? 10 : played[i] / most + harmonicWeight(x) * 0.5));
	return comp.palette
		.map((x, i) => i)
		.sort((a, b) => score[b] - score[a])
		.slice(0, COLUMNS)
		.sort((a, b) => foldValue(comp.palette[a]) - foldValue(comp.palette[b]));
}

// Every key: its place in the palette counted from the root, lowest row first. A row is an
// octave; where there are fewer than six tones, it goes on into the next.
export function keysOf(comp) {
	const n = comp.palette.length;
	const tones = tonesOf(comp);
	return Array.from({ length: ROWS * COLUMNS }, (_, i) => {
		const row = Math.floor(i / COLUMNS);
		const column = i % COLUMNS;
		const over = Math.floor(column / tones.length);
		const degree = tones[column % tones.length];
		return { row, column, degree, index: (LOWEST - comp.root + row + over) * n + degree };
	});
}

export class Performance {
	constructor(app) {
		this.app = app;
		this.active = false;
		// Sounds found so far, and which of them is under the keys.
		this.sounds = [];
		this.at = -1;
		this.level = 0.8;
		this.reset();
	}

	reset() {
		this.muted = new Set();
		this.soloed = new Set();
	}

	get sound() {
		return this.sounds[this.at] || null;
	}

	// Layers that can be heard at all: what the song itself mutes stays out of it.
	get layers() {
		const audible = audibleLayers(this.app.comp);
		return this.app.comp.layers.map((layer, index) => ({ layer, index })).filter((x) => audible[x.index]);
	}

	post(msg) {
		this.app.audio.stage(msg);
	}

	start() {
		this.active = true;
		this.reset();
		if (!this.sound) this.newSound();
		else this.sendSound();
	}

	stop() {
		if (!this.active) return;
		this.active = false;
		this.reset();
		this.post({ type: 'stage-off' });
	}

	// --- The tracks ----------------------------------------------------------------

	heard(index) {
		return this.soloed.size ? this.soloed.has(index) : !this.muted.has(index);
	}

	toggle(what, index) {
		const set = what === 'solo' ? this.soloed : this.muted;
		if (!set.delete(index)) set.add(index);
		this.post({ type: 'stage-gains', gains: this.app.comp.layers.map((_, i) => (this.heard(i) ? 1 : 0)) });
	}

	// How far one of a track's sliders is held; -1 is all tracks together.
	hold(index, part, value) {
		this.post({ type: 'stage', index, [part]: value });
	}

	// --- The keys --------------------------------------------------------------------

	sendSound() {
		if (this.sound) this.post({ type: 'stage-keys', ...this.sound, level: this.level });
	}

	setLevel(level) {
		this.level = level;
		this.sendSound();
	}

	// Another instrument under the keys. It can be played at once; its exact level follows
	// when it has been measured.
	newSound() {
		const sound = drawSound(new Rng(), this.sound?.engine);
		this.sounds.splice(++this.at, 0, sound);
		if (this.sounds.length > 60) {
			this.sounds.shift();
			this.at--;
		}
		if (this.active) this.sendSound();
		this.app.mixer.weighKeys(sound).then(
			(level) => {
				Object.assign(sound, level);
				if (this.active && this.sound === sound) this.sendSound();
			},
			() => {},
		);
	}

	stepSound(dir) {
		if (!this.sounds[this.at + dir]) return;
		this.at += dir;
		this.sendSound();
	}

	play(key, on, id, vel = 0.8) {
		this.post(on ? { type: 'stage-note', on: true, index: key.index, key: id, vel } : { type: 'stage-note', on: false, key: id });
	}
}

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
	saws: { gain: 1, weight: 2, space: 0.4, echo: 0.45, params: { wave: ['saw', 'hollow', 'glass', 'soft'], color: [0.36, 0.62], bite: [0.2, 0.55], spread: [0.3, 0.65], decay: [0.05, 0.4], body: [0.3, 0.7], stray: [0, 0.2], journey: [0, 0], attack: [0.002, 0.03], release: [0.08, 0.9], width: [0.5, 0.85] } },
	pad: { gain: 2.5, weight: 2, space: 0.4, echo: 0.2, params: { shape: [0.1, 0.55], interval: ['unison', 'octave', '3/2', '3'], cutoff: [0.24, 0.48], motion: [0.15, 0.6], resonance: [0, 0.35], ensemble: [0.4, 0.9], attack: [0.012, 0.09], release: [0.6, 2.2] } },
	line: { gain: 0.95, weight: 3, space: 0.5, echo: 0.3, params: { voice: ['hum', 'mouth', 'whistle', 'reed'], color: [0.2, 0.6], air: [0.15, 0.6], slide: [0.25, 0.7], vibrato: [0.15, 0.5], drift: [0.2, 0.6], attack: [0.03, 0.12], release: [0.7, 1.8], width: [0.3, 0.7] } },
	wind: { gain: 2.4, weight: 2, space: 0.5, echo: 0.25, params: { purity: [0.4, 0.8], reed: [0, 0.5], harmonics: [0.1, 0.55], noise: [0.15, 0.45], tone: [0.25, 0.6], vibrato: [0.1, 0.4], attack: [0.03, 0.12], release: [0.5, 1.6], width: [0.4, 0.8] } },
	overtones: { gain: 3.4, weight: 2, space: 0.45, echo: 0.25, params: { family: ['odd', 'seeker', 'primes', 'fifths', 'sevens'], sweep: [0.3, 0.9], tone: [0.2, 0.55], partials: [8, 22], motion: [0.3, 0.8], width: [0.5, 1], attack: [0.012, 0.08], release: [0.8, 2.4] } },
	matter: { gain: 0.67, weight: 2, space: 0.5, echo: 0.1, params: { material: ['stone', 'water', 'voice', 'breath', 'glass', 'gut'], color: [0.2, 0.6], air: [0.1, 0.5], motion: [0.3, 0.8], dissolve: [0.1, 0.6], attack: [0.03, 0.16], release: [1, 3], width: [0.5, 0.9] } },
	bloom: { gain: 0.73, weight: 2, space: 0.5, echo: 0.2, params: { order: ['rising', 'outward', 'scattered'], open: [0.06, 0.35], fray: [0.2, 0.7], tone: [0.2, 0.55], reach: [14, 44], grain: [0, 0.4], motion: [0.3, 0.8], release: [1, 3], width: [0.6, 1] } },
	felt: { gain: 1, weight: 1, space: 0.5, echo: 0.3, params: { prepared: ['open', 'node 2', 'node 3', 'bolt'], color: [0.1, 0.45], decay: [1.6, 5], hammer: [0.05, 0.4], felt: [0.2, 0.7], strings: [0.2, 0.6], age: [0.2, 0.7], ring: [0, 0.4], width: [0.4, 0.8] } },
};

// The instruments to choose from, and the kinds each comes in. Wind has no such choice of
// its own, so three places between its knobs stand for one.
export const ENGINES = Object.keys(SOUNDS);
const KIND = { strand: 'tone', saws: 'wave', pad: 'interval', line: 'voice', overtones: 'family', matter: 'material', bloom: 'order', felt: 'prepared' };
const WINDS = { flute: { purity: 0.78, reed: 0, noise: 0.2 }, reed: { purity: 0.7, reed: 0.5, noise: 0.15 }, breath: { purity: 0.42, reed: 0.1, noise: 0.45 } };

export const kindsOf = (engine) => (engine === 'wind' ? Object.keys(WINDS) : SOUNDS[engine].params[KIND[engine]]);

export function kindOf({ engine, params }) {
	if (engine !== 'wind') return params[KIND[engine]];
	const far = (name) => Object.entries(WINDS[name]).reduce((sum, [id, x]) => sum + (params[id] - x) ** 2, 0);
	return Object.keys(WINDS).reduce((a, b) => (far(b) < far(a) ? b : a));
}

// The same six knobs whatever the instrument; each turns what comes closest to it there.
const KNOBS = {
	bright: { strand: 'color', saws: 'color', pad: 'cutoff', line: 'color', wind: 'tone', overtones: 'tone', matter: 'color', bloom: 'tone', felt: 'color' },
	motion: { strand: 'motion', saws: 'spread', pad: 'motion', line: 'vibrato', wind: 'vibrato', overtones: 'motion', matter: 'motion', bloom: 'motion', felt: 'strings' },
	swell: { strand: 'attack', saws: 'attack', pad: 'attack', line: 'attack', wind: 'attack', overtones: 'attack', matter: 'attack', bloom: 'open', felt: 'felt' },
	fade: { strand: 'release', saws: 'release', pad: 'release', line: 'release', wind: 'release', overtones: 'release', matter: 'release', bloom: 'release', felt: 'decay' },
};
// Longer than this a key would no longer answer the finger, or never be done.
const LONGEST = { swell: 1.5, fade: 10 };
// Darker than this there is nothing left to hear.
const DARKEST = { pad: 0.14 };

export const KNOB_IDS = [...Object.keys(KNOBS), 'space', 'echo'];

// What a knob is for this instrument, as ui/knob.js takes it.
export function knobParam(engine, id) {
	if (!KNOBS[id]) return { id, label: id, min: 0, max: 1, default: SOUNDS[engine][id] };
	const param = INSTRUMENTS[engine].params.find((x) => x.id === KNOBS[id][engine]);
	const max = param.unit === 's' && LONGEST[id] ? Math.min(param.max, LONGEST[id]) : param.max;
	const min = (id === 'bright' && DARKEST[engine]) || param.min;
	const range = SOUNDS[engine].params[param.id];
	return { ...param, label: id, min, max, default: param.curve === 'exp' ? Math.sqrt(range[0] * range[1]) : (range[0] + range[1]) / 2 };
}

export const knobValue = (sound, id) => (KNOBS[id] ? sound.params[KNOBS[id][sound.engine]] : sound[id]);

// The same sound with one knob elsewhere, or as another of its kinds.
export function withKnob(sound, id, value) {
	return KNOBS[id] ? { ...sound, params: { ...sound.params, [KNOBS[id][sound.engine]]: value } } : { ...sound, [id]: value };
}

export function withKind(sound, kind) {
	return { ...sound, params: { ...sound.params, ...(sound.engine === 'wind' ? WINDS[kind] : { [KIND[sound.engine]]: kind }) } };
}

// What a sound's level is measured on. One made slow, short, or dark by hand is meant to be
// less there at first: it is not made louder for that.
export function toWeigh(sound) {
	const params = { ...sound.params };
	const range = (id) => SOUNDS[sound.engine].params[KNOBS[id][sound.engine]];
	const limit = (id, f, x) => {
		const param = KNOBS[id][sound.engine];
		params[param] = f(params[param], x);
	};
	limit('swell', Math.min, range('swell')[1]);
	limit('fade', Math.max, range('fade')[0]);
	limit('bright', Math.max, range('bright')[0]);
	return { engine: sound.engine, params };
}

// A sound at random: any instrument but `not`, or the one asked for.
export function drawSound(rng, not = null, only = null) {
	const engine = only || rng.weighted(Object.entries(SOUNDS).filter(([id]) => id !== not).map(([id, s]) => [id, s.weight]));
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

// --- What is coming -------------------------------------------------------------

export const playsIn = (layer, section) => layer.sections === -1 || !!((layer.sections >> section) & 1);

// What each section has that makes a drop a drop: the kick; where that never comes or goes,
// drums and bass. Where they do not either, only which layers play tells sections apart.
function weights(comp) {
	const audible = audibleLayers(comp);
	const heard = comp.layers.filter((_, i) => audible[i]);
	const count = (test) => Array.from({ length: comp.form.count }, (_, s) => heard.filter((l) => test(l) && playsIn(l, s)).length);
	const kick = count((l) => l.engine === 'drums' && l.pattern.notes.some((x) => x[1] === 0)).map((x) => Math.min(1, x));
	const moves = (list) => list.some((x) => x !== list[0]);
	if (moves(kick)) return { list: kick, big: true };
	const low = count((l) => isDrums(l) || l.role === 'bass');
	if (moves(low)) return { list: low, big: true };
	return { list: low.map((_, s) => heard.map((l) => +playsIn(l, s)).join('')), big: false };
}

// Every border between two sections where the song turns: 'drop' where the weight comes
// in, 'break' where it goes, 'next' where it is only another section, by the section that
// begins there.
export function turnsOf(comp) {
	const { list, big } = weights(comp);
	return list.map((now, s) => {
		const before = list[(s + list.length - 1) % list.length];
		return now === before ? null : !big ? 'next' : now > before ? 'drop' : 'break';
	});
}

// The next of them after a beat: what it is, how many bars until then with this one, and
// how many beats are left of this one.
export function nextTurn(comp, turns, beat) {
	const { form, meter } = comp;
	const bar = Math.floor(beat / meter + 1e-6);
	const block = Math.floor(bar / form.bars);
	for (let k = 1; k <= form.count; k++) {
		const kind = turns[(block + k) % form.count];
		if (kind) return { kind, bars: (block + k) * form.bars - bar, beats: Math.max(1, Math.ceil((bar + 1) * meter - beat - 1e-6)) };
	}
	return null;
}

// --- Letting go on the drop ------------------------------------------------------
//
// Something is built up in a break and let go when the drop comes, and nobody's finger is
// that exact. What is held toward a drop therefore ends right on it, held on or not; and
// what is let go a little early waits for it. Early means less than half as long as it was
// held, and never more than a bar or a few seconds: a short stab is over when it is let go,
// and so is anything already brought back by hand.
const MOST_WAIT = 3;
const LEAST_HOLD = 0.5;

// The beat of the first drop that something held since `beat` ends on.
export function dropAfter(comp, turns, beat, bpm) {
	const span = comp.form.bars * comp.meter;
	// Taken up just before a drop, it is meant for the drop.
	const from = beat + Math.max(1, (LEAST_HOLD * bpm) / 60);
	const block = Math.floor(beat / span + 1e-9);
	for (let k = 1; k <= comp.form.count + 1; k++) {
		if (turns[(block + k) % comp.form.count] === 'drop' && (block + k) * span >= from) return (block + k) * span;
	}
	return null;
}

export function waitsForDrop({ since, peak, value, until }, beat, meter, bpm) {
	if (until === null || beat >= until || Math.abs(value) < peak * 0.5 || !value) return false;
	return until - beat <= Math.min(meter, (beat - since) / 2, (MOST_WAIT * bpm) / 60);
}

export class Performance {
	constructor(app) {
		this.app = app;
		this.active = false;
		// Every sound there has been, each turn of a knob one of them, and which is under the
		// keys: a way back from anything.
		this.sounds = [];
		this.at = -1;
		// A fader's gain is its square: this is 7 dB under the top, a voice behind the song
		// with room to come forward.
		this.level = 0.68;
		this.reset();
	}

	reset() {
		this.muted = new Set();
		this.soloed = new Set();
		// Every slider in use, or let go and waiting for the drop.
		this.holds = new Map();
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

	// One of a track's sliders is taken; -1 is all tracks together. Taken again while it
	// waits for the drop, it goes on as before.
	grab(index, part) {
		const { comp, audio } = this.app;
		const id = `${index} ${part}`;
		const beat = audio.beatNow();
		const before = this.holds.get(id);
		if (before) before.waiting = false;
		else this.holds.set(id, { index, part, value: 0, peak: 0, since: beat, waiting: false, until: beat === null || !this.dropsHeard() ? null : dropAfter(comp, turnsOf(comp), beat, audio.bpm) });
	}

	// Whether any of what makes a drop is let through at all.
	dropsHeard() {
		return this.layers.some(({ layer, index }) => this.heard(index) && layer.sections !== -1 && (isDrums(layer) || layer.role === 'bass'));
	}

	hold(index, part, value) {
		const held = this.holds.get(`${index} ${part}`);
		if (!held) return;
		held.value = value;
		held.peak = Math.max(held.peak, Math.abs(value));
		this.post({ type: 'stage', index, [part]: value, ...(held.until === null ? {} : { until: held.until }) });
	}

	// Let go: true if it stays as it is until the drop.
	letGo(index, part) {
		const id = `${index} ${part}`;
		const held = this.holds.get(id);
		if (!held) return false;
		const beat = this.app.audio.beatNow();
		if (beat !== null && waitsForDrop(held, beat, this.app.comp.meter, this.app.audio.bpm)) {
			held.waiting = true;
			return true;
		}
		this.holds.delete(id);
		this.post({ type: 'stage', index, [part]: 0 });
		return false;
	}

	// What the drop has ended by now, as [track, slider]. The sound has done it by itself.
	landed(beat) {
		const out = [];
		for (const [id, { index, part, until }] of this.holds) {
			if (until === null || beat < until) continue;
			this.holds.delete(id);
			out.push([index, part]);
		}
		return out;
	}

	// The song has stopped: no drop will come. What waited for it is over.
	halted() {
		const out = [];
		for (const [id, held] of this.holds) {
			held.until = null;
			if (held.waiting) {
				this.holds.delete(id);
				out.push([held.index, held.part]);
			}
			this.post({ type: 'stage', index: held.index, [held.part]: held.waiting ? 0 : held.value });
		}
		return out;
	}

	// --- The keys --------------------------------------------------------------------

	sendSound() {
		if (this.sound) this.post({ type: 'stage-keys', ...this.sound, level: this.level });
	}

	setLevel(level) {
		this.level = level;
		this.sendSound();
	}

	// Puts a sound under the keys. It can be played at once; its exact level follows when it
	// has been measured.
	add(sound) {
		this.turning = null;
		this.sounds.splice(++this.at, 0, sound);
		if (this.sounds.length > 60) {
			// The oldest goes, or the newest when that one is in use.
			if (this.at > 0) {
				this.sounds.shift();
				this.at--;
			} else this.sounds.pop();
		}
		if (this.active) this.sendSound();
		this.weigh(sound);
	}

	weigh(sound) {
		this.app.mixer.weighKeys(toWeigh(sound)).then(
			(level) => {
				// Still being turned: it is measured again at the end of that.
				if (sound === this.turning) return;
				Object.assign(sound, level);
				if (this.active && this.sound === sound) this.sendSound();
			},
			() => {},
		);
	}

	newSound() {
		this.add(drawSound(new Rng(), this.sound?.engine));
	}

	// The instrument asked for as it was last left; asked for again, another of its sounds.
	choose(engine) {
		const last = engine === this.sound?.engine ? null : this.sounds.findLast((x) => x.engine === engine);
		this.add(last ? { ...last, params: { ...last.params } } : drawSound(new Rng(), null, engine));
	}

	chooseKind(kind) {
		if (kindOf(this.sound) !== kind) this.add(withKind(this.sound, kind));
	}

	// A knob on its way: one sound for the whole turn, heard as it goes. It is measured when
	// it comes to rest.
	turn(id, value) {
		if (!this.turning) {
			this.add({ ...this.sound, params: { ...this.sound.params } });
			this.turning = this.sound;
		}
		Object.assign(this.turning, withKnob(this.turning, id, value));
		this.sendSound();
	}

	turned() {
		const sound = this.turning;
		this.turning = null;
		if (sound) this.weigh(sound);
	}

	stepSound(dir) {
		if (!this.sounds[this.at + dir]) return;
		this.turning = null;
		this.at += dir;
		this.sendSound();
	}

	play(key, on, id, vel = 0.8) {
		this.post(on ? { type: 'stage-note', on: true, index: key.index, key: id, vel } : { type: 'stage-note', on: false, key: id });
	}
}

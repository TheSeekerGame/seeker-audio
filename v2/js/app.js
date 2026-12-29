// Application state: the composition, selection, undo history, persistence,
// and the bridge to the audio engine. UI components subscribe and redraw.

import { AudioEngine } from './audio/engine.js';
import { Mixer, LATER } from './audio/mixer.js';
import { Flow } from './flow.js';
import { Recorder } from './audio/recorder.js';
import { cleanComposition, clone, isDrums, changeBase, MAX_LAYERS, newLayer, LAYER_COLORS } from './state.js';
import { generateComposition, generatePattern, evolvePattern, randomParams, pickEngine, roleOctave, fitRegister, temperOf, sidechainFor, STYLE_ORDER } from './generate.js';
import { Rng } from './rng.js';
import { encodeStored } from './share.js';
import { saveCurrent, prefs, setPref } from './storage.js';
import { instrumentDefaults } from './instruments.js';

const HISTORY = 120;
const COALESCE_MS = 900;
// How long a song may keep the listener waiting for its measured mix. After that
// it starts on a rough one, and the faders glide when the measured one arrives.
const PATIENCE_MS = 1300;
// Surprises made ahead of time, so ✦ answers at once.
const AHEAD = 2;

// Instruments that define what their layer is for.
const ENGINE_ROLES = { drums: 'drums', perc: 'perc', rattle: 'rattle', bass: 'bass' };

const within = (promise, ms) => Promise.race([promise.catch(() => {}), new Promise((resolve) => setTimeout(resolve, ms))]);

export class App {
	constructor(comp) {
		this.comp = cleanComposition(comp);
		this.selected = this.comp.layers.length ? 0 : -1;
		this.view = 'pattern';
		this.history = [];
		this.future = [];
		this.listeners = new Set();
		this.audio = new AudioEngine();
		this.recorder = new Recorder(this.audio);
		this.evolve = false;
		const { style } = prefs();
		this.style = STYLE_ORDER.includes(style) ? style : null;
		// Surprises that are ready, or nearly.
		this.ahead = [];
		this.preparing = false;
		this.turn = 0;
		this.lastBar = -1;
		this.version = 0;
		// Measures the song from the start, so its mix is ready before the first note.
		this.mixer = new Mixer((mix) => this.audio.setMix(mix));
		this.audio.maker = this.mixer;
		this.flow = new Flow(this);
		this.mixer.update(this.comp);
		this.audio.setMix(this.mixer.mixFor(this.comp));
		this.audio.on('tick', (tick) => this.onTick(tick));
		this.audio.on('ready', () => {
			this.audio.reset();
			this.audio.prepare(this.comp);
			this.audio.apply(this.comp);
			for (const item of this.ahead) this.audio.prepare(item.comp, LATER);
		});
		this.lookAhead();
	}

	// The base every song made here stands on: the one on show.
	get base() {
		return this.comp.base;
	}

	subscribe(fn) {
		this.listeners.add(fn);
		return () => this.listeners.delete(fn);
	}

	notify() {
		this.version++;
		for (const fn of this.listeners) fn(this);
	}

	get layer() {
		return this.comp.layers[this.selected] || null;
	}

	// --- Changes and history ---------------------------------------------------

	snapshot(coalesce) {
		const now = performance.now();
		if (coalesce && coalesce === this.lastKey && now - this.lastTime < COALESCE_MS) {
			this.lastTime = now;
			return;
		}
		this.history.push(JSON.stringify({ comp: this.comp, selected: this.selected }));
		if (this.history.length > HISTORY) this.history.shift();
		this.future = [];
		this.lastKey = coalesce;
		this.lastTime = now;
	}

	// Applies a mutation. `coalesce` merges rapid edits (a knob drag) into one undo step.
	change(fn, { coalesce = null, record = true, remix = true } = {}) {
		if (record) this.snapshot(coalesce);
		fn(this.comp);
		this.changed({ remix });
	}

	changed({ remix = true } = {}) {
		if (this.selected >= this.comp.layers.length) this.selected = this.comp.layers.length - 1;
		if (remix) this.mixer.update(this.comp);
		this.scheduleApply();
		this.scheduleSave();
		this.notify();
	}

	scheduleApply() {
		if (this.applyQueued) return;
		this.applyQueued = true;
		requestAnimationFrame(() => {
			this.applyQueued = false;
			this.audio.apply(this.comp);
		});
	}

	scheduleSave() {
		clearTimeout(this.saveTimer);
		this.saveTimer = setTimeout(async () => saveCurrent(await encodeStored(this.comp)), 700);
	}

	restore(entry) {
		const { comp, selected } = JSON.parse(entry);
		const ids = new Set(this.comp.layers.map((l) => l.id));
		const related = comp.layers.some((l) => ids.has(l.id)) || !this.comp.layers.length;
		this.lastKey = null;
		if (related) {
			this.comp = comp;
			this.selected = selected;
			this.changed();
		} else {
			// Another song altogether: it starts from its first beat.
			this.show(comp, this.audio.playing);
			this.selected = selected;
			this.notify();
		}
	}

	undo() {
		if (!this.history.length) return;
		this.future.push(JSON.stringify({ comp: this.comp, selected: this.selected }));
		this.restore(this.history.pop());
	}

	redo() {
		if (!this.future.length) return;
		this.history.push(JSON.stringify({ comp: this.comp, selected: this.selected }));
		this.restore(this.future.pop());
	}

	// Puts a whole song in place of the current one.
	async load(comp, play = this.audio.playing) {
		const next = cleanComposition(comp);
		const turn = ++this.turn;
		if (play) await this.ready({ comp: next, mix: this.mixer.measure(next).catch(() => {}) });
		if (turn !== this.turn) return;
		this.snapshot();
		this.show(next, play);
	}

	show(comp, play) {
		this.comp = comp;
		this.selected = comp.layers.length ? 0 : -1;
		this.lastBar = -1;
		this.flow.songChanged();
		this.mixer.begin();
		this.audio.swap(comp, this.mixer.mixFor(comp), play);
		this.changed();
		this.lookAhead();
	}

	// Waits until a song can be heard as it should be: its tables made, its mix
	// measured. What plays now plays on meanwhile.
	async ready({ comp, mix }) {
		if (this.audio.starting) await this.audio.starting;
		const slow = setTimeout(() => {
			this.preparing = true;
			this.notify();
		}, 180);
		await Promise.all([within(this.audio.prepare(comp), PATIENCE_MS * 2), within(mix, PATIENCE_MS)]);
		clearTimeout(slow);
		if (this.preparing) {
			this.preparing = false;
			this.notify();
		}
	}

	// --- Audio -----------------------------------------------------------------

	async ensureAudio() {
		await this.audio.start();
		return this.audio;
	}

	async togglePlay(force) {
		await this.ensureAudio();
		const play = force ?? !this.audio.playing;
		if (play) {
			const turn = ++this.turn;
			await this.ready({ comp: this.comp, mix: this.mixer.measure(this.comp).catch(() => {}) });
			if (turn !== this.turn) return;
			this.audio.setMix(this.mixer.mixFor(this.comp));
			this.audio.apply(this.comp);
			this.audio.play();
			this.lastBar = -1;
			this.flow.played();
		} else {
			this.turn++;
			this.audio.stop();
		}
		this.notify();
	}

	onTick(tick) {
		if (!this.evolve || !tick.playing) return;
		const bar = Math.floor(tick.beat / this.comp.meter);
		if (bar === this.lastBar) return;
		this.lastBar = bar;
		// Every four bars, one layer changes a little.
		if (bar > 0 && bar % 4 === 0 && this.comp.layers.length) {
			const rng = new Rng();
			const candidates = this.comp.layers.filter((l) => l.pattern.notes.length);
			const layer = rng.pick(candidates);
			if (layer) this.change(() => (layer.pattern = evolvePattern(this.comp, layer, rng)), { record: false, remix: false });
		}
	}

	// --- Composition actions ---------------------------------------------------

	// A whole new song, heard at once from its first beat. The base stays.
	async surprise() {
		const turn = ++this.turn;
		const starting = this.ensureAudio();
		this.flow.surprised();
		this.flow.played();
		const at = this.ahead.findIndex((item) => item.style === this.style && item.comp.base === this.base);
		const item = at >= 0 ? this.ahead.splice(at, 1)[0] : this.makeAhead();
		await starting;
		// Asked for again now that someone is waiting for it.
		if (!this.mixer.cached(item.comp)) item.mix = this.mixer.measure(item.comp, 0).catch(() => {});
		await this.ready(item);
		if (turn !== this.turn) return;
		this.snapshot();
		this.show(item.comp, true);
	}

	makeAhead() {
		const comp = cleanComposition(generateComposition(undefined, this.style, this.base));
		return { style: this.style, comp, mix: null };
	}

	// Keeps the next surprises ready, for the style and base on show.
	lookAhead() {
		this.ahead = this.ahead.filter((item) => item.style === this.style && item.comp.base === this.base);
		while (this.ahead.length < AHEAD) this.ahead.push(this.makeAhead());
		for (const item of this.ahead) {
			item.mix ||= this.mixer.measure(item.comp, LATER).catch(() => {});
			this.audio.prepare(item.comp, LATER);
		}
		const comps = [this.comp, ...this.ahead.map((item) => item.comp)];
		this.audio.keepOnly(comps);
		this.mixer.keepOnly(comps);
		// The other octaves of the song's tables, for playing along.
		this.audio.prepare(this.comp, LATER, true);
	}

	setStyle(style) {
		this.style = style;
		setPref('style', style);
		this.lookAhead();
	}

	setBase(base) {
		this.change((c) => changeBase(c, base));
		this.lookAhead();
	}

	select(index) {
		this.selected = index;
		this.notify();
	}

	setView(view) {
		this.view = view;
		this.notify();
	}

	addLayer(role) {
		if (this.comp.layers.length >= MAX_LAYERS) return;
		const rng = new Rng();
		const used = new Set(this.comp.layers.map((l) => l.color));
		const color = [...LAYER_COLORS.keys()].find((c) => !used.has(c)) ?? this.comp.layers.length % LAYER_COLORS.length;
		const temper = temperOf(this.comp);
		const engine = pickEngine(role, rng, this.comp.style, temper);
		const layer = newLayer(engine, role, color);
		layer.octave = roleOctave(role, this.comp.root);
		layer.params = randomParams(engine, rng, role, this.comp.style, temper);
		layer.sidechain = sidechainFor(this.comp, role, rng);
		this.change((comp) => {
			layer.pattern = generatePattern(comp, layer, rng);
			fitRegister(comp, layer);
			comp.layers.push(cleanComposition({ ...comp, layers: [layer] }).layers[0]);
			this.selected = comp.layers.length - 1;
		});
		this.view = 'pattern';
		this.notify();
	}

	removeLayer(index) {
		this.change((comp) => comp.layers.splice(index, 1));
	}

	newPattern(index = this.selected) {
		const layer = this.comp.layers[index];
		if (!layer) return;
		const rng = new Rng();
		this.change((comp) => {
			layer.pattern = generatePattern(comp, layer, rng);
			fitRegister(comp, layer);
		});
	}

	newSound(index = this.selected) {
		const layer = this.comp.layers[index];
		if (!layer) return;
		this.change(() => (layer.params = randomParams(layer.engine, new Rng(), layer.role, this.comp.style, temperOf(this.comp))));
	}

	setEngine(index, engine) {
		const layer = this.comp.layers[index];
		if (!layer || layer.engine === engine) return;
		// Drums, percussion, rattle, and bass bring their own kind of part with them.
		const special = ENGINE_ROLES[layer.engine];
		const role = ENGINE_ROLES[engine] || (special && special !== 'bass' ? 'melody' : layer.role);
		this.change((comp) => {
			layer.engine = engine;
			layer.params = instrumentDefaults(engine);
			if (role === layer.role) return;
			const rng = new Rng();
			layer.role = role;
			layer.follow = !['drums', 'perc', 'rattle', 'drone'].includes(role);
			layer.octave = roleOctave(role, comp.root);
			layer.sidechain = sidechainFor(comp, role, rng);
			layer.pattern = generatePattern(comp, layer, rng);
			fitRegister(comp, layer);
		});
	}

	evolveLayer(index = this.selected) {
		const layer = this.comp.layers[index];
		if (!layer) return;
		this.change((comp) => (layer.pattern = evolvePattern(comp, layer, new Rng())));
	}

	// A sensible layer to play live notes on: the selected one unless it is drums.
	liveLayerIndex() {
		if (this.layer && !isDrums(this.layer)) return this.selected;
		return this.comp.layers.findIndex((l) => !isDrums(l));
	}

	async liveNote(row, key, on, index = this.liveLayerIndex(), vel = 0.8) {
		if (index < 0) return;
		await this.ensureAudio();
		if (on) this.audio.noteOn(index, row, key, vel);
		else this.audio.noteOff(index, key);
	}

	clone() {
		return clone(this.comp);
	}
}

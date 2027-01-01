// Application state: the composition, selection, undo history, persistence,
// and the bridge to the audio engine. UI components subscribe and redraw.

import { AudioEngine } from './audio/engine.js';
import { Mixer, LATER } from './audio/mixer.js';
import { Flow } from './flow.js';
import { Recorder } from './audio/recorder.js';
import { cleanComposition, clone, isDrums, changeBase, MAX_LAYERS, newLayer, LAYER_COLORS } from './state.js';
import { generatePattern, generateHarmony, evolvePattern, randomParams, randomEffectParams, pickEngine, roleOctave, fitRegister, temperOf, sidechainFor, letHarmonyMove, STYLE_ORDER } from './generate.js';
import { Rng, randomSeed } from './rng.js';
import { encodeStored } from './share.js';
import { saveCurrent, saveFrom, saveLocks, loadLocks, prefs, setPref } from './storage.js';
import { instrumentDefaults, effectDefaults } from './instruments.js';
import { Locks, drawSong, wantsKey, keepLocked, keepNotes, keepSound, keepEffect } from './locks.js';
import { Trails, Values } from './trails.js';
import { readOne, writeOne, drawOne } from './roll.js';
import { rollSound, pieceOf, setPiece, OWN_SOUND, PIECE_ROWS } from './pieces.js';

const HISTORY = 120;
const COALESCE_MS = 900;
// How long a song may keep the listener waiting for its measured mix. After that
// it starts on a rough one, and the faders glide when the measured one arrives.
const PATIENCE_MS = 1300;
// Surprises made ahead of time, so a roll answers at once.
const AHEAD = 2;
// How long what is locked must stand still before they are fitted to it again.
const SETTLE_MS = 600;

// Instruments that define what their layer is for.
const ENGINE_ROLES = { drums: 'drums', perc: 'perc', rattle: 'rattle', bass: 'bass' };

const within = (promise, ms) => Promise.race([promise.catch(() => {}), new Promise((resolve) => setTimeout(resolve, ms))]);

export class App {
	// `back` says that this is the song this browser had open last, `listening` that it
	// opens in the listening view, where nothing but play can be pressed.
	constructor(comp, { back = false, listening = false, from = null } = {}) {
		this.comp = cleanComposition(comp);
		// The published song this one is made from, for as long as it is this one.
		this.from = from;
		this.listening = listening;
		// What no roll may change, and every sound each piece of a kit has had.
		this.locks = new Locks();
		this.locks.restore(loadLocks(), back ? this.comp : null);
		this.trails = new Trails();
		this.values = new Values();
		// Says something in passing, and shows the listening view; the interface provides both.
		this.say = () => {};
		this.openListening = () => {};
		this.openPerforming = () => {};
		// The keys and tracks of someone performing (ui/perform.js), while they do.
		this.performing = null;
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

	// What a step of the history holds: the song, and the published one it was made from.
	entry() {
		return JSON.stringify({ comp: this.comp, selected: this.selected, from: this.from });
	}

	snapshot(coalesce) {
		const now = performance.now();
		if (coalesce && coalesce === this.lastKey && now - this.lastTime < COALESCE_MS) {
			this.lastTime = now;
			return;
		}
		this.history.push(this.entry());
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
		if (this.locks.any(this.comp)) this.lookAheadSoon();
		this.notify();
	}

	scheduleApply() {
		if (this.applyQueued) return;
		this.applyQueued = true;
		requestAnimationFrame(() => this.applyNow());
	}

	// What is changed reaches the sound at once. A note played to hear a change must come
	// after it, or it is still the old sound.
	applyNow() {
		if (!this.applyQueued) return;
		this.applyQueued = false;
		this.audio.apply(this.comp);
	}

	scheduleSave() {
		clearTimeout(this.saveTimer);
		this.saveTimer = setTimeout(async () => {
			const { comp } = this;
			saveLocks(this.locks.saved(comp));
			saveFrom(this.from);
			saveCurrent(await encodeStored(comp));
		}, 700);
	}

	restore(entry) {
		const { comp, selected, from } = JSON.parse(entry);
		const ids = new Set(this.comp.layers.map((l) => l.id));
		const related = comp.layers.some((l) => ids.has(l.id)) || !this.comp.layers.length;
		this.lastKey = null;
		if (related) {
			this.comp = comp;
			this.from = from;
			this.selected = selected;
			this.changed();
		} else {
			// Another song altogether: it starts from its first beat.
			this.show(comp, this.audio.playing);
			this.from = from;
			this.selected = selected;
			this.notify();
		}
	}

	undo() {
		if (!this.history.length) return;
		this.flow.wentBack = true;
		this.future.push(this.entry());
		this.restore(this.history.pop());
	}

	redo() {
		if (!this.future.length) return;
		this.history.push(this.entry());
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
		this.from = null;
		this.selected = comp.layers.length ? 0 : -1;
		this.lastBar = -1;
		this.flow.songChanged();
		this.values.songChanged();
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
			const candidates = this.comp.layers.filter((l) => l.pattern.notes.length && !this.locks.has('notes', l.id));
			const layer = rng.pick(candidates);
			if (layer) this.change(() => this.evolveNotes(layer, rng), { record: false, remix: false });
		}
	}

	// --- Composition actions ---------------------------------------------------

	// A whole new song, heard at once from its first beat. The base stays, and so does
	// everything locked.
	async surprise() {
		const turn = ++this.turn;
		const starting = this.ensureAudio();
		this.flow.surprised();
		this.flow.played();
		const at = this.ahead.findIndex((item) => item.style === this.style && item.comp.base === this.base);
		const item = this.fit(at >= 0 ? this.ahead.splice(at, 1)[0] : this.makeAhead());
		await starting;
		// Asked for again now that someone is waiting for it.
		if (!this.mixer.cached(item.comp)) item.mix = this.mixer.measure(item.comp, 0).catch(() => {});
		await this.ready(item);
		if (turn !== this.turn) return;
		this.snapshot();
		this.locks.follow(item.moved);
		this.trails.follow(item.moved);
		this.values.follow(item.moved);
		this.show(item.comp, true);
	}

	makeAhead() {
		const made = drawSong(this.style, this.base, this.comp, this.locks);
		return { style: this.style, made, wants: wantsKey(this.comp, this.locks), comp: made, moved: [], key: null, mix: null };
	}

	// Brings a song made ahead in line with what is locked now.
	fit(item) {
		if (item.wants !== wantsKey(this.comp, this.locks)) item = this.makeAhead();
		const key = this.locks.key(this.comp);
		if (item.key === key) return item;
		return { ...item, ...keepLocked(item.made, this.comp, this.locks), key, mix: null };
	}

	lookAheadSoon() {
		clearTimeout(this.aheadTimer);
		this.aheadTimer = setTimeout(() => this.lookAhead(), SETTLE_MS);
	}

	// Keeps the next surprises ready, for the style, the base, and the locks on show.
	lookAhead() {
		clearTimeout(this.aheadTimer);
		// Someone who only listens needs no next song yet.
		if (this.listening) return;
		this.ahead = this.ahead.filter((item) => item.style === this.style && item.comp.base === this.base);
		while (this.ahead.length < AHEAD) this.ahead.push(this.makeAhead());
		this.ahead = this.ahead.map((item) => this.fit(item));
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
		// A line stays where it is while the bass moves under it.
		if (role === 'arp' || this.comp.harmony.length < 2) layer.follow = false;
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

	// Whether something is locked, saying so if it is.
	held(id, layer = null, name = 'that') {
		if (!this.locks.has(id, layer?.id)) return false;
		this.say(`${name} is locked`);
		return true;
	}

	// Locks changed: the songs made ahead have to follow.
	locksChanged() {
		this.scheduleSave();
		this.lookAheadSoon();
		this.notify();
	}

	newPattern(index = this.selected) {
		const layer = this.comp.layers[index];
		if (!layer || this.held('notes', layer, 'this pattern')) return;
		const rng = new Rng();
		this.tracked('notes', layer, (comp) => {
			const before = clone(layer);
			layer.pattern = generatePattern(comp, layer, rng);
			fitRegister(comp, layer);
			keepNotes(layer, before, (id) => this.locks.has(id, layer.id));
		});
	}

	newSound(index = this.selected) {
		const layer = this.comp.layers[index];
		if (!layer || this.held('sound', layer, 'this sound')) return;
		this.tracked('sound', layer, () => {
			const before = clone(layer);
			layer.params = randomParams(layer.engine, new Rng(), layer.role, this.comp.style, temperOf(this.comp));
			delete layer.pieces;
			keepSound(layer, before, (id) => this.locks.has(id, layer.id));
		});
	}

	// A new sound and new notes, as far as they are not locked.
	newLayerIdea(index) {
		const layer = this.comp.layers[index];
		if (!layer) return;
		const [sound, notes] = ['sound', 'notes'].map((id) => !this.locks.has(id, layer.id));
		if (!sound && !notes) this.say('this layer is locked');
		this.remembering('layer', layer, () => {
			if (sound) this.newSound(index);
			if (notes) this.newPattern(index);
		});
	}

	newEffectSettings(index, i) {
		const layer = this.comp.layers[index];
		const fx = layer?.fx[i];
		if (!fx || this.held('fx', layer, 'this effect')) return;
		this.tracked('fx', layer, () => {
			const before = clone(fx);
			fx.params = { ...effectDefaults(fx.type), ...randomEffectParams(fx.type, new Rng()) };
			keepEffect(fx, before, (id) => this.locks.has(id, layer.id));
		});
	}

	newHarmony() {
		if (this.held('harmony', null, 'the harmony')) return;
		this.tracked('harmony', null, (c) => {
			c.harmony = generateHarmony(c, new Rng());
			letHarmonyMove(c);
		});
	}

	// --- One thing at a time -------------------------------------------------------

	// A change made by a roll, remembered as a step of the thing it changes.
	tracked(id, layer, fn) {
		const before = readOne(this.comp, id, layer);
		this.change((comp) => {
			fn(comp);
			this.values.add(id, layer?.id ?? null, before, readOne(comp, id, layer));
		});
	}

	// The same for something that makes its change by itself.
	remembering(id, layer, fn) {
		const before = readOne(this.comp, id, layer);
		fn();
		this.values.add(id, layer?.id ?? null, before, readOne(this.comp, id, layer));
		this.notify();
	}

	// Another value for one thing: a knob, a tempo, the hits of one drum. Things are named
	// as their locks are.
	rollOne(id, layerId = null) {
		const layer = layerId ? this.comp.layers.find((l) => l.id === layerId) : null;
		if (layerId && !layer) return;
		if (this.held(id, layer, 'this')) return;
		const index = this.comp.layers.indexOf(layer);
		const [family, row] = id.split(':');
		if (id === 'notes') return this.newPattern(index);
		if (id === 'sound') return this.newSound(index);
		if (id === 'layer') return this.newLayerIdea(index);
		if (id === 'harmony') return this.newHarmony();
		if (family === 'piece') return this.rollPiece(index, Number(row));
		const next = drawOne(this.comp, id, layer, new Rng());
		if (next === undefined) return this.say('there is nothing else here');
		const locked = this.lockedUnder(id, layer);
		this.tracked(id, layer, (comp) => {
			writeOne(comp, id, layer, next);
			for (const [part, value] of locked) writeOne(comp, part, layer, value);
		});
	}

	// What is locked inside a wider thing, to be put back after it was rolled.
	lockedUnder(id, layer) {
		const set = this.locks.set(layer?.id);
		return [...set].filter((x) => x.startsWith(`${id}.`) || x.startsWith(`${id}:`) || (id === 'form' && x === 'meter')).map((x) => [x, readOne(this.comp, x, layer)]).filter(([, value]) => value !== undefined);
	}

	// Back or forward through what one thing has been.
	stepOne(id, layerId, dir) {
		const layer = layerId ? this.comp.layers.find((l) => l.id === layerId) : null;
		if (layerId && !layer) return;
		const [family, row] = id.split(':');
		if (family === 'piece') return this.stepPiece(this.comp.layers.indexOf(layer), Number(row), dir);
		const value = this.values.step(id, layerId, readOne(this.comp, id, layer), dir);
		if (value !== null) this.change((comp) => writeOne(comp, id, layer, value));
	}

	placeOne(id, layerId) {
		const layer = layerId ? this.comp.layers.find((l) => l.id === layerId) : null;
		const [family, row] = id.split(':');
		if (family === 'piece' && layer) {
			const { at, of } = this.trails.place(layer, Number(row));
			return { back: at > 0, on: at < of - 1 };
		}
		// Reading everything on every turn of a knob would be wasted where there is no past.
		if (!this.values.trails.has(this.values.key(id, layerId))) return { back: false, on: false };
		return this.values.place(id, layerId, readOne(this.comp, id, layer));
	}

	// --- Pieces of a kit ---------------------------------------------------------

	// Plays a piece once, unless the song is about to: it has notes, and this section has it.
	hearPiece(index, row, always = false) {
		const layer = this.comp.layers[index];
		if (!layer) return;
		const here = layer.sections === -1 || (layer.sections >> Math.max(0, this.section ?? 0)) & 1;
		if (!always && this.audio.playing && here && layer.pattern.notes.some((x) => x[1] === row)) return;
		const key = 9000 + row;
		this.liveNote(row, key, true, index, 0.8);
		setTimeout(() => this.liveNote(row, key, false, index), 220);
	}

	// Gives a piece another sound, at the level of the kit's own, and remembers the last.
	async givePiece(layer, row, sound) {
		const trim = sound.trim ? sound.trim : sound.kit ? await this.mixer.weigh({ ...layer.params, ...sound.hold }, row, sound).catch(() => 0) : 0;
		const index = this.comp.layers.findIndex((l) => l.id === layer.id);
		const now = this.comp.layers[index];
		if (now?.engine !== 'drums') return -1;
		this.trails.of(now, row);
		this.change(() => setPiece(now, row, { ...sound, trim }));
		this.trails.add(now, row);
		return index;
	}

	// One that is plainly not the one before it.
	otherSound(layer, row) {
		const now = pieceOf(layer, row);
		const seed = randomSeed();
		return this.mixer.another(layer.params, row, now, seed).catch(() => rollSound(row, new Rng(seed), now));
	}

	// Another sound for one piece of the kit.
	async rollPiece(index, row) {
		const layer = this.comp.layers[index];
		if (!layer || this.held(`piece:${row}`, layer, 'this piece')) return;
		const at = await this.givePiece(layer, row, await this.otherSound(layer, row));
		if (at < 0) return;
		this.hearPiece(at, row);
		this.notify();
	}

	// Another sound for every piece that is not locked.
	async rollKit(index) {
		const layer = this.comp.layers[index];
		if (!layer || this.held('sound', layer, 'this sound')) return;
		const rng = new Rng();
		const rows = Array.from({ length: PIECE_ROWS }, (_, row) => row).filter((row) => !this.locks.has(`piece:${row}`, layer.id));
		const sounds = await Promise.all(
			rows.map(async (row) => {
				const sound = rollSound(row, rng, pieceOf(layer, row));
				return { ...sound, trim: await this.mixer.weigh(layer.params, row, sound).catch(() => 0) };
			}),
		);
		const now = this.comp.layers.find((l) => l.id === layer.id);
		if (now?.engine !== 'drums') return;
		for (const row of rows) this.trails.of(now, row);
		this.change(() => rows.forEach((row, i) => setPiece(now, row, sounds[i])));
		for (const row of rows) this.trails.add(now, row);
		this.notify();
	}

	// Back or forward through the sounds a piece has had.
	stepPiece(index, row, dir) {
		const layer = this.comp.layers[index];
		const sound = layer && this.trails.step(layer, row, dir);
		if (!sound) return;
		this.change(() => setPiece(layer, row, sound));
		this.hearPiece(index, row);
	}

	// The same piece as another kit has it.
	async pickPiece(index, row, kit) {
		const layer = this.comp.layers[index];
		if (!layer) return;
		if (kit === layer.params.style) return this.resetPiece(index, row);
		const at = await this.givePiece(layer, row, { ...OWN_SOUND, kit, part: row });
		if (at < 0) return;
		this.hearPiece(at, row);
		this.notify();
	}

	// The piece the kit came with.
	resetPiece(index, row) {
		const layer = this.comp.layers[index];
		if (!layer) return;
		this.trails.of(layer, row);
		this.change(() => setPiece(layer, row, OWN_SOUND));
		this.trails.add(layer, row);
		this.hearPiece(index, row);
	}

	evolveNotes(layer, rng = new Rng()) {
		const before = clone(layer);
		layer.pattern = evolvePattern(this.comp, layer, rng);
		keepNotes(layer, before, (id) => this.locks.has(id, layer.id));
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
			delete layer.pieces;
			this.locks.forgetSound(layer.id);
			if (role === layer.role) return;
			const rng = new Rng();
			layer.role = role;
			layer.follow = comp.harmony.length > 1 && !['drums', 'perc', 'rattle', 'drone'].includes(role);
			layer.octave = roleOctave(role, comp.root);
			layer.sidechain = sidechainFor(comp, role, rng);
			layer.pattern = generatePattern(comp, layer, rng);
			fitRegister(comp, layer);
		});
	}

	evolveLayer(index = this.selected) {
		const layer = this.comp.layers[index];
		if (!layer || this.held('notes', layer, 'this pattern')) return;
		this.tracked('notes', layer, () => this.evolveNotes(layer));
	}

	// A sensible layer to play live notes on: the selected one unless it is drums.
	liveLayerIndex() {
		if (this.layer && !isDrums(this.layer)) return this.selected;
		return this.comp.layers.findIndex((l) => !isDrums(l));
	}

	async liveNote(row, key, on, index = this.liveLayerIndex(), vel = 0.8) {
		if (index < 0) return;
		await this.ensureAudio();
		if (on) {
			this.applyNow();
			this.audio.noteOn(index, row, key, vel);
		}
		else this.audio.noteOff(index, key);
	}

	clone() {
		return clone(this.comp);
	}
}

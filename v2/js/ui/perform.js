// Performing, as it is seen: a block of four octaves of keys, and a line for each track with mute,
// solo, and three sliders that work only while they are held. The listening view puts the
// keys and the tracks at the sides of the web, or, on a phone, one behind the other.

import { h, iconEl, svg, INSTRUMENT_ICONS } from './dom.js';
import { draggable } from './drag.js';
import { Knob } from './knob.js';
import { keysOf, kindsOf, kindOf, knobParam, knobValue, ENGINES, KNOB_IDS, ROWS, COLUMNS, playsIn, turnsOf, nextTurn } from '../perform.js';
import { indexRatio, ratioLabel } from '../tuning.js';
import { INSTRUMENTS } from '../instruments.js';

// The same block on a computer's keyboard, highest row first, by where the keys are.
const LETTERS = [
	['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6'],
	['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY'],
	['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH'],
	['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN'],
];
// How much of the song is in sight ahead, in sections.
const AHEAD = 1.5;
// This much around the middle of a filter is still the middle.
const REST = 0.07;

// A slider that is only what it is while it is held. `both` has its rest in the middle.
function holdSlider({ label, icons, both = false, onStart, onChange, onEnd }) {
	const thumb = h('i', {});
	const el = h('div', { class: `hold${both ? ' both' : ''}`, role: 'slider', 'aria-label': label, title: `${label}: only while you hold it` }, thumb, ...icons.map((name) => iconEl(name)));
	const show = (x) => {
		el.style.setProperty('--at', x.toFixed(3));
		el.dataset.side = x < 0 ? 'low' : x > 0 ? 'high' : '';
	};
	const set = (x) => {
		show(x);
		onChange(x);
	};
	// The drop has let go of it, whatever the finger still does.
	el.land = () => {
		el.classList.remove('held', 'landing');
		show(0);
	};
	const read = (event) => {
		const rect = el.getBoundingClientRect();
		const inset = both ? 14 : 8;
		const x = Math.max(0, Math.min(1, (event.clientX - rect.left - inset) / (rect.width - 2 * inset)));
		if (!both) return x;
		const y = x * 2 - 1;
		return Math.abs(y) < REST ? 0 : (Math.sign(y) * (Math.abs(y) - REST)) / (1 - REST);
	};
	draggable(el, {
		start: (event) => {
			event.preventDefault();
			el.classList.remove('landing');
			el.classList.add('held');
			onStart();
			set(read(event));
		},
		move: (event) => el.classList.contains('held') && set(read(event)),
		end: () => {
			if (!el.classList.contains('held')) return;
			el.classList.remove('held');
			if (onEnd()) el.classList.add('landing');
			else show(0);
		},
	});
	show(0);
	return el;
}

// The half of a kit without a kick has a name of its own here, to be told from the other.
const nameOf = (layer) => (layer.engine === 'drums' && !layer.pattern.notes.some((x) => x[1] === 0) ? 'tops' : INSTRUMENTS[layer.engine].name);

export class PerformPanel {
	constructor(app, performance, { colors, openSound }) {
		this.app = app;
		this.performance = performance;
		this.colors = colors;
		this.pads = h('div', { class: 'pads' });
		// On a phone it opens the sound; elsewhere that is in sight already.
		this.name = h('button', { class: 'name', title: 'change the sound', onclick: openSound });
		const button = (icon, title, onclick) => h('button', { class: 'btn small icon', title, 'aria-label': title, onclick }, icon === '✦' ? '✦' : iconEl(icon));
		this.back = button('left', 'the sound before', () => (performance.stepSound(-1), this.refresh()));
		this.on = button('right', 'the sound after', () => (performance.stepSound(1), this.refresh()));
		this.roll = button('✦', 'another sound', () => (performance.newSound(), this.refresh()));
		this.level = h('input', { type: 'range', class: 'level', min: '0', max: '1', step: '0.01', value: String(performance.level), title: 'level of the keys', 'aria-label': 'level of the keys', oninput: () => this.setLevel(), onchange: () => this.level.blur() });
		this.soundEl = h('div', { class: 'sound' });
		this.keysEl = h('section', { class: 'perform-keys', 'aria-label': 'keys' }, this.soundEl, h('div', { class: 'board' }, this.pads, h('div', { class: 'under' }, this.back, this.name, this.on, this.roll, this.level)));
		this.instruments = new Map(ENGINES.map((id) => [id, h('button', { class: 'instrument', title: INSTRUMENTS[id].about, onclick: () => (performance.choose(id), this.refresh()) }, svg(INSTRUMENT_ICONS[id]), h('span', {}, INSTRUMENTS[id].name))]));
		this.kinds = h('div', { class: 'seg kinds', role: 'group', 'aria-label': 'kind' });
		this.knobs = h('div', { class: 'knobs' });
		this.soundEl.append(h('div', { class: 'instruments' }, ...this.instruments.values()), this.kinds, this.knobs);
		this.tracksEl = h('section', { class: 'perform-tracks', 'aria-label': 'tracks' });
		// What each finger, mouse, or letter holds down: → [key, the element, its number].
		this.held = new Map();
		this.count = 0;
		this.bind();
		this.setLevel();
	}

	setLevel() {
		const value = Number(this.level.value);
		this.level.style.setProperty('--at', `${value * 100}%`);
		this.performance.setLevel(value);
	}

	// Builds both parts for the song at hand.
	enter() {
		const { app, performance } = this;
		const { comp } = app;
		this.keys = keysOf(comp);
		this.elements = this.keys.map((key, i) => {
			const letter = LETTERS[ROWS - 1 - key.row][key.column].slice(-1);
			const first = key.degree === 0;
			return h('div', { class: `pad${first ? ' first' : ''}`, 'data-key': String(i), style: { gridRow: String(ROWS - key.row), gridColumn: String(key.column + 1) } }, h('b', {}, letter), h('small', {}, ratioLabel(indexRatio(comp.palette, key.degree))));
		});
		this.pads.replaceChildren(...this.elements);
		this.meters = new Map();
		this.lanes = [];
		this.sliders = new Map();
		this.turns = turnsOf(comp);
		this.coming = h('div', { class: 'coming', role: 'timer' });
		this.said = '';
		this.rows = performance.layers.map(({ layer, index }) => this.row(index, nameOf(layer), this.colors[layer.color]));
		this.tracksEl.replaceChildren(
			h('div', { class: 'track heads' }, this.coming, h('span', {}, 'filter'), h('span', {}, 'space'), h('span', {}, 'echo')),
			this.row(-1, 'all'),
			...this.rows,
		);
		this.showAhead(app.audio.beatNow() || 0);
		this.refresh();
	}

	leave() {
		for (const id of [...this.held.keys()]) this.release(id);
	}

	row(index, name, color) {
		const { performance } = this;
		const slider = (part, icons) => {
			const el = holdSlider({
				label: `${name} ${part}`,
				icons,
				both: part === 'filter',
				onStart: () => performance.grab(index, part),
				onChange: (x) => performance.hold(index, part, x),
				onEnd: () => performance.letGo(index, part),
			});
			this.sliders.set(`${index} ${part}`, el);
			return el;
		};
		const toggle = (letter, what) => {
			const el = h('button', { class: 'toggle', title: what, 'aria-label': `${what} ${name}`, onclick: () => (performance.toggle(what, index), this.refresh()) }, letter);
			el.refresh = () => {
				const on = (what === 'solo' ? performance.soloed : performance.muted).has(index);
				el.classList.toggle('on', on);
				el.setAttribute('aria-pressed', String(on));
			};
			return el;
		};
		const toggles = index < 0 ? [] : [toggle('m', 'mute'), toggle('s', 'solo')];
		const meter = h('i', { class: 'meter' });
		if (index >= 0) this.meters.set(index, meter);
		const el = h('div', { class: `track${index < 0 ? ' all' : ''}`, style: { '--color': color ? `rgb(${color.map(Math.round).join()})` : 'var(--text)' } }, h('div', { class: 'who' }, meter, h('span', { class: 'name' }, name), ...toggles), slider('filter', ['lowpass', 'highpass']), slider('space', ['reverb']), slider('echo', ['delay']), this.lane(index));
		el.refresh = () => {
			for (const t of toggles) t.refresh();
			el.classList.toggle('silent', index >= 0 && !performance.heard(index));
		};
		return el;
	}

	// What a track does from now on: it comes from the right and is now at the left end.
	// For all of them together, as tall as there is much going on.
	lane(index) {
		const { layers, form } = this.app.comp;
		const { count } = form;
		const flow = h('div', { class: 'flow' });
		const heard = this.performance.layers;
		// The song goes round, so its beginning stands once more behind its end.
		const total = count + Math.ceil(AHEAD);
		const at = (s) => `${((s / total) * 100).toFixed(3)}%`;
		for (let s = 0; s < total; s++) {
			const section = s % count;
			const share = index < 0 ? heard.filter((x) => playsIn(x.layer, section)).length / Math.max(1, heard.length) : playsIn(layers[index], section) ? 1 : 0;
			if (share) flow.append(h('i', { style: { left: at(s), width: at(1), height: `${Math.round(share * 100)}%` } }));
			if (this.turns[section]) flow.append(h('b', { class: this.turns[section], style: { left: at(s) } }));
		}
		flow.style.width = `${(total / AHEAD) * 100}%`;
		this.lanes.push({ flow, total, count });
		return h('div', { class: 'lane', 'aria-hidden': 'true' }, flow);
	}

	// Moves the lanes to a beat of the song, and counts down to its next turn.
	showAhead(beat) {
		const { comp } = this.app;
		for (const [index, part] of this.performance.landed(beat)) this.sliders.get(`${index} ${part}`)?.land();
		const at = beat / (comp.form.bars * comp.meter);
		for (const { flow, total, count } of this.lanes) flow.style.transform = `translate3d(${((-(at % count) / total) * 100).toFixed(4)}%, 0, 0)`;
		const turn = nextTurn(comp, this.turns, beat);
		const said = turn ? `${turn.kind} ${turn.bars} ${turn.beats}` : '';
		if (said === this.said) return;
		this.said = said;
		this.tracksEl.classList.toggle('soon', turn?.bars === 1);
		// A dot for every beat left of this bar.
		this.coming.replaceChildren(...(turn ? [h('span', {}, turn.kind), h('strong', {}, String(turn.bars)), h('span', { class: 'beats' }, ...Array.from({ length: comp.meter }, (_, i) => h('i', { class: i < turn.beats ? 'left' : '' })))] : []));
	}

	// The song has stopped.
	halt() {
		for (const [index, part] of this.performance.halted()) this.sliders.get(`${index} ${part}`)?.land();
		this.showAhead(0);
	}

	refresh() {
		const { performance } = this;
		const { sound, at, sounds } = performance;
		this.name.textContent = sound ? INSTRUMENTS[sound.engine].name : '';
		this.back.disabled = at <= 0;
		this.on.disabled = at >= sounds.length - 1;
		for (const row of this.rows || []) row.refresh();
		if (sound) this.showSound(sound);
	}

	// The instrument in use, its kinds, and the knobs where they stand.
	showSound(sound) {
		const { performance } = this;
		if (this.shown !== sound.engine) {
			this.shown = sound.engine;
			for (const [id, el] of this.instruments) {
				el.classList.toggle('on', id === sound.engine);
				el.setAttribute('aria-pressed', String(id === sound.engine));
			}
			this.kinds.replaceChildren(...kindsOf(sound.engine).map((kind) => h('button', { onclick: () => (performance.chooseKind(kind), this.refresh()) }, kind)));
			this.turners = KNOB_IDS.map((id) => {
				const knob = new Knob({
					param: knobParam(sound.engine, id),
					value: knobValue(sound, id),
					onInput: (value) => performance.turn(id, value),
					onCommit: () => {
						performance.turned();
						this.refresh();
					},
				});
				return { id, knob };
			});
			this.knobs.replaceChildren(...this.turners.map((x) => x.knob.el));
		}
		const kind = kindOf(sound);
		for (const el of this.kinds.children) {
			el.classList.toggle('on', el.textContent === kind);
			el.setAttribute('aria-pressed', String(el.textContent === kind));
		}
		for (const { id, knob } of this.turners) knob.setValue(knobValue(sound, id));
	}

	showLevels(levels) {
		for (const [index, meter] of this.meters) {
			const x = this.performance.heard(index) ? Math.min(1, Math.sqrt(levels[index] || 0) * 1.1) : 0;
			const now = Math.max(x, (meter.now || 0) * 0.86);
			if (Math.abs(now - (meter.now || 0)) < 0.004) continue;
			meter.now = now;
			meter.style.transform = `scaleY(${now.toFixed(3)})`;
		}
	}

	// --- Playing -------------------------------------------------------------------

	press(id, i) {
		const before = this.held.get(id);
		if (before?.i === i) return;
		if (before) this.release(id);
		const number = ++this.count;
		this.held.set(id, { i, number });
		this.elements[i].classList.add('down');
		this.performance.play(this.keys[i], true, number);
	}

	release(id) {
		const held = this.held.get(id);
		if (!held) return;
		this.held.delete(id);
		if (![...this.held.values()].some((x) => x.i === held.i)) this.elements[held.i]?.classList.remove('down');
		this.performance.play(null, false, held.number);
	}

	bind() {
		const { pads } = this;
		// Every finger plays for itself, and slides from key to key.
		const under = (event) => {
			const rect = pads.getBoundingClientRect();
			const column = Math.floor(((event.clientX - rect.left) / rect.width) * COLUMNS);
			const row = ROWS - 1 - Math.floor(((event.clientY - rect.top) / rect.height) * ROWS);
			return column < 0 || column >= COLUMNS || row < 0 || row >= ROWS ? -1 : row * COLUMNS + column;
		};
		const up = (event) => this.release(event.pointerId);
		pads.addEventListener('pointerdown', (event) => {
			if (event.button !== 0) return;
			event.preventDefault();
			pads.setPointerCapture(event.pointerId);
			const i = under(event);
			if (i >= 0) this.press(event.pointerId, i);
		});
		pads.addEventListener('pointermove', (event) => {
			if (!this.held.has(event.pointerId)) return;
			if (event.pointerType === 'mouse' && !(event.buttons & 1)) return up(event);
			const i = under(event);
			if (i >= 0) this.press(event.pointerId, i);
		});
		for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) pads.addEventListener(type, up);
		pads.addEventListener('contextmenu', (event) => event.preventDefault());
		window.addEventListener('blur', () => this.leave());
		document.addEventListener('visibilitychange', () => document.hidden && this.leave());
	}

	// A letter of the keyboard. True if it is one of the keys.
	letter(code, down) {
		const row = LETTERS.findIndex((x) => x.includes(code));
		if (row < 0) return false;
		if (down) this.press(code, (ROWS - 1 - row) * COLUMNS + LETTERS[row].indexOf(code));
		else this.release(code);
		return true;
	}
}

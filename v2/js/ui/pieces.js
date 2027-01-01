// One piece of a drum kit at a time: hear it, mute it, solo it, level it, and roll the dice
// on it until one is right, with every one so far a step back. The same controls stand in
// three places: beside the pattern (small), in the sound panel (a row for each piece), and
// in a panel of its own that opens from a piece's name. Beside the pattern the dice are for
// when the piece plays, elsewhere for how it sounds.

import { h, iconEl, popover } from './dom.js';
import { Knob } from './knob.js';
import { lockable, lockButton } from './lock.js';
import { INSTRUMENTS, DRUM_KIT_ROWS } from '../instruments.js';
import { pieceOf, pieceSource, pieceKnobs, setPiece, PIECE_VOLUME, PIECE_ROWS } from '../pieces.js';

const KITS = INSTRUMENTS.drums.params[0].options;

const rowName = (layer, row) => DRUM_KIT_ROWS[layer.params.style][row];
const indexOf = (app, id) => app.comp.layers.findIndex((l) => l.id === id);

// The controls of one piece. Each has a refresh of its own; `all` calls them together.
function controls(app, id, row) {
	const layer = () => app.comp.layers[indexOf(app, id)];
	const act = (fn) => (event) => {
		event.stopPropagation();
		const index = indexOf(app, id);
		if (index >= 0) fn(index);
	};
	const change = (what, options) => app.change((c) => setPiece(c.layers[indexOf(app, id)], row, what), options);
	const toggle = (letter, prop, title) => {
		const el = h('button', { class: 'toggle', title, onclick: act(() => change({ [prop]: !pieceOf(layer(), row)[prop] }, { remix: false })) }, letter);
		el.refresh = () => {
			const on = pieceOf(layer(), row)[prop];
			el.classList.toggle('on', on);
			el.setAttribute('aria-pressed', String(on));
		};
		return el;
	};
	const step = (dir, title) => {
		const el = h('button', { class: 'toggle step', title, 'aria-label': title, onclick: act((index) => app.stepPiece(index, row, dir)) }, iconEl(dir < 0 ? 'left' : 'right'));
		el.refresh = () => {
			const { at, of } = app.trails.place(layer(), row);
			el.disabled = dir < 0 ? at === 0 : at >= of - 1;
		};
		return el;
	};
	const roll = h('button', { class: 'toggle roll', title: 'another sound for this piece', 'aria-label': 'another sound', onclick: act((index) => app.rollPiece(index, row)) }, iconEl('roll'));
	const level = h('input', {
		class: 'level',
		type: 'range',
		min: '0',
		max: '1',
		step: '0.01',
		title: 'level — double-click resets',
		'aria-label': 'level',
		oninput: () => change({ volume: Number(level.value) }, { coalesce: `piece:${id}:${row}`, remix: false }),
		ondblclick: () => change({ volume: PIECE_VOLUME.default }, { remix: false }),
	});
	level.refresh = () => {
		const { volume } = pieceOf(layer(), row);
		level.value = volume;
		level.style.setProperty('--at', `${volume * 100}%`);
	};
	const count = h('span', { class: 'count' });
	count.refresh = () => {
		const { at, of } = app.trails.place(layer(), row);
		count.textContent = of > 1 ? `${at + 1}/${of}` : '';
	};
	return { layer, act, change, mute: toggle('m', 'mute', 'mute'), solo: toggle('s', 'solo', 'solo: only this is heard'), back: step(-1, 'the sound before'), roll, on: step(1, 'the sound after'), level, count };
}

// The same three buttons for the hits of a piece in the pattern.
function hits(app, id, row) {
	const name = `row:${row}`;
	const button = (cls, title, icon, fn) =>
		h(
			'button',
			{
				class: `toggle ${cls}`,
				title,
				'aria-label': title,
				onclick: (event) => {
					event.stopPropagation();
					fn();
				},
			},
			iconEl(icon),
		);
	const back = button('step', 'the pattern before', 'left', () => app.stepOne(name, id, -1));
	const roll = button('roll', 'another pattern for this piece', 'roll', () => app.rollOne(name, id));
	const on = button('step', 'the pattern after', 'right', () => app.stepOne(name, id, 1));
	back.refresh = () => (back.disabled = !app.placeOne(name, id).back);
	on.refresh = () => (on.disabled = !app.placeOne(name, id).on);
	return { back, roll, on };
}

const refreshAll = (parts) => {
	for (const part of Object.values(parts)) part.refresh?.();
};

// Whether a piece is heard at all: not muted, not outside a solo, not without notes.
function state(app, layer, row) {
	const soloed = Object.values(layer.pieces || {}).some((p) => p.solo);
	const { mute, solo } = pieceOf(layer, row);
	return { silent: soloed ? !solo : mute, empty: !layer.pattern.notes.some((x) => x[1] === row) };
}

// The name of a piece: a press plays it and opens its panel.
function nameButton(app, id, row) {
	const el = h('button', { class: 'piece-name', title: 'hear it, and open it' });
	el.addEventListener('click', (event) => {
		event.stopPropagation();
		const index = indexOf(app, id);
		if (index < 0) return;
		app.hearPiece(index, row, true);
		openPiece(app, id, row, el);
	});
	return el;
}

// Beside the pattern: one line for each row of the grid, the kick at the bottom.
export function rack(app, layer) {
	const { id } = layer;
	const rows = Array.from({ length: PIECE_ROWS }, (_, row) => {
		const parts = { ...controls(app, id, row), ...hits(app, id, row) };
		const name = nameButton(app, id, row);
		const el = h('div', { class: 'rack-row' }, name, h('div', { class: 'rack-tools' }, parts.mute, parts.solo, parts.back, parts.roll, parts.on));
		lockable(app, el, [`piece:${row}`, `row:${row}`], layer);
		el.refresh = () => {
			const now = parts.layer();
			refreshAll(parts);
			name.textContent = rowName(now, row);
			const { silent, empty } = state(app, now, row);
			el.classList.toggle('silent', silent);
			el.classList.toggle('empty', empty);
			el.classList.toggle('row-locked', app.locks.has(`row:${row}`, id));
		};
		return el;
	});
	const el = h('div', { class: 'rack' }, ...rows.slice().reverse());
	el.refresh = () => app.comp.layers[indexOf(app, id)]?.engine === 'drums' && rows.forEach((r) => r.refresh());
	el.refresh();
	return el;
}

// In the sound panel: every piece with its level and where its sound is from.
export function pieceList(app, layer) {
	const { id } = layer;
	const rows = Array.from({ length: PIECE_ROWS }, (_, row) => {
		const parts = controls(app, id, row);
		const name = nameButton(app, id, row);
		const from = h('small');
		const text = h('span');
		name.append(text, from);
		const el = h('div', { class: 'piece' }, name, parts.mute, parts.solo, parts.level, parts.back, parts.roll, parts.on, parts.count);
		lockable(app, el, [`piece:${row}`, `row:${row}`], layer);
		el.refresh = () => {
			const now = parts.layer();
			refreshAll(parts);
			text.textContent = rowName(now, row);
			from.textContent = pieceOf(now, row).kit ? sourceText(now, row) : '';
			const { silent, empty } = state(app, now, row);
			el.classList.toggle('silent', silent);
			el.classList.toggle('empty', empty);
		};
		return el;
	});
	const el = h('div', { class: 'pieces' }, ...rows);
	el.refresh = () => app.comp.layers[indexOf(app, id)]?.engine === 'drums' && rows.forEach((r) => r.refresh());
	el.refresh();
	return el;
}

const sourceText = (layer, row) => {
	const { kit, name } = pieceSource(layer, row);
	// One found by rolling is near a kit's part, not the part itself.
	return `${pieceOf(layer, row).seed ? '≈ ' : ''}${kit} ${name}`;
};

// One piece by itself, with everything there is to it.
export function openPiece(app, id, row, anchor) {
	const first = app.comp.layers[indexOf(app, id)];
	if (first?.engine !== 'drums') return;
	const parts = controls(app, id, row);
	const { layer, act, change } = parts;
	const title = h('span', { class: 'title' });
	const from = h('small');
	const lock = lockButton(app, `piece:${row}`, first, 'this sound');
	const hear = h('button', { class: 'btn small icon', title: 'hear it', 'aria-label': 'hear it', onclick: act((index) => app.hearPiece(index, row, true)) }, iconEl('play'));
	const big = h('button', { class: 'btn primary', onclick: act((index) => app.rollPiece(index, row)) }, iconEl('roll'), 'another');
	const own = h('button', { class: 'btn small', title: 'back to the piece this kit came with', onclick: act((index) => app.resetPiece(index, row)) }, "the kit's own");
	const kits = h(
		'div',
		{ class: 'seg wrap' },
		...KITS.map((kit) => {
			const b = h('button', { title: `the ${kit} kit's`, onclick: act((index) => app.pickPiece(index, row, kit)) }, kit);
			b.kit = kit;
			return b;
		}),
	);
	const knobs = h('div', { class: 'knobs' });
	let shown = '';
	let live = [];
	const refresh = () => {
		const now = layer();
		if (now?.engine !== 'drums') return;
		refreshAll(parts);
		const piece = pieceOf(now, row);
		title.textContent = rowName(now, row);
		from.textContent = sourceText(now, row);
		lock.refresh();
		own.disabled = !piece.kit && !piece.pitch && !piece.tone && !piece.length && !piece.snap;
		const source = pieceSource(now, row);
		const plain = !piece.seed && (!piece.kit || piece.part === row);
		for (const b of kits.children) b.classList.toggle('on', plain && b.kit === source.kit);
		// Only what has a pitch has a knob for it.
		const list = pieceKnobs(now, row);
		const key = list.map((k) => k.id).join();
		if (key !== shown) {
			shown = key;
			live = list.map((param) => new Knob({ param, value: piece[param.id], onInput: (v) => change({ [param.id]: Math.round(v * 100) / 100 }, { coalesce: `knob:${id}:${row}:${param.id}` }), onCommit: () => app.hearPiece(indexOf(app, id), row) }));
			knobs.replaceChildren(...live.map((k) => k.el));
		}
		for (const k of live) k.setValue(piece[k.param.id]);
	};
	refresh();
	const el = popover(anchor, [
		h('div', { class: 'piece-head' }, h('div', { class: 'piece-title' }, title, from), hear, parts.mute, parts.solo, lock),
		h('div', { class: 'piece-roll' }, parts.back, big, parts.on, parts.count, h('span', { class: 'spacer' }), own),
		h('label', { class: 'piece-level' }, h('span', { class: 'label' }, 'level'), parts.level),
		knobs,
		h('div', { class: 'piece-kits' }, h('span', { class: 'label' }, 'or as another kit has it'), kits),
	]);
	if (!el) return;
	el.classList.add('piece-panel');
	const stop = app.subscribe(() => (el.isConnected ? refresh() : stop()));
}

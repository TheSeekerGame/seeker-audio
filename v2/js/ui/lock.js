// Locks in the interface. Anything a ✦ can change is made `lockable`: a right click on it,
// or a long press where there is no mouse, opens a small menu that locks or unlocks it, and
// while it is locked it wears a padlock.

import { h, iconEl, popover, closePopover } from './dom.js';
import { INSTRUMENTS, EFFECTS, paramLabel } from '../instruments.js';
import { ROLES } from '../state.js';
import { pieceSource } from '../pieces.js';

const HOLD_MS = 480;
const HOLD_SLIP = 9;

const targets = new WeakMap();

const SONG_NAMES = {
	tempo: 'tempo', root: 'root', mood: 'mood', harmony: 'harmony', swing: 'swing', meter: 'beats in a bar',
	form: 'the whole form', 'form.count': 'sections', 'form.bars': 'bars in a section', 'form.tones': 'moves to', 'form.ground': 'kick and sub', 'form.fills': 'turns',
	space: 'the whole space', 'space.kind': 'place', 'space.size': 'space size', 'space.tone': 'space tone', 'space.shimmer': 'shimmer', 'space.clear': 'clearing', 'space.far': 'distance', 'space.tide': 'tide',
	echo: 'the whole echo', 'echo.time': 'echo time', 'echo.feedback': 'echo repeats', 'echo.tone': 'echo tone', 'master.volume': 'loudness',
};
const LAYER_NAMES = {
	layer: 'the whole layer', sound: 'its whole sound', notes: 'all its notes', fx: 'all its effects', sections: 'its sections', engine: 'instrument',
	rate: 'steps/beat', length: 'length', octave: 'octave', follow: 'follow harmony',
	'm:volume': 'volume', 'm:pan': 'pan', 'm:space': 'space', 'm:echo': 'echo', 'm:sidechain': 'make room', 'm:gate': 'legato',
};

// A lock in words, as the menu says it.
export function lockName(id, layer) {
	if (!layer) return SONG_NAMES[id] || id;
	if (LAYER_NAMES[id]) return LAYER_NAMES[id];
	const [family, a, b] = id.split(':');
	if (family === 'p') {
		const param = INSTRUMENTS[layer.engine].params.find((x) => x.id === a);
		return param ? paramLabel(param, layer.params) : a;
	}
	if (family === 'piece') return `${pieceSource({ ...layer, pieces: null }, a).name}: sound`;
	if (family === 'row') return `${pieceSource({ ...layer, pieces: null }, a).name}: notes`;
	if (family === 'fx') return `${EFFECTS[a]?.name}: ${EFFECTS[a]?.params.find((x) => x.id === b)?.label ?? b}`;
	return id;
}

const layerName = (layer) => `${INSTRUMENTS[layer.engine].name}${ROLES[layer.role]?.name && ROLES[layer.role].name !== INSTRUMENTS[layer.engine].name ? ` (${ROLES[layer.role].name})` : ''}`;

// Makes an element lockable. The first of `ids` is what its padlock stands for; the
// others are offered in the same menu. `layer` is the layer they belong to, if any.
// Where a press already does something at once, `mouse` leaves long presses alone.
export function lockable(app, el, ids, layer = null, { mouse = false } = {}) {
	const list = [].concat(ids);
	targets.set(el, { ids: list, layer: layer?.id ?? null });
	el.dataset.lockable = mouse ? 'mouse' : '';
	paint(app, el);
	return el;
}

function paint(app, el) {
	const t = targets.get(el);
	el.classList.toggle('locked', app.locks.has(t.ids[0], t.layer));
}

function toggle(app, id, layer) {
	if (app.locks.has(id, layer)) app.locks.unlock(id, layer);
	else app.locks.lock(id, layer);
	app.locksChanged();
}

export function lockButton(app, id, layer, title = '') {
	const el = h('button', { class: 'btn small icon lock-btn', onclick: () => toggle(app, id, layer?.id) }, iconEl('lock'));
	el.refresh = () => {
		const on = app.locks.has(id, layer?.id);
		el.classList.toggle('on', on);
		el.replaceChildren(iconEl(on ? 'lock' : 'unlock'));
		el.title = on ? `${title} is locked: no ✦ changes it` : `lock ${title}: no ✦ will change it`;
		el.setAttribute('aria-label', on ? `unlock ${title}` : `lock ${title}`);
		el.setAttribute('aria-pressed', String(on));
	};
	el.refresh();
	return el;
}

function openMenu(app, el, x, y) {
	const { ids, layer: layerId } = targets.get(el);
	const layer = layerId ? app.comp.layers.find((l) => l.id === layerId) : null;
	if (layerId && !layer) return;
	const seen = new Set();
	const items = [];
	for (const id of ids) {
		// Where a wider lock holds this, that is the one to open.
		const holding = app.locks.holding(id, layerId);
		const act = holding || id;
		if (seen.has(act)) continue;
		seen.add(act);
		items.push(
			h(
				'button',
				{
					class: `menu-item lock-item${holding ? ' on' : ''}`,
					onclick: () => {
						closePopover();
						toggle(app, act, layerId);
					},
				},
				iconEl(holding ? 'unlock' : 'lock'),
				h('span', {}, `${holding ? 'unlock' : 'lock'} ${lockName(act, layer)}`),
			),
		);
	}
	const point = { getBoundingClientRect: () => ({ left: x, right: x, top: y - 4, bottom: y - 4 }), contains: () => false };
	popover(point, [...items, h('div', { class: 'heading' }, 'no ✦ changes what is locked')]);
}

// Listens once for the whole page.
export function bindLocks(app) {
	let timer = 0;
	let held = null;
	let start = null;
	const cancel = () => clearTimeout(timer);

	document.addEventListener('contextmenu', (event) => {
		const el = event.target.closest?.('[data-lockable]');
		if (!el) return;
		event.preventDefault();
		if (held) return;
		cancel();
		openMenu(app, el, event.clientX, event.clientY);
	});

	// A long press, for fingers. It must not also turn the knob or press the button.
	document.addEventListener('pointerdown', (event) => {
		held = null;
		if (event.pointerType !== 'touch' || !event.isPrimary) return;
		const el = event.target.closest?.('[data-lockable]');
		if (!el || el.dataset.lockable === 'mouse') return;
		start = [event.clientX, event.clientY];
		const { target, pointerId } = event;
		cancel();
		timer = setTimeout(() => {
			if (!el.isConnected) return;
			held = el;
			target.dispatchEvent(new PointerEvent('pointercancel', { bubbles: true, pointerId }));
			if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(12);
			openMenu(app, el, start[0], start[1] - 12);
		}, HOLD_MS);
	}, true);
	document.addEventListener('pointermove', (event) => {
		if (start && Math.hypot(event.clientX - start[0], event.clientY - start[1]) > HOLD_SLIP) cancel();
	}, true);
	for (const type of ['pointerup', 'pointercancel', 'scroll']) document.addEventListener(type, cancel, true);
	document.addEventListener('click', (event) => {
		if (!held) return;
		if (held.contains(event.target)) {
			event.preventDefault();
			event.stopPropagation();
		}
		held = null;
	}, true);

	let shown = -1;
	app.subscribe(() => {
		if (app.locks.version === shown) return;
		shown = app.locks.version;
		for (const el of document.querySelectorAll('[data-lockable]')) if (targets.has(el)) paint(app, el);
	});
}

// Everything that is locked, to be let go one by one or all at once.
export function openLocks(app, anchor) {
	const draw = () => {
		const list = app.locks.list(app.comp);
		if (!list.length) return closePopover();
		el?.replaceChildren(...content(list));
	};
	const content = (list) => [
		h('div', { class: 'heading' }, 'locked — no ✦ changes these'),
		...list.map(([id, layer]) =>
			h(
				'button',
				{
					class: 'menu-item lock-item',
					title: 'unlock',
					onclick: () => {
						toggle(app, id, layer?.id);
						draw();
					},
				},
				iconEl('lock'),
				h('span', {}, layer ? layerName(layer) : lockName(id), layer ? h('small', {}, lockName(id, layer)) : null),
				iconEl('close'),
			),
		),
		h('div', { class: 'sep' }),
		h(
			'button',
			{
				class: 'menu-item lock-item',
				onclick: () => {
					app.locks.clear();
					app.locksChanged();
					closePopover();
				},
			},
			iconEl('unlock'),
			h('span', {}, 'unlock everything'),
		),
	];
	const el = popover(anchor, content(app.locks.list(app.comp)), { align: 'end' });
}

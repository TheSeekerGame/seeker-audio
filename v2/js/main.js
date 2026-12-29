// Entry point: picks the first song (shared link, last session, or a gentle
// default), builds the interface, and wires the keyboard.

import { App } from './app.js';
import { Top } from './ui/top.js';
import { Field } from './ui/field.js';
import { Layers } from './ui/layers.js';
import { Editor } from './ui/editor.js';
import { bindLocks } from './ui/lock.js';
import { h, toast } from './ui/dom.js';
import { generateComposition } from './generate.js';
import { decode, payloadFromLocation, EarlierLink } from './share.js';
import { loadCurrent } from './storage.js';

// What someone new hears. It stands on 48 Hz, and so do their surprises until they
// choose another base.
const FIRST_SONG = { seed: 3, style: 'seeker', base: 48 };

// Songs shared from the first SEEKER play on its own page, exactly as they always have.
function openEarlier(payload) {
	location.replace(`../?s=${payload}`);
	return new Promise(() => {});
}

async function initialSong() {
	const payload = payloadFromLocation();
	if (payload) {
		try {
			return { comp: await decode(payload), from: 'link' };
		} catch (error) {
			if (error instanceof EarlierLink) return openEarlier(payload);
			toast('that link could not be read — here is a fresh song');
		}
	}
	const saved = loadCurrent();
	if (saved) {
		try {
			return { comp: await decode(saved), from: 'saved' };
		} catch {
			// Fall through to a new song.
		}
	}
	return { comp: generateComposition(FIRST_SONG.seed, FIRST_SONG.style, FIRST_SONG.base), from: 'new' };
}

function linkMessage(comp) {
	return comp.outdated
		? 'this link was made with an earlier SEEKER — it may sound a little different'
		: 'song loaded from a link — press play';
}

// Physical key positions, so the layout works on any keyboard language.
const KEY_ROWS = [
	['KeyZ', 'KeyX', 'KeyC', 'KeyV', 'KeyB', 'KeyN', 'KeyM', 'Comma', 'Period', 'Slash'],
	['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyL', 'Semicolon'],
	['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY', 'KeyU', 'KeyI', 'KeyO', 'KeyP'],
];

function keyRow(code, paletteLength) {
	for (let r = 0; r < KEY_ROWS.length; r++) {
		const c = KEY_ROWS[r].indexOf(code);
		if (c >= 0) return r * paletteLength + c;
	}
	return null;
}

function typing(event) {
	const t = event.target;
	return t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t?.isContentEditable || !!document.querySelector('.scrim');
}

function bindKeyboard(app) {
	const held = new Map();
	document.addEventListener('keydown', (event) => {
		if (typing(event)) return;
		const mod = event.metaKey || event.ctrlKey;
		if (mod && event.code === 'KeyZ') {
			event.preventDefault();
			event.shiftKey ? app.redo() : app.undo();
			return;
		}
		if (mod || event.altKey) return;
		if (event.code === 'Space') {
			event.preventDefault();
			app.togglePlay();
			return;
		}
		if (/^Digit[1-8]$/.test(event.code)) {
			const index = Number(event.code.slice(5)) - 1;
			if (index < app.comp.layers.length) app.select(index);
			return;
		}
		const row = keyRow(event.code, app.comp.palette.length);
		if (row === null || event.repeat || held.has(event.code)) return;
		const index = app.liveLayerIndex();
		if (index < 0) return;
		const key = 5000 + held.size + KEY_ROWS.flat().indexOf(event.code) * 8;
		held.set(event.code, { key, index });
		app.liveNote(row, key, true, index);
	});
	document.addEventListener('keyup', (event) => {
		const note = held.get(event.code);
		if (!note) return;
		held.delete(event.code);
		app.liveNote(0, note.key, false, note.index);
	});
	window.addEventListener('blur', () => {
		for (const note of held.values()) app.liveNote(0, note.key, false, note.index);
		held.clear();
	});
}

async function boot() {
	const { comp, from } = await initialSong();
	const app = new App(comp, { back: from === 'saved' });
	app.say = toast;
	const top = new Top(app);
	const field = new Field(app);
	const layers = new Layers(app);
	const editor = new Editor(app);
	const root = document.getElementById('app');
	root.replaceChildren(top.el, h('main', { class: 'main' }, field.el, layers.el, editor.el));
	bindLocks(app);
	app.notify();
	bindKeyboard(app);

	if (from === 'link') {
		toast(linkMessage(comp));
		// From here on the song lives in this browser; a reload keeps your edits.
		history.replaceState(null, '', location.pathname);
	}

	// Audio can only start, or come back after the browser paused it, inside a
	// user gesture: every touch and key press makes sure it is running.
	const wake = () => (app.audio.ctx ? app.audio.wake() : app.ensureAudio().catch(() => {}));
	document.addEventListener('pointerdown', wake, { capture: true });
	document.addEventListener('keydown', wake, { capture: true });

	// A song link pasted while the page is open (only a fragment change keeps the page).
	window.addEventListener('hashchange', async () => {
		const payload = payloadFromLocation();
		if (!payload) return;
		try {
			const comp = await decode(payload);
			app.load(comp);
			history.replaceState(null, '', location.pathname);
			toast(linkMessage(comp));
		} catch (error) {
			if (error instanceof EarlierLink) openEarlier(payload);
			toast('that link could not be read');
		}
	});
	window.seeker = app;
	// Started: a later update may refresh this tab's files again (see index.html).
	try {
		sessionStorage.removeItem('seeker2-refreshed');
	} catch {
		// Storage can be unavailable; the refresh then simply happens at most once.
	}
}

boot();

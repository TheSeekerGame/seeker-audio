// Entry point: picks the first song (shared link, last session, or a gentle
// default), shows it, and wires the keyboard. A shared link opens in the listening
// view; everything else, and "edit this song", opens the studio.

import { App } from './app.js';
import { Top } from './ui/top.js';
import { Field } from './ui/field.js';
import { Layers } from './ui/layers.js';
import { Editor } from './ui/editor.js';
import { Listen } from './ui/listen.js';
import { bindLocks } from './ui/lock.js';
import { bindFlash } from './ui/flash.js';
import { h, toast } from './ui/dom.js';
import { generateComposition } from './generate.js';
import { decode, payloadFromLocation, fromLocation, cleanFrom, EarlierLink } from './share.js';
import { loadCurrent, loadFrom } from './storage.js';

// What someone new hears. It stands on 48 Hz, and so do their surprises until they
// choose another base.
const FIRST_SONG = { seed: 3, style: 'seeker', base: 48 };

const TITLE = document.title;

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

function warnOutdated(comp) {
	if (comp.outdated) toast('this link was made with an earlier SEEKER AUDIO — it may sound a little different');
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
		// Notes picked in the grid; a knob in focus keeps its arrow keys.
		if (!app.listening && !event.defaultPrevented && app.gridKey?.(event)) {
			event.preventDefault();
			return;
		}
		if (mod && event.code === 'KeyZ' && !app.listening) {
			event.preventDefault();
			event.shiftKey ? app.redo() : app.undo();
			return;
		}
		if (mod || event.altKey) return;
		if (event.code === 'Space') {
			event.preventDefault();
			if (!event.repeat) app.togglePlay();
			return;
		}
		if (app.performing) {
			if (event.code === 'Escape') app.stopPerforming();
			else if (!event.repeat) app.performing.letter(event.code, true);
			return;
		}
		if (app.listening) return;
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
		app.performing?.letter(event.code, false);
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

// The two ways to see a song. Each is built when it is first needed.
class Views {
	constructor(app) {
		this.app = app;
		this.root = document.getElementById('app');
		this.studio = null;
		this.listen = null;
		this.glide = null;
		document.addEventListener('pointerdown', () => this.glide?.skipTransition(), true);
		document.addEventListener('click', (event) => {
			if (event.target === document.documentElement) document.elementFromPoint(event.clientX, event.clientY)?.closest('button')?.click();
		});
		app.openListening = () => this.change(() => this.showListen());
		// From the studio, and back to it when done.
		app.openPerforming = () => {
			app.ensureAudio();
			this.change(() => {
				this.showListen();
				this.listen.startPerforming(() => this.change(() => this.showStudio()));
			});
		};
	}

	showStudio() {
		const { app } = this;
		this.listen?.leave();
		app.listening = false;
		if (!this.studio) {
			const top = new Top(app);
			const field = new Field(app);
			const layers = new Layers(app);
			const editor = new Editor(app);
			this.studio = [top.el, h('main', { class: 'main' }, field.el, layers.el, editor.el)];
			bindLocks(app);
		}
		this.root.classList.remove('is-listening');
		this.root.replaceChildren(...this.studio);
		document.title = TITLE;
		app.notify();
		app.lookAhead();
	}

	showListen() {
		const { app } = this;
		app.listening = true;
		this.listen ||= new Listen(app, { edit: () => this.edit() });
		this.root.classList.add('is-listening');
		this.root.replaceChildren(this.listen.el);
		scrollTo(0, 0);
		this.listen.enter();
	}

	edit() {
		// From here on the song lives in this browser; a reload keeps your edits.
		history.replaceState(null, '', location.pathname);
		this.app.scheduleSave();
		this.change(() => this.showStudio());
	}

	// Where the browser can, the web glides from its place in one view to the other. A press
	// meanwhile ends that and goes where it was meant to: the browser gives it to the page
	// as a whole.
	change(show) {
		if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) show();
		else {
			const glide = document.startViewTransition(show);
			this.glide = glide;
			glide.finished.finally(() => this.glide === glide && (this.glide = null));
		}
	}
}

async function boot() {
	const { comp, from } = await initialSong();
	// A published song comes here to be made into another: straight to the studio with it.
	const parent = from === 'link' ? fromLocation() : from === 'saved' ? cleanFrom(loadFrom()) : null;
	const listening = from === 'link' && !parent;
	bindFlash();
	const app = new App(comp, { back: from === 'saved', listening, from: parent });
	app.say = toast;
	const views = new Views(app);
	if (listening) {
		views.showListen();
		warnOutdated(comp);
	} else if (from === 'link') views.edit();
	else views.showStudio();
	bindKeyboard(app);

	// Audio can only start, or come back after the browser paused it, inside a
	// user gesture: every touch and key press makes sure it is running.
	const wake = () => (app.audio.ctx ? app.audio.wake() : app.ensureAudio().catch(() => {}));
	document.addEventListener('pointerdown', wake, { capture: true });
	document.addEventListener('keydown', wake, { capture: true });

	// A song link pasted while the page is open (only a fragment change keeps the page).
	window.addEventListener('hashchange', async () => {
		const payload = payloadFromLocation({ search: '', hash: location.hash });
		if (!payload) return;
		try {
			const comp = await decode(payload);
			app.load(comp);
			history.replaceState(null, '', `${location.pathname}?s=${payload}`);
			views.showListen();
			warnOutdated(comp);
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

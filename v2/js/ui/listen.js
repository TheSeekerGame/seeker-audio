// The listening view: what a shared link opens. The web fills the page and moves with
// the music, small instruments show the sound from other sides, and the only things to
// press are play, "perform", "edit this song", and "share". Performing puts keys and tracks where
// the instruments were (perform.js). Everything is drawn in one loop that stops when
// nothing sounds.

import { h, svg, iconEl, ICONS } from './dom.js';
import { webLayout, drawWeb, placeOn, OCTAVES } from './web.js';
import { WavePane, StereoPane, SonogramPane, RidgesPane, rgb, hexToRgb, mix, WHITE } from './visuals.js';
import { PerformPanel } from './perform.js';
import { openShare } from './share.js';
import { Performance } from '../perform.js';
import { Scope } from '../audio/scope.js';
import { LAYER_COLORS, isDrums, moodFor, audibleLayers } from '../state.js';
import { INSTRUMENTS } from '../instruments.js';
import { STYLES } from '../generate.js';
import { stepHz, tempoLabel } from '../tuning.js';

// The layers' colors as this view shows them: cold steel with a trace of each hue, so
// the page reads as one instrument.
const HUE = 0.35;
const COLORS = LAYER_COLORS.map(hexToRgb).map((color) => {
	const light = 0.3 * color[0] + 0.59 * color[1] + 0.11 * color[2];
	return mix([light * 0.9, light * 1.01, light * 1.13], color, HUE);
});
const LIFE = 1.4;
// How long a line between two notes of a layer stays.
const THREAD = 2.6;
const PULSE = 0.7;
// Points on the web's threads between two dots.
const PER_THREAD = 7;
const RING = 160;
// Room around the web for lights at its edge, in pixels (css/app.css has it too).
const EDGE = 24;
const RIPPLES = 7;
// The invitation to edit: first after this many seconds of listening, then every so often.
const NUDGE_AFTER = 14;
const NUDGE_EVERY = 26;
// Without the mouse for this long, everything but the music steps back.
const STILL_MS = 3500;

const clamp = (x) => Math.max(0, Math.min(1, x));

// Around which octave above the base a layer plays. Drums colour the highs.
function register(layer, comp) {
	const { notes } = layer.pattern;
	if (isDrums(layer) || !notes.length) return OCTAVES + 1;
	return comp.root + layer.octave + notes.reduce((sum, x) => sum + x[1], 0) / notes.length / comp.palette.length;
}

export class Listen {
	constructor(app, { edit }) {
		this.app = app;
		this.scope = new Scope(app.audio);
		this.wave = new WavePane();
		this.stereo = new StereoPane();
		this.sonogram = new SonogramPane();
		this.ridges = new RidgesPane();
		this.panes = [this.wave, this.stereo, this.sonogram, this.ridges];

		this.still = h('canvas', { 'aria-hidden': 'true' });
		this.live = h('canvas', { 'aria-hidden': 'true' });
		this.center = h('button', { class: 'center', 'aria-label': 'play', title: 'play / stop (space)' }, svg(ICONS.play));
		this.web = h('div', { class: 'web', onclick: () => app.togglePlay() }, this.still, this.live, this.center);
		this.name = h('h1', {});
		this.about = h('p', {});
		this.strip = h('div', { class: 'strip', 'aria-hidden': 'true' });
		this.edit = h('button', { class: 'btn edit', title: 'open it in the studio', onclick: edit }, iconEl('draw'), 'edit this song');
		this.perform = h('button', { class: 'btn perform', title: 'play along', onclick: () => this.startPerforming() }, iconEl('keys20'), 'perform');
		const share = () => openShare(app);
		this.doors = h('div', { class: 'doors' }, this.perform, this.edit, h('button', { class: 'btn share', title: 'share a link to this song', 'aria-label': 'share', onclick: share }, iconEl('share'), h('span', {}, 'share')));
		// While performing: play where the web is out of sight, what a phone shows, and the
		// ways out.
		this.play = h('button', { class: 'btn icon', onclick: () => app.togglePlay() });
		this.tabs = ['keys', 'sound', 'tracks'].map((id) => h('button', { 'data-for': id, onclick: () => this.showPart(id) }, id));
		const way = (icon, name, title, onclick) => h('button', { class: 'btn way', title, 'aria-label': name, onclick }, iconEl(icon), h('span', {}, name));
		this.dock = h('div', { class: 'dock' }, this.play, h('div', { class: 'seg tabs' }, ...this.tabs), way('eye', 'visuals', 'watch it play', () => this.stopPerforming()), way('draw', 'edit', 'open it in the studio', edit), way('share', 'share', 'share a link to this song', share));
		this.performance = new Performance(app);
		this.panel = null;
		this.el = h(
			'div',
			{ class: 'listen' },
			h('header', {}, h('b', {}, 'SEEKER')),
			h('div', { class: 'side left' }, this.wave.el, this.sonogram.el),
			this.web,
			h('div', { class: 'side right' }, this.stereo.el, this.ridges.el),
			h('footer', {}, this.name, this.about, this.strip, this.doors, this.dock),
		);

		// The colour of every octave: that of the layers playing in it.
		this.tones = Array.from({ length: OCTAVES + 2 }, () => WHITE.slice());
		this.sprites = new Map();
		this.ring = new Float32Array(RING);
		this.reset();
		// 2: everything; 1: fewer pixels; 0: half as often, too.
		this.detail = 2;
		this.running = false;
		this.count = 0;
		this.listened = 0;
		this.frame = this.frame.bind(this);

		app.subscribe(() => this.shown && this.update());
		app.audio.on('tick', (tick) => this.shown && this.onTick(tick));
		app.audio.on('wave', (msg) => {
			if (!this.shown) return;
			this.scope.push(msg);
			if (this.scope.sounding) this.wake();
		});
		new ResizeObserver(() => this.shown && this.layout()).observe(this.el);
		this.el.addEventListener('pointermove', () => this.moved());
		setInterval(() => this.second(), 1000);
	}

	get shown() {
		return this.el.isConnected;
	}

	// Called once the view is on the page.
	enter() {
		this.stopPerforming();
		this.app.audio.show(true);
		this.reset();
		this.listened = 0;
		this.idle = 0;
		this.key = '';
		this.update();
		this.layout();
		this.moved();
	}

	leave() {
		this.stopPerforming();
		this.app.audio.show(false);
	}

	// --- Performing ---------------------------------------------------------------

	// `after` is what Escape does, when one did not come from this view.
	async startPerforming(after = null) {
		const { app, performance } = this;
		if (performance.active) return;
		this.after = after;
		this.panel ||= new PerformPanel(app, performance, { colors: COLORS, openSound: () => this.showPart('sound') });
		this.panel.enter();
		this.el.append(this.panel.keysEl, this.panel.tracksEl);
		this.el.classList.add('performing');
		this.edit.classList.remove('nudge');
		this.showPart('keys');
		app.performing = this.panel;
		app.stopPerforming = () => this.donePerforming();
		performance.start();
		this.panel.refresh();
		await app.ensureAudio();
		if (performance.active && !app.audio.playing) app.togglePlay(true);
	}

	donePerforming() {
		if (this.after) this.after();
		else this.stopPerforming();
	}

	stopPerforming() {
		if (!this.performance.active && !this.app.performing) return;
		this.panel.leave();
		this.performance.stop();
		this.app.performing = null;
		this.panel.keysEl.remove();
		this.panel.tracksEl.remove();
		this.el.classList.remove('performing');
		if (this.shown) this.layout();
		this.moved();
	}

	// Which part a phone shows.
	showPart(id) {
		this.el.dataset.part = id;
		for (const tab of this.tabs) {
			tab.classList.toggle('on', tab.textContent === id);
			tab.setAttribute('aria-pressed', String(tab.textContent === id));
		}
		this.layout();
	}

	reset() {
		this.flashes = [];
		this.threads = [];
		this.pulses = [];
		this.marks = [];
		this.ripples = [];
		this.levels = [];
		this.latest = new Map();
		this.sonogram.clear();
		this.slow = 0;
		this.lastFrame = 0;
	}

	// --- What the song is ------------------------------------------------------

	update() {
		const { app } = this;
		const { comp, audio } = app;
		this.el.classList.toggle('playing', audio.playing);
		this.center.classList.toggle('on', audio.playing);
		this.center.classList.toggle('busy', app.preparing);
		this.center.classList.toggle('invite', !audio.playing && !app.preparing);
		if (this.wasPlaying !== audio.playing) {
			this.wasPlaying = audio.playing;
			if (!audio.playing) app.performing?.showAhead(0);
			this.center.replaceChildren(svg(audio.playing ? ICONS.stop : ICONS.play));
			this.center.setAttribute('aria-label', audio.playing ? 'stop' : 'play');
			this.play.replaceChildren(svg(audio.playing ? ICONS.stop : ICONS.play));
			this.play.setAttribute('aria-label', audio.playing ? 'stop' : 'play');
			this.moved();
			this.wake();
		}
		if (this.version === comp && this.key) return;
		this.version = comp;
		this.key = 'set';
		const { base, form } = comp;
		this.name.textContent = comp.name;
		document.title = `${comp.name} — SEEKER`;
		this.about.textContent = [STYLES[comp.style]?.name, moodFor(comp.palette)?.name, `${tempoLabel(comp.tempo, base)} bpm`, `${base} hz`].filter((x, i, all) => x && all.indexOf(x) === i).join(' · ');
		const audible = audibleLayers(comp);
		this.ridges.set(comp.layers.map((l, index) => ({ index, name: INSTRUMENTS[l.engine].name, color: COLORS[l.color], place: register(l, comp) })).filter((l) => audible[l.index]));
		// One line for each section, filling as it passes; where sections stand on
		// different notes, each says which.
		this.steps = Array.from({ length: form.count }, (_, s) => stepHz(base, form.tones[s % form.tones.length]));
		const moves = new Set(this.steps).size > 1;
		this.bars = this.steps.map((hz) => h('span', {}, h('i', {}), moves ? h('small', {}, String(hz)) : null));
		this.strip.replaceChildren(...this.bars);
		this.hz = 0;
		this.section = -1;
		this.follow(0);
		this.reset();
		if (this.size) this.layout();
	}

	// How far the song has come: the section playing and how much of it has passed.
	follow(beat) {
		const { form, meter } = this.app.comp;
		const length = form.bars * meter;
		const at = beat / length;
		const section = Math.floor(at) % form.count;
		if (section !== this.section) {
			this.section = section;
			this.bars.forEach((bar, i) => {
				bar.classList.toggle('now', i === section);
				bar.firstChild.style.transform = `scaleX(${i < section ? 1 : 0})`;
			});
		}
		this.bars[section].firstChild.style.transform = `scaleX(${(at % 1).toFixed(4)})`;
		this.hz = this.steps[section];
	}

	// --- Size --------------------------------------------------------------------

	layout() {
		const size = this.web.clientWidth;
		// No room for a web at all: a window folded almost shut.
		if (size < 130) return;
		this.size = size;
		const ratio = Math.min(this.detail === 2 ? 2 : 1, window.devicePixelRatio || 1);
		const dpr = Math.min(ratio, 1500 / size);
		this.dpr = dpr;
		for (const c of [this.still, this.live]) c.width = c.height = Math.round((size + 2 * EDGE) * dpr);
		const small = size < 460;
		const layout = webLayout(this.app.comp, size, size * 0.185, small ? 37 : 54);
		this.layoutOf = layout;
		this.zoom = size / 600;
		const g = this.still.getContext('2d');
		g.setTransform(dpr, 0, 0, dpr, EDGE * dpr, EDGE * dpr);
		g.strokeStyle = '#17171b';
		g.beginPath();
		g.arc(layout.c, layout.c, layout.c - 5, 0, 2 * Math.PI);
		g.stroke();
		drawWeb(g, layout, { font: small ? 9 : 11, gap: small ? 16 : 22, scale: Math.max(0.9, this.zoom) });
		// The threads between the dots as points that the spectrum pushes outwards.
		const n = (layout.nodes.length - 1) * PER_THREAD + 1;
		this.thread = { n, x: new Float32Array(n), y: new Float32Array(n), dx: new Float32Array(n), dy: new Float32Array(n), hz: new Float32Array(n), level: new Float32Array(n) };
		for (let i = 0; i < n; i++) {
			const a = Math.min(layout.nodes.length - 2, Math.floor(i / PER_THREAD));
			const t = i / PER_THREAD - a;
			const p = layout.nodes[a].p + (layout.nodes[a + 1].p - layout.nodes[a].p) * t;
			const at = placeOn(layout, p);
			const far = Math.hypot(at.x - layout.c, at.y - layout.c);
			this.thread.x[i] = at.x;
			this.thread.y[i] = at.y;
			this.thread.dx[i] = (at.x - layout.c) / far;
			this.thread.dy[i] = (at.y - layout.c) / far;
			this.thread.hz[i] = this.app.comp.base * 2 ** p;
		}
		for (const pane of this.panes) pane.fit(ratio);
		this.ridges.draw();
		this.wake();
	}

	// --- What happens --------------------------------------------------------------

	moved() {
		clearTimeout(this.stillTimer);
		this.el.classList.remove('still');
		if (this.app.audio.playing && !this.app.performing) this.stillTimer = setTimeout(() => this.el.classList.add('still'), STILL_MS);
	}

	second() {
		if (!this.shown || document.hidden) return;
		if (this.app.audio.playing) {
			this.listened++;
			if (this.app.performing) return;
			const since = this.listened - NUDGE_AFTER;
			this.edit.classList.toggle('nudge', since >= 0 && since % NUDGE_EVERY < 5);
			return;
		}
		this.edit.classList.remove('nudge');
		// While it waits to be played, a light climbs the web now and then.
		if (this.scope.sounding || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
		if (this.idle++ % 5 === 0 && this.idle < 120) this.shimmer();
	}

	shimmer() {
		const { nodes } = this.layoutOf || {};
		if (!nodes) return;
		const now = performance.now() / 1000;
		const { layers } = this.app.comp;
		nodes.forEach((node, i) => this.flashes.push({ x: node.x, y: node.y, r: node.r, waiting: true, at: now + i * 0.055, vel: 0.12, color: layers.length ? COLORS[layers[node.k % layers.length].color] : WHITE }));
		this.wake();
	}

	onTick(tick) {
		this.levels.push({ at: tick.time, levels: tick.levels });
		this.app.performing?.showLevels(tick.levels);
		if (this.levels.length > 60) this.levels.shift();
		if (document.hidden || !this.layoutOf) return;
		const { comp, audio } = this.app;
		const perSecond = audio.bpm / 60;
		for (const note of tick.notes) {
			// What is played by hand is no layer, and white.
			const layer = comp.layers[note.layer];
			if (!layer && !this.app.performing) continue;
			const color = COLORS[layer?.color] || WHITE;
			const at = tick.time + note.offset / this.scope.sr;
			if (layer && isDrums(layer)) {
				// Every drum leaves a mark on the outer circle, at its place in the bar.
				const beat = tick.beat + (note.offset / this.scope.sr) * perSecond;
				this.marks.push({ at, color, angle: ((beat % comp.meter) / comp.meter) * 2 * Math.PI - Math.PI / 2, size: (note.row === 0 ? 3.4 : note.row <= 2 ? 2.6 : 1.7) * (0.6 + 0.4 * note.vel) });
				if (note.row <= 2) this.pulses.push({ at, color, strength: note.vel * (note.row === 0 ? 1 : 0.45), kick: note.row === 0 });
				continue;
			}
			const p = Math.log2(note.freq / comp.base);
			if (p < -1 || p > OCTAVES + 0.5) continue;
			const place = placeOn(this.layoutOf, p);
			this.flashes.push({ ...place, at, color, vel: note.vel });
			const before = this.latest.get(note.layer);
			if (before && at - before.at < 6 && (before.x !== place.x || before.y !== place.y)) this.threads.push({ from: before, to: place, at, color });
			this.latest.set(note.layer, { ...place, at });
		}
		if (this.flashes.length > 160) this.flashes.splice(0, this.flashes.length - 160);
		if (this.threads.length > 40) this.threads.splice(0, this.threads.length - 40);
		if (this.marks.length > 160) this.marks.splice(0, this.marks.length - 160);
		if (this.pulses.length > 24) this.pulses.splice(0, this.pulses.length - 24);
		if (tick.notes.length) this.wake();
	}

	// The levels being heard now, and the colours they make together.
	takeLevels() {
		const { time } = this.scope;
		while (this.levels.length && this.levels[0].at <= time) {
			const { levels } = this.levels.shift();
			this.ridges.push(levels);
			this.tones.forEach((tone, octave) => {
				const sum = [0, 0, 0];
				for (const { color, place, now } of this.ridges.layers) {
					// The strongest layer decides, so colours stay clear.
					const weight = (now * Math.exp(-(((octave - place) / 1.6) ** 2)) + now * 0.01) ** 2;
					for (let c = 0; c < 3; c++) sum[c] += color[c] * weight;
				}
				const top = Math.max(...sum) / 236;
				if (top < 1e-9) return;
				for (let c = 0; c < 3; c++) tone[c] += (sum[c] / top - tone[c]) * 0.09;
			});
		}
	}

	// The colour at a height in octaves above the base.
	colorAt(p) {
		const x = Math.max(0, Math.min(this.tones.length - 1.001, p));
		const i = Math.floor(x);
		return mix(this.tones[i], this.tones[i + 1], x - i);
	}

	// --- Drawing -----------------------------------------------------------------

	wake() {
		if (this.running || !this.layoutOf) return;
		this.running = true;
		requestAnimationFrame(this.frame);
	}

	// Falls back to fewer pixels, then to fewer pictures, where drawing cannot keep up.
	pace(stamp) {
		const gap = stamp - this.lastFrame;
		this.lastFrame = stamp;
		if (gap > 250 || this.detail === 0) return;
		this.slow = Math.max(0, this.slow + (gap > 38 ? 1 : -0.5));
		if (this.slow < 45) return;
		this.slow = 0;
		this.detail--;
		this.layout();
	}

	frame(stamp) {
		if (!this.shown) {
			this.running = false;
			return;
		}
		const { scope } = this;
		const now = performance.now() / 1000;
		const heard = scope.time;
		const age = (x) => (x.waiting ? now : heard) - x.at;
		this.flashes = this.flashes.filter((f) => age(f) < LIFE);
		this.threads = this.threads.filter((f) => heard - f.at < THREAD);
		this.pulses = this.pulses.filter((f) => heard - f.at < PULSE);
		// A mark lasts until the hand comes round again.
		const bar = (this.app.comp.meter * 60) / this.app.audio.bpm;
		this.marks = this.marks.filter((f) => heard - f.at < bar);
		const sounding = this.app.audio.playing || scope.sounding;
		if (!sounding && !this.flashes.length && !this.fading) {
			this.running = false;
			return;
		}
		requestAnimationFrame(this.frame);
		this.count++;
		if (sounding) this.pace(stamp);
		if (this.detail === 0 && this.count % 2) return;
		if (sounding) {
			scope.analyse();
			this.takeLevels();
			const beat = this.app.audio.beatNow();
			if (beat !== null) {
				this.follow(beat);
				this.app.performing?.showAhead(beat);
			}
		}
		// Traces need a moment to fade after the last sound.
		this.fading = sounding ? 40 : Math.max(0, (this.fading || 0) - 1);
		this.drawLive(heard, age, sounding);
		if (!sounding && !this.fading) return;
		const { base } = this.app.comp;
		if (this.wave.w) this.wave.draw(scope, this.colorAt(0.8), this.hz);
		if (this.stereo.w) this.stereo.draw(scope, this.colorAt(3.5));
		if (this.sonogram.w && sounding) this.sonogram.draw(scope, (hz) => this.colorAt(Math.log2(hz / base)));
		if (this.ridges.w && this.count % 2) this.ridges.draw();
	}

	// A soft round light in one colour, drawn once and reused.
	sprite(color) {
		const key = color.join();
		let c = this.sprites.get(key);
		if (c) return c;
		c = document.createElement('canvas');
		c.width = c.height = 96;
		const g = c.getContext('2d');
		const glow = g.createRadialGradient(48, 48, 0, 48, 48, 48);
		glow.addColorStop(0, rgb(mix(color, WHITE, 0.55)));
		glow.addColorStop(0.16, rgb(color, 0.75));
		glow.addColorStop(0.45, rgb(color, 0.2));
		glow.addColorStop(1, rgb(color, 0));
		g.fillStyle = glow;
		g.fillRect(0, 0, 96, 96);
		this.sprites.set(key, c);
		return c;
	}

	light(g, x, y, r, color, alpha) {
		if (alpha <= 0.004) return;
		g.globalAlpha = Math.min(1, alpha);
		g.drawImage(this.sprite(color), x - r, y - r, r * 2, r * 2);
	}

	drawLive(heard, age, sounding) {
		const g = this.live.getContext('2d');
		const { dpr, size, zoom, scope } = this;
		const { c, inner } = this.layoutOf;
		g.setTransform(dpr, 0, 0, dpr, EDGE * dpr, EDGE * dpr);
		g.globalCompositeOperation = 'source-over';
		g.clearRect(-EDGE, -EDGE, size + 2 * EDGE, size + 2 * EDGE);
		g.globalCompositeOperation = 'lighter';
		g.lineJoin = 'round';

		// Drums light the middle.
		for (const pulse of this.pulses) {
			const t = age(pulse) / PULSE;
			if (t < 0) continue;
			this.light(g, c, c, inner * (pulse.kick ? 2.3 + t * 0.8 : 1.6), pulse.color, (1 - t) ** 2 * 0.34 * pulse.strength);
		}
		this.drawThreads(g, sounding);
		this.drawRing(g, heard, sounding);
		if (sounding) this.drawBar(g, age);

		// Lines from note to note.
		g.lineWidth = Math.max(1, 1.2 * zoom);
		for (const thread of this.threads) {
			const t = age(thread) / THREAD;
			if (t < 0) continue;
			const { from, to } = thread;
			const reach = clamp(t * 14);
			g.globalAlpha = (1 - t) ** 2 * 0.55;
			g.strokeStyle = rgb(thread.color);
			g.beginPath();
			g.moveTo(from.x, from.y);
			g.lineTo(from.x + (to.x - from.x) * reach, from.y + (to.y - from.y) * reach);
			g.stroke();
		}
		for (const flash of this.flashes) {
			const t = age(flash) / LIFE;
			if (t < 0) continue;
			const { x, y, color, vel, waiting } = flash;
			const rise = waiting ? Math.sin(Math.PI * Math.min(1, t * 1.6)) : (1 - t) ** 1.6;
			this.light(g, x, y, (20 + 16 * vel) * zoom, color, rise * (0.4 + vel * 0.6));
			if (waiting) continue;
			g.globalAlpha = (1 - t) ** 3;
			g.strokeStyle = rgb(color);
			g.lineWidth = 1;
			g.beginPath();
			g.arc(x, y, flash.r + (4 + t * 30) * zoom, 0, Math.PI * 2);
			g.stroke();
		}
		g.globalAlpha = 1;
	}

	// The bar as a clock around the web: a hand, and the drums it has just passed.
	drawBar(g, age) {
		const { meter } = this.app.comp;
		const beat = this.app.audio.beatNow();
		const { c } = this.layoutOf;
		const far = c - 5;
		const bar = (meter * 60) / this.app.audio.bpm;
		for (const mark of this.marks) {
			const t = age(mark) / bar;
			if (t < 0) continue;
			const [x, y] = [c + far * Math.cos(mark.angle), c + far * Math.sin(mark.angle)];
			this.light(g, x, y, (mark.size * 4 + 10 * (1 - Math.min(1, t * 6))) * this.zoom, mark.color, (1 - t) ** 1.3 * 0.9);
		}
		if (beat === null || !this.app.audio.playing) return;
		const angle = ((beat % meter) / meter) * 2 * Math.PI - Math.PI / 2;
		g.globalAlpha = 0.5;
		g.strokeStyle = '#ececef';
		g.lineWidth = 1;
		g.beginPath();
		g.arc(c, c, far, angle - 0.22, angle);
		g.stroke();
		g.globalAlpha = 1;
		g.fillStyle = '#ececef';
		g.beginPath();
		g.arc(c + far * Math.cos(angle), c + far * Math.sin(angle), 1.8, 0, 2 * Math.PI);
		g.fill();
	}

	// The web's own threads bend outwards where the sound has energy at their pitch.
	drawThreads(g, sounding) {
		const { n, x, y, dx, dy, hz, level } = this.thread;
		const { c, inner, outer, spacing } = this.layoutOf;
		const tall = spacing * 1.25;
		let any = 0;
		for (let i = 0; i < n; i++) {
			const target = sounding ? this.scope.level(hz[i]) ** 2.2 : 0;
			level[i] += (target - level[i]) * (target > level[i] ? 0.5 : 0.12);
			if (level[i] > any) any = level[i];
		}
		if (any < 0.01) return;
		g.beginPath();
		for (let i = 0; i < n; i++) g.lineTo(x[i] + dx[i] * level[i] * tall, y[i] + dy[i] * level[i] * tall);
		// Each octave has the colour of what plays in it.
		const paint = (alpha, white) => {
			const all = g.createRadialGradient(c, c, inner, c, c, outer);
			for (let k = 0; k <= OCTAVES; k++) all.addColorStop(k / OCTAVES, rgb(mix(this.colorAt(k), WHITE, white), alpha));
			return all;
		};
		g.globalAlpha = 1;
		g.strokeStyle = paint(0.13, 0);
		g.lineWidth = 5 * this.zoom;
		g.stroke();
		g.strokeStyle = paint(0.85, 0.12);
		g.lineWidth = Math.max(1, 1.1 * this.zoom);
		g.stroke();
		for (let i = n - 1; i >= 0; i--) g.lineTo(x[i], y[i]);
		g.closePath();
		g.fillStyle = paint(0.24, 0);
		g.fill();
	}

	// One cycle of the base bent into a circle around play. It closes, since whatever
	// sounds is a harmonic of it. Older ones travel outwards and fade.
	drawRing(g, heard, sounding) {
		const { ring, scope } = this;
		const { c, inner } = this.layoutOf;
		const close = inner * 0.74;
		const tint = this.colorAt(0.8);
		const period = scope.sr / this.hz;
		const start = (Math.floor(scope.now / period) - 1) * period;
		const peak = sounding ? scope.trace(ring, start, period) : 0;
		this.top = Math.max(0.12, peak, (this.top || 0) * 0.994);
		const k = (inner * 0.2) / this.top;
		if (sounding && peak > 0.002 && heard - (this.rippled || 0) > 0.11) {
			this.rippled = heard;
			this.ripples.push({ at: heard, points: ring.slice(), k, color: tint });
			if (this.ripples.length > RIPPLES) this.ripples.shift();
		} else if (this.rippled > heard) this.rippled = 0;
		const circle = (points, r, gain) => {
			g.beginPath();
			// The seam is a kick or a slide passing through: it is drawn together.
			const seam = (points[0] - points[RING - 1]) * gain;
			for (let i = 0; i < RING; i++) {
				const mend = i > RING - 24 ? (seam * (i - RING + 24)) / 23 : 0;
				const angle = (2 * Math.PI * i) / RING - Math.PI / 2;
				const far = r + points[i] * gain + mend;
				g.lineTo(c + far * Math.cos(angle), c + far * Math.sin(angle));
			}
			g.closePath();
		};
		g.lineWidth = 1;
		for (const ripple of this.ripples) {
			const t = (heard - ripple.at) / (RIPPLES * 0.11);
			if (t < 0 || t >= 1) continue;
			circle(ripple.points, close + inner * 0.55 * t, ripple.k);
			g.globalAlpha = 0.3 * (1 - t) ** 1.5;
			g.strokeStyle = rgb(ripple.color);
			g.stroke();
		}
		circle(ring, close, sounding ? k : 0);
		g.globalAlpha = sounding ? 0.95 : 0.25;
		g.strokeStyle = rgb(mix(tint, WHITE, 0.4));
		g.lineWidth = Math.max(1, 1.4 * this.zoom);
		g.stroke();
	}
}

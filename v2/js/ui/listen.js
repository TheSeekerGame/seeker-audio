// The listening view: what a shared link opens. The web fills the page and moves with
// the music, small instruments show the sound from other sides, and the only things to
// press are play, "perform", "edit this song", and "share". Performing puts keys and tracks where
// the instruments were (perform.js). Everything is drawn in one loop that stops when
// nothing sounds.

import { h, svg, iconEl, ICONS } from './dom.js';
import { Scene, COLORS } from './scene.js';
import { WavePane, StereoPane, SonogramPane, WHITE } from './visuals.js';
import { PerformPanel } from './perform.js';
import { openShare, spaceDoor, followUs } from './share.js';
import { Performance } from '../perform.js';
import { Scope } from '../audio/scope.js';
import { moodFor } from '../state.js';
import { STYLES } from '../generate.js';
import { stepHz, tempoLabel } from '../tuning.js';

// The invitation to edit: first after this many seconds of listening, then every so often.
const NUDGE_AFTER = 14;
const NUDGE_EVERY = 26;
// Without the mouse for this long, everything but the music steps back.
const STILL_MS = 3500;

export class Listen extends Scene {
	constructor(app, { edit }) {
		super(app, new Scope(app.audio));
		this.wave = new WavePane();
		this.stereo = new StereoPane();
		this.sonogram = new SonogramPane();
		this.panes = [this.wave, this.stereo, this.sonogram, this.ridges];

		this.still.setAttribute('aria-hidden', 'true');
		this.live.setAttribute('aria-hidden', 'true');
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
		this.dock = h('div', { class: 'dock' }, this.play, h('div', { class: 'seg tabs' }, ...this.tabs), way('watch', 'visuals', 'watch it play', () => this.stopPerforming()), way('draw', 'edit', 'open it in the studio', edit), way('share', 'share', 'share a link to this song', share));
		this.performance = new Performance(app);
		this.panel = null;
		this.el = h(
			'div',
			{ class: 'listen' },
			h('header', {}, spaceDoor(app), h('b', {}, 'SEEKER AUDIO'), followUs()),
			h('div', { class: 'side left' }, this.wave.el, this.sonogram.el),
			this.web,
			h('div', { class: 'side right' }, this.stereo.el, this.ridges.el),
			h('footer', {}, this.name, this.about, this.strip, this.doors, this.dock),
		);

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
		super.reset();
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
			if (!audio.playing) app.performing?.halt();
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
		document.title = `${comp.name} — SEEKER AUDIO`;
		this.about.textContent = [STYLES[comp.style]?.name, moodFor(comp.palette)?.name, `${tempoLabel(comp.tempo, base)} bpm`, `${base} hz`].filter((x, i, all) => x && all.indexOf(x) === i).join(' · ');
		this.setLayers();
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
		const small = size < 460;
		this.drawStill(small ? { margin: 37, font: 9, gap: 16 } : {});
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
		this.take(tick);
		if (tick.notes.length) this.wake();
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
		this.forget();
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
		this.drawLive(sounding);
		if (!sounding && !this.fading) return;
		const { base } = this.app.comp;
		if (this.wave.w) this.wave.draw(scope, this.colorAt(0.8), this.hz);
		if (this.stereo.w) this.stereo.draw(scope, this.colorAt(3.5));
		if (this.sonogram.w && sounding) this.sonogram.draw(scope, (hz) => this.colorAt(Math.log2(hz / base)));
		if (this.ridges.w && this.count % 2) this.ridges.draw();
	}
}

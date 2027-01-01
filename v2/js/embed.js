// SEEKER AUDIO for other pages: read a song from its link, play it, and show it, without
// the studio. Everything here is meant to stay as it is; the rest of this folder may
// change. SEEKER SPACE (github.com/TheSeekerGame/seeker-space) is built on it.
//
//   import { readSong, Player, drawCover, LiveWeb } from '…/seeker-audio/v2/js/embed.js';
//   const song = await readSong('g10.3.dx.ritw');
//   drawCover(canvas, song, 320);
//   const player = new Player();
//   button.onclick = () => player.play(song);

import { AudioEngine } from './audio/engine.js';
import { Mixer, LATER } from './audio/mixer.js';
import { Scope } from './audio/scope.js';
import { cycleBars } from './audio/stems.js';
import { Scene, COLORS, EDGE } from './ui/scene.js';
import { rgb, mix, WHITE } from './ui/visuals.js';
import { clipWay } from './ui/clip.js';
import { videoPart } from './ui/share.js';
import { decode, EarlierLink } from './share.js';
import { STYLES } from './generate.js';
import { cleanComposition, moodFor, isDrums, audibleLayers } from './state.js';
import { indexFrequency, stepHz, tempoBpm, tempoLabel } from './tuning.js';

// A song whose mix is not measured after this long starts on a rough one.
const PATIENCE_MS = 1300;

const within = (promise, ms) => Promise.race([promise.catch(() => {}), new Promise((resolve) => setTimeout(resolve, ms))]);

// The part of a link that holds the song, from a whole link or from itself. Null for
// anything else.
export function payloadOf(text) {
	const match = /(?:[?&#]s=|^\s*)([gz][A-Za-z0-9_.-]{5,20000})\s*$/.exec(String(text || '').split('&from=')[0]);
	return match ? match[1] : null;
}

// Reads a song from its payload. Throws where there is none, or none this version plays.
export async function readSong(payload) {
	return cleanComposition(await decode(payload));
}

export { EarlierLink };

// What can be said about a song in a few words.
export function describe(comp) {
	return {
		name: comp.name,
		style: STYLES[comp.style]?.name || null,
		mood: moodFor(comp.palette)?.name || null,
		bpm: tempoLabel(comp.tempo, comp.base),
		base: comp.base,
		seconds: (cycleBars(comp) * comp.meter * 60) / tempoBpm(comp.tempo, comp.base),
		sections: comp.form.count,
	};
}

// --- Sound -------------------------------------------------------------------------

// Plays one song at a time. 'change' tells that it began, stopped, or is getting ready;
// 'end' that the song has been heard once from its first bar to its last. It goes on from
// its beginning if nothing else is asked for.
export class Player {
	constructor() {
		this.audio = new AudioEngine();
		this.mixer = new Mixer((mix) => this.audio.setMix(mix));
		this.audio.maker = this.mixer;
		this.comp = null;
		this.waiting = false;
		this.turn = 0;
		this.listeners = { change: [], end: [] };
		this.audio.on('tick', ({ beat, playing }) => {
			if (!playing || !this.comp || this.ended || beat < this.length - 0.2) return;
			this.ended = true;
			this.emit('end');
		});
	}

	on(event, fn) {
		this.listeners[event].push(fn);
		return this;
	}

	emit(event) {
		for (const fn of this.listeners[event]) fn(this);
	}

	get playing() {
		return this.audio.playing;
	}

	// Held where it is, by `pause`, until `resume` or another song.
	get paused() {
		return this.audio.held;
	}

	// How long the song is, in seconds.
	get seconds() {
		return this.comp ? (this.length * 60) / tempoBpm(this.comp.tempo, this.comp.base) : 0;
	}

	// How far the song has come, 0 to 1, as it is heard.
	get progress() {
		const beat = this.comp && this.audio.beatNow();
		return beat ? (beat % this.length) / this.length : 0;
	}

	// Measures a song ahead of time, so that it starts at once when asked for.
	prepare(comp) {
		return this.mixer.measure(comp, LATER).catch(() => {});
	}

	// Must first be called while something is pressed: only then may a page make sound.
	async play(comp) {
		const turn = ++this.turn;
		const same = this.comp === comp;
		const started = this.audio.start();
		this.comp = comp;
		this.length = cycleBars(comp) * comp.meter;
		this.waiting = true;
		this.emit('change');
		await started;
		const measured = this.mixer.measure(comp, 0).catch(() => {});
		await Promise.all([within(this.audio.prepare(comp), PATIENCE_MS * 2), within(measured, PATIENCE_MS)]);
		if (turn !== this.turn) return;
		this.waiting = false;
		this.ended = false;
		if (!same) this.mixer.begin();
		this.audio.swap(comp, this.mixer.mixFor(comp), true);
		this.mixer.update(comp);
		this.audio.keepOnly([comp]);
		this.emit('change');
	}

	stop() {
		this.turn++;
		this.waiting = false;
		if (this.paused) this.audio.start();
		this.audio.stop();
		this.emit('change');
	}

	// A song that is only getting ready is not waited for any more.
	pause() {
		if (this.waiting) return this.stop();
		if (!this.playing) return;
		this.audio.hold(true);
		this.emit('change');
	}

	// Like `play`, first while something is pressed.
	resume() {
		if (!this.paused) return;
		this.audio.hold(false);
		this.emit('change');
	}
}

// Whether a video can be made in this browser.
export { clipWay };

// The part of a page that makes a video of a song, shows it, and hands it on, with `url` in
// the text of the post. It is over when `stop`, an AbortController, says so.
export function videoMaker(player, comp, url, stop) {
	const { audio, mixer } = player;
	return videoPart({ comp, audio, mixer, ensureAudio: () => audio.start(), togglePlay: () => player.stop() }, url, stop);
}

// What the studio's own pages are built with.
export { h, svg, iconEl, modal, toast } from './ui/dom.js';
export { xIntentUrl } from './share.js';

// --- Pictures ------------------------------------------------------------------------

const TURN = 2 * Math.PI;
// A cover shows this many beats at the most.
const LONGEST = 64;

// Draws the cover of a song into a canvas, `size` by `size` pixels: its notes as a record.
// Time runs around it, pitch outwards from the base, drums keep to the rim and the middle,
// and the line around the centre is one cycle of the base with all its tones. The same
// song always has the same cover.
export function drawCover(canvas, comp, size) {
	canvas.width = canvas.height = size;
	const g = canvas.getContext('2d');
	const k = size / 300;
	g.setTransform(k, 0, 0, k, 150 * k, 150 * k);
	g.fillStyle = '#000';
	g.fillRect(-150, -150, 300, 300);
	g.lineCap = 'round';
	g.lineJoin = 'round';
	const audible = audibleLayers(comp);
	const layers = comp.layers.filter((l, i) => audible[i] && l.pattern.notes.length);
	const beats = Math.min(LONGEST, Math.max(comp.meter, ...layers.map((l) => l.pattern.length / l.pattern.rate)));
	const angle = (beat) => (beat / beats) * TURN - TURN / 4;
	const INNER = 46;
	const OUTER = 126;
	const far = (freq) => INNER + ((OUTER - INNER) * Math.max(0, Math.min(6.2, Math.log2(freq / comp.base)))) / 6.2;
	// A line with a glow.
	const shine = (color, alpha, width) => {
		g.strokeStyle = rgb(color, alpha * 0.16);
		g.lineWidth = width * 4.5;
		g.stroke();
		g.strokeStyle = rgb(mix(color, WHITE, 0.25), alpha);
		g.lineWidth = width;
		g.stroke();
	};

	// The ground: octaves of the base, and the bars.
	g.lineWidth = 0.6;
	for (let o = 0; o <= 6; o++) {
		g.strokeStyle = o === 0 ? '#26262c' : '#141418';
		g.beginPath();
		g.arc(0, 0, far(comp.base * 2 ** o), 0, TURN);
		g.stroke();
	}
	for (let beat = 0; beat < beats; beat += comp.meter) {
		const [x, y] = [Math.cos(angle(beat)), Math.sin(angle(beat))];
		g.beginPath();
		g.moveTo(INNER * x, INNER * y);
		g.lineTo(OUTER * x, OUTER * y);
		g.stroke();
	}

	g.globalCompositeOperation = 'lighter';
	const n = comp.palette.length;
	const tones = new Map();
	layers.forEach((layer) => {
		const { notes, rate, length } = layer.pattern;
		const color = COLORS[layer.color];
		const long = length / rate;
		const drums = isDrums(layer);
		const path = [];
		for (let from = 0; from < beats - 1e-6; from += long) {
			for (const [step, row, len, vel] of notes) {
				const at = from + step / rate;
				if (at >= beats) continue;
				const a = angle(at);
				const [x, y] = [Math.cos(a), Math.sin(a)];
				if (drums) {
					// Low drums beat in the middle, high ones mark the rim.
					g.beginPath();
					if (row <= 2) {
						g.moveTo((row ? 41 : 36) * x, (row ? 41 : 36) * y);
						g.lineTo(44 * x, 44 * y);
					} else {
						g.moveTo(133 * x, 133 * y);
						g.lineTo((134 + 7 * vel) * x, (134 + 7 * vel) * y);
					}
					shine(color, 0.35 + 0.5 * vel, row ? 1.1 : 1.8);
					continue;
				}
				const freq = indexFrequency(comp.palette, row + layer.octave * n, comp.root, comp.base);
				tones.set(freq, Math.max(tones.get(freq) || 0, vel));
				const r = far(freq);
				const end = angle(Math.min(beats, at + Math.max(0.12, (len / rate) * 0.94)));
				g.beginPath();
				g.arc(0, 0, r, a, end);
				shine(color, 0.4 + 0.5 * vel, len / rate > 2 ? 1.5 : 2.2);
				path.push([r * x, r * y]);
			}
		}
		// A layer that runs draws a line from note to note.
		if (path.length < 6) return;
		g.beginPath();
		for (const [x, y] of path) g.lineTo(x, y);
		g.closePath();
		g.fillStyle = rgb(color, 0.05);
		g.fill('evenodd');
		g.strokeStyle = rgb(color, 0.3);
		g.lineWidth = 0.7;
		g.stroke();
	});

	// The middle.
	const hz = stepHz(comp.base, comp.form.tones[0]);
	const parts = [...tones].map(([freq, vel]) => [Math.round(freq / hz), vel]).filter(([h]) => h >= 1 && h <= 24);
	const wave = Array.from({ length: 240 }, (_, i) => parts.reduce((sum, [h, vel], j) => sum + (vel / (h + 1)) * Math.sin((TURN * h * i) / 240 + j * 1.7), 0));
	const top = Math.max(0.05, ...wave.map(Math.abs));
	g.beginPath();
	wave.forEach((w, i) => {
		const r = 22 + (w / top) * 8;
		g.lineTo(r * Math.cos((TURN * i) / 240 - TURN / 4), r * Math.sin((TURN * i) / 240 - TURN / 4));
	});
	g.closePath();
	const main = layers.find((l) => l.role === 'bass') || layers[0];
	shine(main ? COLORS[main.color] : WHITE, 0.8, 1.1);
}

// The web of the song a player plays, moving with it. Put `el` on the page, in a square;
// it rests while it is not there.
export class LiveWeb {
	constructor(player) {
		this.player = player;
		this.scene = new Scene({ comp: null, audio: player.audio }, new Scope(player.audio));
		this.el = document.createElement('div');
		this.el.className = 'live-web';
		for (const c of [this.scene.still, this.scene.live]) {
			c.style.cssText = `position:absolute;left:-${EDGE}px;top:-${EDGE}px;width:calc(100% + ${2 * EDGE}px);height:calc(100% + ${2 * EDGE}px);pointer-events:none`;
			this.el.append(c);
		}
		this.el.style.cssText = 'position:relative;aspect-ratio:1';
		this.frame = this.frame.bind(this);
		player.audio.on('tick', (tick) => {
			if (!this.shown || !this.scene.layoutOf) return;
			this.scene.levels.push({ at: tick.time, levels: tick.levels });
			if (this.scene.levels.length > 60) this.scene.levels.shift();
			if (!document.hidden) this.scene.take(tick);
			this.wake();
		});
		player.audio.on('wave', (msg) => this.shown && this.scene.scope.push(msg));
		new ResizeObserver(() => this.layout()).observe(this.el);
	}

	get shown() {
		return this.el.isConnected && !!this.scene.app.comp;
	}

	// The song to show: the one playing, or one that waits to be played.
	set(comp) {
		const { scene } = this;
		this.player.audio.show(true);
		if (scene.app.comp === comp) return this.layout();
		scene.app.comp = comp;
		scene.reset();
		scene.setLayers();
		scene.hz = comp.base;
		this.layout();
	}

	rest() {
		this.player.audio.show(false);
	}

	layout() {
		const size = this.el.clientWidth;
		if (size < 60 || !this.scene.app.comp) return;
		this.scene.size = size;
		this.scene.dpr = Math.min(2, window.devicePixelRatio || 1, 1500 / size);
		this.scene.drawStill(size < 460 ? { margin: 37, font: 9, gap: 16 } : {});
		this.scene.drawLive(false);
		this.wake();
	}

	wake() {
		if (this.running || !this.shown) return;
		this.running = true;
		requestAnimationFrame(this.frame);
	}

	frame() {
		const { scene, player } = this;
		this.running = false;
		if (!this.shown || !scene.layoutOf) return;
		const own = player.comp === scene.app.comp;
		const sounding = own && (player.playing || scene.scope.sounding);
		scene.forget();
		if (sounding) {
			const { form, meter, base } = scene.app.comp;
			scene.scope.analyse();
			scene.takeLevels();
			scene.hz = stepHz(base, form.tones[Math.floor((player.audio.beatNow() || 0) / (form.bars * meter)) % form.tones.length]);
		}
		this.fading = sounding ? 40 : Math.max(0, (this.fading || 0) - 1);
		scene.drawLive(sounding);
		if (sounding || this.fading) this.wake();
	}
}

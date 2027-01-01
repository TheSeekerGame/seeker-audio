// The picture of a song being played: the web of its notes, lit by what sounds. The
// listening view shows it on the page (listen.js), and a clip draws it picture by picture
// into a video (clip.js). It needs to know the song, the sound around now (audio/scope.js),
// and which notes have begun; where those come from is not its concern.

import { webLayout, drawWeb, placeOn, OCTAVES } from './web.js';
import { RidgesPane, rgb, hexToRgb, mix, WHITE } from './visuals.js';
import { LAYER_COLORS, isDrums, audibleLayers } from '../state.js';
import { INSTRUMENTS } from '../instruments.js';

// The layers' colors as this view shows them: cold steel with a trace of each hue, so
// the page reads as one instrument.
const HUE = 0.35;
export const COLORS = LAYER_COLORS.map(hexToRgb).map((color) => {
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
export const EDGE = 24;
const RIPPLES = 7;

const clamp = (x) => Math.max(0, Math.min(1, x));

// Around which octave above the base a layer plays. Drums colour the highs.
function register(layer, comp) {
	const { notes } = layer.pattern;
	if (isDrums(layer) || !notes.length) return OCTAVES + 1;
	return comp.root + layer.octave + notes.reduce((sum, x) => sum + x[1], 0) / notes.length / comp.palette.length;
}

export class Scene {
	// `app` is anything with a song, `comp`, and an `audio` that knows its bpm, whether it is
	// playing, and the beat heard now.
	constructor(app, scope) {
		this.app = app;
		this.scope = scope;
		this.ridges = new RidgesPane();
		this.still = document.createElement('canvas');
		this.live = document.createElement('canvas');
		// The colour of every octave: that of the layers playing in it.
		this.tones = Array.from({ length: OCTAVES + 2 }, () => WHITE.slice());
		this.sprites = new Map();
		this.ring = new Float32Array(RING);
	}

	reset() {
		this.flashes = [];
		this.threads = [];
		this.pulses = [];
		this.marks = [];
		this.ripples = [];
		this.levels = [];
		this.latest = new Map();
	}

	// What can be heard of the song, and where.
	setLayers() {
		const { comp } = this.app;
		const audible = audibleLayers(comp);
		this.ridges.set(comp.layers.map((l, index) => ({ index, name: INSTRUMENTS[l.engine].name, color: COLORS[l.color], place: register(l, comp) })).filter((l) => audible[l.index]));
	}

	// Draws what stands still, for a square of `size` with `dpr` pixels to one of its own.
	drawStill({ margin = 54, font = 11, gap = 22, labels = true } = {}) {
		const { size, dpr } = this;
		for (const c of [this.still, this.live]) c.width = c.height = Math.round((size + 2 * EDGE) * dpr);
		const layout = webLayout(this.app.comp, size, size * 0.185, margin);
		this.layoutOf = layout;
		this.zoom = size / 600;
		const g = this.still.getContext('2d');
		g.setTransform(dpr, 0, 0, dpr, EDGE * dpr, EDGE * dpr);
		g.strokeStyle = '#17171b';
		g.beginPath();
		g.arc(layout.c, layout.c, layout.c - 5, 0, 2 * Math.PI);
		g.stroke();
		drawWeb(g, layout, { font, gap, labels, scale: Math.max(0.9, this.zoom) });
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
	}

	// The notes that have begun, and how loud every layer was.
	take(tick) {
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

	// How long ago something began. What only invites to press play runs on the page's clock.
	age(x) {
		return (x.waiting ? performance.now() / 1000 : this.scope.time) - x.at;
	}

	// Lets go of what has faded.
	forget() {
		this.flashes = this.flashes.filter((f) => this.age(f) < LIFE);
		this.threads = this.threads.filter((f) => this.age(f) < THREAD);
		this.pulses = this.pulses.filter((f) => this.age(f) < PULSE);
		// A mark lasts until the hand comes round again.
		const bar = (this.app.comp.meter * 60) / this.app.audio.bpm;
		this.marks = this.marks.filter((f) => this.age(f) < bar);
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

	drawLive(sounding) {
		const heard = this.scope.time;
		const age = (x) => this.age(x);
		const g = this.live.getContext('2d');
		const { dpr, size, zoom } = this;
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

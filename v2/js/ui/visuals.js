// The small instruments beside the web in the listening view. Each draws what is
// being heard on one canvas: the wave, the width of the stereo, the last seconds as
// a spectrogram, and how strongly every layer plays.

import { h } from './dom.js';

export const rgb = (c, alpha = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${alpha})`;
export const hexToRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
export const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
export const WHITE = [242, 242, 246];

// Follows how loud a picture's sound is, so quiet passages still move and loud ones fit.
class Reach {
	constructor(least) {
		this.least = least;
		this.top = least;
	}

	scale(peak) {
		this.top = Math.max(this.least, peak, this.top * 0.992);
		return 1 / this.top;
	}
}

class Pane {
	constructor(name, ...rest) {
		this.canvas = h('canvas', { 'aria-hidden': 'true' });
		this.g = this.canvas.getContext('2d');
		this.el = h('figure', { class: `pane of-${name}` }, h('div', { class: 'view' }, ...rest, this.canvas), h('figcaption', {}, name));
		this.w = 0;
		this.h = 0;
	}

	// Takes the size the page gives it. A pane that is not shown has none.
	fit(dpr) {
		this.w = this.canvas.clientWidth;
		this.h = this.canvas.clientHeight;
		this.canvas.width = Math.round(this.w * dpr);
		this.canvas.height = Math.round(this.h * dpr);
		this.g.setTransform(dpr, 0, 0, dpr, 0, 0);
		this.fitted?.();
	}

	// Lets what was drawn before fade, as on a phosphor screen.
	fade(amount) {
		const { g } = this;
		g.globalCompositeOperation = 'destination-out';
		g.fillStyle = `rgba(0,0,0,${amount})`;
		g.fillRect(0, 0, this.w, this.h);
		g.globalCompositeOperation = 'lighter';
	}
}

// An oscilloscope that starts on a whole cycle of the base. Every note is a harmonic
// of it, so held notes stand still.
export class WavePane extends Pane {
	constructor() {
		super('wave');
		this.cycles = 3;
		this.reach = new Reach(0.06);
		this.points = new Float32Array(260);
	}

	draw(scope, tint, hz) {
		const { g, w, h: height, points } = this;
		const period = scope.sr / hz;
		const start = (Math.floor(scope.now / period) - this.cycles) * period;
		const k = this.reach.scale(scope.trace(points, start, period * this.cycles)) * height * 0.44;
		this.fade(0.3);
		g.beginPath();
		for (let i = 0; i < points.length; i++) g.lineTo((i / (points.length - 1)) * w, height / 2 - points[i] * k);
		g.lineJoin = 'round';
		g.strokeStyle = rgb(tint, 0.16);
		g.lineWidth = 5;
		g.stroke();
		g.strokeStyle = rgb(mix(tint, WHITE, 0.45), 0.85);
		g.lineWidth = 1.3;
		g.stroke();
	}
}

// Left against right, turned so that what both ears share stands upright and what they
// do not spreads to the sides.
export class StereoPane extends Pane {
	constructor() {
		super(
			'stereo',
			h('div', { class: 'rhombus', html: '<svg viewBox="-54 -54 108 108" aria-hidden="true"><path d="M0-50 50 0 0 50-50 0z"/><path class="dim" d="M0-50V50M-50 0H50M-25-25 25 25M25-25-25 25"/><text x="-31" y="-31">L</text><text x="31" y="-31">R</text></svg>' }),
		);
		this.reach = new Reach(0.03);
		this.left = new Float32Array(560);
		this.right = new Float32Array(560);
	}

	draw(scope, tint) {
		const { g, w, h: height, left, right } = this;
		const size = (Math.min(w, height) / 2) * (50 / 54);
		const k = this.reach.scale(scope.pairs(left, right, scope.now)) * size * 0.5 * 0.96;
		this.fade(0.2);
		g.beginPath();
		for (let i = 0; i < left.length; i++) g.lineTo(w / 2 + (right[i] - left[i]) * k, height / 2 - (left[i] + right[i]) * k);
		g.lineJoin = 'round';
		g.strokeStyle = rgb(mix(tint, WHITE, 0.25), 0.5);
		g.lineWidth = 1;
		g.stroke();
	}
}

// The last seconds of sound: time runs to the right, pitch upwards.
export class SonogramPane extends Pane {
	constructor() {
		super('spectrum');
		this.cols = 220;
		this.rows = 84;
		this.store = document.createElement('canvas');
		this.store.width = this.cols;
		this.store.height = this.rows;
		this.sg = this.store.getContext('2d');
		this.column = this.sg.createImageData(1, this.rows);
		this.hz = Array.from({ length: this.rows }, (_, i) => 40 * 300 ** (1 - i / (this.rows - 1)));
		this.at = 0;
		this.last = 0;
	}

	// `colorAt` gives the colour of the layers playing around a frequency.
	draw(scope, colorAt) {
		const { g, w, h: height, cols, rows, column } = this;
		if (scope.time - this.last < 1 / 34) return;
		this.last = scope.time;
		const { data } = column;
		for (let i = 0; i < rows; i++) {
			const x = scope.level(this.hz[i]);
			const body = Math.min(1, 1.15 * x ** 1.4);
			const hot = x ** 5 * 0.7;
			const tint = colorAt(this.hz[i]);
			for (let c = 0; c < 3; c++) data[i * 4 + c] = tint[c] * body * (1 - hot) + 255 * hot;
			data[i * 4 + 3] = 255;
		}
		this.sg.putImageData(column, this.at, 0);
		this.at = (this.at + 1) % cols;
		// The oldest column is drawn first: the store is a ring.
		const cut = ((cols - this.at) / cols) * w;
		if (this.at < cols) g.drawImage(this.store, this.at, 0, cols - this.at, rows, 0, 0, cut, height);
		if (this.at > 0) g.drawImage(this.store, 0, 0, this.at, rows, cut, 0, w - cut, height);
	}

	clear() {
		this.sg.clearRect(0, 0, this.cols, this.rows);
	}
}

// Every layer's level over the last seconds, one ridge behind another.
export class RidgesPane extends Pane {
	constructor() {
		const names = h('div', { class: 'names' });
		super('layers', names);
		this.names = names;
		this.length = 200;
		this.set([]);
	}

	// `layers`: what can be heard, as {index, name, color}.
	set(layers) {
		this.layers = layers.map((l) => ({ ...l, now: 0, top: 0.02, past: new Float32Array(this.length) }));
		this.at = 0;
		this.names.replaceChildren(...layers.map((l) => h('span', { style: { color: rgb(l.color) } }, l.name)));
	}

	push(levels) {
		this.at = (this.at + 1) % this.length;
		for (const layer of this.layers) {
			// Against the layer's own loudest moments, so every one shows its shape, and
			// quieter layers stay lower.
			const level = levels[layer.index] || 0;
			layer.top = Math.max(level, layer.top * 0.9985);
			const x = (level / layer.top) ** 0.8 * Math.min(1, 0.45 + layer.top);
			layer.now = x > layer.now ? layer.now + (x - layer.now) * 0.75 : Math.max(x, layer.now * 0.72);
			layer.past[this.at] = layer.now;
		}
	}

	draw() {
		const { g, w, h: height, layers, length, at } = this;
		g.clearRect(0, 0, w, height);
		const step = height / Math.max(1, layers.length);
		g.lineJoin = 'round';
		layers.forEach((layer, row) => {
			const ground = (row + 1) * step - 2;
			const tall = Math.min(step * 1.5, 46, ground - 2);
			const path = new Path2D();
			for (let i = 0; i < length; i++) path.lineTo((i / (length - 1)) * w, ground - layer.past[(at + 1 + i) % length] * tall);
			// Each ridge hides what is behind it.
			const body = new Path2D(path);
			body.lineTo(w, ground + 2);
			body.lineTo(0, ground + 2);
			g.globalCompositeOperation = 'destination-out';
			g.fill(body);
			g.globalCompositeOperation = 'source-over';
			g.fillStyle = rgb(layer.color, 0.12);
			g.fill(body);
			g.strokeStyle = rgb(layer.color, 0.9);
			g.lineWidth = 1.2;
			g.stroke(path);
			this.names.children[row].style.opacity = (0.35 + 0.65 * Math.min(1, layer.now * 1.6)).toFixed(2);
		});
	}
}

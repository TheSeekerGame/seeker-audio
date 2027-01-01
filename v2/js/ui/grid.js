// The pattern grid. Columns are steps, rows are palette pitches (labeled with
// their ratio) or drum voices. There are two ways to use it:
//   draw    Click to add a note and drag to lengthen it; click a note to remove it.
//           Shift-click changes loudness, Alt-click changes how often it plays.
//   select  Drag over notes to pick them, then drag any of them to move them all. What
//           else can be done with them is in the bar under the grid.
// A drum kit has the controls of its pieces (pieces.js) in place of the labels.

import { h, iconEl } from './dom.js';
import { draggable, under } from './drag.js';
import { keyOf, moveNotes, removeNotes, repeatNotes, rollNotes, reach, shadows } from '../notes.js';
import { indexRatio, ratioLabel, splitIndex, indexFrequency } from '../tuning.js';
import { LAYER_COLORS, isDrums } from '../state.js';
import { DRUM_ROWS, rowNames } from '../instruments.js';
import { rack } from './pieces.js';
import { lockable } from './lock.js';
import { Rng } from '../rng.js';

const GUTTER = 70;
// With room for them, the pieces' buttons stand beside their names.
const RACK = 182;
const RACK_NEEDS = 540;
const HEADER = 18;
const VELOCITIES = [0.4, 0.65, 0.9];
const CHANCES = [1, 0.75, 0.5, 0.25];

export class Grid {
	constructor(app) {
		this.app = app;
		this.canvas = h('canvas', { 'aria-label': 'pattern grid' });
		this.playhead = h('div', { class: 'playhead' });
		this.el = h('div', { class: 'grid-wrap' }, this.canvas, this.playhead);
		this.views = new Map();
		this.key = '';
		this.rack = null;
		this.drag = null;
		this.mode = 'draw';
		// Where the picked notes start, the box being drawn around some, and what was
		// picked at each of the last states of the pattern, so undo brings that back too.
		this.picked = new Set();
		this.box = null;
		// Which pass through the loop is playing, for a layer the harmony moves.
		this.pass = null;
		this.known = new Map();
		this.bar = h('div', { class: 'pick-bar' });
		this.bind();
		new ResizeObserver(() => this.draw(true)).observe(this.el);
		this.frame = this.frame.bind(this);
		this.running = false;
	}

	// Runs the playhead loop while the song plays.
	wake() {
		if (this.running || !this.app.audio.playing) return;
		this.running = true;
		requestAnimationFrame(this.frame);
	}

	get layer() {
		return this.app.layer;
	}

	geometry() {
		const layer = this.layer;
		const rect = this.el.getBoundingClientRect();
		const width = rect.width;
		const height = rect.height;
		const drums = isDrums(layer);
		const n = this.app.comp.palette.length;
		const rows = drums ? DRUM_ROWS.length : Math.max(7, Math.min(3 * n + 1, Math.floor((height - HEADER) / 19)));
		const low = drums ? 0 : this.lowRow(layer, rows);
		const rowH = (height - HEADER) / rows;
		const gutter = this.rack && width >= RACK_NEEDS ? RACK : GUTTER;
		const colW = (width - gutter) / layer.pattern.length;
		return { width, height, drums, rows, low, rowH, colW, n, gutter };
	}

	// Lowest visible row: remembered per layer, initially framing the notes.
	lowRow(layer, rows) {
		if (this.views.has(layer.id)) return this.views.get(layer.id);
		const notes = layer.pattern.notes;
		let low = 0;
		if (notes.length) {
			const all = [...notes.map((x) => x[1]), ...this.moved(layer).flatMap((x) => x.shifts.map((s) => x.note[1] + s))];
			const min = Math.min(...all);
			const max = Math.max(...all);
			low = Math.round((min + max) / 2 - rows / 2);
			low = Math.min(low, min);
			if (low + rows - 1 < max) low = max - rows + 1;
		} else low = -1;
		this.views.set(layer.id, low);
		return low;
	}

	// Where the harmony takes this layer's notes.
	moved(layer) {
		const { harmony, meter } = this.app.comp;
		return layer.follow && !isDrums(layer) ? shadows(layer.pattern, harmony, meter) : [];
	}

	rowToY(g, row) {
		return HEADER + (g.rows - 1 - (row - g.low)) * g.rowH;
	}

	draw(force) {
		this.wake();
		const layer = this.layer;
		if (!layer || !this.el.isConnected) return;
		this.drawRack(layer);
		this.follow(layer);
		const rect = this.el.getBoundingClientRect();
		const comp = this.app.comp;
		const key = JSON.stringify([layer.id, layer.pattern, layer.octave, layer.color, comp.palette, comp.root, comp.base, comp.meter, this.views.get(layer.id), rect.width, rect.height, layer.engine, layer.params.style, layer.params.kit, this.mode, [...this.picked], this.box, layer.follow ? [comp.harmony, this.pass] : 0]);
		if (!force && key === this.key) return;
		this.key = key;
		const dpr = Math.min(2, window.devicePixelRatio || 1);
		this.canvas.width = Math.round(rect.width * dpr);
		this.canvas.height = Math.round(rect.height * dpr);
		const g2 = this.canvas.getContext('2d');
		g2.setTransform(dpr, 0, 0, dpr, 0, 0);
		g2.clearRect(0, 0, rect.width, rect.height);
		const g = this.geometry();
		this.geo = g;
		const { gutter } = g;
		if (this.rack) {
			this.rack.style.width = `${gutter - 6}px`;
			this.rack.style.top = `${HEADER}px`;
			this.rack.classList.toggle('wide', gutter === RACK);
		}
		const pattern = layer.pattern;
		const color = LAYER_COLORS[layer.color] || '#fff';
		const rate = pattern.rate;

		// Beat shading and bar lines.
		for (let s = 0; s < pattern.length; s++) {
			const beat = Math.floor(s / rate);
			const x = gutter + s * g.colW;
			g2.fillStyle = beat % 2 === 0 ? '#0a0a0c' : '#060607';
			g2.fillRect(x, HEADER, g.colW, g.height - HEADER);
			const beatPos = s / rate;
			const onBeat = Math.abs(beatPos - Math.round(beatPos)) < 1e-9;
			const onBar = onBeat && Math.round(beatPos) % comp.meter === 0;
			g2.fillStyle = onBar ? '#2c2c33' : onBeat ? '#18181c' : '#0f0f12';
			g2.fillRect(x, HEADER, 1, g.height - HEADER);
			if (onBeat && (rate >= 1 || onBar)) {
				g2.fillStyle = onBar ? '#8a8a94' : '#45454e';
				g2.font = '10px JetBrains Mono, ui-monospace, monospace';
				g2.textBaseline = 'top';
				g2.textAlign = 'left';
				g2.fillText(String(beat + 1), x + 3, 3);
			}
		}

		// Rows and their labels.
		g2.font = '11px JetBrains Mono, ui-monospace, monospace';
		g2.textBaseline = 'middle';
		for (let i = 0; i < g.rows; i++) {
			const row = g.low + i;
			const y = this.rowToY(g, row);
			let label = '';
			let strong = false;
			if (g.drums) {
				if (!this.rack) label = rowNames(layer.engine, layer.params)[row];
			} else {
				const index = row + layer.octave * g.n;
				const { degree } = splitIndex(g.n, index);
				const [num, den] = indexRatio(comp.palette, degree);
				strong = degree === 0;
				label = strong ? `1 · ${Math.round(indexFrequency(comp.palette, index, comp.root, comp.base))}` : ratioLabel([num, den]);
			}
			g2.fillStyle = strong ? '#1d1d22' : '#0e0e11';
			g2.fillRect(gutter, y + g.rowH - 1, g.width - gutter, 1);
			g2.fillStyle = strong ? '#ececef' : '#6f6f79';
			g2.textAlign = 'right';
			if (label) g2.fillText(label, gutter - 10, y + g.rowH / 2);
		}

		// Where the harmony takes the notes: pale, and brighter where they sound right now.
		const away = new Set();
		const moved = this.moved(layer);
		for (const { note, shifts, now } of moved) {
			const [step, row, len] = note;
			const here = this.pass === null ? 0 : now(this.pass);
			if (here) away.add(note);
			for (const s of shifts) {
				if (!s || row + s < g.low || row + s >= g.low + g.rows) continue;
				const hgt = g.rowH - 4;
				g2.globalAlpha = s === here ? 0.62 : 0.2;
				g2.fillStyle = color;
				roundRect(g2, gutter + step * g.colW + 1.5, this.rowToY(g, row + s) + 2, Math.min(len, pattern.length - step) * g.colW - 3, hgt, Math.min(5, hgt / 2));
			}
		}
		g2.globalAlpha = 1;

		// Notes. While some are picked the others step back.
		const some = this.picked.size > 0;
		for (const note of pattern.notes) {
			const [step, row, len, vel, chance] = note;
			const picked = some && this.picked.has(keyOf(note));
			const shade = (some && !picked ? 0.45 : 1) * (away.has(note) ? 0.6 : 1);
			if (row < g.low || row >= g.low + g.rows) continue;
			const x = gutter + step * g.colW + 1.5;
			const y = this.rowToY(g, row) + 2;
			const w = Math.min(len, pattern.length - step) * g.colW - 3;
			const hgt = g.rowH - 4;
			// A note that starts inside a longer one of its row stands out from it.
			if (pattern.notes.some((x) => x[1] === row && x[0] < step && step < x[0] + x[2])) {
				g2.fillStyle = '#000';
				roundRect(g2, x - 2, y, w + 4, hgt, Math.min(5, hgt / 2));
			}
			g2.globalAlpha = (0.35 + vel * 0.65) * shade;
			g2.fillStyle = color;
			roundRect(g2, x, y, w, hgt, Math.min(5, hgt / 2));
			if (chance < 1) {
				g2.globalAlpha = 1;
				g2.fillStyle = '#000';
				roundRect(g2, x + 2, y + 2, w - 4, hgt - 4, Math.min(3, hgt / 2));
				g2.globalAlpha = (0.25 + chance * 0.5) * shade;
				g2.fillStyle = color;
				roundRect(g2, x + 2, y + 2, (w - 4) * chance, hgt - 4, Math.min(3, hgt / 2));
			}
			g2.globalAlpha = 1;
			if (picked) {
				g2.strokeStyle = '#fff';
				g2.lineWidth = 1.5;
				g2.beginPath();
				g2.roundRect ? g2.roundRect(x, y, w, hgt, Math.min(5, hgt / 2)) : g2.rect(x, y, w, hgt);
				g2.stroke();
			}
		}
		if (this.box) {
			const { s0, r0, s1, r1 } = this.box;
			const toX = (s) => gutter + Math.max(0, Math.min(pattern.length, s)) * g.colW;
			const toY = (r) => Math.max(HEADER, HEADER + (g.rows - (r - g.low)) * g.rowH);
			const [x, y] = [toX(Math.min(s0, s1)), toY(Math.max(r0, r1))];
			const [w, hgt] = [toX(Math.max(s0, s1)) - x, toY(Math.min(r0, r1)) - y];
			g2.fillStyle = '#ffffff12';
			g2.fillRect(x, y, w, hgt);
			g2.strokeStyle = '#ffffff90';
			g2.lineWidth = 1;
			g2.strokeRect(x + 0.5, y + 0.5, w - 1, hgt - 1);
		}
		// Out-of-view notes are marked at the edges.
		const rows = [...pattern.notes.map((x) => x[1]), ...moved.flatMap((x) => x.shifts.map((s) => x.note[1] + s))];
		const above = rows.some((r) => r >= g.low + g.rows);
		const below = rows.some((r) => r < g.low);
		g2.fillStyle = color;
		if (above) g2.fillRect(gutter, HEADER, g.width - gutter, 2);
		if (below) g2.fillRect(gutter, g.height - 2, g.width - gutter, 2);
	}

	// The names and buttons of a kit's pieces, one line for each row.
	drawRack(layer) {
		const id = layer.engine === 'drums' ? layer.id : null;
		if (id !== this.racked) {
			this.racked = id;
			this.rack?.remove();
			this.rack = id ? rack(this.app, layer) : null;
			if (this.rack) this.el.append(this.rack);
			this.key = '';
		} else this.rack?.refresh();
		if (this.lockedTo !== layer.id) {
			this.lockedTo = layer.id;
			lockable(this.app, this.el, 'notes', layer, { mouse: true });
		}
	}

	// Where in the pattern the pointer is, in steps and rows with fractions. May lie outside.
	place(event) {
		const g = this.geo;
		const rect = this.canvas.getBoundingClientRect();
		return { step: (event.clientX - rect.left - g.gutter) / g.colW, row: g.low + g.rows - (event.clientY - rect.top - HEADER) / g.rowH };
	}

	hit(event) {
		const g = this.geo;
		if (!g) return null;
		const rect = this.canvas.getBoundingClientRect();
		if (event.clientY - rect.top < HEADER) return null;
		const { step, row } = this.place(event);
		return { step: Math.floor(step), row: Math.max(g.low, Math.floor(row)), gutter: step < 0 };
	}

	// The note under the pointer; the one on top, where one lies inside another.
	noteAt({ step, row }) {
		return this.layer.pattern.notes.filter((x) => x[1] === row && step >= x[0] && step < x[0] + x[2]).sort((a, b) => a[0] - b[0]).pop();
	}

	audition(row) {
		const index = this.app.selected;
		const key = 9000 + Math.floor(Math.random() * 1000);
		this.app.liveNote(row, key, true, index, 0.75);
		setTimeout(() => this.app.liveNote(row, key, false, index), 220);
	}

	bind() {
		const { canvas } = this;
		draggable(canvas, {
			start: (event) => {
				const hit = this.hit(event);
				if (!this.layer || !hit) return false;
				if (hit.gutter) {
					this.audition(hit.row);
					this.drag = isDrums(this.layer) ? { move() {} } : this.dragRows(event);
				} else if (hit.step >= this.layer.pattern.length) return false;
				else this.drag = this.mode === 'select' ? this.startPick(event, hit) : this.startDraw(event, hit);
				return !!this.drag;
			},
			move: (event) => this.drag?.move(event),
			end: (event, cut) => {
				const { drag } = this;
				this.drag = null;
				drag?.end?.(event, cut);
			},
		});
		canvas.addEventListener(
			'wheel',
			(event) => {
				const layer = this.layer;
				if (!layer || isDrums(layer)) return;
				event.preventDefault();
				if (under(canvas, event)) this.scroll(event.deltaY > 0 ? -1 : 1);
			},
			{ passive: false },
		);
	}

	// A change to the pattern that belongs to one gesture: only its first step is recorded,
	// however long it takes.
	edit(gesture, fn) {
		this.app.change((comp) => fn(comp.layers[this.app.selected].pattern), { record: !gesture.recorded });
		gesture.recorded = true;
	}

	// The names of the rows, dragged, take the rows with them.
	dragRows(event) {
		let from = event.clientY;
		return {
			move: (e) => {
				const rows = Math.trunc((e.clientY - from) / this.geo.rowH);
				if (!rows) return;
				from += rows * this.geo.rowH;
				this.scroll(rows);
			},
		};
	}

	// --- Drawing notes -----------------------------------------------------------

	startDraw(event, hit) {
		const { layer } = this;
		const { notes } = layer.pattern;
		const existing = this.noteAt(hit);
		if (existing && (event.shiftKey || event.altKey)) {
			this.app.change(() => {
				if (event.shiftKey) existing[3] = next(VELOCITIES, existing[3]);
				else existing[4] = next(CHANCES, existing[4]);
			});
			if (event.shiftKey) this.audition(hit.row);
			return null;
		}
		const gesture = {};
		const start = existing ? existing[0] : hit.step;
		// What a longer note would cover.
		const after = notes.filter((x) => x[1] === hit.row && x[0] > start);
		const note = existing || [hit.step, hit.row, 1, 0.8, 1];
		let remove = !!existing;
		if (!existing) {
			this.edit(gesture, (pattern) => pattern.notes.push(note));
			this.audition(hit.row);
		}
		return {
			move: (e) => {
				const { length } = this.layer.pattern;
				const len = Math.max(1, Math.min(length - start, Math.floor(this.place(e).step) - start + 1));
				if (len === note[2]) return;
				remove = false;
				this.edit(gesture, (pattern) => {
					note[2] = len;
					// A note takes the place of those it is drawn over: left underneath, they
					// would go unseen and cut it short. Drawing it shorter again brings them back.
					pattern.notes = pattern.notes.filter((x) => !after.includes(x)).concat(after.filter((x) => x[0] >= start + len));
				});
			},
			end: (e, cut) => {
				// A press that turned into something else takes nothing away.
				if (remove && cut) return;
				this.edit(gesture, (pattern) => {
					if (remove) pattern.notes = pattern.notes.filter((x) => x !== note);
					pattern.notes.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
				});
			},
		};
	}

	// --- Picking notes and moving them ---------------------------------------------

	setMode(mode) {
		this.mode = mode;
		if (mode === 'draw') this.picked = new Set();
		this.canvas.classList.toggle('select', mode === 'select');
		this.app.notify();
	}

	// Keeps what is picked in step with the pattern: undo and rolls change it too.
	follow(layer) {
		const now = `${layer.id} ${JSON.stringify(layer.pattern.notes)}`;
		if (now === this.followed) return;
		const same = this.followed?.startsWith(`${layer.id} `);
		this.followed = now;
		if (this.drag) return;
		const there = new Set(layer.pattern.notes.map(keyOf));
		if (this.mode === 'select') this.picked = new Set([...(this.known.get(now) || (same ? this.picked : []))].filter((k) => there.has(k)));
		this.showBar();
	}

	remember() {
		const { layer } = this;
		if (!layer) return;
		this.known.set(`${layer.id} ${JSON.stringify(layer.pattern.notes)}`, new Set(this.picked));
		if (this.known.size > 200) this.known.delete(this.known.keys().next().value);
	}

	pick(keys) {
		this.picked = new Set(keys);
		this.remember();
		this.showBar();
		this.draw();
	}

	// Changes picked notes; `fn` gets the pattern and returns its new notes.
	work(fn, gesture = {}) {
		const { layer } = this;
		if (!layer || !this.picked.size) return;
		const done = fn(layer.pattern, isDrums(layer));
		if (!done) return this.app.say('no room behind them: make the pattern longer');
		if (!gesture.recorded) this.remember();
		this.edit(gesture, (pattern) => {
			pattern.notes = done.notes;
			this.picked = done.picked;
			this.remember();
		});
		this.showBar();
		this.draw();
	}

	startPick(event, hit) {
		const note = this.noteAt(hit);
		// Fingers have no shift key: each tap adds a note or takes it back.
		const add = event.shiftKey || event.pointerType === 'touch';
		if (!note) return this.startBox(event, event.shiftKey);
		const key = keyOf(note);
		const fresh = !this.picked.has(key);
		if (fresh) this.pick(add ? [...this.picked, key] : [key]);
		this.audition(note[1]);
		const { layer } = this;
		const drums = isDrums(layer);
		const gesture = {};
		const before = { ...layer.pattern, notes: layer.pattern.notes.map((x) => x.slice()) };
		const picked = new Set(this.picked);
		const from = this.place(event);
		const copy = event.altKey;
		let at = [0, 0];
		return {
			move: (e) => {
				this.scrollAtEdge(e);
				const to = this.place(e);
				const by = reach(before, picked, Math.round(to.step - from.step), Math.round(to.row - from.row), drums);
				if (by[0] === at[0] && by[1] === at[1]) return;
				if (by[1] !== at[1] && !this.app.audio.playing) this.audition(note[1] + by[1]);
				at = by;
				this.work(() => moveNotes(before, picked, ...by, { drums, copy: copy && (by[0] || by[1]) }), gesture);
			},
			end: (e, cut) => {
				if (gesture.recorded || cut || fresh) return;
				this.pick(add ? [...this.picked].filter((k) => k !== key) : [key]);
			},
		};
	}

	startBox(event, add) {
		const { step, row } = this.place(event);
		const base = add ? [...this.picked] : [];
		this.pick(base);
		return {
			move: (e) => {
				this.scrollAtEdge(e);
				const to = this.place(e);
				const box = { s0: step, r0: row, s1: to.step, r1: to.row };
				this.box = box;
				const [left, right] = [Math.min(step, to.step), Math.max(step, to.step)];
				const [low, high] = [Math.floor(Math.min(row, to.row)), Math.max(row, to.row)];
				const inside = this.layer.pattern.notes.filter((x) => x[1] >= low && x[1] < high && x[0] < right && x[0] + x[2] > left);
				this.picked = new Set([...base, ...inside.map(keyOf)]);
				this.draw();
			},
			end: () => {
				this.box = null;
				this.pick(this.picked);
			},
		};
	}

	// Dragging past the top or bottom brings more rows into view.
	scrollAtEdge(event) {
		if (isDrums(this.layer)) return;
		const rect = this.canvas.getBoundingClientRect();
		const now = performance.now();
		if (now - (this.edged || 0) < 70) return;
		const dir = event.clientY < rect.top + HEADER ? 1 : event.clientY > rect.bottom ? -1 : 0;
		if (!dir) return;
		this.edged = now;
		this.scroll(dir);
	}

	roll() {
		const { app, layer } = this;
		if (!layer || app.held('notes', layer, 'this pattern')) return;
		app.remembering('notes', layer, () => this.work((pattern, drums) => rollNotes(pattern, this.picked, new Rng(), { drums, rows: pattern.notes.map((x) => x[1]) })));
	}

	// Under the grid: what each way does, or what can be done with what is picked.
	showBar() {
		const n = this.picked.size;
		const text = this.mode === 'draw' ? 'click to add · drag to lengthen · click a note to remove' : n ? '' : 'drag over notes to select them';
		const key = `${this.mode} ${n} ${text}`;
		if (key === this.barKey) return;
		this.barKey = key;
		if (!n) {
			const more = this.mode === 'draw' ? h('span', { class: 'what mouse' }, h('kbd', {}, 'shift'), ' click: louder/softer · ', h('kbd', {}, 'alt'), ' click: sometimes') : null;
			return this.bar.replaceChildren(h('span', { class: 'what' }, text), ...(more ? [more] : []));
		}
		const button = (label, title, onclick) => h('button', { class: 'btn small', title, onclick }, ...[label].flat());
		this.bar.replaceChildren(
			h('span', { class: 'what' }, `${n} ${n === 1 ? 'note' : 'notes'}`),
			button([iconEl('roll'), 'reroll'], 'other notes in place of these', () => this.roll()),
			button('repeat', 'the same again right behind them (⌘D)', () => this.work((p) => repeatNotes(p, this.picked))),
			button('delete', 'delete (backspace)', () => this.work((p) => removeNotes(p, this.picked))),
			h('button', { class: 'btn small icon', title: 'let go of them (esc)', 'aria-label': 'let go of them', onclick: () => this.pick([]) }, iconEl('close')),
		);
	}

	// Keys for picked notes. True if one was used.
	press(event) {
		if (this.mode !== 'select' || !this.el.isConnected || !this.layer) return false;
		const mod = event.metaKey || event.ctrlKey;
		if (mod && event.code === 'KeyA') return this.pick(this.layer.pattern.notes.map(keyOf)), true;
		if (!this.picked.size) return false;
		if (mod && event.code === 'KeyD') return this.work((p) => repeatNotes(p, this.picked)), true;
		if (mod || event.altKey) return false;
		if (event.key === 'Escape') return this.pick([]), true;
		if (event.key === 'Delete' || event.key === 'Backspace') return this.work((p) => removeNotes(p, this.picked)), true;
		const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key];
		if (!by) return false;
		const drums = isDrums(this.layer);
		// With shift by a beat or an octave.
		const far = event.shiftKey ? [Math.max(1, Math.round(this.layer.pattern.rate)), drums ? 1 : this.app.comp.palette.length] : [1, 1];
		this.work((p) => moveNotes(p, this.picked, by[0] * far[0], by[1] * far[1], { drums }));
		return true;
	}

	scroll(rows) {
		const layer = this.layer;
		if (!layer) return;
		const low = this.views.get(layer.id) ?? 0;
		this.views.set(layer.id, low + rows);
		this.draw(true);
	}

	frame() {
		const layer = this.layer;
		const g = this.geo;
		const beat = this.app.audio.beatNow?.();
		if (!this.app.audio.playing) {
			this.playhead.style.opacity = '0';
			this.running = false;
			this.pass = null;
			this.draw();
			return;
		}
		requestAnimationFrame(this.frame);
		if (!layer || !g || beat === null || beat === undefined || !this.el.isConnected) {
			this.playhead.style.opacity = '0';
			return;
		}
		const pattern = layer.pattern;
		const pos = (beat * pattern.rate) % pattern.length;
		const pass = Math.max(0, Math.floor((beat * pattern.rate) / pattern.length));
		if (pass !== this.pass) {
			this.pass = pass;
			if (layer.follow) this.draw();
		}
		this.playhead.style.opacity = '1';
		this.playhead.style.transform = `translateX(${g.gutter + pos * g.colW}px)`;
	}
}

function next(list, value) {
	const i = list.findIndex((v) => Math.abs(v - value) < 0.02);
	return list[(i + 1) % list.length] ?? list[0];
}

function roundRect(g, x, y, w, hgt, r) {
	if (w <= 0 || hgt <= 0) return;
	g.beginPath();
	g.roundRect ? g.roundRect(x, y, w, hgt, r) : g.rect(x, y, w, hgt);
	g.fill();
}

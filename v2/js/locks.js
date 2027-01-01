// Locks: what the listener wants to keep. Everything a roll can change can be locked, and
// then no roll changes it: not a surprise, not a new sound or pattern, not evolve. Hands
// still can.
//
// Locks belong to the listener, not to the song: they stay in this browser and never
// travel in a link. A lock on the song ("tempo") or on part of a layer ("p:tone") is a
// short name; a wider one ("sound", "layer") covers the narrower ones under it.
//
// A surprise is a new song, so what is locked has to find its place in it (keepLocked):
// a layer with anything locked is in the next song too, in the role it had, and
// whatever is not locked about it is new.

import { cleanComposition, cleanPattern, changePalette, moveLayer, clone, isDrums, newLayer, MAX_LAYERS, MAX_STEPS, MAX_FX } from './state.js';
import { generateComposition, generatePattern, randomParams, randomEffectParams, pickEngine, roleOctave, fitRegister, temperOf, sidechainFor, looseKit, rewriteLines, letHarmonyMove, LOOSE_ROWS } from './generate.js';
import { remapIndex } from './tuning.js';
import { Rng } from './rng.js';
import { effectDefaults } from './instruments.js';
import { heldPiece, setPiece } from './pieces.js';

const PARENTS = { engine: 'sound', rate: 'notes', length: 'notes', octave: 'notes', follow: 'notes', sound: 'layer', notes: 'layer', fx: 'layer', sections: 'layer', meter: 'form' };
const FAMILIES = { p: 'sound', piece: 'sound', row: 'notes', fx: 'fx', m: 'layer' };

// The lock that covers this one, if there is a wider one.
export function widerLock(id) {
	if (PARENTS[id]) return PARENTS[id];
	const [family, part] = id.split(':');
	if (part !== undefined) return FAMILIES[family] || null;
	const dot = id.indexOf('.');
	return dot > 0 ? id.slice(0, dot) : null;
}

const covers = (wide, id) => {
	for (let x = widerLock(id); x; x = widerLock(x)) if (x === wide) return true;
	return false;
};

export class Locks {
	constructor() {
		this.song = new Set();
		this.layers = new Map();
		// Rises with every change, so what shows locks knows when to look again.
		this.version = 0;
		// Whether this listener knows that things can be locked.
		this.tried = false;
	}

	set(layer) {
		return layer ? this.layers.get(layer) || NONE : this.song;
	}

	// The lock that holds this in place: itself or a wider one.
	holding(id, layer = null) {
		const set = this.set(layer);
		if (!set.size) return null;
		for (let x = id; x; x = widerLock(x)) if (set.has(x)) return x;
		return null;
	}

	has(id, layer = null) {
		return this.holding(id, layer) !== null;
	}

	lock(id, layer = null) {
		if (this.has(id, layer)) return;
		let set = this.set(layer);
		if (set === NONE) this.layers.set(layer, (set = new Set()));
		for (const x of [...set]) if (covers(id, x)) set.delete(x);
		set.add(id);
		this.tried = true;
		this.version++;
	}

	// Lets go of whatever holds this, and of everything under it.
	unlock(id, layer = null) {
		const set = this.set(layer);
		const held = this.holding(id, layer);
		if (held) set.delete(held);
		for (const x of [...set]) if (covers(id, x)) set.delete(x);
		this.version++;
	}

	// Another instrument by hand: what was locked about the sound of the last one is gone.
	forgetSound(layer) {
		const set = this.set(layer);
		for (const x of [...set]) if (/^(p|piece):/.test(x)) set.delete(x);
		this.version++;
	}

	clear() {
		this.song.clear();
		this.layers.clear();
		this.version++;
	}

	// Every lock of the song at hand: [id, layer], the song's own first.
	list(comp) {
		return [...[...this.song].map((id) => [id, null]), ...comp.layers.flatMap((l) => [...this.set(l.id)].map((id) => [id, l]))];
	}

	any(comp) {
		return this.song.size > 0 || comp.layers.some((l) => this.set(l.id).size);
	}

	// Layers of a new song take over the locks of the ones they stand for. The old ones keep
	// theirs too: undo may bring them back.
	follow(moved) {
		for (const [from, to] of moved) this.layers.set(to, new Set(this.set(from)));
		while (this.layers.size > 400) this.layers.delete(this.layers.keys().next().value);
		this.version++;
	}

	// For this browser's storage. Layers are told apart by their place in the song.
	saved(comp) {
		return { song: [...this.song], layers: comp.layers.map((l) => [...this.set(l.id)]) };
	}

	restore(saved, comp = null) {
		const names = (list) => (Array.isArray(list) ? list.filter((x) => typeof x === 'string' && x.length < 40) : []);
		this.song = new Set(names(saved?.song));
		comp?.layers.forEach((l, i) => {
			const set = names(saved?.layers?.[i]);
			if (set.length) this.layers.set(l.id, new Set(set));
		});
		this.tried ||= this.song.size + this.layers.size > 0;
		this.version++;
	}

	// All that a surprise with these locks depends on: when it changes, one made ahead is
	// out of date.
	key(comp) {
		if (!this.any(comp)) return '';
		const held = comp.layers.filter((l) => this.set(l.id).size);
		const { palette, root, tempo, swing, meter, harmony, form, space, echo, master } = comp;
		return JSON.stringify([[...this.song], this.song.size ? { palette, root, tempo, swing, meter, harmony, form, space, echo, master } : 0, held.length ? [palette, root, form.count] : 0, held.map((l) => [[...this.set(l.id)], l])]);
	}
}

const NONE = new Set();

// --- Patterns ------------------------------------------------------------------------

// The same notes at another number of steps a beat, looped or cut to another length.
export function refitPattern(pattern, rate, length, drums) {
	const k = rate / pattern.rate;
	const notes = [];
	for (let loop = 0; loop * pattern.length * k < length; loop++) {
		for (const [step, row, len, vel, chance] of pattern.notes) {
			const at = Math.round((step + loop * pattern.length) * k);
			if (at < length) notes.push([at, row, Math.max(1, Math.min(length - at, Math.round(len * k))), vel, chance]);
		}
	}
	return cleanPattern({ rate, length, notes }, drums);
}

// Puts back what is locked about a layer's notes after they were made anew.
export function keepNotes(layer, before, has) {
	const drums = isDrums(layer);
	const rows = new Set();
	if (layer.engine === 'drums' && before.engine === 'drums') for (let row = 0; row < 8; row++) if (has(`row:${row}`)) rows.add(row);
	if (has('notes')) layer.pattern = clone(before.pattern);
	else if (rows.size) {
		// Rows that stay need the pattern they are in to stay as long as it was.
		const { rate, length } = before.pattern;
		const fresh = refitPattern(layer.pattern, rate, length, drums).notes.filter((x) => !rows.has(x[1]));
		layer.pattern = cleanPattern({ rate, length, notes: [...before.pattern.notes.filter((x) => rows.has(x[1])), ...fresh] }, drums);
	} else if (has('rate') || has('length')) {
		const rate = has('rate') ? before.pattern.rate : layer.pattern.rate;
		const length = has('length') ? before.pattern.length : Math.max(1, Math.min(MAX_STEPS, Math.round((layer.pattern.length * rate) / layer.pattern.rate)));
		layer.pattern = refitPattern(layer.pattern, rate, length, drums);
	}
	if (has('octave')) layer.octave = before.octave;
	if (has('follow')) layer.follow = before.follow;
}

// The same for its sound. The instrument must be the one it was.
export function keepSound(layer, before, has) {
	if (has('sound')) {
		layer.params = clone(before.params);
		if (before.pieces) layer.pieces = clone(before.pieces);
		else delete layer.pieces;
		return;
	}
	for (const id in before.params) if (has(`p:${id}`)) layer.params[id] = before.params[id];
	if (layer.engine !== 'drums') return;
	for (let row = 0; row < 8; row++) if (has(`piece:${row}`)) setPiece(layer, row, heldPiece(before, row));
}

export function keepEffect(fx, before, has) {
	for (const id in before.params) if (has(`fx:${fx.type}:${id}`)) fx.params[id] = before.params[id];
}

// --- Surprises --------------------------------------------------------------------------

// Drawing one takes about a millisecond.
const TRIES = 40;

// A generated song that suits what is locked. What can simply be set (a tempo) is set
// afterwards; what the whole song grows out of (its meter, its sections, its mood, who is
// in it) is better drawn again until it fits.
export function drawSong(style, base, now, locks) {
	const wants = [];
	if (locks.has('meter')) wants.push([4, (c) => c.meter === now.meter]);
	if (locks.has('form.count')) wants.push([3, (c) => c.form.count === now.form.count]);
	if (locks.has('mood')) wants.push([3, (c) => JSON.stringify(c.palette) === JSON.stringify(now.palette)]);
	for (const old of now.layers) {
		if (!locks.set(old.id).size) continue;
		wants.push([2, (c) => c.layers.some((l) => l.role === old.role)]);
		wants.push([1, (c) => c.layers.some((l) => l.role === old.role && l.engine === old.engine)]);
	}
	const most = wants.reduce((sum, [w]) => sum + w, 0);
	let best = null;
	let score = -1;
	for (let i = 0; i < (wants.length ? TRIES : 1) && score < most; i++) {
		const comp = generateComposition(undefined, style, base);
		const s = wants.reduce((sum, [w, fits]) => sum + (fits(comp) ? w : 0), 0);
		if (s > score) [best, score] = [comp, s];
	}
	return best;
}

// What drawSong looks at: a song drawn for other wants is drawn again.
export function wantsKey(now, locks) {
	const parts = now.layers.filter((l) => locks.set(l.id).size).map((l) => `${l.role} ${l.engine}`);
	return JSON.stringify([locks.has('meter') && now.meter, locks.has('form.count') && now.form.count, locks.has('mood') && now.palette, parts]);
}

// Which sections a layer plays in, when there are more or fewer of them.
function refitSections(sections, from, to) {
	if (sections === -1 || from === to) return sections;
	let out = 0;
	for (let s = 0; s < to; s++) if ((sections >> Math.floor((s * from) / to)) & 1) out |= 1 << s;
	return out && out !== (1 << to) - 1 ? out : -1;
}

const hasKick = (layer) => layer.pattern.notes.some((x) => x[1] === 0);

// The song `made`, with everything locked in `now` as it is there. Returns it with a list
// of [layer id then, layer id now]. The same two songs always give the same third.
export function keepLocked(made, now, locks) {
	const comp = cleanComposition(clone(made));
	const moved = [];
	if (!locks.any(now)) return { comp, moved };
	const rng = new Rng(made.origin?.seed ?? 1);
	const has = (id) => locks.has(id);

	if (has('root') && comp.root !== now.root) {
		for (const l of comp.layers) l.octave += roleOctave(l.role, now.root) - roleOctave(l.role, comp.root);
		comp.root = now.root;
		for (const l of comp.layers) fitRegister(comp, l);
	}
	if (has('mood')) changePalette(comp, now.palette);
	if (has('harmony')) {
		comp.harmony = now.harmony.map((s) => remapIndex(now.palette, comp.palette, s));
		letHarmonyMove(comp);
	}
	if (has('tempo')) comp.tempo = now.tempo.slice();
	if (has('swing')) comp.swing = now.swing;
	if (has('meter')) comp.meter = now.meter;
	if (has('form.count')) {
		for (const l of comp.layers) l.sections = refitSections(l.sections, comp.form.count, now.form.count);
	}
	for (const [part, keys] of [['form', Object.keys(comp.form)], ['space', Object.keys(comp.space)], ['echo', Object.keys(comp.echo)], ['master', Object.keys(comp.master)]]) {
		for (const key of keys) if (has(`${part}.${key}`)) comp[part][key] = clone(now[part][key]);
	}

	const temper = temperOf(comp);
	const taken = new Set();
	// Those whose notes stay, or some of them.
	const sung = new Set();
	for (const old of now.layers) {
		if (!locks.set(old.id).size) continue;
		const held = (id) => locks.has(id, old.id);
		// The layer that stands for it: the same half of the kit, or the same role.
		const loose = old.engine === 'drums' && !hasKick(old);
		const kits = comp.layers.filter((l) => l.engine === 'drums');
		if (loose && kits.length === 1 && !taken.has(kits[0]) && comp.layers.length < MAX_LAYERS) {
			const half = looseKit(kits[0], old.color);
			if (half) comp.layers.push(half);
		}
		const free = comp.layers.filter((l) => !taken.has(l));
		let layer = old.engine === 'drums' ? free.find((l) => l.engine === 'drums' && hasKick(l) !== loose) : free.find((l) => l.role === old.role && l.engine === old.engine) || free.find((l) => l.role === old.role);
		const tuned = ['engine', 'sound'].some(held) || [...locks.set(old.id)].some((id) => /^(p|piece):/.test(id));
		if (!layer) {
			if (comp.layers.length >= MAX_LAYERS) {
				const spare = [...free].reverse().find((l) => !['drums', 'bass'].includes(l.role)) || free[free.length - 1];
				if (!spare) continue;
				comp.layers.splice(comp.layers.indexOf(spare), 1);
			}
			layer = newLayer(tuned ? old.engine : pickEngine(old.role, rng, comp.style, temper), old.role, old.color);
			// The loose half of a kit is made anew as one, not as a second kit.
			if (loose) layer.pattern = clone(old.pattern);
			comp.layers.splice(Math.min(now.layers.indexOf(old), comp.layers.length), 0, layer);
			dress(comp, layer, rng, temper);
			layer.sidechain = sidechainFor(comp, layer.role, rng);
		} else if (tuned && layer.engine !== old.engine) {
			layer.engine = old.engine;
			delete layer.pieces;
			dress(comp, layer, rng, temper);
		}
		taken.add(layer);
		moved.push([old.id, layer.id]);
		if (['layer', 'notes', 'rate', 'length', 'octave'].some(held)) sung.add(layer);

		// As it was, but in this song's harmonics, and at the height it was at.
		const same = moveLayer(clone(old), now.palette, comp.palette);
		same.octave = Math.max(-3, Math.min(3, old.octave + (isDrums(old) ? 0 : now.root - comp.root)));
		same.sections = refitSections(old.sections, now.form.count, comp.form.count);
		same.solo = false;
		for (const row in same.pieces) same.pieces[row].solo = false;
		if (held('layer')) {
			Object.assign(layer, same, { id: layer.id });
			if (!same.pieces) delete layer.pieces;
			continue;
		}
		if (tuned) keepSound(layer, same, held);
		keepNotes(layer, same, held);
		for (const id of ['volume', 'pan', 'space', 'echo', 'sidechain', 'gate']) if (held(`m:${id}`)) layer[id] = same[id];
		if (held('sections')) layer.sections = same.sections;
		if (held('fx')) layer.fx = same.fx;
		else {
			for (const fx of same.fx) {
				if (!Object.keys(fx.params).some((id) => held(`fx:${fx.type}:${id}`))) continue;
				let own = layer.fx.find((f) => f.type === fx.type);
				if (!own) {
					own = { type: fx.type, on: fx.on, params: { ...effectDefaults(fx.type), ...randomEffectParams(fx.type, rng) } };
					if (layer.fx.length >= MAX_FX) layer.fx.pop();
					layer.fx.push(own);
				}
				keepEffect(own, fx, held);
			}
		}
	}
	// A line belongs to the bass and the bed it was written over. Over others it is another.
	if (has('mood') || has('harmony') || has('meter') || [...sung].some((l) => ['bass', 'chords', 'arp'].includes(l.role))) rewriteLines(comp, rng, (l) => sung.has(l));
	// A whole kit that stays has its small parts already; new ones over them would be twice.
	const whole = comp.layers.find((l) => taken.has(l) && l.engine === 'drums' && hasKick(l) && l.pattern.notes.some((x) => LOOSE_ROWS.has(x[1])));
	if (whole) comp.layers = comp.layers.filter((l) => l === whole || l.engine !== 'drums' || taken.has(l) || hasKick(l));
	return { comp: cleanComposition(comp), moved };
}

// A new sound and part for a layer that was not in the song, or was something else.
function dress(comp, layer, rng, temper) {
	layer.octave = roleOctave(layer.role, comp.root);
	layer.params = randomParams(layer.engine, rng, layer.role, comp.style, temper);
	layer.pattern = generatePattern(comp, layer, rng);
	fitRegister(comp, layer, temper);
}

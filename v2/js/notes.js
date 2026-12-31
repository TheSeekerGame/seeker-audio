// Working on several notes of a pattern at once: moving, copying, and rolling the ones
// that are picked. Notes are told apart by where they start ("step:row"), so what is
// picked survives undo. Nothing here changes the pattern it is given: each function
// returns new notes and where the picked ones are now.

import { DRUM_ROWS } from './instruments.js';

const HIGHEST = 48;

export const keyOf = (note) => `${note[0]}:${note[1]}`;
const order = (a, b) => a[0] - b[0] || a[1] - b[1];

const split = (notes, picked) => {
	const mine = [];
	const rest = [];
	for (const note of notes) (picked.has(keyOf(note)) ? mine : rest).push(note);
	return [mine, rest];
};

// Puts notes among others. One that lands takes the place of those it covers: left
// underneath, they would go unseen and cut it short.
function put(rest, mine) {
	const free = rest.filter((x) => !mine.some((m) => m[1] === x[1] && x[0] >= m[0] && x[0] < m[0] + m[2]));
	return { notes: [...free, ...mine].sort(order), picked: new Set(mine.map(keyOf)) };
}

const rowsOf = (drums) => (drums ? [0, DRUM_ROWS.length - 1] : [-HIGHEST, HIGHEST]);
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

// How far picked notes can go together: the first to reach an edge stops them all.
export function reach(pattern, picked, steps, rows, drums) {
	const [mine] = split(pattern.notes, picked);
	if (!mine.length) return [0, 0];
	const [low, high] = rowsOf(drums);
	const first = Math.min(...mine.map((x) => x[0]));
	const last = Math.max(...mine.map((x) => Math.min(pattern.length, x[0] + x[2])));
	const bottom = Math.min(...mine.map((x) => x[1]));
	const top = Math.max(...mine.map((x) => x[1]));
	return [clamp(steps, -first, pattern.length - last), clamp(rows, low - bottom, high - top)];
}

export function moveNotes(pattern, picked, steps, rows, { drums = false, copy = false } = {}) {
	const [mine, rest] = split(pattern.notes, picked);
	const [ds, dr] = reach(pattern, picked, steps, rows, drums);
	const moved = mine.map(([s, r, len, vel, chance]) => [s + ds, r + dr, len, vel, chance]);
	return put(copy ? pattern.notes : rest, moved);
}

export function removeNotes(pattern, picked) {
	return { notes: split(pattern.notes, picked)[1], picked: new Set() };
}

// The same notes again, right behind themselves: on the next beat after they end, or, where
// that is too late for the first of them, right as they end. Null where nothing fits.
export function repeatNotes(pattern, picked) {
	const [mine] = split(pattern.notes, picked);
	if (!mine.length) return null;
	const first = Math.min(...mine.map((x) => x[0]));
	const span = Math.max(...mine.map((x) => x[0] + x[2])) - first;
	const beat = Math.max(1, Math.round(pattern.rate));
	const by = [Math.ceil(span / beat) * beat, span].find((d) => first + d < pattern.length);
	if (by === undefined) return null;
	const again = mine.filter((x) => x[0] + by < pattern.length).map(([s, r, len, vel, chance]) => [s + by, r, Math.min(len, pattern.length - s - by), vel, chance]);
	return put(pattern.notes, again);
}

// Other notes in place of the picked ones. Pitches change and their rhythm stays; drums
// stay the drums they are and change their steps. `rows` are the pitches to choose from.
export function rollNotes(pattern, picked, rng, { drums = false, rows = [] } = {}) {
	const [mine, rest] = split(pattern.notes, picked);
	if (!mine.length) return { notes: pattern.notes, picked };
	// The picked ones keep their old places from each other until they have moved.
	const waiting = [...mine];
	const out = [];
	const free = (step, row) => ![...rest, ...waiting, ...out].some((x) => x[1] === row && step >= x[0] && step < x[0] + x[2]);
	// Another place for a note, or its own where there is none. It ends where the next note
	// of its row begins: a roll takes nothing away.
	const settle = (note, places) => {
		waiting.shift();
		const open = places.filter(([s, r]) => (s !== note[0] || r !== note[1]) && free(s, r));
		const [step, row] = open.length ? rng.pick(open) : note;
		const next = Math.min(pattern.length, ...[...rest, ...waiting, ...out].filter((x) => x[1] === row && x[0] > step).map((x) => x[0]));
		out.push([step, row, Math.min(note[2], next - step), note[3], note[4]]);
	};
	if (drums) {
		// Within the stretch they fill together; a stretch too short to move in is the loop.
		let from = Math.min(...mine.map((x) => x[0]));
		let to = Math.max(...mine.map((x) => Math.min(pattern.length, x[0] + x[2])));
		if (to - from < 3) [from, to] = [0, pattern.length];
		const steps = Array.from({ length: to - from }, (_, i) => from + i);
		for (const note of mine) settle(note, steps.map((s) => [s, note[1]]));
	} else {
		const low = Math.min(...mine.map((x) => x[1])) - 2;
		const high = Math.max(...mine.map((x) => x[1])) + 2;
		const near = [...new Set(rows)].filter((r) => r >= low && r <= high);
		const all = Array.from({ length: high - low + 1 }, (_, i) => low + i).filter((r) => Math.abs(r) <= HIGHEST);
		for (const note of mine) settle(note, (near.length > 2 ? near : all).map((r) => [note[0], r]));
	}
	return { notes: [...rest, ...out].sort(order), picked: new Set(out.map(keyOf)) };
}

// Where a harmony takes the notes of a pattern: for each note its other rows, and in which
// of them it sounds on a given pass through the loop.
export function shadows({ rate, length, notes }, harmony, meter) {
	if (harmony.every((s) => s === 0)) return [];
	const bar = meter * rate;
	const shiftOf = (step, pass) => harmony[Math.floor((pass * length + step) / bar + 1e-9) % harmony.length];
	// After so many passes the loop meets the harmony again, or near enough.
	const passes = Math.min(64, Math.ceil(harmony.length * bar));
	const at = new Map();
	return notes.map((note) => {
		const [step] = note;
		if (!at.has(step)) at.set(step, [...new Set(Array.from({ length: passes }, (_, p) => shiftOf(step, p)))]);
		return { note, shifts: at.get(step), now: (pass) => shiftOf(step, pass) };
	});
}

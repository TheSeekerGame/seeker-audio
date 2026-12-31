// The sounds each piece of a kit has had, in the order they were found, so a listener can
// roll on and still come back to one from many rolls ago. Only this page remembers them.

import { pieceOf, sameSound, sameVariant, soundOf } from './pieces.js';

const LONGEST = 200;

export class Trails {
	constructor() {
		this.trails = new Map();
	}

	// The trail of a piece, standing where the piece stands now. Undo and turned knobs
	// change a piece too: one it has been is found again, and the same variant with other
	// knobs takes the place it had.
	of(layer, row) {
		const key = `${layer.id}:${row}`;
		const now = soundOf(pieceOf(layer, row));
		let trail = this.trails.get(key);
		if (!trail) this.trails.set(key, (trail = { list: [now], at: 0 }));
		else if (!sameSound(trail.list[trail.at], now)) {
			const known = trail.list.findIndex((x) => sameSound(x, now));
			if (known >= 0) trail.at = known;
			else if (sameVariant(trail.list[trail.at], now)) trail.list[trail.at] = now;
			else trail.list.splice(++trail.at, 0, now);
		}
		return trail;
	}

	// Puts the piece as it is now at the end: nothing found before is lost.
	add(layer, row) {
		const trail = this.trails.get(`${layer.id}:${row}`) || this.of(layer, row);
		const now = soundOf(pieceOf(layer, row));
		if (sameSound(trail.list[trail.at], now)) return;
		trail.list.push(now);
		if (trail.list.length > LONGEST) trail.list.shift();
		trail.at = trail.list.length - 1;
	}

	step(layer, row, dir) {
		const trail = this.of(layer, row);
		const at = trail.at + dir;
		if (at < 0 || at >= trail.list.length) return null;
		trail.at = at;
		return trail.list[at];
	}

	// Where a piece stands on its trail, without starting one.
	place(layer, row) {
		if (!this.trails.has(`${layer.id}:${row}`)) return { at: 0, of: 1 };
		const { at, list } = this.of(layer, row);
		return { at, of: list.length };
	}

	// Locked layers go on into the next song, and their pieces' pasts with them.
	follow(moved) {
		for (const [from, to] of moved) {
			for (let row = 0; row < 8; row++) {
				const trail = this.trails.get(`${from}:${row}`);
				if (trail) this.trails.set(`${to}:${row}`, { list: trail.list.slice(), at: trail.at });
			}
		}
	}
}

// The same for everything else that can be rolled by itself (roll.js): each has a trail of
// the values it has had, as text. A new one goes right behind the one it replaces, so one
// step back is always what was there a moment ago.
const MOST = 60;

export class Values {
	constructor() {
		this.trails = new Map();
	}

	key(id, layer) {
		return `${layer ?? ''}/${id}`;
	}

	// The trail, standing on what is there now. A value set by hand since the last roll is
	// kept as a step of its own.
	stand(id, layer, now) {
		const key = this.key(id, layer);
		let trail = this.trails.get(key);
		if (!trail) {
			if (this.trails.size > 600) this.trails.delete(this.trails.keys().next().value);
			this.trails.set(key, (trail = { list: [now], at: 0 }));
		} else if (trail.list[trail.at] !== now) {
			const known = trail.list.lastIndexOf(now);
			if (known >= 0) trail.at = known;
			else trail.list.splice(++trail.at, 0, now);
		}
		return trail;
	}

	add(id, layer, before, after) {
		if (before === after) return;
		const trail = this.stand(id, layer, before);
		trail.list.splice(++trail.at, 0, after);
		if (trail.list.length <= MOST) return;
		if (trail.at > MOST / 2) {
			trail.list.shift();
			trail.at--;
		} else trail.list.pop();
	}

	step(id, layer, now, dir) {
		if (!this.trails.has(this.key(id, layer))) return null;
		const trail = this.stand(id, layer, now);
		const at = trail.at + dir;
		if (at < 0 || at >= trail.list.length) return null;
		trail.at = at;
		return trail.list[at];
	}

	// Whether there is a step back and one on, without taking any.
	place(id, layer, now) {
		const trail = this.trails.get(this.key(id, layer));
		if (!trail) return { back: false, on: false };
		const at = trail.list[trail.at] === now ? trail.at : trail.list.lastIndexOf(now);
		return at < 0 ? { back: true, on: trail.at < trail.list.length - 1 } : { back: at > 0, on: at < trail.list.length - 1 };
	}

	// Another song: its tempo has no past yet. Locked layers bring theirs along.
	songChanged() {
		for (const key of [...this.trails.keys()]) if (key.startsWith('/')) this.trails.delete(key);
	}

	follow(moved) {
		for (const [from, to] of moved) {
			for (const [key, trail] of [...this.trails]) if (key.startsWith(`${from}/`)) this.trails.set(to + key.slice(from.length), { list: trail.list.slice(), at: trail.at });
		}
	}
}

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

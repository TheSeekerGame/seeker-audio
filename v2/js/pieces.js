// The pieces of a drum kit, one by one. A kit has eight rows (kick, snare, and so on),
// and a layer can swap, turn, mute, solo, or level each of them on its own. A layer
// keeps only the pieces that differ from what its kit makes (`layer.pieces`, by row),
// and one without any has no such field at all, so songs made before there were pieces
// stay exactly what they were.
//
// A piece's sound is where it comes from (another kit's part) and a seed: the seed turns
// the recipe of that part into a neighbour of itself, always the same one
// (worklet/dsp/engines/shape.js). Four knobs move it from there.

import { DRUM_KIT_ROWS, INSTRUMENTS, gridStep, fromNorm, snapParam, PARAM_GRID } from './instruments.js';

export const PIECE_ROWS = 8;
const FULL = 0.75;
const ALL_ROWS = 255;
const KITS = INSTRUMENTS.drums.params[0].options;
const SEEDS = 65535;

export const PIECE_KNOBS = [
	{ id: 'pitch', label: 'pitch', min: -1, max: 1, default: 0 },
	{ id: 'tone', label: 'tone', min: -1, max: 1, default: 0 },
	{ id: 'length', label: 'length', min: -1, max: 1, default: 0 },
	{ id: 'snap', label: 'attack', min: -1, max: 1, default: 0 },
];
export const PIECE_VOLUME = { id: 'volume', label: 'level', min: 0, max: 1, default: FULL };

// The kit's own knobs, as a locked piece keeps them when the kit around it is new.
const HELD = INSTRUMENTS.drums.params.filter((p) => ['tone', 'decay', 'punch', 'tune', 'width', 'depth', 'smooth'].includes(p.id));

// What makes a piece sound the way it does, without its fader and buttons.
const SOUND = ['kit', 'part', 'seed', 'trim', 'pitch', 'tone', 'length', 'snap', 'hold'];

// A trim of 0 is the one its kit was calibrated to.
const OWN = { kit: null, part: 0, seed: 0, trim: 0, pitch: 0, tone: 0, length: 0, snap: 0, volume: FULL, mute: false, solo: false, hold: null };

const num = (x, min, max, fallback) => (Number.isFinite(Number(x)) && x !== null ? Math.min(max, Math.max(min, Number(x))) : fallback);
const pct = (x, min, max, fallback) => Math.round(num(x, min, max, fallback) * 100) / 100;

function cleanPiece(raw, row) {
	const kit = KITS.includes(raw?.kit) ? raw.kit : null;
	const part = Math.round(num(raw?.part, 0, PIECE_ROWS - 1, row));
	let hold = null;
	for (const p of HELD) {
		const v = raw?.hold?.[p.id];
		if (Number.isFinite(v)) (hold ||= {})[p.id] = snapParam(p, num(v, p.min, p.max, p.default));
	}
	return {
		kit,
		// Without a kit of its own a piece is the layer's. Kicks are only for the kick's row.
		part: kit ? (!part === !row ? part : row) : 0,
		seed: kit ? Math.round(num(raw.seed, 0, SEEDS, 0)) : 0,
		trim: kit ? pct(raw.trim, 0, 16, 0) : 0,
		pitch: pct(raw?.pitch, -1, 1, 0),
		tone: pct(raw?.tone, -1, 1, 0),
		length: pct(raw?.length, -1, 1, 0),
		snap: pct(raw?.snap, -1, 1, 0),
		volume: pct(raw?.volume, 0, 1, FULL),
		mute: !!raw?.mute,
		solo: !!raw?.solo,
		hold,
	};
}

const isOwn = (piece) => JSON.stringify(piece) === JSON.stringify(OWN);

// The pieces of a layer that differ from its kit, or undefined.
export function cleanPieces(raw) {
	let out;
	for (let row = 0; row < PIECE_ROWS; row++) {
		if (!raw?.[row]) continue;
		const piece = cleanPiece(raw[row], row);
		if (!isOwn(piece)) (out ||= {})[row] = piece;
	}
	return out;
}

export function pieceOf(layer, row) {
	return layer.pieces?.[row] || OWN;
}

// Changes one piece of a layer.
export function setPiece(layer, row, change) {
	const pieces = cleanPieces({ ...layer.pieces, [row]: { ...pieceOf(layer, row), ...change } });
	if (pieces) layer.pieces = pieces;
	else delete layer.pieces;
}

export function soundOf(piece) {
	return Object.fromEntries(SOUND.map((k) => [k, piece[k]]));
}

export const OWN_SOUND = soundOf(OWN);

// The same variant, wherever its knobs stand.
export function sameVariant(a, b) {
	return a.kit === b.kit && a.part === b.part && a.seed === b.seed;
}

export const sameSound = (a, b) => JSON.stringify(soundOf(a)) === JSON.stringify(soundOf(b));

// What a piece is, in words: "techno clap".
export function pieceSource(layer, row) {
	const { kit, part } = pieceOf(layer, row);
	return { kit: kit || layer.params.style, name: DRUM_KIT_ROWS[kit || layer.params.style][kit ? part : row] };
}

// Parts without a pitch of their own; the kick's is the kit's "tune".
const UNPITCHED = new Set(['kick', 'clap', 'snap', 'hat', 'open hat', 'ghost hat', 'ride', 'shaker', 'maracas', 'puff', 'swell']);

export function pieceKnobs(layer, row) {
	const pitched = !UNPITCHED.has(pieceSource(layer, row).name);
	return PIECE_KNOBS.filter((k) => k.id !== 'pitch' || pitched);
}

// A piece's fader, as a gain: 1 where it starts, up to 5 dB over it.
export function pieceGain(volume) {
	return volume === FULL ? 1 : (volume / FULL) ** 2;
}

export function hasSolo(layer) {
	for (const row in layer.pieces) if (layer.pieces[row].solo) return true;
	return false;
}

// The rows of a layer that are heard, one bit each.
export function heardRows(layer) {
	if (!layer.pieces) return ALL_ROWS;
	const solo = hasSolo(layer);
	let rows = 0;
	for (let row = 0; row < PIECE_ROWS; row++) {
		const { mute, solo: alone, volume } = pieceOf(layer, row);
		if ((solo ? alone : !mute) && volume > 0) rows |= 1 << row;
	}
	return rows;
}

// The pieces as the automatic mix hears them: every one there, at its usual level.
export function plainPieces(layer) {
	if (!layer.pieces) return undefined;
	return cleanPieces(Object.fromEntries(Object.entries(layer.pieces).map(([row, piece]) => [row, soundOf(piece)])));
}

// --- Rolling ------------------------------------------------------------------------

const some = (part, kits, weight) => kits.map((kit) => [[kit, part], weight]);
const every = (part) => some(part, KITS, 1);

// Which parts can stand in for which row: mostly its own kind, now and then a relative.
const POOLS = [
	every(0),
	[...every(1), ...some(2, ['seeker', 'soft', '808', 'club', 'micro', 'metal'], 0.35), ...some(6, ['seeker'], 1.6)],
	[...every(2), ...some(6, ['seeker', 'club', 'deep', 'soft', 'micro'], 0.7)],
	[...every(3), ...some(7, ['deep', '808', 'micro', 'neuro'], 0.3)],
	[...every(4), ...some(4, ['seeker'], 1), ...some(6, ['techno', 'dnb'], 1), ...some(7, ['seeker'], 1)],
	[...every(5), ...some(6, ['deep', 'soft', '808', 'lofi', 'metal', 'micro'], 0.4)],
	[...every(6), ...some(5, ['micro', 'dnb', 'neuro', 'techno', 'club'], 0.4), ...some(2, ['seeker', 'deep', 'micro'], 0.35)],
	[...every(7), ...some(7, ['seeker'], 1.5), ...some(6, ['seeker', 'techno'], 0.4)],
];

// Another sound for a row: a part of any kit, usually turned into a neighbour of itself.
export function rollSound(row, rng, now = OWN) {
	for (let i = 0; ; i++) {
		const [kit, part] = rng.weighted(POOLS[row]);
		const next = { ...OWN_SOUND, kit, part, seed: rng.chance(0.14) ? 0 : rng.int(1, SEEDS) };
		if (i > 8 || !sameVariant(next, now)) return next;
	}
}

// --- Packing -------------------------------------------------------------------------

const FIELDS = ['pitch', 'tone', 'length', 'snap'];

// One array a piece, its usual endings left off: row, kit and part, seed, trim, level,
// buttons, knobs, and the kit's knobs it holds on to.
export function packPieces(pieces) {
	return Object.entries(pieces).map(([row, p]) => {
		const out = [
			Number(row),
			p.kit ? KITS.indexOf(p.kit) * PIECE_ROWS + p.part + 1 : 0,
			p.seed,
			Math.round(p.trim * 100),
			Math.round(p.volume * 100),
			(p.mute ? 1 : 0) | (p.solo ? 2 : 0),
			...FIELDS.map((k) => Math.round(p[k] * 100)),
			...HELD.map((d) => (p.hold?.[d.id] === undefined ? -1 : d.step ? p.hold[d.id] : gridStep(d, p.hold[d.id]))),
		];
		const usual = [0, 0, 0, 0, FULL * 100, 0, ...FIELDS.map(() => 0), ...HELD.map(() => -1)];
		while (out.length > 1 && out[out.length - 1] === usual[out.length - 1]) out.pop();
		return out;
	});
}

export function unpackPieces(list) {
	if (!Array.isArray(list)) return undefined;
	const out = {};
	for (const x of list) {
		if (!Array.isArray(x)) continue;
		const [row, from = 0, seed = 0, trim = 0, volume = FULL * 100, flags = 0, ...rest] = x;
		const hold = {};
		HELD.forEach((d, i) => {
			const v = rest[FIELDS.length + i];
			if (v !== undefined && v >= 0) hold[d.id] = d.step ? v : fromNorm(d, v / PARAM_GRID);
		});
		out[row] = {
			kit: from ? KITS[(from - 1) >> 3] : null,
			part: from ? (from - 1) & 7 : 0,
			seed,
			trim: trim / 100,
			volume: volume / 100,
			mute: !!(flags & 1),
			solo: !!(flags & 2),
			...Object.fromEntries(FIELDS.map((k, i) => [k, (rest[i] || 0) / 100])),
			hold,
		};
	}
	return out;
}

// --- Holding on -----------------------------------------------------------------------

// A piece as it sounds now, tied to nothing: the part named outright, and the kit's knobs
// as they stand. This is what a locked piece takes along when the kit around it changes.
export function heldPiece(layer, row) {
	const piece = pieceOf(layer, row);
	const { style } = layer.params;
	return {
		...piece,
		...(piece.kit ? {} : { kit: style, part: row }),
		hold: { ...Object.fromEntries(HELD.map((d) => [d.id, layer.params[d.id]])), ...piece.hold },
	};
}

// A knob of the kit turned by hand is for every piece again, held or not.
export function releaseHold(layer, id) {
	for (const row in layer.pieces) {
		const { hold } = layer.pieces[row];
		if (hold && id in hold) {
			const { [id]: _, ...rest } = hold;
			setPiece(layer, row, { hold: rest });
		}
	}
}

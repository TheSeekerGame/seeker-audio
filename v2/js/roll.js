// Rolling the dice on one thing at a time: a knob, a tempo, the notes of one drum. Every
// such thing has the short name its lock has (locks.js), and here is what each name stands
// for: how to read it, how to put a value back exactly, and how to draw another one. What
// is drawn is what a surprise would have given a song like this one, so a single roll never
// leaves the music it is in.

import { generateComposition, generatePattern, randomParams, randomEffectParams, pickEngine, fitRegister, temperOf } from './generate.js';
import { refitPattern } from './locks.js';
import { cleanPattern, changePalette, clone, isDrums, MAX_STEPS, METERS } from './state.js';
import { INSTRUMENTS, EFFECTS, effectDefaults, snapParam, toNorm, fromNorm } from './instruments.js';
import { releaseHold } from './pieces.js';
import { STEP_RATES } from './tuning.js';

const json = JSON.stringify;
const TRIES = 40;
// Where songs like this one always have the same, what else there is: [lowest, highest].
const RANGES = { volume: [0.5, 0.95], pan: [-0.6, 0.6], space: [0, 0.8], echo: [0, 0.6], sidechain: [0, 0.9], gate: [0.25, 1], swing: [0, 0.4], feedback: [0.1, 0.7], tone: [0.15, 0.85], size: [0.2, 0.95], shimmer: [0, 0.5], clear: [0.2, 0.9], far: [0, 1], tide: [0, 1] };

// The first of a few draws that is not what is there now.
function other(now, draw) {
	const was = json(now);
	for (let i = 0; i < TRIES; i++) {
		const x = draw(i);
		if (x !== undefined && x !== null && json(x) !== was) return x;
	}
	return undefined;
}

// What else a part of the song can be, where songs like this one never differ in it.
const OPTIONS = { meter: METERS, bars: [4, 8, 16], count: [2, 3, 4, 5, 6, 7, 8], ground: [true, false], fills: [true, false] };

const round2 = (x) => Math.round(x * 100) / 100;

// A knob's next value: far enough from this one to be heard.
function turn(param, now, rng, draw) {
	const at = toNorm(param, now);
	const near = param.step ? 1e-6 : 0.06;
	return other(now, (i) => {
		const x = snapParam(param, i < TRIES / 2 ? draw() : fromNorm(param, rng.next()));
		return Math.abs(toNorm(param, x) - at) > near ? x : undefined;
	});
}

const song = (comp) => generateComposition(undefined, comp.style, comp.base);

// Part of a song like this one.
const fromSongs = (comp, now, pick) => other(now, () => pick(song(comp)));

const field = (read, write, draw) => ({ read, write, draw });

const noteParts = { read: ({ layer }) => ({ pattern: layer.pattern, octave: layer.octave, follow: layer.follow }), write: ({ layer }, v) => Object.assign(layer, v) };

const setPieces = (layer, pieces) => {
	if (pieces) layer.pieces = pieces;
	else delete layer.pieces;
};

const patternOf = ({ comp, layer }, rng) => generatePattern(comp, clone(layer), rng);

const LAYER = {
	engine: field(
		({ layer }) => ({ engine: layer.engine, params: layer.params, pieces: layer.pieces ?? null, octave: layer.octave }),
		({ layer }, v) => {
			const { pieces, ...rest } = v;
			Object.assign(layer, rest);
			setPieces(layer, pieces);
		},
		({ comp, layer }, rng) => {
			const temper = temperOf(comp);
			const engine = other(layer.engine, () => pickEngine(layer.role, rng, comp.style, temper));
			if (!engine) return undefined;
			const next = { ...clone(layer), engine, params: randomParams(engine, rng, layer.role, comp.style, temper) };
			fitRegister(comp, next, temper);
			return { engine, params: next.params, pieces: null, octave: next.octave };
		},
	),
	rate: field(
		({ layer }) => layer.pattern,
		({ layer }, v) => (layer.pattern = v),
		(at, rng) => {
			const { layer } = at;
			const { rate, length } = layer.pattern;
			const next = other(rate, (i) => (i < 12 ? patternOf(at, rng).rate : rng.pick(STEP_RATES)));
			// As long as it was in beats, as far as it fits.
			return next && refitPattern(layer.pattern, next, Math.max(1, Math.min(MAX_STEPS, Math.round((length * next) / rate))), isDrums(layer));
		},
	),
	length: field(
		({ layer }) => layer.pattern,
		({ layer }, v) => (layer.pattern = v),
		(at, rng) => {
			const { rate, length } = at.layer.pattern;
			const next = other(length, (i) => {
				if (i > 11) return rng.int(3, 32);
				const made = patternOf(at, rng);
				return Math.max(2, Math.min(MAX_STEPS, Math.round((made.length * rate) / made.rate)));
			});
			return next && refitPattern(at.layer.pattern, rate, next, isDrums(at.layer));
		},
	),
	octave: field(({ layer }) => layer.octave, ({ layer }, v) => (layer.octave = v), ({ layer }, rng) => other(layer.octave, () => Math.max(-3, Math.min(3, layer.octave + rng.pick([-1, 1]))))),
	sections: field(
		({ layer }) => layer.sections,
		({ layer }, v) => (layer.sections = v),
		({ comp, layer }, rng) => {
			const { count } = comp.form;
			if (count < 2) return undefined;
			const all = (1 << count) - 1;
			return other(layer.sections, () => {
				let bits = 0;
				for (let s = 0; s < count; s++) if (rng.chance(0.62)) bits |= 1 << s;
				return bits === all ? -1 : bits || undefined;
			});
		},
	),
	// These have a roll of their own in the app; here is only what they put back.
	notes: noteParts,
	sound: field(
		({ layer }) => ({ params: layer.params, pieces: layer.pieces ?? null }),
		({ layer }, v) => {
			layer.params = v.params;
			setPieces(layer, v.pieces);
		},
	),
	fx: field(({ layer }) => layer.fx, ({ layer }, v) => (layer.fx = v), ({ layer }, rng) => (layer.fx.length ? layer.fx.map((f) => ({ ...f, params: { ...effectDefaults(f.type), ...randomEffectParams(f.type, rng) } })) : undefined)),
	layer: field(
		({ layer }) => ({ params: layer.params, pieces: layer.pieces ?? null, pattern: layer.pattern, octave: layer.octave, follow: layer.follow }),
		({ layer }, v) => {
			const { pieces, ...rest } = v;
			Object.assign(layer, rest);
			setPieces(layer, pieces);
		},
	),
};

const FAMILIES = {
	p: (id, layer) => {
		const param = INSTRUMENTS[layer.engine].params.find((x) => x.id === id);
		if (!param) return null;
		return field(
			({ layer: l }) => l.params[id],
			({ layer: l }, v) => {
				l.params[id] = v;
				releaseHold(l, id);
			},
			({ comp, layer: l }, rng) => {
				const now = l.params[id];
				const draw = () => randomParams(l.engine, rng, l.role, comp.style, temperOf(comp))[id];
				return param.type === 'choice' ? other(now, (i) => (i < TRIES / 2 ? draw() : rng.pick(param.options))) : turn(param, now, rng, draw);
			},
		);
	},
	m: (id) =>
		field(
			({ layer }) => layer[id],
			({ layer }, v) => (layer[id] = v),
			({ comp, layer }, rng) =>
				other(layer[id], (i) => {
					if (i > 9) return round2(rng.range(...RANGES[id]));
					const x = rng.pick(song(comp).layers.filter((l) => l.role === layer.role).concat(null))?.[id];
					return x !== undefined && Math.abs(x - layer[id]) > 0.05 ? x : undefined;
				}),
		),
	fx: (type, layer, id) => {
		const param = EFFECTS[type]?.params.find((x) => x.id === id);
		const find = (l) => l.fx.find((f) => f.type === type);
		if (!param || !find(layer)) return null;
		return field(
			({ layer: l }) => find(l)?.params[id],
			({ layer: l }, v) => {
				const fx = find(l);
				if (fx) fx.params[id] = v;
			},
			({ layer: l }, rng) => {
				const now = find(l).params[id];
				const draw = () => randomEffectParams(type, rng)[id];
				return param.type === 'choice' ? other(now, (i) => (i < TRIES / 2 ? draw() : rng.pick(param.options))) : turn(param, now, rng, draw);
			},
		);
	},
	// The hits of one drum, the rest of the kit staying as it is.
	row: (row) => {
		const mine = (pattern) => pattern.notes.filter((x) => x[1] === Number(row));
		const put = (layer, notes) => (layer.pattern = cleanPattern({ ...layer.pattern, notes: [...layer.pattern.notes.filter((x) => x[1] !== Number(row)), ...notes] }, true));
		return field(
			({ layer }) => mine(layer.pattern),
			({ layer }, v) => put(layer, v),
			(at, rng) => {
				const { rate, length } = at.layer.pattern;
				return other(mine(at.layer.pattern), (i) => {
					// Some grooves never use this drum: a few hits, evenly apart.
					if (i > TRIES / 2) {
						const hits = rng.int(1, Math.max(1, Math.min(7, Math.floor(length / 2))));
						const from = rng.int(0, length - 1);
						return cleanPattern({ rate, length, notes: Array.from({ length: hits }, (_, k) => [(from + Math.floor((k * length) / hits)) % length, Number(row), 1, rng.range(0.45, 0.85), 1]) }, true).notes;
					}
					const notes = mine(refitPattern(patternOf(at, rng), rate, length, true));
					return notes.length ? notes : undefined;
				});
			},
		);
	},
};

const part = (key, id) => {
	const wanted = (comp) => comp[key][id];
	return field(
		({ comp }) => wanted(comp),
		({ comp }, v) => (comp[key][id] = v),
		({ comp }, rng) => {
			const found = fromSongs(comp, wanted(comp), wanted);
			if (found === undefined && OPTIONS[id]) return other(wanted(comp), () => rng.pick(OPTIONS[id]));
			if (found !== undefined || !RANGES[id]) return found;
			return other(wanted(comp), () => round2(rng.range(...RANGES[id])));
		},
	);
};
const whole = (key) => field(({ comp }) => comp[key], ({ comp }, v) => (comp[key] = v), ({ comp }) => fromSongs(comp, comp[key], (c) => c[key]));

const SONG = {
	tempo: whole('tempo'),
	harmony: whole('harmony'),
	meter: field(({ comp }) => comp.meter, ({ comp }, v) => (comp.meter = v), ({ comp }, rng) => fromSongs(comp, comp.meter, (c) => c.meter) ?? other(comp.meter, () => rng.pick(OPTIONS.meter))),
	form: whole('form'),
	space: whole('space'),
	echo: whole('echo'),
	swing: field(({ comp }) => comp.swing, ({ comp }, v) => (comp.swing = v), ({ comp }, rng) => other(comp.swing, () => round2(rng.range(...RANGES.swing)))),
	root: field(
		({ comp }) => comp.root,
		({ comp }, v) => (comp.root = v),
		({ comp }, rng) => other(comp.root, () => rng.pick([1, 2, 3])),
	),
	// Another palette moves every note to the nearest one it has, so the way back is the
	// notes as they were.
	mood: field(
		({ comp }) => ({ palette: comp.palette, mood: comp.mood, harmony: comp.harmony, notes: Object.fromEntries(comp.layers.map((l) => [l.id, [l.pattern, l.octave]])) }),
		({ comp }, v) => {
			changePalette(comp, v.palette);
			comp.mood = v.mood;
			if (!v.notes) return;
			comp.harmony = v.harmony;
			for (const l of comp.layers) if (v.notes[l.id]) [l.pattern, l.octave] = v.notes[l.id];
		},
		({ comp }) => {
			const c = fromSongs(comp, comp.palette, (x) => x.palette);
			return c && { palette: c };
		},
	),
};

// What a name stands for in this song, or null where it cannot be rolled.
function thing(id, layer) {
	if (layer) {
		if (LAYER[id]) return LAYER[id];
		const [family, a, b] = id.split(':');
		return FAMILIES[family]?.(a, layer, b) || null;
	}
	if (SONG[id]) return SONG[id];
	const [group, key] = id.split('.');
	return key && ['form', 'space', 'echo'].includes(group) ? part(group, key) : null;
}

export function readOne(comp, id, layer) {
	const value = thing(id, layer)?.read({ comp, layer });
	return value === undefined ? undefined : json(value);
}

export function writeOne(comp, id, layer, value) {
	thing(id, layer)?.write({ comp, layer }, JSON.parse(value));
}

// Another value for it, as text; undefined where there is no other.
export function drawOne(comp, id, layer, rng) {
	const it = thing(id, layer);
	const value = it?.draw?.({ comp, layer }, rng);
	return value === undefined || value === null ? undefined : json(value);
}

// Instruments that are what their layer is: there is no other one for it.
const ALONE = new Set(['drums', 'perc', 'bass', 'rattle']);

export function canRoll(id, layer) {
	if (id === 'engine' && ALONE.has(layer.role)) return false;
	if (id === 'fx' && !layer.fx.length) return false;
	return !!thing(id, layer)?.draw;
}

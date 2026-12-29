// Generators 4 and 5 as they were when links began with "g4." and "g5.", kept so they
// go on making exactly the songs they were shared as. Nothing here is ever improved:
// changes belong in ../harmony.js, under a new GENERATOR_VERSION.
//
// Harmony judged by harmonic complexity: an interval a/b (in lowest terms) costs
// log2 of the odd parts of a × b, so 3/2 is simple and 19/14 is not. Chords
// gather the simplest relations in the palette; progressions shift the chord
// through the palette, keeping the shifts that stay consonant.

import { indexRatio, indexValue, oddPart, cents } from '../tuning.js';

function gcd(a, b) {
	while (b) [a, b] = [b, a % b];
	return a;
}

export function intervalComplexity(palette, i, j) {
	const [n1, d1] = indexRatio(palette, i);
	const [n2, d2] = indexRatio(palette, j);
	let a = n2 * d1;
	let b = d2 * n1;
	const g = gcd(a, b);
	a /= g;
	b /= g;
	return Math.log2(oddPart(a) * oddPart(b));
}

function centsBetween(palette, i, j) {
	return Math.abs(cents(indexValue(palette, j) / indexValue(palette, i)));
}

export function chordScore(palette, rows) {
	let total = 0;
	let pairs = 0;
	for (let a = 0; a < rows.length; a++) {
		for (let b = a + 1; b < rows.length; b++) {
			total += intervalComplexity(palette, rows[a], rows[b]);
			pairs++;
		}
	}
	return pairs ? total / pairs : 0;
}

// A consonant chord on `root`: the root plus the palette tones that relate to it
// most simply, voiced so no two tones sit closer than a whole tone.
export function buildChord(palette, root, size, rng) {
	const n = palette.length;
	const candidates = [];
	for (let i = root + 1; i < root + n; i++) {
		candidates.push({ i, c: intervalComplexity(palette, root, i) + rng.next() * 0.9 });
	}
	candidates.sort((a, b) => a.c - b.c);
	const rows = [root];
	for (const { i } of candidates) {
		if (rows.length >= size) break;
		rows.push(i);
	}
	rows.sort((a, b) => a - b);
	// Open up close intervals by moving the upper tone an octave higher.
	for (let k = 1; k < rows.length; k++) {
		if (centsBetween(palette, rows[k - 1], rows[k]) < 190) rows[k] += n;
	}
	return rows.sort((a, b) => a - b);
}

// Spreads a chord over two octaves: the root alone at the bottom, every other
// tone lifted, so low notes have room and high ones ring.
export function openVoicing(rows, n) {
	return rows.map((r, i) => (i % 2 === 1 && i < rows.length - 1 ? r + n : r)).sort((a, b) => a - b);
}

// Degree shifts per bar. Every option is scored by how consonant the chord
// stays after shifting, so progressions avoid harsh moves.
export function chooseProgression(palette, chord, bars, rng) {
	if (bars <= 1) return [0];
	const n = palette.length;
	const options = [];
	for (let s = -(n - 1); s <= n - 1; s++) {
		if (s === 0) continue;
		const score = chordScore(palette, chord.map((r) => r + s)) + Math.abs(s) * 0.12;
		options.push([s, Math.exp(-score * 1.1)]);
	}
	options.sort((a, b) => b[1] - a[1]);
	const top = options.slice(0, 5);
	const a = rng.weighted(top);
	const rest = top.filter(([s]) => s !== a);
	const b = rest.length ? rng.weighted(rest) : a;
	if (bars === 2) return [0, a];
	const shapes = [
		[0, 0, a, b],
		[0, a, 0, b],
		[0, a, b, a],
		[0, a, b, 0],
		[0, 0, a, a],
	];
	const shape = rng.pick(shapes);
	if (bars === 8) return [...shape, ...shape.map((s, i) => (i === 3 ? (rest[1]?.[0] ?? s) : s))];
	return shape;
}

export function degreeOfHarmonic(palette, harmonic) {
	const i = palette.indexOf(harmonic);
	return i >= 0 ? i : null;
}

export function nearestIn(row, degrees, n) {
	let best = row;
	let bestDistance = Infinity;
	for (let r = row - n; r <= row + n; r++) {
		if (!degrees.has(((r % n) + n) % n)) continue;
		const d = Math.abs(r - row);
		if (d < bestDistance) {
			bestDistance = d;
			best = r;
		}
	}
	return best;
}

// Everything a pattern generator needs to know about a song's harmony.
export function harmonyContext(palette, chord, style, rng) {
	const n = palette.length;
	const chordDegrees = new Set(chord.map((r) => ((r % n) + n) % n));
	const fifth = degreeOfHarmonic(palette, 3);
	const restDegrees = new Set([0]);
	if (fifth !== null) restDegrees.add(fifth);
	// The scale melodies walk on: the chord and the simplest tones around it, so
	// even a palette of high harmonics sings.
	const ranked = palette.map((_, i) => [i, i ? intervalComplexity(palette, 0, i) - (chordDegrees.has(i) ? 3 : 0) : -9]).sort((a, b) => a[1] - b[1]);
	const scale = ranked.slice(0, Math.min(n, 5)).map((x) => x[0]).sort((a, b) => a - b);
	return { palette, n, chord, chordDegrees, restDegrees, fifth: fifth ?? Math.round(n * 0.6), scale, style: style || 'any', rng, kicks: null, meter: 4 };
}

// The row of the k-th step of the scale, counting on through octaves.
export function scaleRow(h, k) {
	const m = h.scale.length;
	const octave = Math.floor(k / m);
	return h.scale[k - octave * m] + octave * h.n;
}

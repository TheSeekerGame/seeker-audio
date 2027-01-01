// How a line that runs is composed, and what is around it.
//
// First comes a plan: what the bass stands on in every bar, and a chord over each of those
// that moves as little as it can from one to the next. The bass, the bed, the ground, and
// the line are all written from that one plan, so they belong to each other. The line then
// has somewhere to go. Each stretch of the loop has a goal, a tone of its chord, and the
// goals make a slow tune of their own: out, up to one highest place, and home. A short
// motif leads to every goal. It asks first and is answered, and comes back changed by the
// chord it is over. A second line, where there is one, answers in the pauses or sings
// along at an interval that fits.
//
// Used since version 11 of the generator; what came before it is in patterns.js.

import { indexValue } from './tuning.js';
import { MAX_STEPS } from './state.js';

const mod = (x, n) => ((x % n) + n) % n;
const mean = (list) => list.reduce((a, b) => a + b, 0) / (list.length || 1);
const centsOf = (palette, row) => 1200 * Math.log2(indexValue(palette, row));
const vel = (x) => Math.round(Math.min(1, Math.max(0.05, x)) * 100) / 100;
// Draws from a list by how good each is; the smaller the heat, the surer it is the best.
const draw = (rng, list, worth, heat) => {
	const top = Math.max(...list.map(worth));
	return rng.weighted(list.map((x) => [x, Math.exp((worth(x) - top) / heat)]));
};

// How well a tone sits over a lower one, by the cents between them, octaves aside.
const SITS = [[0, 0.8], [40, 0.15], [100, 0.05], [150, 0.2], [204, 0.7], [231, 0.7], [267, 0.74], [298, 0.92], [316, 0.92], [350, 0.5], [386, 0.92], [408, 0.88], [435, 0.5], [471, 0.57], [498, 0.6], [551, 0.3], [600, 0.2], [650, 0.35], [680, 0.7], [702, 1], [729, 0.6], [765, 0.45], [800, 0.45], [841, 0.42], [884, 0.66], [906, 0.66], [933, 0.62], [969, 0.88], [996, 0.82], [1018, 0.78], [1049, 0.5], [1088, 0.5], [1110, 0.4], [1150, 0.1], [1200, 0.8]];
export function sits(cents) {
	const c = mod(cents, 1200);
	const k = SITS.findIndex((x) => x[0] >= c);
	if (k <= 0) return SITS[0][1];
	const [[a, x], [b, y]] = [SITS[k - 1], SITS[k]];
	return x + ((y - x) * (c - a)) / (b - a);
}

// Whether two tones rub: about a semitone apart, octaves aside.
export function rubs(cents) {
	const c = mod(cents, 1200);
	const d = Math.min(c, 1200 - c);
	return d > 25 && d < 135;
}

// --- The plan -------------------------------------------------------------------------

// Whole bars, as many as a loop can hold, and the stretches a line is told in.
export function frame(meter, rate, span = 1) {
	const bar = meter * rate;
	const most = Math.max(1, Math.floor(MAX_STEPS / bar));
	let bars = most >= 8 && rate < 4 ? 8 : most >= 4 ? 4 : Math.min(2, most);
	if (bars % span) bars = span <= most ? Math.floor(most / span) * span : bars;
	let beats;
	if (bars === 1) beats = meter >= 8 ? [2, 2, 2, meter - 6] : [Math.ceil(meter / 2), Math.floor(meter / 2)];
	else if (bars === 2) beats = [0, 1].flatMap(() => [Math.ceil(meter / 2), Math.floor(meter / 2)]);
	else beats = Array.from({ length: bars > 4 && bars % 2 === 0 ? bars / 2 : bars }, () => (bars > 4 && bars % 2 === 0 ? 2 * meter : meter));
	let from = 0;
	const cells = beats.map((b) => {
		const cell = { from, len: b * rate, bar: Math.floor(from / bar) };
		from += cell.len;
		return cell;
	});
	return { meter, rate, bar, bars, length: bar * bars, cells };
}

// Where the harmony moves, as places in a list of grounds.
const WAYS = {
	4: [[[0, 0, 1, 1], 5], [[0, 0, 1, 2], 2.4], [[0, 1, 2, 2], 1], [[0, 0, 0, 1], 1.4], [[0, 1, 0, 2], 1.2], [[0, 1, 2, 1], 0.8]],
	3: [[[0, 0, 1], 2], [[0, 1, 2], 1]],
	2: [[[0, 1], 1]],
};

const subsets = (n, size) => {
	const out = [];
	const walk = (from, have) => {
		if (have.length === size) return out.push(have);
		for (let i = from; i < n; i++) walk(i + 1, [...have, i]);
	};
	walk(0, []);
	return out;
};

function permutations(list) {
	if (list.length < 2) return [list];
	return list.flatMap((x, i) => permutations([...list.slice(0, i), ...list.slice(i + 1)]).map((p) => [x, ...p]));
}

// What a song with a line stands on. `chord` is the one it would like to begin with, as
// rows; `likes`, how much it likes each harmonic under it; `moves`, the grounds where they
// are given already; `against`, tones that are there and will stay, by bar.
export function makePlan(palette, rng, { meter = 4, rate = 4, base = 48, chord = null, likes = null, stays = 0.22, moves = null, size = 3, against = null } = {}) {
	const n = palette.length;
	const on = frame(meter, rate, moves?.length || 1);
	const at = palette.map((_, i) => centsOf(palette, i));
	const over = (tone, ground) => sits(at[mod(tone, n)] - at[mod(ground, n)]);
	const rub = (a, b) => rubs(at[mod(a, n)] - at[mod(b, n)]);
	const sizes = Math.max(1, Math.min(size, n));
	const all = subsets(n, sizes);
	// A chord over a ground: each tone with the bass, and each with the others.
	const worth = (tones, ground, bar = null) => {
		const pairs = tones.flatMap((a, i) => tones.slice(i + 1).map((b) => [a, b]));
		const body = tones.some((t) => mod(t - ground, n) && over(t, ground) > 0.84);
		const there = against && bar !== null ? against[bar % against.length] : [];
		const clash = there.length ? mean(there.map((t) => (tones.some((x) => rub(x, t)) ? 1 : 0))) : 0;
		return 0.62 * mean(tones.map((t) => over(t, ground))) + 0.38 * (pairs.length ? mean(pairs.map(([a, b]) => Math.max(over(a, b), over(b, a)))) : 0.8) - 0.5 * pairs.filter(([a, b]) => rub(a, b)).length - (body ? 0 : 0.14) - 0.8 * clash;
	};
	const best = palette.map((_, g) => Math.max(...all.map((t) => worth(t, g))));

	// The grounds, bar by bar.
	let grounds;
	if (moves) grounds = Array.from({ length: on.bars }, (_, b) => moves[b % moves.length]);
	else {
		const slots = on.bars > 4 ? on.bars / 2 : on.bars;
		const way = n > 1 && slots > 1 && !rng.chance(stays) ? rng.weighted(WAYS[slots] || WAYS[4]) : new Array(slots).fill(0);
		const pick = (not) => {
			const list = palette.map((_, i) => i).filter((i) => i && !not.includes(i));
			return list.length ? rng.weighted(list.map((i) => [i, Math.exp(7 * (best[i] - 1)) * (0.12 + (likes ? likes[palette[i]] || 0 : 0.3))])) : 0;
		};
		const first = pick([]);
		const tones = [0, first, pick([first])];
		// Down where the sub still has room for it, else up.
		const near = (i) => (i && indexValue(palette, i) > 1.3 && (base * indexValue(palette, i)) / 2 >= 34 ? i - n : i);
		grounds = Array.from({ length: on.bars }, (_, b) => near(tones[way[Math.floor((b * slots) / on.bars)]]));
	}

	// The chords: the first as it is wished for, if it stands; then each from the last.
	const classes = (rows) => [...new Set(rows.map((r) => mod(r, n)))];
	const key = (b) => `${mod(grounds[b], n)} ${against ? b % against.length : ''}`;
	const made = new Map();
	const voicings = [];
	for (let b = 0; b < on.bars; b++) {
		if (made.has(key(b))) {
			voicings.push(made.get(key(b)));
			continue;
		}
		const g = grounds[b];
		let rows;
		if (!voicings.length) {
			const wished = chord?.length ? chord.slice().sort((x, y) => x - y) : null;
			rows = wished && worth(classes(wished), g, b) > 0.56 ? wished : draw(rng, all, (t) => worth(t, g, b) + (wished ? 0.05 * t.filter((x) => classes(wished).includes(x)).length : 0), 0.03).slice();
		} else {
			const last = voicings[b - 1];
			const from = classes(last);
			const list = last.length === sizes ? all : subsets(n, Math.min(n, from.length));
			const next = draw(rng, list, (t) => {
				const held = t.filter((x) => from.includes(x)).length;
				// The last chord still rings when this one begins.
				const wash = t.filter((x) => from.some((y) => rub(x, y))).length;
				return worth(t, g, b) + 0.07 * held - 0.16 * wash;
			}, 0.025);
			rows = lead(palette, last, next);
		}
		made.set(key(b), rows);
		voicings.push(rows);
	}

	// What may sound all the way through: it sits over every ground and rubs with no chord.
	const rank = palette.map((_, i) => [i, Math.min(...grounds.map((g) => over(i, g))) - (voicings.some((v) => v.some((r) => rub(r, i))) ? 0.5 : 0)]).sort((a, b) => b[1] - a[1]);
	const good = rank.filter((x) => x[1] >= 0.5).map((x) => x[0]);
	const common = good.length ? good : rank.slice(0, 1).map((x) => x[0]);
	return { ...on, palette, n, grounds, voicings, common, over, rub, moving: grounds.some((g) => g !== grounds[0]), turning: voicings.some((v) => v !== voicings[0]) };
}

// Takes the voices of a chord to the tones of another, each the shortest way.
function lead(palette, rows, tones) {
	const n = palette.length;
	const near = (row, tone) => [-1, 0, 1].map((o) => row - mod(row, n) + tone + o * n).reduce((a, b) => (Math.abs(centsOf(palette, b) - centsOf(palette, row)) < Math.abs(centsOf(palette, a) - centsOf(palette, row)) ? b : a));
	let best = null;
	for (const order of permutations(tones.slice())) {
		const to = rows.map((r, i) => near(r, order[i % order.length]));
		const cost = mean(to.map((r, i) => Math.abs(centsOf(palette, r) - centsOf(palette, rows[i])))) + (new Set(to).size < to.length ? 900 : 0);
		if (!best || cost < best.cost) best = { cost, to };
	}
	return best.to.sort((a, b) => a - b);
}

const barAt = (plan, step) => Math.min(plan.bars - 1, Math.floor(step / plan.bar));

// --- The line -------------------------------------------------------------------------

// The tones a line may use in a stretch, between two heights: those that sit over the bass
// and do not rub with the bed.
function ladder(plan, bar, low, high, least = 0.5) {
	const { palette, n } = plan;
	const every = Array.from({ length: 5 * n }, (_, i) => i - n);
	const rows = every.filter((r) => centsOf(palette, r) >= low - 1 && centsOf(palette, r) <= high + 1);
	// One harmonic alone may have none here: then the nearest.
	if (!rows.length) return [every.reduce((a, b) => (Math.abs(centsOf(palette, b) - (low + high) / 2) < Math.abs(centsOf(palette, a) - (low + high) / 2) ? b : a))];
	const ground = plan.grounds[bar];
	const clear = (r) => !plan.voicings[bar].some((x) => plan.rub(x, r));
	for (const want of [least, 0.38, 0]) {
		const out = rows.filter((r) => plan.over(r, ground) >= want && (want === 0 || clear(r)));
		if (out.length >= Math.min(4, rows.length) || want === 0) return out.length ? out : rows;
	}
	return rows;
}

// Ways through every stretch's tones, one each, the best first.
function routes(plan, options, worth, keep = 14) {
	let paths = [[]];
	for (const list of options) paths = paths.flatMap((p) => list.map((r) => [...p, r]));
	return paths.map((p) => [p, worth(p)]).sort((a, b) => b[1] - a[1]).slice(0, keep);
}

// The goals: one tone for each stretch, a tune by themselves.
function chooseGoals(plan, ladders) {
	const { palette, n, cells, grounds } = plan;
	const c = (r) => centsOf(palette, r);
	const value = (r, k) => plan.over(r, grounds[cells[k].bar]) - (mod(r - grounds[cells[k].bar], n) ? 0 : 0.14);
	const options = ladders.map((rows, k) => rows.slice().sort((a, b) => value(b, k) - value(a, k)).slice(0, cells.length > 4 ? 3 : 7));
	const last = cells.length - 1;
	const half = Math.floor((cells.length - 1) / 2);
	return routes(plan, options, (p) => {
		let s = 2 * p.reduce((a, r, k) => a + value(r, k), 0);
		p.forEach((r, k) => {
			const d = Math.abs(c(p[(k + 1) % p.length]) - c(r));
			s += (k === last ? 0.5 : 1) * (d < 30 ? -0.3 : d <= 330 ? 0.36 : d <= 520 ? 0.1 : -d / 1000);
		});
		const top = Math.max(...p);
		if (p.filter((r) => r === top).length === 1) s += 0.3;
		if (p.length > 2) s += p.indexOf(top) === last - 1 ? 0.24 : p.indexOf(top) === last ? -0.3 : 0;
		// The half is left open; the end is home.
		if (plan.over(p[last], grounds[cells[last].bar]) >= 0.8) s += 0.25;
		if (half !== last && mod(p[half], n) === mod(p[last], n)) s -= 0.35;
		return s + 0.14 * Math.min(3, new Set(p).size);
	});
}

// The gaps of a motif, in sixteenths.
const WORDS = [[3, 3], [3, 3, 2], [2, 2, 3], [3, 2, 3, 2], [4, 2, 2], [2, 4], [2, 2], [3, 5], [2, 2, 2, 4], [4, 3], [3, 3, 4], [6, 2], [2, 3, 3], [5, 3], [1, 2, 3], [3, 1, 2]];
const FORMS = {
	4: [['ABAC', 4], ['AABC', 3], ['AAAC', 2], ['ABAB', 1.5]],
	3: [['AAC', 1], ['ABC', 1]],
	2: [['AC', 1]],
};

// A way to a goal, as steps along the ladder from it. The last is the goal itself, and it
// is reached by a step.
function contour(rng, k = 7) {
	const out = [0];
	let way = rng.pick([1, -1]);
	for (let i = 1; i < k; i++) {
		const jump = i === 1 ? rng.weighted([[1, 8], [2, 1]]) : rng.weighted([[1, 7], [2, 2.5], [0, 0.6]]);
		let next = out[0] + way * jump;
		if (Math.abs(next) > 3) next = out[0] - way * jump;
		out.unshift(next);
		if (rng.chance(jump > 1 ? 0.8 : 0.34)) way = -way;
	}
	return out;
}

// Where the notes of every stretch fall.
function placesOf(plan, rng, dense) {
	const { rate, cells, length } = plan;
	const fit = (gap) => (rate < 4 ? Math.max(1, Math.round(gap * 0.6)) : gap);
	if (rng.chance(0.36)) {
		// One even step all along, against the beat, that begins again at the half.
		const gap = fit(rng.pick(dense ? [3, 3, 2] : [6, 5, 3, 3]));
		const from = rng.int(0, gap - 1);
		const half = cells.length % 2 ? length : length / 2;
		const on = Array.from({ length: cells.length % 2 ? 1 : 2 }, (_, k) => k * half).flatMap((s) => Array.from({ length: Math.ceil((half - from) / gap) }, (_, i) => s + from + i * gap));
		return { even: true, of: (k) => on.filter((s) => s >= cells[k].from && s < cells[k].from + cells[k].len) };
	}
	const word = () => {
		const gaps = rng.pick(WORDS).map(fit);
		const from = rng.int(0, rate < 4 ? 1 : 3);
		return gaps.reduce((a, g) => [...a, a[a.length - 1] + g], [from]);
	};
	const words = { A: word() };
	words.B = rng.chance(0.55) ? words.A : word();
	// The cadence says less.
	words.C = words.A.length > 3 ? words.A.filter((_, i) => i % 2 === 0 || i === words.A.length - 1).slice(-3) : words.A.slice(-2);
	return {
		even: false,
		of: (k, name) => {
			const { from, len } = cells[k];
			const on = words[name].filter((s) => s < len * 0.8);
			return (on.length ? on : [words[name][0] % len]).map((s) => from + s);
		},
	};
}

// What is wrong and right with a tune, as a number. `few` is how many tones it should have.
function judge(plan, tune, few) {
	const { palette, length } = plan;
	const c = tune.map((x) => centsOf(palette, x.row));
	const k = tune.length;
	let s = 0;
	tune.forEach((x, i) => {
		const over = plan.over(x.row, plan.grounds[barAt(plan, x.at)]);
		const next = tune[(i + 1) % k];
		const away = Math.abs(c[(i + 1) % k] - c[i]);
		const gap = mod(next.at - x.at, length) || length;
		// Tones with time to be heard have to sit; the others may pass, by step.
		s += (over - 0.62) * (x.goal ? 2.4 : Math.min(1.8, 0.8 + gap / 7));
		if (over < 0.6 && away > 330) s -= 0.5;
		s += away < 30 ? -0.35 : away <= 330 ? 0.32 : away <= 520 ? 0.08 : away <= 720 ? -0.12 : -0.7;
		// A leap is made good by a step back.
		const then = c[(i + 2) % k] - c[(i + 1) % k];
		if (away > 400) s += Math.sign(then) === -Math.sign(c[(i + 1) % k] - c[i]) && Math.abs(then) <= 330 ? 0.2 : -0.2;
	});
	s /= k;
	// To and fro between two tones is not a tune.
	const back = tune.filter((x, i) => i > 1 && x.row === tune[i - 2].row && x.row !== tune[i - 1].row).length / k;
	s -= Math.max(0, back - 0.22) * 2;
	const count = new Map();
	for (const x of tune) count.set(x.row, (count.get(x.row) || 0) + 1);
	s -= Math.max(0, Math.max(...count.values()) / k - 0.36) * 1.6;
	s += 0.08 * Math.min(few, count.size) - 0.13 * Math.max(0, count.size - few);
	const top = Math.max(...tune.map((x) => x.row));
	s += 0.16 / count.get(top);
	return s;
}

// A tune over the plan, between two heights.
function tuneOver(plan, rng, low, high, { dense = false } = {}) {
	const { cells } = plan;
	const ladders = cells.map((x) => ladder(plan, x.bar, low, high));
	const ways = chooseGoals(plan, ladders);
	// A few tones, heard again and again, are remembered.
	const few = rng.weighted([[3, 3.5], [4, 3], [5, 1.5], [6, 0.6]]);
	let best = null;
	for (let tries = 0; tries < 72; tries++) {
		const goals = draw(rng, ways, (x) => x[1], 0.16)[0];
		const places = placesOf(plan, rng, dense);
		const form = rng.weighted(FORMS[cells.length] || FORMS[4]);
		const shapes = { A: contour(rng) };
		shapes.B = rng.chance(0.6) ? shapes.A.map((d) => -d) : contour(rng);
		shapes.C = rng.chance(0.5) ? shapes.A : contour(rng);
		const tune = cells.flatMap((_, k) => {
			const name = form[k % form.length];
			const on = places.of(k, name);
			const rows = ladders[k];
			const goal = rows.indexOf(goals[k]);
			return on.map((at, i) => {
				let j = goal + shapes[name][shapes[name].length - 1 - ((on.length - 1 - i) % shapes[name].length)];
				if (j < 0) j = -j;
				if (j >= rows.length) j = 2 * (rows.length - 1) - j;
				return { at, row: rows[Math.max(0, Math.min(rows.length - 1, j))], goal: i === on.length - 1, cell: k };
			});
		});
		if (tune.length < 4) continue;
		const score = judge(plan, tune, few) + rng.range(0, 0.06);
		if (!best || score > best.score) best = { score, tune, goals };
	}
	return best;
}

// A tone that stays for as long as its chord does and then goes to the nearest of the next:
// the still half of a line.
function stillTone(plan, rng, around) {
	const { palette, n, grounds, bars } = plan;
	const c = (r) => centsOf(palette, r);
	const grounded = [...new Set(grounds.map((g, b) => `${g} ${plan.voicings[b].join()}`))];
	const first = grounded.map((k) => grounds.findIndex((g, b) => `${g} ${plan.voicings[b].join()}` === k));
	const options = first.map((b) => ladder(plan, b, around - 420, around + 420, 0.66).sort((x, y) => plan.over(y, grounds[b]) - plan.over(x, grounds[b])).slice(0, [5, 5, 5, 5, 5, 4, 3, 2, 2][first.length] ?? 2));
	const [way] = draw(rng, routes(plan, options, (p) => {
		const moves = p.slice(1).map((r, i) => Math.abs(c(r) - c(p[i])));
		return p.reduce((a, r, i) => a + plan.over(r, grounds[first[i]]) - (mod(r - grounds[first[i]], n) ? 0 : 0.16), 0) - moves.reduce((a, d) => a + (d < 30 ? 0.05 : d / 900), 0) - Math.abs(mean(p.map(c)) - around) / 1400;
	}), (x) => x[1], 0.12);
	return Array.from({ length: bars }, (_, b) => way[grounded.indexOf(`${grounds[b]} ${plan.voicings[b].join()}`)]);
}

const WALKS = [[2], [3], [2, 3], [3, 3, 2], [2, 2, 3], [4, 2], [2, 4, 2], [3, 5], [3, 2, 3]];

// A tune with a still tone in its gaps, or by itself.
function tale(plan, rng, { alone = false } = {}) {
	const { palette, rate, length, cells, bar } = plan;
	const place = alone ? 'none' : rng.weighted([['under', 6], ['over', 1.6], ['none', 1.6]]);
	const c = (r) => centsOf(palette, r);
	let still = null;
	let low = rng.range(620, 1000);
	if (place === 'under') {
		still = stillTone(plan, rng, rng.range(700, 1150));
		low = Math.max(...still.map(c)) + 190;
	}
	const high = low + rng.range(1050, 1400);
	const { tune, goals } = tuneOver(plan, rng, low, high, { dense: place === 'none' });
	if (place === 'over') still = stillTone(plan, rng, Math.max(...tune.map((x) => c(x.row))) + 420);
	const loud = rng.range(0.76, 0.86);
	const long = rate < 4 ? 1 : 2;
	const notes = tune.map((x, i) => {
		const gap = mod(tune[(i + 1) % tune.length].at - x.at, length) || length;
		return [x.at, x.row, Math.max(1, Math.min(gap, x.goal ? rng.pick([3, 4, 4, 6]) * (long / 2) : long)), vel(loud + (x.goal ? 0.06 : 0)), 1];
	});
	if (still) {
		const taken = new Set(tune.map((x) => x.at));
		const strong = new Set(rng.chance(0.6) ? [0, Math.floor(plan.meter / 2) * rate] : []);
		const soft = loud - rng.range(0.06, 0.2);
		const most = rng.range(0.44, 0.58) * length;
		const half = cells.length % 2 ? length : length / 2;
		let best = null;
		for (const walk of rng.shuffle(WALKS)) {
			for (const from of [0, 1, 2]) {
				const mine = [];
				// It begins again at the half, as the tune does.
				for (let s = from, i = 0; s < half; s += Math.max(1, Math.round(walk[i % walk.length] * (rate < 4 ? 0.7 : 1))), i++) mine.push(s);
				const at = [...mine, ...(half < length ? mine.map((s) => s + half) : [])].filter((s) => !taken.has(s) && !strong.has(s % bar));
				const heard = new Set([...taken, ...at].flatMap((s) => [0, 2, 4].map((d) => (s + d) % length)));
				const score = heard.size / length - (Math.max(0, notes.length + at.length - most) / length) * 1.5;
				if (!best || score > best.score + 0.02) best = { score, at };
			}
		}
		for (const s of best.at) notes.push([s, still[barAt(plan, s)], long, vel(soft), 1]);
	}
	return { rate, length, notes, runs: true, tune, goals };
}

// The order a broken chord is played in, from its lowest voice up.
const ORDERS = [[0, 1, 2, 3], [0, 2, 1, 3], [0, 1, 2, 3, 2, 1], [3, 1, 2, 0], [0, 2, 3, 1, 2], [0, 3, 1, 2], [3, 2, 1, 0], [0, 1, 3, 2], [1, 3, 0, 2], [0, 2, 3], [0, 1, 3]];
const PACES = [[[2], 4], [[3, 3, 2], 2], [[2, 1, 1], 1.4], [[1, 1, 2], 1.4], [[3, 2, 3], 1], [[1], 0.5], [[2, 2, 1, 3], 1]];

// A broken chord. The same figure goes through every chord and only the voices that have to
// move do, so each change is heard; and the top voice is a tune, on its way to the next.
function figure(plan, rng, { full = false, low = rng.range(520, 900) } = {}) {
	const { palette, rate, length, cells, grounds } = plan;
	const c = (r) => centsOf(palette, r);
	const span = rng.range(900, 1250);
	const upper = tuneOver(plan, rng, low + span - 350, low + span + 750);
	const { goals } = upper;
	// Three voices under the top one, each led from chord to chord.
	const lower = [];
	cells.forEach((x, k) => {
		const rows = ladder(plan, x.bar, low - 120, low + span + 200, 0.6);
		const wanted = [0, 0.36, 0.7].map((t, i) => (lower[k - 1] ? c(lower[k - 1][i]) : low + t * span));
		const mine = [];
		for (const want of wanted) {
			const free = rows.filter((r) => r < goals[k] && !mine.some((m) => Math.abs(c(m) - c(r)) < 240) && !(mine.length && r < mine[mine.length - 1]));
			const list = free.length ? free : rows;
			const ground = grounds[x.bar];
			mine.push(list.reduce((a, b) => (Math.abs(c(b) - want) / 260 - 1.4 * plan.over(b, ground) < Math.abs(c(a) - want) / 260 - 1.4 * plan.over(a, ground) ? b : a)));
		}
		lower.push(mine.sort((a, b) => a - b));
	});
	const order = rng.pick(ORDERS);
	// Three voices over a group of three would put each in the same place every time.
	const paces = PACES.filter(([p]) => order.length !== 3 || p.length !== 3 || p[0] + p[1] + p[2] === 8);
	const pace = (full ? [1] : rng.weighted(paces)).map((g) => (rate < 4 ? Math.max(1, Math.round(g * 0.6)) : g));
	const loud = rng.range(0.66, 0.76);
	const notes = [];
	const tune = [];
	cells.forEach((cell, k) => {
		const rows = ladder(plan, cell.bar, low + span - 350, low + span + 750);
		const at = rows.indexOf(goals[k]);
		const next = goals[(k + 1) % goals.length];
		const toward = rows[Math.max(0, Math.min(rows.length - 1, at + (Math.sign(next - goals[k]) || (k % 2 ? 1 : -1))))];
		let count = 0;
		for (let s = 0, i = 0; s < cell.len; s += pace[i % pace.length], i++) {
			const voice = order[i % order.length];
			// Toward the end of a stretch the top leans to where it is going.
			const top = s >= cell.len * 0.7 ? toward : goals[k];
			const row = voice === 3 ? top : lower[k][voice];
			notes.push([cell.from + s, row, rate < 4 ? 1 : 2, vel(voice === 3 ? loud + 0.14 : loud + (i % order.length ? 0 : 0.05)), 1]);
			if (voice === 3) tune.push({ at: cell.from + s, row, goal: !count++, cell: k });
		}
	});
	return { rate, length, notes, runs: true, tune, goals };
}

// A line: a tale or a figure.
export const LINE_WAYS = [['tale', 6.5], ['figure', 3]];
export function composeLine(plan, rng, kind = rng.weighted(LINE_WAYS), more = {}) {
	return kind === 'figure' || kind === 'spark' ? figure(plan, rng, { full: kind === 'spark' && rng.chance(0.5), ...more }) : tale(plan, rng, more);
}

// --- What answers it ------------------------------------------------------------------

// The tune inside a line that is there already: all but the tone it keeps coming back to.
export function tuneIn(plan, pattern) {
	const count = new Map();
	for (const x of pattern.notes) count.set(x[1], (count.get(x[1]) || 0) + 1);
	const [still, times] = [...count].sort((a, b) => b[1] - a[1])[0];
	const rest = pattern.notes.filter((x) => count.size < 3 || x[1] !== still || times < pattern.notes.length * 0.3);
	const cellOf = (s) => plan.cells.findIndex((x) => s >= x.from && s < x.from + x.len);
	return rest.map((x) => ({ at: Math.round((x[0] * plan.rate) / pattern.rate), row: x[1] })).filter((x) => x.at < plan.length).map((x, i, all) => ({ ...x, cell: cellOf(x.at), goal: cellOf(all[i + 1]?.at ?? -1) !== cellOf(x.at) }));
}

// The best tone to go with another, above it or below.
function partner(plan, row, bar, way, last) {
	const { palette } = plan;
	const c = (r) => centsOf(palette, r);
	const rows = ladder(plan, bar, way > 0 ? c(row) + 230 : c(row) - 1000, way > 0 ? c(row) + 1000 : c(row) - 230);
	return rows.reduce((a, b) => (fit(b) > fit(a) ? b : a), rows[0] ?? row);
	function fit(r) {
		return sits(Math.abs(c(r) - c(row))) + 0.7 * plan.over(r, plan.grounds[bar]) - (last === null ? 0 : Math.abs(c(r) - c(last)) / 1500);
	}
}

// A second line for one that is there. In the pauses it says the end of each motif again,
// over the chord of the moment; or it sings along, at an interval that fits; or it is a
// slow figure of the same chords behind it.
export function composeAnswer(plan, rng, line, kind = null) {
	const { rate, length, cells, palette } = plan;
	const c = (r) => centsOf(palette, r);
	const { tune } = line;
	const long = rate < 4 ? 1 : 2;
	const taken = new Set(line.notes.map((x) => x[0]));
	const answer = () => {
		const notes = [];
		cells.forEach((cell, k) => {
			const said = tune.filter((x) => x.cell === k);
			if (!said.length) return;
			const end = cell.from + cell.len;
			const after = said[said.length - 1].at + Math.ceil(rate / 2);
			// As much of it as there is room for, but never a single note.
			let tail = said.slice(-rng.pick([2, 3, 3]));
			const gapsOf = (list) => list.slice(1).map((x, i) => Math.max(1, x.at - list[i].at));
			const wide = (list) => gapsOf(list).reduce((a, b) => a + b, 0);
			while (tail.length > 2 && after + wide(tail) >= end) tail = tail.slice(1);
			if (tail.length < 2 || after + wide(tail) >= end) return;
			const gaps = gapsOf(tail);
			let at = Math.max(after, Math.min(end - wide(tail) - 1, said[said.length - 1].at + rate));
			const rows = ladder(plan, cell.bar, c(Math.min(...tail.map((x) => x.row))), c(Math.max(...tail.map((x) => x.row))) + 700, 0.55);
			const to = partner(plan, tail[tail.length - 1].row, cell.bar, 1, null);
			const home = Math.max(0, rows.indexOf(to));
			tail.forEach((x, i) => {
				const d = Math.sign(x.row - tail[tail.length - 1].row) * (tail.length - 1 - i);
				notes.push([at, rows[Math.max(0, Math.min(rows.length - 1, home + d))], i === tail.length - 1 ? 2 * long : long, vel(0.66 + 0.05 * i), 1]);
				at += gaps[i] ?? 1;
			});
		});
		return notes;
	};
	const along = () => {
		const way = rng.chance(0.75) ? 1 : -1;
		let last = null;
		// With all of a slow tune, or with every other note of a quick one.
		const some = tune.length > length * 0.3 ? tune.filter((x, i) => x.goal || i % 2 === 0) : tune;
		return some.map((x) => {
			last = partner(plan, x.row, barAt(plan, x.at), way, last);
			return [x.at, last, x.goal ? 2 * long : long, vel(x.goal ? 0.74 : 0.64), 1];
		});
	};
	const behind = () => {
		const back = figure(plan, rng, { low: rng.range(900, 1250) });
		return back.notes.filter((x) => !taken.has(x[0])).map(([s, r, l, v]) => [s, r, l, vel(v * 0.84), 1]);
	};
	const ways = { answer, along, behind };
	const order = kind ? [kind] : rng.weighted([[['answer', 'along'], 5], [['along', 'answer'], 3.5], [['behind', 'along'], 1.5]]);
	for (const name of order) {
		const seen = new Set();
		const notes = ways[name]().filter((x) => x[0] < length && !seen.has(x[0]) && seen.add(x[0]));
		// The same two notes in every bar are no answer.
		if (name === 'answer' && new Set(notes.map((x) => x[1])).size < 3) continue;
		if (notes.length >= Math.max(4, cells.length)) return { rate, length, notes: notes.map((x) => [x[0], x[1], Math.min(x[2], length - x[0]) || 1, x[3], x[4]]), runs: true, kind: name };
	}
	return { rate, length, notes: along(), runs: true, kind: 'along' };
}

// --- What is under it -----------------------------------------------------------------

// A bed that turns with the plan. Voices that stay are one note; those that move do so where
// the bass does. Half of the time, the second time round, a voice over it takes the goals of
// the line with it, slowly.
export function bedOver(plan, rng, goals = null) {
	const { palette, n, meter, bars, voicings, cells } = plan;
	const beats = bars * meter;
	const turns = beats * 2 <= MAX_STEPS ? 2 : 1;
	const length = beats * turns;
	const size = voicings[0].length;
	const notes = [];
	for (let v = 0; v < size; v++) {
		let open = null;
		for (let b = 0; b < bars * turns; b++) {
			const row = voicings[b % bars][Math.min(v, voicings[b % bars].length - 1)];
			if (open?.[1] === row) open[2] += meter;
			else notes.push((open = [b * meter, row, meter, vel(0.74 - v * 0.04), 1]));
		}
	}
	if (goals && turns > 1 && rng.chance(0.5)) {
		const top = Math.max(...voicings.flat());
		let open = null;
		cells.forEach((cell, k) => {
			// As near over the chord as it goes.
			let row = goals[k];
			while (row - n > top) row -= n;
			while (row <= top) row += n;
			if (centsOf(palette, row) - centsOf(palette, top) < 100) row += n;
			const from = beats + cell.from / plan.rate;
			if (open?.[1] === row) open[2] += cell.len / plan.rate;
			else notes.push((open = [from, row, cell.len / plan.rate, 0.46, 1]));
		});
	}
	const whole = notes.every((x) => x[0] % 1 === 0 && x[2] % 1 === 0);
	return { rate: 1, length, notes: whole ? notes : notes.map(([s, r, l, ...x]) => [Math.round(s), r, Math.max(1, Math.round(l)), ...x]), whole: true };
}

// Takes every note of something slow to the nearest tone that may sound all the way through.
export function settleOver(plan, pattern) {
	const { palette, n, common } = plan;
	const place = (row) => {
		if (common.includes(mod(row, n))) return row;
		return Array.from({ length: 2 * n + 1 }, (_, i) => row - n + i).filter((r) => common.includes(mod(r, n))).reduce((a, b) => (Math.abs(centsOf(palette, b) - centsOf(palette, row)) < Math.abs(centsOf(palette, a) - centsOf(palette, row)) ? b : a));
	};
	return { ...pattern, notes: pattern.notes.map(([s, row, ...x]) => [s, place(row), ...x]) };
}

// Where a bass written over a ground of 0 goes in a bar: the ground is the ground, its
// octave an octave, and anything else the tone a fifth over it, if there is one.
export function bassPlace(plan) {
	const { palette, n, grounds } = plan;
	const c = (r) => centsOf(palette, r);
	return (row, bar) => {
		const g = grounds[bar % grounds.length];
		if (mod(row, n) === 0) return g + row;
		const near = Array.from({ length: n - 1 }, (_, i) => g + 1 + i).filter((r) => plan.over(r, g) > 0.84 && c(r) - c(g) > 250);
		return near.length ? near.reduce((a, b) => (Math.abs(c(b) - c(g) - 702) < Math.abs(c(a) - c(g) - 702) ? b : a)) : g;
	};
}

// A chord written over the first bar's, as the chord of another.
export function chordPlace(plan) {
	const { n, voicings } = plan;
	return (row, bar) => {
		const i = voicings[0].findIndex((r) => mod(r - row, n) === 0);
		return i < 0 ? row : voicings[bar % voicings.length][i] + (row - voicings[0][i]);
	};
}

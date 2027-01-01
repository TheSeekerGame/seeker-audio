import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { generateComposition, generatePattern, evolvePattern, letHarmonyMove, STYLE_ORDER, STYLES } from '../js/generate.js';
import { movesIn, writtenOut } from '../js/patterns.js';
import { sits, rubs } from '../js/lines.js';
import { Locks, keepLocked } from '../js/locks.js';
import { shadows } from '../js/notes.js';
import { Rng } from '../js/rng.js';
import { encode, encodeStored, decode, EarlierLink } from '../js/share.js';
import { changeBase, cleanComposition, clone } from '../js/state.js';
import { BASES, isValidTempo, tempoBpm, indexRatio, indexValue } from '../js/tuning.js';
import { neededSources, makeSource } from '../js/audio/sources.js';
import { drumRows } from '../js/instruments.js';

const bare = (c) => JSON.stringify({ ...c, layers: c.layers.map(({ id, ...l }) => l) });

test('surprises keep the chosen base and never leave a layer empty', () => {
	let odd = 0;
	const count = 1200;
	for (let i = 0; i < count; i++) {
		const base = BASES[i % 4];
		const c = generateComposition(i * 7919, null, base);
		assert.equal(c.base, base);
		assert.ok(isValidTempo(c.tempo, base));
		assert.ok(c.layers.length >= 3 && c.layers.length <= 8);
		for (const l of c.layers) assert.ok(l.pattern.notes.length, `${c.style} ${l.role} ${i}`);
		// Something is heard in every section, and the ground and the beat in the first.
		for (let s = 0; s < c.form.count; s++) assert.ok(c.layers.some((l) => l.sections === -1 || (l.sections >> s) & 1));
		for (const role of ['drone', 'bass', 'drums']) if (c.layers.some((l) => l.role === role)) assert.ok(c.layers.some((l) => l.role === role && l.sections & 1), `${c.style} ${role} ${i}`);
		assert.ok(c.layers.filter((l) => l.sections === -1 || l.sections & 1).length >= 3);
		if (c.layers.some((l) => (l.pattern.length / l.pattern.rate) % c.meter && c.meter % (l.pattern.length / l.pattern.rate))) odd++;
	}
	assert.ok(odd / count > 0.5, `loops of different lengths in ${odd} of ${count}`);
});

test('the same seed makes the same song', () => {
	for (const style of STYLE_ORDER) assert.equal(bare(generateComposition(77, style, 42)), bare(generateComposition(77, style, 42)));
});

test('in the seeker style every kick meets the sub at the same point', () => {
	for (let i = 0; i < 300; i++) {
		const base = BASES[i % 4];
		const c = generateComposition(i, 'seeker', base);
		if (tempoBpm(c.tempo, base) !== base * 60 / 16) continue;
		const cyclesPerStep = (base * 60) / tempoBpm(c.tempo, base) / 4;
		const drums = c.layers.find((l) => l.role === 'drums').pattern;
		for (const [step, row] of drums.notes) if (row === 0) assert.ok(Number.isInteger((step * cyclesPerStep * 4) / drums.rate));
	}
	assert.equal(STYLES.seeker.name, 'seeker');
});

test('links bring back exactly the song they were made from', async () => {
	for (let i = 0; i < 120; i++) {
		const c = generateComposition(i * 31, STYLE_ORDER[i % 15] || null, BASES[i % 4]);
		const back = await decode(await encode(c));
		assert.equal(bare(back), bare(c));
		assert.ok(!back.outdated);
		assert.equal(bare(await decode(await encodeStored(c))), bare(c));
		const edited = clone(c);
		changeBase(edited, BASES[(i + 1) % 4]);
		edited.layers[0].volume = 0.4;
		edited.form.count = 3;
		assert.equal(bare(await decode(await encode(edited))), bare(cleanComposition(edited)));
	}
});

// Songs shared from generator 3, and what it made of them.
test('links from earlier generators still bring back their songs', async () => {
	const shape = (c) =>
		JSON.stringify({
			p: c.palette,
			r: c.root,
			t: c.tempo,
			m: c.meter,
			h: c.harmony,
			f: [c.form.bars, c.form.count, c.form.fills],
			s: { ...c.space, far: undefined, tide: undefined },
			e: c.echo,
			l: c.layers.map((x) => {
				// Added since, and silent at their defaults.
				const { depth = 0, smooth = 0, ...params } = x.params;
				assert.equal(depth, 0);
				assert.equal(smooth, 0);
				return [x.engine, x.role, x.pattern, x.octave, x.volume, x.pan, x.space, x.echo, x.gate, x.follow, x.sidechain, x.sections, x.fx.map((f) => [f.type, f.on, f.params]), params];
			}),
		});
	for (const [link, hash] of [
		['g3.0-42.qglj.dcbj', '4ae69584b4ec'],
		['g3.x-36.l62u.f5s3', 'd7ae28a983be'],
		['g3.1-32.ff.dv82', '1803e5fd076c'],
		['g3.12.o6h.esda', 'b01dea84bfc5'],
	]) {
		const c = await decode(link);
		assert.ok(!c.outdated, link);
		assert.deepEqual(c.form.tones, [1]);
		assert.equal(createHash('sha1').update(shape(c)).digest('hex').slice(0, 12), hash, link);
		// Sharing it again keeps it a link of its own generator, edits and all.
		assert.equal(await encode(c), link);
		c.layers[0].volume = 0.4;
		c.form.tones = [1, 9];
		assert.equal(bare({ ...(await decode(await encode(c))), origin: null }), bare({ ...cleanComposition(c), origin: null }));
	}
});

test('links from generators 4, 5, and 6 still bring back their songs', async () => {
	const shape = (c) => JSON.stringify({ p: c.palette, r: c.root, t: c.tempo, m: c.meter, h: c.harmony, f: c.form, s: { ...c.space, far: undefined, tide: undefined }, e: c.echo, l: c.layers.map(({ id, ...x }) => x) });
	for (const [link, hash] of [
		['g4.0-32.87.3ws0', '43f748361e66'],
		['g4.0-42.36.z4wv', 'e70308b6565a'],
		['g4.0-42.3g.d6pt', '17cabff3b4fe'],
		['g4.0-42.3n.a7pb', '839a24603eae'],
		['g4.1-42.6f.yglo', 'bab80bcb171b'],
		['g5.0-42.3g.79nx', '836c0bd0dc19'],
		['g5.2-36.3g.rvjf', 'dfde92a5c3ba'],
		['g5.0-36.5w.vn40', 'd8667a733cc7'],
		['g5.6-32.25.9i0e', '9e0448e1a109'],
		['g5.x.39u.yvqe', 'e5303b424f6c'],
		['g5.11-36.rj.wf75', '5149eb47d189'],
		['g6.0-42.jh.uimt', '61f174751619'],
		['g6.0-36.ya.bz9z', 'd12b79279056'],
		['g6.1-42.2g.u72k', '37f89ee74e0e'],
		['g6.x.70s.65xs', '4142697659b6'],
		['g6.2-32.ff.1l7l', '0765d9a4c212'],
		['g6.6-42.16.b19s', '22827d3c9323'],
		['g6.12-36.601.thke', 'fb85298156cf'],
	]) {
		const c = await decode(link);
		assert.ok(!c.outdated, link);
		assert.equal(createHash('sha1').update(shape(c)).digest('hex').slice(0, 12), hash, link);
		assert.equal(await encode(c), link);
	}
});

test('links from the first SEEKER are recognized and left to it', async () => {
	for (const link of ['g2.0.3gda.lmse', 'g1.x.abc.0000', 'g2.7.2kq8f0.k3x1.jW10']) await assert.rejects(decode(link), EarlierLink);
	const old = `j${Buffer.from(JSON.stringify([2, 'old', 0, [1], 2, [15, 8], 0, [0], [55, 50], [2, 35, 45], 85, []])).toString('base64url')}`;
	await assert.rejects(decode(old), EarlierLink);
});

test('links of versions 7 to 10 bring back the same songs', async () => {
	for (const [link, hash] of [
		['g7.x.ab.ue7h', '535e0c407d08'],
		['g7.0-36.2g.0r8f', '6e34dcaa79e5'],
		['g7.3-42.33p.9unn', '0ca255528b4f'],
		['g7.10-32.h.d3qw', '30f40a11aaea'],
		['g7.1.rl.5bhe', '0d1289ff6adb'],
		['g7.11-42.1g.2ewc', '21ed7323a69d'],
		['g7.2.7.ydri', 'ca07c9c29e65'],
		['g7.6-32.hs.slhg', '47519d8b4f72'],
		['g8.3.1kj.76wg', '979ae7cd0ce2'],
		['g8.10.1kj.hr5v', '64f744d2329c'],
		['g8.2.1km.rry1', '3acfbcd4b519'],
		['g8.1.1kp.p6c5', 'feadbfe54f9a'],
		['g8.4.1mn.jp2m', '29144a995446'],
		['g8.x-42.ab.74k1', '74b8786c4419'],
		['g8.11-36.2i.5boj', '65e6b98f456d'],
		['g8.10-32.c.oz6i', '7ca75dc94dfa'],
		['g9.3.dx.ds0p', '7f8f951942e0'],
		['g9.10.e2.d7e6', '3b16ac3cb4a9'],
		['g9.2.eg.hsma', '5b66f58f88ba'],
		['g9.9.dy.8r8v', 'c19a9ddd0709'],
		['g9.4.e4.bnwc', 'aab07a1eba73'],
		['g9.x-42.ab.vgvq', 'fc21f324bde7'],
		['g9.11-36.2i.yna4', 'fe4d9d33bcfd'],
		['g9.10-32.c.u8i4', 'c737c04259b5'],
		['g10.10.dx.zheq', 'c8212e44ce91'],
		['g10.3.dy.qdyv', '1434647bc440'],
		['g10.x-42.e7.6a2a', '102ff714e604'],
		['g10.9-36.2i.n4uj', 'cd89ff584966'],
		['g10.1-32.c.41gr', 'df331cd0473e'],
		['g10.2.e1.0opp', 'ad50c59e6a61'],
		['g10.0.e2.4906', '64fc7060dc49'],
	]) {
		const c = await decode(link);
		assert.ok(!c.outdated, link);
		assert.equal(createHash('sha1').update(bare(c)).digest('hex').slice(0, 12), hash, link);
		assert.equal(await encode(c), link);
	}
});

test('where version 8 has nothing new to say, it writes what version 7 would', () => {
	const same = (c) => JSON.stringify({ ...JSON.parse(bare(c)), origin: null });
	let plain = 0;
	for (let i = 0; i < 300; i++) {
		const [now, before] = [8, 7].map((v) => generateComposition(i * 71 + 3, null, BASES[i % 4], v));
		const fresh = now.mood === 'nocturne' || now.layers.some((l) => l.role === 'arp' || l.params.model === 'haze' || l.params.style === 'tunnel');
		if (same(now) === same(before)) plain++;
		assert.ok(!before.layers.some((l) => l.role === 'arp' || l.engine === 'saws' || l.params.model === 'haze' || l.params.style === 'tunnel'));
		if (fresh) assert.notEqual(same(now), same(before));
	}
	assert.ok(plain > 100, `${plain} of 300`);
});

test('a line runs through a share of the songs, over a bass that moves without it', () => {
	const often = {};
	let moving = 0;
	let filled = 0;
	let lines = 0;
	for (let i = 0; i < 840; i++) {
		const style = STYLE_ORDER[i % STYLE_ORDER.length];
		const c = generateComposition(i * 613 + 2, style, BASES[i % 4]);
		const [line, ...more] = c.layers.filter((l) => l.role === 'arp');
		often[style] = (often[style] || 0) + (line ? 1 / 60 : 0);
		if (!line) continue;
		lines++;
		assert.ok(more.length < 2 && line.sections !== 0);
		assert.ok(line.sections === -1 || line.sections & 1, 'heard from the first bar');
		assert.ok(line.sections !== -1, 'and it rests once');
		for (const l of [line, ...more]) assert.ok(l.params.attack > 0.04 && l.params.attack < 0.08, `attack ${l.params.attack}`);
		for (const l of [line, ...more]) assert.ok(l.params.release > 0.46 && l.params.release < 0.55, `release ${l.params.release}`);
		const { pattern } = line;
		const n = c.palette.length;
		// One note at a time, none of them below the voice's register.
		assert.equal(new Set(pattern.notes.map((x) => x[0])).size, pattern.notes.length);
		for (const x of pattern.notes) assert.ok(c.base * 2 ** c.root * indexValue(c.palette, x[1] + line.octave * n) > 150);
		// With its echo it leaves little out.
		const heard = new Set(pattern.notes.flatMap((x) => [0, 2, 4].map((d) => (x[0] + d) % pattern.length)));
		filled += heard.size / pattern.length;
		const bass = c.layers.find((l) => l.role === 'bass');
		if (bass && movesIn(bass.pattern, c.meter, n)) moving++;
	}
	assert.ok(filled / lines > 0.84, `${filled / lines}`);
	assert.ok(moving / lines > 0.2, `${moving} of ${lines}`);
	assert.ok(often.house > 0.4 && often.techno > 0.35, JSON.stringify(often));
	assert.ok(often.seeker < 0.35 && often.ambient < 0.45, JSON.stringify(often));
});

test('the harmony is left to the listener: what a surprise plays is in its notes', () => {
	for (let i = 0; i < 420; i++) {
		const c = generateComposition(i * 37 + 5, STYLE_ORDER[i % STYLE_ORDER.length], BASES[i % 4]);
		assert.deepEqual(c.harmony, [0]);
		assert.ok(c.layers.every((l) => !l.follow));
	}
	// Written out, a pattern under a harmony sounds as it did: every sixteenth, as the engine reads it.
	const rng = new Rng(5);
	const heard = ({ rate, length, notes }, moves, beats) => {
		const out = new Set();
		for (let from = 0; from / rate < beats; from += length)
			for (const [s, row, len] of notes) {
				const at = (from + s) / rate;
				for (let t = at; at < beats && t < Math.min(beats, at + len / rate) - 1e-9; t += 0.25) out.add(`${t.toFixed(2)} ${row + moves[Math.floor(at / 4 + 1e-9) % moves.length]}`);
			}
		return [...out].sort();
	};
	for (let i = 0; i < 300; i++) {
		const moves = Array.from({ length: rng.pick([1, 2, 4]) }, () => rng.int(-3, 3));
		const rate = rng.pick([1, 2, 4]);
		const length = 4 * rate * rng.pick([1, 2]);
		const notes = Array.from({ length }, (_, s) => [s, rng.int(0, 4), 1, 0.8, 1]).filter(() => rng.chance(0.5));
		if (!notes.length) continue;
		const written = writtenOut({ rate, length, notes }, moves, 4);
		assert.ok(written.length <= 64);
		assert.deepEqual(heard(written, [0], moves.length * 4), heard({ rate, length, notes }, moves, moves.length * 4));
	}
	// Two bars on one tone and two on another are two notes.
	assert.deepEqual(writtenOut({ rate: 4, length: 16, notes: [[0, 0, 16, 0.9, 1]] }, [0, 0, 2, 2], 4), { rate: 1, length: 16, notes: [[0, 0, 8, 0.9, 1], [8, 2, 8, 0.9, 1]] });
});

test('a line, the harmony under it, and the newer kits and basses do not come as a set', () => {
	const count = { all: 0, line: 0, nocturne: 0, both: 0, whole: 0 };
	const beds = new Set();
	for (let i = 0; i < 1600; i++) {
		const c = generateComposition(i * 31 + 7, STYLE_ORDER[i % STYLE_ORDER.length], BASES[i % 4]);
		const line = c.layers.some((l) => l.role === 'arp');
		const nocturne = c.mood === 'nocturne';
		count.all++;
		if (line) count.line++;
		if (nocturne) count.nocturne++;
		if (nocturne) for (const l of c.layers) if (l.role === 'chords') beds.add(l.engine);
		if (!line || !nocturne) continue;
		count.both++;
		if (c.layers.some((l) => l.params.style === 'tunnel' || l.params.model === 'haze')) count.whole++;
	}
	const [alone, together] = [count.nocturne / count.all, count.both / count.line];
	assert.ok(Math.abs(alone - together) < 0.06, `${alone} of all, ${together} of those with a line`);
	assert.ok(count.whole / count.line < 0.08, JSON.stringify(count));
	assert.ok(beds.size > 4, [...beds].join());
});

test('a new bass or line keeps to what the bass stood on, and a harmony by hand is heard', () => {
	let kept = 0;
	for (let i = 0; i < 300; i++) {
		const c = generateComposition(i * 91 + 4, 'techno', 48);
		const bass = c.layers.find((l) => l.role === 'bass');
		const moves = bass && movesIn(bass.pattern, c.meter, c.palette.length);
		if (!moves) continue;
		kept++;
		const next = generatePattern(c, bass, new Rng(i));
		assert.ok(new Set(next.notes.map((x) => x[1])).size > 1);
		assert.equal(next.length / next.rate / c.meter % 1, 0);
	}
	assert.ok(kept > 40, `${kept}`);
	const c = generateComposition(4, 'house', 48);
	letHarmonyMove(c);
	assert.ok(c.layers.every((l) => !l.follow));
	c.harmony = [0, 1];
	letHarmonyMove(c);
	assert.deepEqual(c.layers.filter((l) => l.follow).map((l) => l.role), ['bass']);
});

test('shadows show every row a harmony takes a note to', () => {
	const bar = { rate: 4, length: 16, notes: [[0, 2, 16, 0.8, 1]] };
	assert.deepEqual(shadows(bar, [0], 4), []);
	const [one] = shadows(bar, [0, 0, 3, -1], 4);
	assert.deepEqual(one.shifts, [0, 3, -1]);
	assert.deepEqual([0, 1, 2, 3, 4].map(one.now), [0, 0, 3, -1, 0]);
	// A loop as long as the harmony has one place for each note.
	const long = shadows({ rate: 1, length: 8, notes: [[0, 0, 4, 0.8, 1], [4, 0, 4, 0.8, 1]] }, [0, 5], 4);
	assert.deepEqual(long.map((x) => x.shifts), [[0], [5]]);
});

// The rows of a layer that sound at a beat.
const soundingAt = ({ pattern: { rate, length, notes } }, beat) => notes.filter(([at, , len]) => [0, length].some((turn) => (beat * rate) % length + turn >= at && (beat * rate) % length + turn < at + len)).map((x) => x[1]);
const centsIn = (c, row) => 1200 * Math.log2(indexValue(c.palette, row));
// How the notes of a line stand over the bass and beside the bed, for 32 bars.
function standing(c, line) {
	const bass = c.layers.find((l) => l.role === 'bass');
	const beds = c.layers.filter((l) => l.role === 'chords' || l.role === 'drone');
	const out = { all: 0, fit: 0, off: 0, rub: 0 };
	let ground = 0;
	for (let from = 0; from / line.pattern.rate < 32 * c.meter; from += line.pattern.length) {
		for (const [s, row] of line.pattern.notes) {
			const beat = (from + s) / line.pattern.rate + 1e-6;
			ground = bass ? Math.min(...soundingAt(bass, beat), Infinity) : 0;
			if (ground === Infinity) continue;
			const fit = sits(centsIn(c, row) - centsIn(c, ground));
			out.all++;
			out.fit += fit;
			if (fit < 0.5) out.off++;
			if (beds.some((l) => soundingAt(l, beat).some((r) => rubs(centsIn(c, row) - centsIn(c, r))))) out.rub++;
		}
	}
	return out;
}

test('a line belongs to the bass and the bed under it, and says something twice', () => {
	const sum = (version) => {
		const all = { all: 0, fit: 0, off: 0, rub: 0 };
		for (let i = 0; i < 500; i++) {
			const c = generateComposition(i * 389 + 6, i % 2 ? 'house' : null, BASES[i % 4], version);
			for (const line of c.layers.filter((l) => l.role === 'arp')) {
				const one = standing(c, line);
				for (const key in all) all[key] += one[key];
				if (version === 10) continue;
				const { length, rate, notes } = line.pattern;
				const bar = c.meter * rate;
				assert.equal(length % bar, 0, 'whole bars');
				assert.ok(notes.length >= 4);
			}
			if (version === 10) continue;
			const line = c.layers.find((l) => l.role === 'arp');
			if (!line) continue;
			assert.ok(new Set(line.pattern.notes.map((x) => x[1])).size > 2, 'more than two tones');
			// The rhythm of one half is nearly that of the other.
			const on = new Set(line.pattern.notes.map((x) => x[0]));
			const same = [...on].filter((s) => on.has((s + line.pattern.length / 2) % line.pattern.length)).length / on.size;
			told.push(same);
		}
		return { fit: all.fit / all.all, off: all.off / all.all, rub: all.rub / all.all };
	};
	const told = [];
	const [before, now] = [10, 11].map(sum);
	assert.ok(now.fit > before.fit + 0.02, `${before.fit} ${now.fit}`);
	assert.ok(now.off < 0.03 && now.rub < 0.03, JSON.stringify(now));
	assert.ok(told.reduce((a, b) => a + b, 0) / told.length > 0.8);
});

test('a line by hand, or over a bass or a bed that was kept, is written for what is there', () => {
	const all = { all: 0, off: 0, rub: 0 };
	const add = (one) => Object.keys(all).forEach((key) => (all[key] += one[key]));
	for (let i = 0; i < 160; i++) {
		const now = generateComposition(i * 53 + 8, 'techno', 48);
		const line = now.layers.find((l) => l.role === 'arp');
		if (!line) continue;
		add(standing(now, { ...line, pattern: generatePattern(now, line, new Rng(i)) }));
		const locks = new Locks();
		const bass = now.layers.find((l) => l.role === 'bass');
		const bed = now.layers.find((l) => l.role === 'chords');
		for (const l of i % 2 ? [bass] : [bass, bed]) if (l) locks.lock('notes', l.id);
		locks.lock('mood');
		const { comp } = keepLocked(generateComposition(i * 59 + 1, 'techno', 48), now, locks);
		for (const l of comp.layers.filter((x) => x.role === 'arp')) add(standing(comp, l));
	}
	assert.ok(all.all > 5000 && all.off / all.all < 0.05 && all.rub / all.all < 0.06, JSON.stringify(all));
});

test('no two lines tell the same tune', () => {
	const tunes = new Map();
	const whole = new Set();
	let lines = 0;
	for (let i = 0; i < 700; i++) {
		const c = generateComposition(i * 41 + 9, 'techno', 48);
		const line = c.layers.find((l) => l.role === 'arp');
		if (!line) continue;
		lines++;
		const { notes, length } = line.pattern;
		const low = Math.min(...notes.map((x) => x[1]));
		const tune = `${length} ${notes.map((x) => x[1] - low).join()}`;
		tunes.set(tune, (tunes.get(tune) || 0) + 1);
		whole.add(`${length} ${notes.map((x) => `${x[0]}:${x[1] - low}`).join()}`);
		assert.ok(notes.length >= 4 && notes.every((x) => x[0] < length), tune);
	}
	assert.ok(lines > 300 && tunes.size / lines > 0.8, `${tunes.size} of ${lines}`);
	assert.ok(whole.size / lines > 0.98, `${whole.size} of ${lines}`);
});

test('a surprise is sparse, and nothing in it is struck', () => {
	const struck = new Set(['pluck', 'keys', 'strings']);
	const tuned = new Set(['glass', 'wood', 'metal', 'water', 'electric', 'skin', 'dust']);
	const rates = [];
	for (let i = 0; i < 420; i++) {
		const c = generateComposition(i * 977 + 5, STYLE_ORDER[i % STYLE_ORDER.length], BASES[i % 4]);
		const bpm = tempoBpm(c.tempo, c.base);
		let rate = 0;
		for (const l of c.layers) {
			assert.ok(!struck.has(l.engine), `${l.engine} in ${c.style}`);
			if (l.role === 'arp') assert.equal(l.engine, 'saws');
			if (l.engine === 'bells') assert.equal(l.params.exciter, 'bow');
			if (l.engine === 'perc') assert.ok(!tuned.has(l.params.kit), l.params.kit);
			const names = l.engine === 'drums' ? drumRows(l.params.style) : null;
			if (names) for (const n of l.pattern.notes) assert.ok(!['tom', 'block', 'ping', 'conga', 'metal', 'anvil', 'pin'].includes(names[n[1]]), names[n[1]]);
			if (['drums', 'perc', 'bass', 'rattle'].includes(l.engine) || l.role === 'arp') continue;
			const minutes = l.pattern.length / l.pattern.rate / bpm;
			const starts = [...new Set(l.pattern.notes.map((n) => n[0]))].sort((a, b) => a - b);
			let playing = 0;
			for (let s = 0; s < c.form.count; s++) playing += l.sections === -1 || (l.sections >> s) & 1 ? 1 / c.form.count : 0;
			rate += (starts.length / minutes) * playing;
			if (l.role !== 'melody') continue;
			// The notes come one at a time, and rest for a third of the song.
			assert.equal(starts.length, l.pattern.notes.length);
			for (let k = 1; k < starts.length; k++) assert.ok(((starts[k] - starts[k - 1]) / l.pattern.rate) * (60 / bpm) > 1.5, `${c.style} ${l.engine} notes too close`);
			assert.ok(playing < 0.76, `${c.style} notes ${playing}`);
		}
		rates.push(rate);
	}
	rates.sort((a, b) => a - b);
	assert.ok(rates[210] < 16, `median ${rates[210]}`);
	assert.ok(rates[378] < 26, `nine in ten ${rates[378]}`);
});

test('with drums, sections differ and something changes at nearly every line', () => {
	let lines = 0;
	let changed = 0;
	for (let i = 0; i < 200; i++) {
		const c = generateComposition(i * 31 + 7, 'seeker', 42);
		const at = (s) => c.layers.map((l) => (l.sections >> s) & 1).join('');
		assert.ok(c.form.count >= 4);
		for (let s = 1; s < c.form.count; s++) {
			lines++;
			if (at(s) !== at(s - 1)) changed++;
		}
		// The first has the drums and the sub.
		for (const role of ['drums', 'bass', 'drone']) assert.ok(c.layers.some((l) => l.role === role && l.sections & 1), role);
	}
	assert.ok(changed / lines > 0.95, `${changed} of ${lines}`);
});

test('some songs are dark and some are not, and the light ones have nothing that haunts', () => {
	const light = new Set(['open', 'amber', 'clear', 'fifths']);
	for (const [style, least, most] of [['seeker', 0.45, 0.7], ['deep', 0.35, 0.62], ['ambient', 0.25, 0.5]]) {
		let lit = 0;
		for (let i = 0; i < 600; i++) {
			const c = generateComposition(i * 911 + 1, style, BASES[i % 4]);
			if (!['open', 'amber', 'clear'].includes(c.mood)) {
				if (light.has(c.mood)) lit += 0.5;
				continue;
			}
			lit++;
			for (const l of c.layers) assert.ok(!['omen', 'call'].includes(l.engine), `${l.engine} in a light ${style}`);
			assert.ok(c.space.far <= 0.6 && c.space.tide <= 0.35);
			// The ground never brings a third of its own.
			for (const l of c.layers) if (l.role === 'drone') for (const x of l.pattern.notes) assert.ok(![5, 19].includes(c.palette[((x[1] % c.palette.length) + c.palette.length) % c.palette.length]));
		}
		assert.ok(lit / 600 > least && lit / 600 < most, `${style}: ${lit} of 600`);
	}
	// Asked for version 6, none of them is.
	for (let i = 0; i < 300; i++) assert.ok(!['open', 'amber', 'clear'].includes(generateComposition(i, null, 42, 6).mood));
});

test('a new pattern for the loose half of a kit brings no second kick', () => {
	let seen = 0;
	for (let i = 0; i < 120; i++) {
		const c = generateComposition(i * 53 + 1, null, 42);
		const kits = c.layers.filter((l) => l.engine === 'drums');
		if (kits.length < 2) continue;
		seen++;
		assert.ok(kits[0].pattern.notes.some((n) => n[1] === 0), c.style);
		const { notes } = generatePattern(c, kits[1]);
		assert.ok(notes.length && notes.every((n) => n[1] !== 0), c.style);
	}
	assert.ok(seen > 20, `${seen} songs with a split kit`);
});

test('every pitch is a harmonic of the base', () => {
	for (let i = 0; i < 200; i++) {
		const c = generateComposition(i * 13, null, BASES[i % 4]);
		for (const l of c.layers) for (const [, row] of l.pattern.notes) {
			const [, den] = indexRatio(c.palette, row);
			assert.equal(Math.log2(den) % 1, 0);
		}
	}
});

test('every table a song asks for can be made', () => {
	const ids = new Set();
	for (let i = 0; i < 60; i++) for (const id of neededSources(generateComposition(i * 3))) ids.add(id);
	for (const id of [...ids].slice(0, 12)) assert.ok(makeSource(id, 48000)?.data.length, id);
});

// The page's own modules need a browser to run, but not to be read: this finds typing
// mistakes and imports that lead nowhere.
test('every module of the page can be read and finds its imports', async () => {
	const root = new URL('../', import.meta.url);
	const files = ['js', 'worklet'].flatMap((dir) => readdirSync(new URL(dir, root), { recursive: true }).map((f) => `${dir}/${f}`)).filter((f) => f.endsWith('.js'));
	assert.ok(files.length > 40);
	for (const file of files) {
		// The entry starts the whole page as it is imported, so it is only read.
		if (file === 'js/main.js') {
			execFileSync(process.execPath, ['--check', fileURLToPath(new URL(file, root))]);
			continue;
		}
		await import(new URL(file, root)).catch((error) => {
			if (error instanceof SyntaxError || error.code === 'ERR_MODULE_NOT_FOUND') assert.fail(`${file}: ${error.message}`);
		});
	}
});

test('varying a pattern never hides a note under a longer one or cuts a held one short', () => {
	const inside = (notes) => notes.some((a) => notes.some((b) => a !== b && a[1] === b[1] && b[0] > a[0] && b[0] < a[0] + a[2]));
	const steps = (notes) => new Set(notes.flatMap((x) => Array.from({ length: x[2] }, (_, i) => x[0] + i))).size;
	for (let seed = 1; seed <= 120; seed++) {
		const comp = generateComposition(seed * 31 + 5, null, 48);
		const rng = new Rng(seed);
		for (const layer of comp.layers) {
			if (inside(layer.pattern.notes)) continue;
			for (let i = 0; i < 6; i++) layer.pattern = evolvePattern(comp, layer, rng);
			assert.ok(!inside(layer.pattern.notes), `${layer.engine} of song ${seed}`);
		}
		// One note held through the whole loop, on instruments that play one at a time,
		// may be parted into several, but the loop stays full.
		for (const engine of ['rattle', 'bass', 'line']) {
			const layer = { ...comp.layers[0], engine, role: engine === 'line' ? 'melody' : engine, pattern: { rate: 1, length: 16, notes: [[0, 0, 16, 0.8, 1]] } };
			for (let i = 0; i < 4; i++) {
				layer.pattern = evolvePattern(comp, layer, rng);
				assert.equal(steps(layer.pattern.notes), 16, `${engine} of song ${seed}: ${JSON.stringify(layer.pattern.notes)}`);
			}
		}
	}
});

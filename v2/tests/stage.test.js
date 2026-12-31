// Performing on top of a song: nothing of it is heard until it is used, nothing clicks,
// and everything comes back.

import test from 'node:test';
import assert from 'node:assert/strict';
import { Studio, songMessages } from '../worklet/dsp/studio.js';
import { Sweep, KEYS } from '../worklet/dsp/stage.js';
import { generateComposition } from '../js/generate.js';
import { makeSource, neededSources } from '../js/audio/sources.js';
import { weighKeys } from '../js/audio/hit.js';
import { drawSound, keysOf, tonesOf, turnsOf, COLUMNS, ROWS, Performance } from '../js/perform.js';
import { tempoBpm } from '../js/tuning.js';
import { indexFrequency, isHarmonicRate } from '../js/tuning.js';
import { Rng } from '../js/rng.js';

const SR = 48000;
const B = 128;

// Always the same songs, whatever the newest generator makes of these seeds.
const VERSION = 8;
const songs = new Map();
function song(seed) {
	if (!songs.has(seed)) {
		const comp = generateComposition(seed, null, 48, VERSION);
		songs.set(seed, { comp, sources: new Map(neededSources(comp).map((id) => [id, makeSource(id, SR)])) });
	}
	return songs.get(seed);
}

function render({ comp, sources }, seconds, act) {
	const studio = new Studio(SR, { sources, quality: 2 });
	for (const msg of songMessages(comp)) studio.handle(msg);
	studio.handle({ type: 'play' });
	const blocks = Math.floor((seconds * SR) / B);
	const out = [new Float32Array(blocks * B), new Float32Array(blocks * B)];
	const [l, r] = [new Float32Array(B), new Float32Array(B)];
	for (let b = 0; b < blocks; b++) {
		act?.(studio, b);
		studio.render(l, r, B);
		out[0].set(l, b * B);
		out[1].set(r, b * B);
	}
	return { out, studio };
}

const level = (x, from, to) => {
	let sum = 0;
	for (let i = from * SR; i < to * SR; i++) sum += x[i] ** 2;
	return 10 * Math.log10(sum / ((to - from) * SR) + 1e-14);
};

test('a stage nobody touches changes no sample', () => {
	const s = song(3);
	const plain = render(s, 3).out;
	const staged = render(s, 3, (studio, b) => b === 0 && studio.handle({ type: 'stage-gains', gains: s.comp.layers.map(() => 1) })).out;
	assert.deepEqual(staged, plain);
	assert.equal(render(s, 0.1, (studio) => studio.handle({ type: 'stage-off' })).studio.console.stage, null, 'nothing is made only to be turned off');
});

test('muted layers fall silent and play on: let back in, they sound as before', () => {
	const s = song(5);
	const { out: plain } = render(s, 6);
	const { out } = render(s, 6, (studio, b) => {
		if (b === 100) studio.handle({ type: 'stage-gains', gains: s.comp.layers.map(() => 0) });
		if (b === 1200) studio.handle({ type: 'stage-off' });
	});
	assert.ok(level(out[0], 2.4, 3) < level(plain[0], 2.4, 3) - 30, 'silence but for what still rings');
	assert.ok(Math.abs(level(out[0], 4, 6) - level(plain[0], 4, 6)) < 1.5, 'back at once');
});

test('a kick that is muted makes no room for itself', () => {
	const s = song(5);
	const kick = s.comp.layers.findIndex((l) => l.engine === 'drums' && l.pattern.notes.some((x) => x[1] === 0));
	const { studio } = render(s, 2, (st, b) => b === 10 && st.handle({ type: 'stage-gains', gains: s.comp.layers.map((_, i) => (i === kick ? 0 : 1)) }));
	assert.ok(Math.max(...studio.console.cut) < 1e-3);
	assert.equal(studio.song.low.yields, 0);
});

test('the filter is nothing in the middle, takes the right side away, and lets go without a click', () => {
	for (const side of [-1, 1]) {
		for (const hz of [80, 1000, 6000]) {
			const f = new Sweep(SR);
			const n = SR / B;
			const x = new Float32Array(B);
			const y = new Float32Array(B);
			const out = new Float32Array(n * B);
			let sharpest = 0;
			for (let b = 0; b < n; b++) {
				if (b === 60) f.target = side;
				if (b === 200) f.target = 0;
				for (let i = 0; i < B; i++) x[i] = y[i] = Math.sin((2 * Math.PI * hz * (b * B + i)) / SR);
				const want = x.slice();
				f.process(x, y, B);
				if (b < 60 || b > 260) assert.deepEqual(x, want, `the ${side < 0 ? 'low' : 'high'}-pass is gone at ${hz} Hz`);
				assert.deepEqual(x, y);
				out.set(x, b * B);
			}
			const gone = side < 0 ? hz > 500 : hz < 3000;
			const held = Math.max(...out.subarray(150 * B, 200 * B).map(Math.abs));
			assert.ok(gone ? held < 0.05 : held > 0.5, `${side} at ${hz} Hz: ${held}`);
			// A click is a jump the tone itself never makes.
			for (let i = 2; i < out.length; i++) sharpest = Math.max(sharpest, Math.abs(out[i] - 2 * out[i - 1] + out[i - 2]));
			const own = (2 * Math.PI * hz) / SR;
			assert.ok(sharpest < own * own * 1.6 + 0.004, `${side} at ${hz} Hz: ${sharpest} against ${own * own}`);
		}
	}
});

test('throws are heard while they are held, and end', () => {
	const s = song(5);
	const { out: plain } = render(s, 5);
	for (const part of ['space', 'echo']) {
		const { out, studio } = render(s, 5, (st, b) => {
			if (b === 50) st.handle({ type: 'stage', index: -1, [part]: 1 });
			if (b === 700) st.handle({ type: 'stage', index: -1, [part]: 0 });
		});
		let sum = 0;
		for (let i = SR; i < 1.8 * SR; i++) sum += (out[0][i] - plain[0][i]) ** 2;
		assert.ok(10 * Math.log10(sum / (0.8 * SR)) > level(plain[0], 1, 1.8) - 20, `${part} is heard`);
		assert.equal(studio.console.stage.send(0, part), 0);
	}
});

test('the keys: six tones of the song in four octaves, all in tune', () => {
	for (let seed = 1; seed <= 40; seed++) {
		const comp = generateComposition(seed, null, [48, 42, 36, 32][seed % 4]);
		const keys = keysOf(comp);
		assert.equal(keys.length, COLUMNS * ROWS);
		assert.equal(tonesOf(comp)[0], 0, 'each row starts on the tone the song stands on');
		const hz = keys.map((k) => indexFrequency(comp.palette, k.index, comp.root, comp.base));
		assert.equal(hz[0], comp.base * 2);
		for (let i = 0; i < 18; i++) assert.ok(Math.abs(hz[i + 6] / hz[i] - 2) < 1e-9, 'a row up is an octave');
		for (let i = 0; i < 24; i++) {
			if (i % 6) assert.ok(hz[i] > hz[i - 1]);
			assert.ok(isHarmonicRate(hz[i], comp.base), `${hz[i]}`);
		}
	}
});

test('every sound under the keys answers quickly, at one level, and stops', () => {
	const s = song(12);
	const keys = keysOf(s.comp);
	const seen = new Set();
	for (let seed = 1; seen.size < 8 && seed < 200; seed++) {
		const sound = drawSound(new Rng(seed));
		if (seen.has(sound.engine)) continue;
		seen.add(sound.engine);
		Object.assign(sound, weighKeys(sound));
		const quiet = { ...s, comp: { ...s.comp, layers: [] } };
		const { out, studio } = render(quiet, 9, (st, b) => {
			if (b === 0) st.handle({ type: 'stage-keys', ...sound, level: 1 });
			if (b === 20) st.handle({ type: 'stage-note', on: true, index: keys[6].index, key: 1, vel: 0.8 });
			if (b === 20) assert.equal(st.song.notes.at(-1).layer, KEYS);
			if (b === 400) st.handle({ type: 'stage-note', on: false, key: 1 });
		});
		const heard = level(out[0], 0.3, 1);
		assert.ok(heard > -36 && heard < -12, `${sound.engine}: ${heard.toFixed(1)} dB`);
		assert.ok(level(out[0], 0.05, 0.3) > heard - 16, `${sound.engine} waits too long`);
		assert.ok(!studio.console.stage.keys.engine.busy, `${sound.engine} never ends`);
	}
	assert.equal(seen.size, 8);
});

test('a tap of a few milliseconds is a note, not silence', () => {
	const s = { comp: { ...song(12).comp, layers: [] }, sources: new Map() };
	for (let seed = 1; seed <= 24; seed++) {
		const sound = { ...drawSound(new Rng(seed)) };
		Object.assign(sound, weighKeys(sound));
		const { out, studio } = render(s, 3, (st, b) => {
			if (b === 0) st.handle({ type: 'stage-keys', ...sound, level: 0.8 });
			if (b === 10) st.handle({ type: 'stage-note', on: true, index: 0, key: 1 });
			if (b === 12) st.handle({ type: 'stage-note', on: false, key: 1 });
		});
		assert.ok(level(out[0], 0.1, 0.4) > -36, `${sound.engine}: ${level(out[0], 0.1, 0.4).toFixed(1)} dB`);
		assert.ok(level(out[0], 2.5, 3) < level(out[0], 0.1, 0.4) - 3, `${sound.engine} is let go`);
		assert.equal(studio.console.stage.keys.up.size + studio.console.stage.keys.young.size, 0);
	}
});

test('another sound takes over without a break in the old one', () => {
	const s = { comp: { ...song(12).comp, layers: [] }, sources: new Map() };
	const make = (seed, not) => {
		const sound = drawSound(new Rng(seed), not);
		return { type: 'stage-keys', ...sound, ...weighKeys(sound) };
	};
	const first = make(1);
	const { out, studio } = render(s, 2, (st, b) => {
		if (b === 0) st.handle(first);
		if (b === 10) st.handle({ type: 'stage-note', on: true, index: 0, key: 1 });
		if (b === 300) st.handle(make(2, first.engine));
	});
	assert.equal(studio.console.stage.keys.leaving.length, 0);
	assert.ok(level(out[0], 0.8, 0.9) > -60, 'it rings on for a moment');
	assert.ok(out[0].every(Number.isFinite));
});

test('basses stay out of what is thrown', () => {
	// A deep tone and a high one on one layer, thrown fully: only the high one is.
	const { studio } = render(song(5), 0.1, (st, b) => b === 0 && st.handle({ type: 'stage', index: 0, space: 1, echo: 1 }));
	const { stage } = studio.console;
	const through = (hz) => {
		const out = [0, 1, 2].map(() => new Float32Array(B));
		let most = 0;
		for (let b = 0; b < 400; b++) {
			for (const x of stage.tossed) for (let i = 0; i < B; i++) x[i] = Math.sin((2 * Math.PI * hz * (b * B + i)) / SR);
			stage.tossing = SR;
			out.forEach((x) => x.fill(0));
			stage.land(...out, B);
			if (b > 200) most = Math.max(most, ...out.map((x) => Math.max(...x)));
		}
		return 20 * Math.log10(most);
	};
	assert.ok(through(60) < -40 && through(120) < -20);
	assert.ok(through(1000) > -0.5);
});

// A performer in front of the real sound, hearing it a little late, as one does.
function perform({ comp, sources }, from, beats, act) {
	const studio = new Studio(SR, { sources, quality: 2 });
	for (const msg of songMessages(comp)) studio.handle(msg);
	studio.handle({ type: 'play' });
	studio.ctx.beat = from;
	const bpm = tempoBpm(comp.tempo, comp.base);
	const late = (0.06 * bpm) / 60;
	const audio = { bpm, stage: (msg) => studio.handle(msg), beatNow: () => (studio.ctx.playing ? Math.max(0, studio.ctx.beat - late) : null) };
	const performance = new Performance({ comp, audio, mixer: {} });
	const blocks = Math.floor((((beats * 60) / bpm) * SR) / B);
	const out = new Float32Array(blocks * B);
	const [l, r] = [new Float32Array(B), new Float32Array(B)];
	const at = [];
	const landed = [];
	for (let b = 0; b < blocks; b++) {
		act?.(performance, audio.beatNow(), studio);
		for (const x of performance.landed(audio.beatNow())) landed.push([...x, audio.beatNow()]);
		at.push(studio.ctx.beat);
		studio.render(l, r, B);
		studio.song.notes.length = 0;
		out.set(l, b * B);
	}
	const db = (a, z) => {
		const i = at.findIndex((x) => x >= a);
		const j = at.findIndex((x) => x >= z);
		let sum = 0;
		for (let k = i * B; k < j * B; k++) sum += out[k] ** 2;
		return 10 * Math.log10(sum / ((j - i) * B) + 1e-14);
	};
	return { db, landed, performance, studio };
}

// A song with a drop after a break: [song, the drop's beat].
function withDrop(seed) {
	const s = song(seed);
	const turns = turnsOf(s.comp);
	const k = turns.findIndex((x, i) => i > 0 && x === 'drop');
	return k < 0 ? null : [s, k * s.comp.form.bars * s.comp.meter];
}

// Holds a slider from one beat to another, on the way up all the while.
const sweep = (index, part, a, z, top = 0.7) => {
	let on = false;
	let done = false;
	return (performance, beat) => {
		if (!on && !done && beat >= a) {
			on = true;
			performance.grab(index, part);
		}
		if (on && beat < z) performance.hold(index, part, (top * (beat - a)) / (z - a));
		if (on && beat >= z) {
			on = false;
			done = true;
			performance.waits = performance.letGo(index, part);
		}
	};
};

test('a build-up lets go right on the drop, however early or late the finger does', () => {
	let tried = 0;
	for (let seed = 1; seed < 60 && tried < 3; seed++) {
		const found = withDrop(seed);
		if (!found) continue;
		const [s, drop] = found;
		const from = drop - 10;
		const plain = perform(s, from, 12);
		// Begun in the middle of its long notes, many a break is silent here.
		if (plain.db(drop - 0.6, drop - 0.2) < -40) continue;
		tried++;
		for (const end of [drop - 2, drop - 0.4, drop + 1.5]) {
			const { db, landed, performance, studio } = perform(s, from, 12, sweep(-1, 'filter', drop - 9, end));
			assert.equal(!!performance.waits, end < drop, `song ${seed}, let go at ${end - drop}`);
			// Until just before, the lows are held back; from the first hit everything is there.
			assert.ok(Math.abs(db(drop, drop + 0.5) - plain.db(drop, drop + 0.5)) < 1, `song ${seed}, let go at ${end - drop}: the first hit ${db(drop, drop + 0.5).toFixed(1)} against ${plain.db(drop, drop + 0.5).toFixed(1)} dB`);
			assert.ok(db(drop - 0.6, drop - 0.2) < plain.db(drop - 0.6, drop - 0.2) - 1, `song ${seed}, let go at ${end - drop}: still held before it`);
			assert.equal(landed.length, 1);
			assert.ok(landed[0][2] >= drop && landed[0][2] < drop + 0.05);
			assert.equal(performance.holds.size + studio.console.stage.ends.length, 0);
		}
	}
	assert.equal(tried, 3);
});

test('nothing waits for a drop that was not being built up to', () => {
	const [s, drop] = Array.from({ length: 40 }, (_, i) => withDrop(i + 1)).find(Boolean);
	const { meter } = s.comp;
	const cases = {
		'a short stab just before': [drop - 1.4, drop - 0.9, false],
		'let go long before': [drop - 9.5, drop - meter - 0.5, false],
		'a short hold, let go well before': [drop - 5, drop - 2.5, false],
	};
	for (const [name, [a, z, waits]] of Object.entries(cases)) {
		const { performance, studio, landed } = perform(s, drop - 10, 11, sweep(-1, 'echo', a, z));
		assert.equal(performance.waits, waits, name);
		assert.equal(landed.length + studio.console.stage.ends.length, 0, name);
	}
	// Taken up right before the drop, it is for the drop: it stays as long as it is held.
	const late = perform(s, drop - 4, 6, sweep(-1, 'filter', drop - 0.5, drop + 1.8));
	assert.equal(late.landed.length, 0);
	assert.equal(late.performance.waits, false);
	// Brought back by hand: over when it is let go.
	const back = perform(s, drop - 10, 10, (p, beat) => {
		if (beat >= drop - 9 && !p.on) p.grab(0, 'filter'), (p.on = true);
		if (p.on && beat < drop - 1) p.hold(0, 'filter', beat < drop - 2 ? 0.8 : 0.1);
		if (p.on === true && beat >= drop - 1) (p.waits = p.letGo(0, 'filter')), (p.on = 'done');
	});
	assert.equal(back.performance.waits, false);
	// The song stops while something waits: it is over, too.
	const cut = perform(s, drop - 10, 9, sweep(-1, 'filter', drop - 9, drop - 1.5));
	assert.equal(cut.performance.waits, true);
	assert.deepEqual(cut.performance.halted(), [[-1, 'filter']]);
	assert.equal(cut.studio.console.stage.all.filter, 0);
	assert.equal(cut.studio.console.stage.ends.length, 0);
});

test('the filter comes before the effects of a layer, so their tails ring out untouched', () => {
	const found = Array.from({ length: 60 }, (_, i) => song(i + 1)).find(({ comp }) => comp.layers.some((l) => l.fx?.some((f) => f.type === 'smear') && l.sections === -1));
	const index = found.comp.layers.findIndex((l) => l.fx?.some((f) => f.type === 'smear') && l.sections === -1);
	const rough = (x) => x.reduce((sum, v, i) => sum + (i ? (v - x[i - 1]) ** 2 : 0), 0);
	const into = { open: 0, held: 0 };
	render(found, 6, (st, b) => {
		const { unit } = st.console.strips[index].fx[0];
		if (!unit.watched) {
			const { process } = unit;
			unit.watched = true;
			unit.process = function (L, ...rest) {
				if (st.block > 700 && st.block < 1100) into.open += rough(L);
				if (st.block > 1250 && st.block < 1650) into.held += rough(L);
				return process.call(this, L, ...rest);
			};
		}
		st.block = b;
		if (b === 1200) st.handle({ type: 'stage', index, filter: -1 });
	});
	assert.ok(into.open > 0 && into.held < into.open * 0.01, `${into.held} of ${into.open} reaches the effect`);
});

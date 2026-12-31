// Editing: notes picked and moved together, and rolling one thing at a time with every
// value it has had a step back.

import test from 'node:test';
import assert from 'node:assert/strict';
import { keyOf, moveNotes, removeNotes, repeatNotes, rollNotes } from '../js/notes.js';
import { readOne, writeOne, drawOne, canRoll } from '../js/roll.js';
import { Values } from '../js/trails.js';
import { generateComposition } from '../js/generate.js';
import { cleanComposition, cleanPattern } from '../js/state.js';
import { INSTRUMENTS, EFFECTS } from '../js/instruments.js';
import { pack } from '../js/share.js';
import { Rng } from '../js/rng.js';

const pattern = () => ({ rate: 4, length: 16, notes: [[0, 0, 2, 0.8, 1], [2, 2, 1, 0.8, 1], [4, 3, 4, 0.6, 1], [8, 1, 2, 0.8, 0.5], [12, 2, 2, 0.8, 1]] });
const at = (p) => p.notes.map((x) => x.slice(0, 3).join(':')).join(' ');

test('picked notes move together, stop together at an edge, and leave the rest alone', () => {
	const p = pattern();
	const picked = new Set(['2:2', '4:3']);
	assert.equal(at(moveNotes(p, picked, 1, 1)), '0:0:2 3:3:1 5:4:4 8:1:2 12:2:2');
	assert.equal(at(moveNotes(p, picked, -9, 0)), '0:0:2 0:2:1 2:3:4 8:1:2 12:2:2');
	assert.equal(at(moveNotes(p, picked, 99, 0)), '0:0:2 8:1:2 10:2:1 12:2:2 12:3:4');
	assert.deepEqual([...moveNotes(p, picked, 1, 1).picked], ['3:3', '5:4']);
	assert.equal(at(p), at(pattern()), 'the pattern itself is untouched');
	// Drums have only so many rows.
	assert.equal(at(moveNotes(p, picked, 0, 99, { drums: true })), '0:0:2 2:6:1 4:7:4 8:1:2 12:2:2');
	assert.equal(moveNotes(p, picked, 1, 1, { copy: true }).notes.length, 7);
});

test('a note that lands on others takes their place', () => {
	const p = { rate: 4, length: 16, notes: [[0, 0, 4, 0.8, 1], [6, 1, 1, 0.8, 1], [8, 1, 1, 0.8, 1], [12, 1, 1, 0.8, 1]] };
	assert.equal(at(moveNotes(p, new Set(['0:0']), 5, 1)), '5:1:4 12:1:1');
	const back = moveNotes(p, new Set(['0:0']), 0, 0);
	assert.equal(at(back), at(p), 'and drawn back they are there again');
});

test('repeating puts the same again on the next beat, as far as there is room', () => {
	const p = pattern();
	const twice = repeatNotes(p, new Set(['0:0', '2:2']));
	assert.equal(at(twice), '0:0:2 2:2:1 4:0:2 4:3:4 6:2:1 8:1:2 12:2:2');
	assert.deepEqual([...twice.picked], ['4:0', '6:2']);
	assert.equal(repeatNotes({ rate: 4, length: 16, notes: [[0, 0, 16, 0.8, 1]] }, new Set(['0:0'])), null);
	assert.equal(at(removeNotes(p, new Set(['0:0', '4:3']))), '2:2:1 8:1:2 12:2:2');
});

test('rolled notes keep their rhythm, drums their drum, and nothing is doubled', () => {
	const rng = new Rng(4);
	for (let i = 0; i < 300; i++) {
		const p = pattern();
		const picked = new Set(p.notes.filter(() => rng.chance(0.6)).map(keyOf));
		for (const drums of [false, true]) {
			const out = rollNotes(p, picked, rng, { drums, rows: p.notes.map((x) => x[1]) });
			assert.equal(out.picked.size, picked.size);
			assert.equal(new Set(out.notes.map(keyOf)).size, p.notes.length);
			assert.deepEqual(cleanPattern({ ...p, notes: out.notes }, drums).notes, out.notes);
			const kind = drums ? 1 : 0;
			assert.deepEqual(out.notes.map((x) => x[kind]).sort(), p.notes.map((x) => x[kind]).sort());
			for (const x of p.notes) if (!picked.has(keyOf(x))) assert.ok(out.notes.some((y) => keyOf(y) === keyOf(x)));
		}
	}
});

const canon = (comp) => JSON.stringify(cleanComposition(JSON.parse(JSON.stringify(comp))));

test('one thing rolled changes, fits the song, and goes back exactly', () => {
	for (let seed = 1; seed <= 10; seed++) {
		const comp = generateComposition(seed, null, [48, 42, 36, 32][seed % 4]);
		const rng = new Rng(seed);
		const things = ['tempo', 'root', 'mood', 'swing', 'meter', 'form', 'form.count', 'form.bars', 'form.ground', 'space', 'space.kind', 'space.size', 'echo', 'echo.time', 'echo.tone'].map((id) => [id, null]);
		for (const l of comp.layers) {
			for (const id of ['engine', 'rate', 'length', 'octave', 'fx', 'm:volume', 'm:pan', 'm:space', 'm:echo', 'm:gate']) things.push([id, l]);
			for (const p of INSTRUMENTS[l.engine].params) things.push([`p:${p.id}`, l]);
			for (const f of l.fx) for (const p of EFFECTS[f.type].params) things.push([`fx:${f.type}:${p.id}`, l]);
			if (l.engine === 'drums') for (let row = 0; row < 8; row++) things.push([`row:${row}`, l]);
		}
		for (const [id, layer] of things) {
			if (!canRoll(id, layer)) continue;
			const before = canon(comp);
			const was = readOne(comp, id, layer);
			const next = drawOne(comp, id, layer, rng);
			assert.equal(canon(comp), before, `drawing ${id} touches nothing`);
			if (next === undefined && id === 'engine') continue;
			assert.notEqual(next, undefined, `${id} of song ${seed} has nothing else`);
			writeOne(comp, id, layer, next);
			assert.notEqual(canon(comp), before, `${id} of song ${seed} changes`);
			assert.ok(pack(cleanComposition(comp)), 'and can be shared');
			writeOne(comp, id, layer, was);
			assert.equal(canon(comp), before, `${id} of song ${seed} goes back`);
		}
	}
});

test('a trail steps back to what was there a moment ago, and loses nothing on the way', () => {
	const v = new Values();
	assert.deepEqual(v.place('tempo', null, 'a'), { back: false, on: false });
	assert.equal(v.step('tempo', null, 'a', -1), null);
	v.add('tempo', null, 'a', 'b');
	v.add('tempo', null, 'b', 'c');
	assert.equal(v.step('tempo', null, 'c', -1), 'b');
	// Rolled from the middle: back is where it was rolled from.
	v.add('tempo', null, 'b', 'd');
	assert.equal(v.step('tempo', null, 'd', -1), 'b');
	assert.equal(v.step('tempo', null, 'b', 1), 'd');
	assert.equal(v.step('tempo', null, 'd', 1), 'c');
	// Turned by hand: that is a step as well.
	assert.deepEqual(v.place('tempo', null, 'x'), { back: true, on: false });
	assert.equal(v.step('tempo', null, 'x', -1), 'c');
	assert.equal(v.step('tempo', null, 'c', 1), 'x');
	v.add('p:tone', 'l1', '1', '2');
	v.follow([['l1', 'l2']]);
	v.songChanged();
	assert.deepEqual(v.place('tempo', null, 'x'), { back: false, on: false });
	assert.equal(v.step('p:tone', 'l2', '2', -1), '1');
	for (let i = 0; i < 200; i++) v.add('p:tone', 'l1', String(i + 2), String(i + 3));
	assert.ok(v.trails.get('l1/p:tone').list.length <= 60);
	assert.equal(v.step('p:tone', 'l1', '202', -1), '201');
});

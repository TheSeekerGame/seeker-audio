// The pieces of a drum kit, and locks: what a listener keeps while everything else is new.

import test from 'node:test';
import assert from 'node:assert/strict';
import { song, render, SR } from './helpers.js';
import { cleanComposition, clone, audibleLayers } from '../js/state.js';
import { generateComposition } from '../js/generate.js';
import { encode, encodeStored, decode, pack } from '../js/share.js';
import { mixKey } from '../js/audio/automix.js';
import { hitLoudness, weighPiece, anotherPiece, hitPicture, hitDistance } from '../js/audio/hit.js';
import { rollSound, setPiece, pieceOf, soundOf, heldPiece, heardRows, releaseHold, OWN_SOUND } from '../js/pieces.js';
import { Trails } from '../js/trails.js';
import { Locks, keepLocked, drawSong, keepNotes, keepSound, refitPattern } from '../js/locks.js';
import { DRUM_KIT_ROWS, instrumentDefaults } from '../js/instruments.js';
import { Rng } from '../js/rng.js';

const bare = (comp) => JSON.stringify(comp, (k, v) => (k === 'id' || k === 'origin' || k === 'outdated' ? undefined : v));
const energy = ({ L, R }, from = 0, to = L.length) => {
	let sum = 0;
	for (let i = from; i < to; i++) sum += L[i] ** 2 + R[i] ** 2;
	return sum;
};
// Kick on one, snare on two, hats between.
const kit = (more = {}) => song([{ engine: 'drums', role: 'drums', pattern: { rate: 4, length: 16, notes: [[0, 0, 1, 0.9, 1], [8, 1, 1, 0.9, 1], [4, 3, 1, 0.9, 1], [12, 3, 1, 0.9, 1]] }, params: { ...instrumentDefaults('drums'), style: 'techno' }, ...more }], { tempo: [4, 7] });

test('a kit without changed pieces has no trace of them', async () => {
	const comp = kit();
	assert.ok(!('pieces' in comp.layers[0]));
	setPiece(comp.layers[0], 1, { volume: 0.5 });
	assert.ok(comp.layers[0].pieces[1]);
	setPiece(comp.layers[0], 1, { volume: 0.75 });
	assert.ok(!('pieces' in comp.layers[0]));
	assert.equal(pack(comp)[11][0].length, 15);
});

test('changed pieces travel in links and in storage', async () => {
	const rng = new Rng(4);
	for (const base of [cleanComposition(generateComposition(8, 'techno', 48)), cleanComposition(generateComposition(8, 'seeker', 42, 6)), kit()]) {
		const layer = base.layers.find((l) => l.engine === 'drums');
		for (let row = 0; row < 8; row += 2) setPiece(layer, row, { ...rollSound(row, rng), trim: 1.37, tone: -0.4, length: 0.25 });
		setPiece(layer, 3, { mute: true });
		setPiece(layer, 5, { ...heldPiece(layer, 5), volume: 0.31, snap: 1 });
		const comp = cleanComposition(base);
		assert.equal(Object.keys(comp.layers.find((l) => l.engine === 'drums').pieces).length, 6);
		assert.equal(bare(await decode(await encode(comp))), bare(comp));
		assert.equal(bare(await decode(await encodeStored(comp))), bare(comp));
	}
});

test('nothing in a link can put a hat where the kick is', () => {
	const c = kit({ pieces: { 0: { kit: 'club', part: 3, seed: 1e9, trim: 'x', tone: 9, hold: { tone: 7, orbit: 3 } }, 1: { kit: 'club', part: 0 }, 2: { kit: 'no such', seed: 4 }, 9: { mute: true } } });
	const { pieces } = c.layers[0];
	assert.deepEqual(Object.keys(pieces), ['0', '1']);
	assert.equal(pieces[0].part, 0);
	assert.equal(pieces[1].part, 1);
	assert.ok(pieces[0].tone === 1 && pieces[0].trim === 0 && pieces[0].seed === 65535 && pieces[0].hold.tone === 1 && !('orbit' in pieces[0].hold));
});

test('mute, solo, and level act on one piece alone', () => {
	const hear = (pieces) => render(kit({ pieces, space: 0 }), 1.9, { master: false });
	const beat = Math.round((render(kit(), 0.01).studio.song.samplesPerBeat));
	const at = (r, step) => energy(r, Math.round((step * beat) / 4), Math.round(((step + 2.5) * beat) / 4));
	const all = hear();
	assert.ok(at(all, 0) > 1 && at(all, 4) > 0.01 && at(all, 8) > 0.1);
	const noSnare = hear({ 1: { mute: true } });
	assert.ok(at(noSnare, 8) < at(all, 8) / 1000 && at(noSnare, 0) > at(all, 0) * 0.9);
	const noKick = hear({ 0: { mute: true } });
	assert.ok(at(noKick, 0) < at(all, 0) / 1000 && at(noKick, 8) > at(all, 8) * 0.9);
	const hats = hear({ 3: { solo: true, mute: true } });
	assert.ok(at(hats, 0) < at(all, 0) / 1000 && at(hats, 8) < at(all, 8) / 1000 && at(hats, 4) > 0.003, `${at(hats, 4)}`);
	for (const [row, step] of [[0, 0], [1, 8]]) {
		const soft = 10 * Math.log10(at(hear({ [row]: { volume: 0.375 } }), step) / at(all, step));
		assert.ok(soft < -9 && soft > -14, `row ${row}: ${soft.toFixed(1)} dB`);
	}
});

test('a piece alone silences the other layers, and nothing makes room for a muted kick', () => {
	const two = song([{ engine: 'drums', role: 'drums', pieces: { 3: { solo: true } } }, { engine: 'bass', role: 'bass' }, { engine: 'pad', role: 'drone', solo: true }]);
	assert.deepEqual(audibleLayers(two), [true, false, true]);
	assert.equal(heardRows(two.layers[0]), 8);
	assert.equal(heardRows(two.layers[1]), 255);
	const { studio } = render(kit({ pieces: { 0: { mute: true } } }), 0.5);
	assert.equal(studio.song.layers[0].hasKick, false);
});

test('the mix does not follow the faders and buttons of pieces, only their sound', () => {
	const plain = kit();
	const key = mixKey(plain);
	assert.equal(mixKey(kit({ pieces: { 1: { mute: true, volume: 0.2 } } })), key);
	assert.notEqual(mixKey(kit({ pieces: { 1: { kit: 'neuro', part: 1 } } })), key);
});

test('every piece found by rolling is sound, whole, and as loud as what it replaces', () => {
	const rng = new Rng(77);
	const params = { ...instrumentDefaults('drums'), style: 'seeker', depth: 0.4 };
	for (let row = 0; row < 8; row++) {
		const target = hitLoudness('drums', params, row, 0.85, { seconds: 0.5 });
		const seen = new Set();
		for (let i = 0; i < 14; i++) {
			const sound = rollSound(row, rng);
			assert.ok(DRUM_KIT_ROWS[sound.kit][sound.part]);
			seen.add(`${sound.kit} ${sound.part} ${sound.seed}`);
			const pieces = { [row]: { ...sound, trim: weighPiece(params, row, sound), volume: 0.75 } };
			const now = hitLoudness('drums', params, row, 0.85, { pieces, seconds: 0.5 });
			if (row) assert.ok(Math.abs(now - target) < 1, `${JSON.stringify(sound)}: ${now.toFixed(1)} for ${target.toFixed(1)}`);
			else assert.ok(now > -12 && now < 0, `${JSON.stringify(sound)}: ${now.toFixed(1)}`);
		}
		assert.ok(seen.size > 11);
	}
});

test('a trail leads back to every sound a piece has had', () => {
	const rng = new Rng(2);
	const [layer] = kit().layers;
	const trails = new Trails();
	const had = [soundOf(pieceOf(layer, 1))];
	trails.of(layer, 1);
	for (let i = 0; i < 30; i++) {
		setPiece(layer, 1, rollSound(1, rng, pieceOf(layer, 1)));
		trails.add(layer, 1);
		had.push(soundOf(pieceOf(layer, 1)));
	}
	const go = (dir) => {
		const sound = trails.step(layer, 1, dir);
		if (sound) setPiece(layer, 1, sound);
		return sound;
	};
	for (let i = 29; i >= 0; i--) {
		go(-1);
		assert.deepEqual(soundOf(pieceOf(layer, 1)), had[i]);
	}
	assert.equal(go(-1), null);
	for (let i = 0; i < 12; i++) go(1);
	// A knob turned on the way is still turned when it comes round again.
	setPiece(layer, 1, { tone: 0.5 });
	go(1);
	go(-1);
	assert.equal(pieceOf(layer, 1).tone, 0.5);
	// A new one goes to the end; the ones that lay ahead are still there.
	setPiece(layer, 1, rollSound(1, rng));
	trails.add(layer, 1);
	assert.deepEqual(trails.place(layer, 1), { at: 31, of: 32 });
});

test('locks cover what is under them, and come off the way they went on', () => {
	const locks = new Locks();
	locks.lock('p:tone', 'a');
	locks.lock('m:pan', 'a');
	assert.ok(locks.has('p:tone', 'a') && !locks.has('p:decay', 'a') && !locks.has('p:tone', 'b') && !locks.has('p:tone'));
	locks.lock('sound', 'a');
	assert.equal(locks.holding('p:decay', 'a'), 'sound');
	assert.equal(locks.set('a').size, 2);
	locks.lock('layer', 'a');
	assert.equal(locks.set('a').size, 1);
	for (const id of ['engine', 'piece:3', 'row:0', 'rate', 'octave', 'fx:slip:mix', 'm:volume', 'sections']) assert.equal(locks.holding(id, 'a'), 'layer', id);
	locks.unlock('p:decay', 'a');
	assert.equal(locks.set('a').size, 0);
	locks.lock('form.count');
	locks.lock('form');
	assert.ok(locks.has('meter') && locks.has('form.fills') && !locks.has('space.size'));
	const comp = generateComposition(3);
	locks.lock('notes', comp.layers[1].id);
	const again = new Locks();
	again.restore(JSON.parse(JSON.stringify(locks.saved(comp))), comp);
	assert.ok(again.has('row:2', comp.layers[1].id) && again.has('form.bars') && again.list(comp).length === 2);
});

test('a surprise keeps the song\'s locked settings and draws the rest', () => {
	const now = cleanComposition(generateComposition(21, 'seeker', 42));
	now.space.size = 0.13;
	now.master.volume = 0.4;
	const locks = new Locks();
	for (const id of ['tempo', 'mood', 'root', 'meter', 'form.count', 'space.size', 'echo', 'swing', 'master.volume']) locks.lock(id);
	const names = new Set();
	const others = new Set();
	for (let i = 0; i < 30; i++) {
		const { comp } = keepLocked(drawSong(null, 42, now, locks), now, locks);
		for (const id of ['tempo', 'palette', 'root', 'meter', 'echo', 'swing', 'master']) assert.deepEqual(comp[id], now[id], id);
		assert.equal(comp.form.count, now.form.count);
		assert.equal(comp.space.size, 0.13);
		assert.equal(comp.base, 42);
		names.add(comp.name);
		others.add(JSON.stringify(comp.layers.map((l) => l.pattern)));
	}
	assert.ok(names.size > 25 && others.size === 30);
});

test('what is locked about a layer is in the next song, whatever that song is', async () => {
	const all = ['layer', 'sound', 'notes', 'engine', 'fx', 'm:volume', 'octave', 'rate', 'length', 'sections', 'follow'];
	for (let i = 0; i < 220; i++) {
		const now = cleanComposition(generateComposition(i * 31 + 5, null, 48));
		const old = now.layers[i % now.layers.length];
		const id = i % 12 === 11 ? `p:${Object.keys(old.params)[i % Object.keys(old.params).length]}` : all[i % 12];
		const locks = new Locks();
		locks.lock(id, old.id);
		locks.lock('mood');
		const made = generateComposition(i * 97 + 2, null, 48);
		const { comp, moved } = keepLocked(made, now, locks);
		assert.equal(moved.length, 1);
		const layer = comp.layers.find((l) => l.id === moved[0][1]);
		const what = `${i} ${id} ${old.role} ${old.engine}`;
		assert.ok(layer && layer.id !== old.id && comp.layers.length <= 8, what);
		assert.equal(layer.role, old.role, what);
		if (['layer', 'sound', 'engine'].includes(id) || id.startsWith('p:')) assert.equal(layer.engine, old.engine, what);
		if (['layer', 'sound'].includes(id)) assert.deepEqual(layer.params, old.params, what);
		if (id.startsWith('p:')) assert.equal(layer.params[id.slice(2)], old.params[id.slice(2)], what);
		if (['layer', 'notes'].includes(id)) assert.deepEqual(layer.pattern, old.pattern, what);
		if (['layer', 'fx'].includes(id)) assert.deepEqual(layer.fx, old.fx, what);
		if (['layer', 'm:volume'].includes(id)) assert.equal(layer.volume, old.volume, what);
		if (id === 'rate' || id === 'length') assert.equal(layer.pattern[id], old.pattern[id], what);
		assert.equal(comp.layers.filter((l) => l.engine === 'drums' && l.pattern.notes.some((x) => x[1] === 0)).length < 2, true, what);
		// Fitting it again gives the same song, and its link brings it back.
		if (i % 5 === 0) {
			assert.equal(bare(keepLocked(made, now, locks).comp).length, bare(comp).length);
			assert.equal(bare(await decode(await encode(comp))), bare(comp), what);
		}
	}
});

test('a locked piece sounds the same in a new kit, and its notes can stay too', () => {
	const now = cleanComposition(generateComposition(9, 'techno', 48));
	const kick = now.layers.find((l) => l.engine === 'drums' && l.pattern.notes.some((x) => x[1] === 0));
	const locks = new Locks();
	locks.lock('piece:0', kick.id);
	locks.lock('row:3', kick.id);
	for (let i = 0; i < 25; i++) {
		const { comp, moved } = keepLocked(generateComposition(i, 'deep', 48), now, locks);
		const layer = comp.layers.find((l) => l.id === moved[0][1]);
		const before = hitLoudness('drums', kick.params, 0, 0.85, { pieces: kick.pieces, seconds: 0.4 });
		const after = hitLoudness('drums', layer.params, 0, 0.85, { pieces: layer.pieces, seconds: 0.4 });
		assert.ok(Math.abs(before - after) < 0.6, `${before} ${after}`);
		assert.equal(layer.pieces[0].kit, kick.params.style);
		const hats = (l) => l.pattern.notes.filter((x) => x[1] === 3);
		assert.deepEqual(hats(layer), hats(kick));
	}
	// Turning the kit's own knob takes hold of it again.
	const layer = clone(kick);
	setPiece(layer, 0, heldPiece(layer, 0));
	releaseHold(layer, 'decay');
	assert.ok(!('decay' in layer.pieces[0].hold) && 'tone' in layer.pieces[0].hold);
});

test('new sounds and patterns leave the locked parts of a layer alone', () => {
	const before = kit({ pieces: { 1: { kit: 'neuro', part: 1, seed: 5, trim: 2 } } }).layers[0];
	const locks = new Locks();
	for (const id of ['p:tone', 'piece:1', 'row:1']) locks.lock(id, before.id);
	const has = (id) => locks.has(id, before.id);
	const layer = clone(before);
	layer.params = { ...instrumentDefaults('drums'), style: 'soft', tone: 0.99, decay: 0.11 };
	delete layer.pieces;
	keepSound(layer, before, has);
	assert.equal(layer.params.tone, before.params.tone);
	assert.equal(layer.params.decay, 0.11);
	assert.deepEqual([layer.pieces[1].seed, layer.pieces[1].trim, layer.pieces[1].hold.decay], [5, 2, before.params.decay]);
	layer.pattern = { rate: 4, length: 12, notes: [[0, 0, 1, 0.9, 1], [3, 1, 1, 0.9, 1], [6, 3, 1, 0.9, 1]] };
	keepNotes(layer, before, has);
	assert.equal(layer.pattern.length, 16);
	assert.deepEqual(layer.pattern.notes.filter((x) => x[1] === 1).map((x) => x[0]), [8]);
	assert.deepEqual(layer.pattern.notes.filter((x) => x[1] === 0).map((x) => x[0]), [0, 12]);
	assert.deepEqual(refitPattern({ rate: 2, length: 4, notes: [[1, 0, 2, 0.8, 1]] }, 4, 16, true).notes.map((x) => [x[0], x[2]]), [[2, 4], [10, 4]]);
	assert.deepEqual(soundOf(pieceOf(layer, 0)), OWN_SOUND);
});

test('pieces can change while the song plays', () => {
	const comp = kit();
	const wild = kit({ pieces: { 0: { kit: 'neuro', part: 0, seed: 9 }, 1: { kit: 'seeker', part: 6, seed: 7, trim: 3 } } }).layers[0].pieces;
	const { L, R } = render(comp, 2, {
		each(studio, pos, when) {
			if (when !== 'before') return;
			if (pos === 128 * 100) studio.handle({ type: 'pieces', index: 0, pieces: wild, rows: 255 });
			if (pos === 128 * 300) studio.handle({ type: 'restart' });
			if (pos === 128 * 500) studio.handle({ type: 'pieces', index: 0, pieces: undefined, rows: 254 });
		},
	});
	let peak = 0;
	for (let i = 0; i < L.length; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
	assert.ok(peak > 0.1 && peak <= 1, String(peak));
	assert.ok(energy({ L, R }, 0, SR / 4) > 0);
});

test('another sound for a piece is plainly another, at the level of the kit', () => {
	const layer = generateComposition(3, 'seeker', 48).layers.find((l) => l.engine === 'drums');
	for (let row = 0; row < 8; row++) {
		const far = [];
		for (let seed = 1; seed <= 6; seed++) {
			const now = pieceOf(layer, row);
			const next = anotherPiece(layer.params, row, now, seed);
			assert.deepEqual(anotherPiece(layer.params, row, now, seed), next, 'the same seed, the same sound');
			const before = hitPicture(layer.params, row, now);
			setPiece(layer, row, next);
			far.push(hitDistance(before, hitPicture(layer.params, row, pieceOf(layer, row))));
		}
		assert.ok(Math.min(...far) > 2, `row ${row}: ${far.map((x) => x.toFixed(1))}`);
		assert.ok(far.sort((a, b) => a - b)[3] > 5, `row ${row}: ${far.map((x) => x.toFixed(1))}`);
	}
});

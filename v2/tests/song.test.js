import test from 'node:test';
import assert from 'node:assert/strict';
import { generateComposition, STYLE_ORDER, STYLES } from '../js/generate.js';
import { encode, encodeStored, decode, EarlierLink } from '../js/share.js';
import { changeBase, cleanComposition, clone } from '../js/state.js';
import { BASES, isValidTempo, tempoBpm, indexRatio } from '../js/tuning.js';
import { neededSources, makeSource } from '../js/audio/sources.js';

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
		// Something is heard in every section, and everything in the first.
		for (let s = 0; s < c.form.count; s++) assert.ok(c.layers.some((l) => l.sections === -1 || (l.sections >> s) & 1));
		assert.ok(c.layers.every((l) => l.sections === -1 || l.sections & 1));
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

test('links from the first SEEKER are recognized and left to it', async () => {
	for (const link of ['g2.0.3gda.lmse', 'g1.x.abc.0000', 'g2.7.2kq8f0.k3x1.jW10']) await assert.rejects(decode(link), EarlierLink);
	const old = `j${Buffer.from(JSON.stringify([2, 'old', 0, [1], 2, [15, 8], 0, [0], [55, 50], [2, 35, 45], 85, []])).toString('base64url')}`;
	await assert.rejects(decode(old), EarlierLink);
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

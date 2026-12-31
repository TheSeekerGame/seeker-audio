// Songs on very few harmonics, down to the fundamental alone.

import test from 'node:test';
import assert from 'node:assert/strict';
import { generateComposition, generateHarmony, generatePattern, evolvePattern } from '../js/generate.js';
import { changePalette, cleanComposition, clone } from '../js/state.js';
import { harmonyContext, buildChord } from '../js/harmony.js';
import { phrasePattern } from '../js/patterns.js';
import { pack, unpack } from '../js/share.js';
import { Rng } from '../js/rng.js';

const FEW = [[1], [1, 3], [1, 7], [1, 63]];

test('everything can be rolled on one or two harmonics', () => {
	for (const palette of FEW) {
		for (let seed = 1; seed <= 25; seed++) {
			const comp = changePalette(generateComposition(seed, null, 48), palette);
			const rng = new Rng(seed);
			assert.deepEqual(comp.palette, palette);
			assert.ok(comp.harmony.every(Number.isInteger));
			for (let i = 0; i < 4; i++) {
				const harmony = generateHarmony(comp, rng);
				assert.ok(harmony.length && harmony.every(Number.isInteger));
			}
			for (const layer of comp.layers) {
				assert.ok(generatePattern(comp, layer, rng).notes.length, layer.role);
				if (layer.pattern.notes.length) assert.ok(evolvePattern(comp, layer, rng).notes.length, layer.role);
			}
			const h = harmonyContext(palette, buildChord(palette, 0, 3, rng), 'seeker', rng);
			assert.ok(phrasePattern(h, rng).notes.every((x) => x.every(Number.isFinite)));
		}
	}
});

test('a link keeps a song on the fundamental alone', () => {
	for (const palette of FEW) {
		const comp = cleanComposition(clone(changePalette(generateComposition(5, null, 48), palette)));
		assert.deepEqual(unpack(pack(comp)).palette, palette);
	}
});

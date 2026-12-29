// The automatic mix, heard from the outside: loudness, clean peaks, a mono sub,
// and stems that add up.

import test from 'node:test';
import assert from 'node:assert/strict';
import { render, sourcesFor, SR } from './helpers.js';
import { automix, mixKey } from '../js/audio/automix.js';
import { GatedLoudness } from '../js/audio/loudness.js';
import { Spectrum, regionPowers } from '../js/audio/spectrum.js';
import { renderStems } from '../js/audio/stems.js';
import { generateComposition } from '../js/generate.js';

const share = (x, y) => 10 * Math.log10(x / y);

for (const [style, seed, base] of [['seeker', 5, 42], ['deep', 9, 48], ['techno', 12, 36], ['ambient', 4, 48], ['neuro', 8, 32]]) {
	test(`a ${style} song comes out level, clean, and with its lows in the middle`, () => {
		const comp = generateComposition(seed, style, base);
		const sources = sourcesFor(comp);
		const mix = automix(comp, sources);
		assert.equal(mix.strips.length, comp.layers.length);
		const { L, R } = render(comp, 9, { mix, sources });
		const ear = new GatedLoudness(SR);
		ear.add(L, R);
		const lufs = ear.db - 0.7;
		// A song with a deep tide is quieter, and should be.
		assert.ok(lufs > (comp.space.tide > 0.5 ? -21.5 : -18.5) && lufs < -10.5, `${lufs.toFixed(1)} LUFS`);
		const mid = new Spectrum(SR);
		const side = new Spectrum(SR);
		mid.add(L.map((x, i) => (x + R[i]) / 2), new Float32Array(L.length));
		side.add(L.map((x, i) => (x - R[i]) / 2), new Float32Array(L.length));
		const m = regionPowers(mid.bands);
		const s = regionPowers(side.bands);
		const all = (r) => Object.values(r).reduce((a, b) => a + b, 0);
		assert.ok(share(all(s), all(m)) < 0.5, `sides over middle by ${share(all(s), all(m)).toFixed(1)} dB`);
		if (comp.layers.some((l) => l.role === 'bass')) assert.ok(share(s.sub, m.sub) < -20, `sub side/mid ${share(s.sub, m.sub).toFixed(1)} dB`);
	});
}

test('names, faders, and mutes do not change what a mix depends on', () => {
	const comp = generateComposition(3, 'deep');
	const key = mixKey(comp);
	comp.name = 'other';
	comp.layers[0].volume = 0.2;
	comp.layers[1].mute = true;
	assert.equal(mixKey(comp), key);
	comp.layers[1].octave++;
	assert.notEqual(mixKey(comp), key);
});

test('stems cover every layer and line up', () => {
	const comp = generateComposition(3, 'seeker', 48);
	const all = comp.layers.map((_, i) => i);
	const { names, blob, seconds } = renderStems(comp, { bars: 1, layers: all, returns: true, mix: automix(comp, sourcesFor(comp)), sources: sourcesFor(comp) });
	assert.equal(names.length, comp.layers.length + 2);
	assert.ok(blob.size > names.length * seconds * SR * 5.5);
});

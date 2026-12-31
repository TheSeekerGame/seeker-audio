// The automatic mix, heard from the outside: loudness, clean peaks, a mono sub,
// and stems that add up.

import test from 'node:test';
import assert from 'node:assert/strict';
import { render, sourcesFor, SR } from './helpers.js';
import { automix, mixKey, dropOf } from '../js/audio/automix.js';
import { Master, CEILING } from '../worklet/dsp/master.js';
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
		assert.ok(lufs > (comp.space.tide > 0.5 ? -17 : -14) && lufs < -6.5, `${lufs.toFixed(1)} LUFS`);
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

test('drops come out near -8 LUFS with their peaks at 0 dB', () => {
	const loud = [];
	for (let seed = 1; seed <= 12; seed++) {
		const comp = generateComposition(seed * 31, null, [48, 42, 36, 32][seed % 4]);
		if (!comp.layers.some((l) => l.role === 'drums')) continue;
		const sources = sourcesFor(comp);
		const mix = automix(comp, sources);
		const { comp: drop, audible } = dropOf(comp);
		const { L, R } = render(drop, 10, { mix, sources, audible });
		const ear = new GatedLoudness(SR);
		ear.add(L.subarray(3 * SR), R.subarray(3 * SR));
		loud.push(ear.db - 0.7);
		const peak = L.reduce((p, x, i) => Math.max(p, Math.abs(x), Math.abs(R[i])), 0);
		assert.ok(peak <= CEILING + 1e-6 && peak > 0.98, `${seed}: peak ${peak}`);
		// A lone soft kick with nothing under it is not pushed as far.
		const least = comp.layers.some((l) => l.role === 'bass') ? -10.2 : -11;
		assert.ok(loud.at(-1) > least && loud.at(-1) < -6.5, `${seed}: ${loud.at(-1).toFixed(1)} LUFS`);
	}
	loud.sort((a, b) => a - b);
	assert.ok(Math.abs(loud[loud.length >> 1] + 8) < 0.7, `the usual drop: ${loud.map((x) => x.toFixed(1))}`);
});

test('nothing of the master is on the stems', async () => {
	const comp = generateComposition(26, 'seeker', 48);
	const sources = sourcesFor(comp);
	const mix = automix(comp, sources);
	const make = async (master) => {
		const { blob } = renderStems(comp, { bars: 1, layers: comp.layers.map((_, i) => i), returns: true, mix: { ...mix, master }, sources });
		return Buffer.from(await blob.arrayBuffer());
	};
	const plain = await make({ gain: 1, drive: 1, bands: [] });
	const other = await make({ gain: 2, drive: 6, bands: [['bell', 900, -6, 0.5]] });
	assert.equal(other.length, plain.length);
	// The files are dated; nothing else may differ.
	assert.ok(plain.reduce((n, x, i) => n + (x !== other[i]), 0) < 200);
});

test('the limiter leans on a loud song and leaves a quiet one alone', () => {
	const master = new Master(SR);
	master.set({ gain: 1, drive: 1, volume: 0.85 });
	const run = (level, drive) => {
		master.set({ drive });
		const [l, r] = [new Float32Array(128), new Float32Array(128)];
		let least = 1;
		for (let b = 0; b < 400; b++) {
			for (let i = 0; i < 128; i++) l[i] = r[i] = level * Math.sin(((b * 128 + i) * 2 * Math.PI * 48) / SR);
			master.process(l, r, 128);
			if (b > 200) least = Math.min(least, master.limiter.reduction);
			assert.ok(l.every((x) => Math.abs(x) <= CEILING + 1e-6));
		}
		return 20 * Math.log10(least);
	};
	assert.equal(run(0.3, 1), 0);
	const hard = run(0.6, 3);
	assert.ok(hard < -1.5 && hard > -4, `${hard.toFixed(1)} dB`);
});

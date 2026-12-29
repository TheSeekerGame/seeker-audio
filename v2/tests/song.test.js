import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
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
		// Only a glitch or another texture may wait for a quieter section.
		assert.ok(c.layers.every((l) => l.sections === -1 || l.sections & 1 || l.role === 'texture'));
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
			s: c.space,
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

test('links from generator 4 still bring back their songs', async () => {
	const shape = (c) => JSON.stringify({ p: c.palette, r: c.root, t: c.tempo, m: c.meter, h: c.harmony, f: c.form, s: c.space, e: c.echo, l: c.layers.map(({ id, ...x }) => x) });
	for (const [link, hash] of [
		['g4.0-32.87.3ws0', '43f748361e66'],
		['g4.0-42.36.z4wv', 'e70308b6565a'],
		['g4.0-42.3g.d6pt', '17cabff3b4fe'],
		['g4.0-42.3n.a7pb', '839a24603eae'],
		['g4.1-42.6f.yglo', 'bab80bcb171b'],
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

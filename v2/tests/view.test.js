// What the listening view draws from: the sound as it is heard, and the web's shape.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Scope } from '../js/audio/scope.js';
import { webLayout, placeOn, OCTAVES } from '../js/ui/web.js';
import { generateComposition } from '../js/generate.js';

const SR = 48000;

// A scope that has been sent `seconds` of f(t), in the worklet's portions.
function heard(f, seconds, { latency = 0, g = f } = {}) {
	const audio = { ctx: { currentTime: 0, sampleRate: SR }, latency };
	const scope = new Scope(audio);
	const n = 1664;
	for (let frame = 0; frame < seconds * SR; frame += n) {
		scope.push({ frame, l: Float32Array.from({ length: n }, (_, i) => f((frame + i) / SR)), r: Float32Array.from({ length: n }, (_, i) => g((frame + i) / SR)) });
		audio.ctx.currentTime = (frame + n) / SR;
	}
	return { scope, audio };
}

const sine = (hz, level = 0.5) => (t) => level * Math.sin(2 * Math.PI * hz * t);

test('the picture shows what leaves the speakers now, not what was just made', () => {
	const { scope, audio } = heard(sine(48), 1, { latency: 0.2 });
	assert.ok(Math.abs(scope.now - (audio.ctx.currentTime - 0.2) * SR) <= 1);
	// It never asks for sound that has not arrived.
	audio.ctx.currentTime += 5;
	assert.equal(scope.now, scope.end);
});

test('a note that is a harmonic of the base stands still on the oscilloscope', () => {
	const { scope } = heard(sine(48 * 3), 1);
	const period = SR / 48;
	const [a, b] = [new Float32Array(200), new Float32Array(200)];
	scope.trace(a, 20 * period, period);
	scope.trace(b, 31 * period, period);
	a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < 1e-4));
});

test('the spectrum is high where the sound is and empty elsewhere', () => {
	const { scope } = heard(sine(384), 1);
	scope.analyse();
	assert.ok(Math.abs(Math.max(...scope.db) - 20 * Math.log10(0.5)) < 2);
	assert.ok(scope.level(384) > 0.9);
	assert.ok(scope.level(1536) < 0.05);
});

test('the stereo picture leaves out the lows and keeps the sides apart', () => {
	const low = heard(sine(40), 1).scope;
	const [L, R] = [new Float32Array(500), new Float32Array(500)];
	assert.ok(low.pairs(L, R, low.now) < 0.2);
	const wide = heard(sine(900), 1, { g: (t) => -sine(900)(t) }).scope;
	assert.ok(wide.pairs(L, R, wide.now) > 0.35);
	L.forEach((x, i) => assert.ok(Math.abs(x + R[i]) < 1e-3));
});

test('the view knows when the last sound has gone', () => {
	const { scope, audio } = heard((t) => (t < 0.5 ? sine(200)(t) : 0), 2);
	assert.equal(scope.sounding, false);
	audio.ctx.currentTime = 0.6;
	assert.equal(scope.sounding, true);
});

test('every palette pitch lies on its dot, and pitches between lie on the thread', () => {
	for (const seed of [3, 8, 21]) {
		const web = webLayout(generateComposition(seed, 'seeker', 48), 600, 110);
		assert.equal(web.nodes.length, web.n * OCTAVES);
		for (const node of web.nodes) {
			const at = placeOn(web, node.p);
			assert.ok(Math.hypot(at.x - node.x, at.y - node.y) < 1e-6);
		}
		const [a, b] = web.nodes;
		const half = placeOn(web, (a.p + b.p) / 2);
		assert.ok(Math.abs(half.x - (a.x + b.x) / 2) < 1e-6);
		// Below the first dot and above the last, a pitch stays on the web.
		assert.deepEqual([placeOn(web, -2).x, placeOn(web, 99).x], [a.x, web.nodes.at(-1).x]);
	}
});

test('files.json names the files as they are (npm run files)', async () => {
	const { listFiles, FILE } = await import('../tools/files.mjs');
	const { readFileSync } = await import('node:fs');
	assert.deepEqual(JSON.parse(readFileSync(FILE, 'utf8')), listFiles());
});

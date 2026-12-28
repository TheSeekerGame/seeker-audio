// Kick and sub are one oscillator. These tests hold it to what that promises: each
// kick finds the sub at the start of its wave, nothing clicks, and nothing sounds
// below the note itself.

import test from 'node:test';
import assert from 'node:assert/strict';
import { render, song, toneDb, SR } from './helpers.js';
import { BASES } from '../js/tuning.js';

const KICKS = [0, 6, 12, 20, 26, 30, 34];

function lowSong(base, { tempo, notes, kicks = KICKS, length = 36, params = {} } = {}) {
	return song(
		[
			{ engine: 'drums', role: 'drums', follow: false, params: { style: 'seeker' }, pattern: { rate: 4, length, notes: kicks.map((s) => [s, 0, 1, 0.95, 1]) } },
			{ engine: 'bass', role: 'bass', octave: -2, sidechain: 1, params: { model: 'deep', top: 0, ...params }, pattern: notes || { rate: 1, length: 36, notes: [[0, 0, 36, 0.9, 1]] } },
		],
		{ base, meter: 9, ...(tempo ? { tempo } : {}) },
	);
}

function lows(comp, seconds) {
	const low = [];
	const sub = [];
	const kick = [];
	const kicks = [];
	render(comp, seconds, {
		master: false,
		each: (studio, pos, when) => {
			if (when === 'before') return;
			const { low: l, kickIn } = studio.song;
			for (let i = 0; i < 128; i++) {
				low.push(l.kick[i] + l.sub[i]);
				kick.push(l.kick[i]);
				sub.push(l.sub[i]);
				if (i === kickIn) kicks.push({ at: pos + i, cycles: l.cycles[i] });
			}
		},
	});
	return { low: Float32Array.from(low), kick, sub, kicks };
}

for (const base of BASES) {
	test(`every kick starts where the sub's wave starts, at ${base} Hz`, () => {
		const { kicks } = lows(lowSong(base), 10);
		assert.ok(kicks.length >= 8, `${kicks.length} kicks`);
		for (const { cycles, at } of kicks.slice(1)) {
			const off = Math.abs(cycles - Math.round(cycles));
			assert.ok(off < 0.02, `kick at ${(at / SR).toFixed(2)} s is ${(off * 360).toFixed(1)}° from the wave's start`);
		}
	});
}

test('the same holds at tempos that do not divide the sub evenly', () => {
	for (const tempo of [[7, 7], [15, 9], [29, 10]]) {
		const { kicks } = lows(lowSong(48, { tempo }), 8);
		for (const { cycles } of kicks.slice(1)) assert.ok(Math.abs(cycles - Math.round(cycles)) < 0.03, `${tempo}: ${cycles}`);
	}
});

test('no clicks: a kick starts from zero, and the sub gives way without a step', () => {
	for (const comp of [lowSong(48), lowSong(42, { tempo: [7, 7] }), lowSong(36, { notes: { rate: 4, length: 16, notes: [[0, 0, 3, 0.9, 1], [3, 2, 3, 0.8, 1], [6, 0, 2, 0.9, 1], [10, 4, 5, 0.9, 1]] } })]) {
		const { low, kick, sub, kicks } = lows(comp, 6);
		const near = new Set();
		for (const { at } of kicks.slice(1)) {
			assert.ok(Math.abs(kick[at] - kick[at - 1]) < 0.02, `the kick jumps by ${kick[at] - kick[at - 1]}`);
			assert.ok(Math.abs(sub[at] - sub[at - 1]) < 0.02, `the sub jumps by ${sub[at] - sub[at - 1]}`);
			for (let i = -2; i < 0.004 * SR; i++) near.add(at + i);
		}
		// Away from the kick's own steep first milliseconds, the wave has no corners.
		for (let i = Math.round(0.02 * SR); i < low.length; i++) {
			const d = Math.abs(low[i] - 2 * low[i - 1] + low[i - 2]);
			assert.ok(d < 0.01 || near.has(i), `corner of ${d.toFixed(4)} at ${(i / SR).toFixed(4)} s, ${comp.base} Hz`);
		}
	}
});

test('nothing below the fundamental', () => {
	for (const base of BASES) {
		const { low } = lows(lowSong(base, { tempo: [1, 4] }), 8);
		const from = low.subarray(SR);
		const f = toneDb(from, base);
		for (const part of [0.25, 0.4, 0.5]) {
			const under = toneDb(from, base * part);
			assert.ok(under < f - 24, `${base} Hz: ${(under - f).toFixed(1)} dB at ${base * part} Hz`);
		}
	}
});

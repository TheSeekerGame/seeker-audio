import test from 'node:test';
import assert from 'node:assert/strict';
import { render, song, SR } from './helpers.js';
import { INSTRUMENTS, INSTRUMENT_ORDER, EFFECTS, EFFECT_ORDER } from '../js/instruments.js';
import { SPACES } from '../js/state.js';
import { CEILING } from '../worklet/dsp/master.js';
import { songMessages, BLOCK } from '../worklet/dsp/studio.js';

const NOTES = [[0, 0, 4, 0.9, 1], [4, 2, 2, 0.7, 1], [6, 4, 2, 0.8, 1], [10, 1, 6, 0.8, 1]];
const peakOf = (x) => x.reduce((p, v) => Math.max(p, Math.abs(v)), 0);
const sound = (x) => x.every(Number.isFinite);

for (const engine of INSTRUMENT_ORDER) {
	test(`${engine} sounds, stays finite, and stops`, () => {
		const choice = INSTRUMENTS[engine].params.find((p) => p.type === 'choice');
		for (const option of choice ? choice.options : [null]) {
			const layers = [{ engine, role: engine === 'bass' ? 'bass' : engine === 'drums' ? 'drums' : 'melody', octave: engine === 'bass' ? -2 : 0, params: choice ? { [choice.id]: option } : {}, pattern: { rate: 4, length: 16, notes: NOTES } }];
			// A rattle shakes with a sub, so it gets one.
			if (engine === 'rattle') layers.push({ engine: 'bass', role: 'bass', octave: -2, pattern: { rate: 1, length: 4, notes: [[0, 0, 4, 0.9, 1]] } });
			const { L, R } = render(song(layers), 0.9);
			assert.ok(sound(L) && sound(R), `${engine} ${option}`);
			assert.ok(peakOf(L) + peakOf(R) > 0.002, `${engine} ${option} is silent`);
		}
	});
}

test('every effect passes sound and stays finite', () => {
	for (const type of EFFECT_ORDER) {
		const { L, R } = render(song([{ engine: 'pluck', role: 'arp', pattern: { rate: 4, length: 16, notes: NOTES }, fx: [{ type, on: true, params: {} }] }]), 0.8);
		assert.ok(sound(L) && sound(R), type);
		assert.ok(peakOf(L) > 0.002, `${type} is silent: ${EFFECTS[type].name}`);
	}
});

test('every space rings out and dies away', () => {
	for (const kind of SPACES) {
		const comp = song([{ engine: 'bells', role: 'melody', space: 1, pattern: { rate: 1, length: 64, notes: [[0, 0, 1, 1, 1]] }, params: { decay: 0.2, sustain: 0 } }], { space: { kind, size: 0.3, tone: 0.5, shimmer: 0.6, clear: 0.6 } });
		const { L } = render(comp, 6, { master: false });
		const rms = (a, b) => Math.sqrt(L.subarray(a * SR, b * SR).reduce((s, v) => s + v * v, 0) / ((b - a) * SR));
		assert.ok(rms(0.3, 1) > 1e-5, `${kind} is silent`);
		assert.ok(rms(5, 6) < rms(0.3, 1), `${kind} does not die away`);
	}
});

test('the output never passes the ceiling, however hot the mix', () => {
	const comp = song([
		{ engine: 'drums', role: 'drums', volume: 1, params: { style: 'club' }, pattern: { rate: 4, length: 16, notes: [[0, 0, 1, 1, 1], [4, 1, 1, 1, 1], [8, 0, 1, 1, 1], [12, 1, 1, 1, 1]] } },
		{ engine: 'bass', role: 'bass', octave: -2, volume: 1, params: { model: 'neuro' }, pattern: { rate: 4, length: 16, notes: [[0, 0, 16, 1, 1]] } },
	]);
	const { L, R } = render(comp, 3, { mix: { strips: [], master: { gain: 6, bands: [] } } });
	assert.ok(peakOf(L) <= CEILING + 1e-6 && peakOf(R) <= CEILING + 1e-6);
});

test('a new song replaces the old one without a click, and starts at once', () => {
	const a = song([{ engine: 'pad', role: 'chords', space: 0.6, params: { attack: 0.005 }, pattern: { rate: 1, length: 16, notes: [[0, 0, 16, 0.9, 1], [0, 4, 16, 0.9, 1]] } }]);
	const b = song([{ engine: 'pad', role: 'chords', space: 0.6, params: { attack: 1 }, pattern: { rate: 1, length: 16, notes: [[0, 2, 16, 0.9, 1]] } }], { base: 36 });
	let swapped = false;
	const { L, studio } = render(a, 2, {
		each: (s, pos, when) => {
			if (when !== 'before' || swapped || pos < SR) return;
			swapped = true;
			s.handle({ type: 'swap', list: [...songMessages(b), { type: 'play' }] });
		},
	});
	assert.equal(studio.ctx.base, 36);
	assert.ok(studio.ctx.beat > 0.9 * (studio.ctx.bpm / 60), 'the new song plays from its first beat');
	const step = (from, to) => {
		let m = 0;
		for (let i = Math.round(from * SR); i < to * SR; i++) m = Math.max(m, Math.abs(L[i] - 2 * L[i - 1] + L[i - 2]));
		return m;
	};
	assert.ok(step(0.99, 1.1) < step(0.5, 0.98) * 2 + 1e-4, `${step(0.99, 1.1)} against ${step(0.5, 0.98)}`);
	assert.equal(BLOCK, 128);
});

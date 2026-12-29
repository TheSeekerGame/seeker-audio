import test from 'node:test';
import assert from 'node:assert/strict';
import { render, song, toneDb, SR } from './helpers.js';
import { INSTRUMENTS, INSTRUMENT_ORDER, EFFECTS, EFFECT_ORDER } from '../js/instruments.js';
import { SPACES } from '../js/state.js';
import { CEILING } from '../worklet/dsp/master.js';
import { songMessages, BLOCK } from '../worklet/dsp/studio.js';

const NOTES = [[0, 0, 4, 0.9, 1], [4, 2, 2, 0.7, 1], [6, 4, 2, 0.8, 1], [10, 1, 6, 0.8, 1]];
const peakOf = (x) => x.reduce((p, v) => Math.max(p, Math.abs(v)), 0);
const sound = (x) => x.every(Number.isFinite);
const rmsDb = (x) => 10 * Math.log10(x.reduce((sum, v) => sum + v * v, 0) / x.length + 1e-14);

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

test('sections can stand on different grounds while the sub stays', () => {
	const at = (part) => {
		const comp = song([{ engine: part === 'bass' ? 'bass' : 'spectra', role: part, octave: 0, pattern: { rate: 1, length: 4, notes: [[0, 0, 4, 0.8, 1]] }, space: 0 }], { base: 48, root: part === 'bass' ? 0 : 2, tempo: [1, 2], meter: 4, form: { bars: 4, count: 2, fills: false, tones: [1, 9], ground: true } });
		comp.layers[0].octave = 0;
		if (part !== 'bass') Object.assign(comp.layers[0].params, { attack: 0.01, release: 0.05 });
		const { L } = render(comp, 12, { master: false });
		const section = (4 * 4 * 60) / 48 / 2;
		return [L.subarray(Math.round((section - 4) * SR), Math.round((section - 1) * SR)), L.subarray(Math.round((section + 1) * SR), Math.round((section + 4) * SR))];
	};
	const [a, b] = at('drone');
	assert.ok(toneDb(a, 192) > toneDb(a, 216) + 20, `first ${toneDb(a, 192)} ${toneDb(a, 216)}`);
	assert.ok(toneDb(b, 216) > toneDb(b, 192) + 20, `second ${toneDb(b, 192)} ${toneDb(b, 216)}`);
	const [c, d] = at('bass');
	assert.ok(toneDb(c, 48) > -6 && toneDb(d, 48) > -6, `sub ${toneDb(c, 48)} ${toneDb(d, 48)}`);
});

test('depth rounds and darkens the drums without losing them', () => {
	const hats = (depth) => {
		const comp = song([{ engine: 'drums', role: 'drums', pattern: { rate: 4, length: 4, notes: [[0, 3, 1, 0.8, 1], [2, 4, 1, 0.8, 1]] }, space: 0 }], { base: 48 });
		comp.layers[0].params.depth = depth;
		const { L } = render(comp, 3, { master: false });
		let all = 0;
		let edge = 0;
		for (let i = 1; i < L.length; i++) {
			all += L[i] ** 2;
			edge += (L[i] - L[i - 1]) ** 2;
		}
		return { loud: 10 * Math.log10(all / L.length), bright: 10 * Math.log10(edge / all) };
	};
	const crisp = hats(0);
	const deep = hats(0.7);
	assert.ok(deep.bright < crisp.bright - 3, `${crisp.bright} ${deep.bright}`);
	assert.ok(deep.loud > crisp.loud - 14, `${crisp.loud} ${deep.loud}`);
});

test('soft rattles and smooth hats have no edge, and each ear hears its own', () => {
	const measure = (layers) => {
		const comp = song(layers, { base: 48, tempo: [1, 2] });
		const { L, R } = render(comp, 4, { master: false });
		let same = 0;
		let all = 0;
		for (let i = SR; i < L.length; i++) {
			same += L[i] * R[i];
			all += (L[i] ** 2 + R[i] ** 2) / 2;
		}
		return { alike: same / all, loud: 10 * Math.log10(all / (L.length - SR)) };
	};
	for (const mode of ['paper', 'flutter', 'shadow']) {
		const layer = { engine: 'rattle', role: 'rattle', pattern: { rate: 1, length: 4, notes: [[0, 0, 4, 0.8, 1]] }, gate: 1, space: 0 };
		const base = song([layer]).layers[0].params;
		const { alike, loud } = measure([{ ...layer, params: { ...base, mode, object: 'air', every: mode === 'flutter' ? 4 : 1, width: 0.8 } }]);
		assert.ok(loud > -60 && loud < -15, `${mode} ${loud}`);
		// The console widens rattles a little further, so the ears lean apart.
		assert.ok(alike < 0.1 && alike > -0.45, `${mode} ${alike}`);
	}
	const hats = { engine: 'drums', role: 'drums', pattern: { rate: 2, length: 1, notes: [[0, 3, 1, 0.8, 1]] }, space: 0 };
	const base = song([hats]).layers[0].params;
	const struck = measure([{ ...hats, params: { ...base, smooth: 0, width: 0.8 } }]);
	const smooth = measure([{ ...hats, params: { ...base, smooth: 1, width: 0.8 } }]);
	assert.ok(struck.alike > 0.2 && Math.abs(smooth.alike) < 0.12, `${struck.alike} ${smooth.alike}`);
	assert.ok(Math.abs(struck.loud - smooth.loud) < 5, `${struck.loud} ${smooth.loud}`);
});

test('the silken bass is a sine in the middle, odd harmonics over it, and no octave', () => {
	const params = { model: 'silk', character: 0.5, envelope: 0.5, warmth: 0, drive: 0.375, cutoff: 0.35, decay: 0.4, sub: 0.8, top: 0.5 };
	const comp = song([{ engine: 'bass', role: 'bass', octave: -1, gate: 1, space: 0, pattern: { rate: 1, length: 4, notes: [[0, 0, 4, 0.8, 1]] } }], { base: 48, root: 1, tempo: [1, 4], meter: 4 });
	Object.assign(comp.layers[0].params, params);
	const { L, R } = render(comp, 6, { master: false });
	const part = (from, to, sign) => Float32Array.from({ length: Math.round((to - from) * SR) }, (_, i) => (L[Math.round(from * SR) + i] + sign * R[Math.round(from * SR) + i]) / 2);
	const beat = 60 / 180;
	// The third beat of the third bar, and the first.
	const mid = part(beat * 10, beat * 12, 1);
	const over = (h) => toneDb(mid, 48 * h) - toneDb(mid, 48);
	assert.ok(Math.abs(over(3) + 22.4) < 2.5, `third ${over(3)}`);
	assert.ok(Math.abs(over(5) + 29) < 3, `fifth ${over(5)}`);
	assert.ok(over(2) < -45 && over(4) < -45, `even ${over(2)} ${over(4)}`);
	const power = (x) => 10 * Math.log10(x.reduce((s, v) => s + v * v, 0) / x.length);
	const first = power(part(beat * 12.3, beat * 12.8, -1));
	const later = power(part(beat * 14.3, beat * 14.8, -1));
	assert.ok(first > later + 10, `sides ${first} ${later}`);
	assert.ok(first < power(mid) - 6);
});

test('distant instruments reach the space even when their dry sound is gone', () => {
	for (const engine of ['abyss', 'drift', 'call', 'sheet', 'ether', 'omen']) {
		const comp = song([{ engine, role: engine === 'abyss' ? 'drone' : 'chords', space: 0.8, gate: 1, params: { far: 1, ghost: 1, attack: 0.5 }, pattern: { rate: 1, length: 32, notes: [[0, 0, 10, 0.9, 1]] } }], { base: 48, space: { kind: 'depth', size: 0.8, tone: 0.75, clear: 0.2, shimmer: 0 } });
		const near = render(comp, 12, { master: false });
		assert.ok(rmsDb(near.L) > -70, `${engine} ${rmsDb(near.L)}`);
		assert.ok(near.L.every(Number.isFinite) && near.R.every(Number.isFinite), engine);
	}
});

test('the tide moves the beds and leaves the drums alone', () => {
	const levels = (tide) => {
		const comp = song([{ engine: 'matter', role: 'chords', gate: 1, space: 0, params: { material: 'stone', attack: 0.05 }, pattern: { rate: 0.125, length: 64, notes: [[0, 0, 64, 0.8, 1]] } }], { base: 48, space: { tide } });
		const { L } = render(comp, 80, { master: false });
		return Array.from({ length: 78 }, (_, s) => rmsDb(L.subarray((s + 1) * SR, (s + 2) * SR)));
	};
	const still = levels(0);
	const moving = levels(1);
	const range = (a) => Math.max(...a) - Math.min(...a);
	assert.ok(range(still) < 6, `still ${range(still)}`);
	assert.ok(range(moving) > 12, `moving ${range(moving)}`);
	assert.ok(Math.abs(moving[0] - still[0]) < 1.5, 'starts high');
});

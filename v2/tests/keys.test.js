// The instrument under the keys: choosing it, turning it, and the way back.

import test from 'node:test';
import assert from 'node:assert/strict';
import { Performance, drawSound, kindsOf, kindOf, withKind, withKnob, knobParam, knobValue, ENGINES, KNOB_IDS, turnsOf, nextTurn } from '../js/perform.js';
import { generateComposition } from '../js/generate.js';
import { INSTRUMENTS, toNorm, fromNorm } from '../js/instruments.js';
import { Rng } from '../js/rng.js';

const app = () => {
	const sent = [];
	return { sent, comp: { layers: [] }, audio: { stage: (msg) => sent.push(msg) }, mixer: { weighKeys: async () => ({ gain: 1, tilt: 0 }) } };
};

test('every instrument has kinds and all six knobs, and each of them changes the sound', () => {
	for (const engine of ENGINES) {
		for (let seed = 1; seed < 12; seed++) {
			const sound = drawSound(new Rng(seed), null, engine);
			assert.equal(sound.engine, engine);
			assert.ok(kindsOf(engine).length >= 3 && kindsOf(engine).includes(kindOf(sound)), engine);
			for (const kind of kindsOf(engine)) assert.equal(kindOf(withKind(sound, kind)), kind);
			for (const id of KNOB_IDS) {
				const param = knobParam(engine, id);
				const value = knobValue(sound, id);
				assert.ok(value >= param.min && value <= param.max, `${engine} ${id} ${value}`);
				assert.ok(param.default >= param.min && param.default <= param.max);
				for (const x of [0, 1]) {
					const next = withKnob(sound, id, fromNorm(param, x));
					assert.ok(Math.abs(toNorm(param, knobValue(next, id)) - x) < 0.01);
					assert.notEqual(JSON.stringify(next), JSON.stringify(sound), `${engine} ${id}`);
					for (const p of INSTRUMENTS[engine].params) if (p.type !== 'choice') assert.ok(next.params[p.id] >= p.min && next.params[p.id] <= p.max);
				}
			}
		}
	}
});

test('one turn of a knob is one step back, and an instrument comes back as it was left', async () => {
	const a = app();
	const p = new Performance(a);
	p.start();
	p.choose('strand');
	const before = JSON.stringify(p.sound.params);
	const steps = p.at;
	for (let i = 0; i < 20; i++) p.turn('bright', 0.3 + i / 100);
	p.turned();
	assert.equal(p.at, steps + 1);
	assert.equal(knobValue(p.sound, 'bright'), 0.49);
	assert.equal(a.sent.at(-1).params.color, 0.49, 'heard as it is turned');
	p.stepSound(-1);
	assert.equal(JSON.stringify(p.sound.params), before);
	p.stepSound(1);
	p.choose('felt');
	assert.equal(p.sound.engine, 'felt');
	p.choose('strand');
	assert.equal(knobValue(p.sound, 'bright'), 0.49);
	p.turn('space', 0.9);
	p.turned();
	p.choose('strand');
	assert.equal(p.sound.engine, 'strand', 'asked for again: another of its sounds');
	assert.notEqual(knobValue(p.sound, 'space'), 0.9);
	for (let i = 0; i < 200; i++) p.newSound();
	assert.ok(p.sounds.length <= 60 && p.sound === p.sounds[p.at]);
	await null;
});

test('the countdown is right: the kick comes in with a drop and goes with a break', () => {
	const seen = new Set();
	for (let seed = 1; seed <= 80; seed++) {
		const comp = generateComposition(seed, null, 48);
		const { form, meter } = comp;
		const turns = turnsOf(comp);
		assert.ok(turns.some(Boolean), `song ${seed} turns somewhere`);
		const kick = (s) => comp.layers.some((l) => l.engine === 'drums' && l.pattern.notes.some((x) => x[1] === 0) && (l.sections === -1 || (l.sections >> s) & 1));
		const kicks = Array.from({ length: form.count }, (_, s) => kick(s));
		for (let beat = 0; beat < form.bars * form.count * meter; beat += 0.5) {
			const { kind, bars, beats } = nextTurn(comp, turns, beat);
			seen.add(kind);
			// Count it down: that many bars from the start of this one is where it happens.
			const there = Math.floor(beat / meter) + bars;
			assert.equal(there % form.bars, 0);
			assert.ok(beats >= 1 && beats <= meter && beat + beats >= Math.floor(beat / meter + 1) * meter);
			if (new Set(kicks).size < 2) continue;
			const at = (there / form.bars) % form.count;
			const before = (at + form.count - 1) % form.count;
			assert.deepEqual([kicks[before], kicks[at]], kind === 'drop' ? [false, true] : [true, false]);
			for (let s = Math.floor(beat / meter / form.bars); s < there / form.bars; s++) assert.equal(kicks[s % form.count], kicks[before], 'nothing is passed over');
		}
	}
	assert.ok(seen.has('drop') && seen.has('break'));
});

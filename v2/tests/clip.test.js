// A clip: where in the song it is taken from, what it sounds like, and the file it ends in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { clipSpan, renderClip, SR } from '../js/audio/clip.js';
import { mp4 } from '../js/mp4.js';
import { generateComposition, STYLE_ORDER } from '../js/generate.js';
import { turnsOf } from '../js/perform.js';
import { tempoBpm } from '../js/tuning.js';
import { sourcesFor } from './helpers.js';

const seconds = (comp, beats) => (beats * 60) / tempoBpm(comp.tempo, comp.base);

test('a clip begins on a bar a little before the drop and lasts long enough to hear it', () => {
	let drops = 0;
	for (let i = 0; i < 420; i++) {
		const c = generateComposition(i * 17 + 3, STYLE_ORDER[i % STYLE_ORDER.length], [48, 42, 36, 32][i % 4]);
		const { from, drop, to } = clipSpan(c);
		const all = seconds(c, to - from);
		assert.ok(from >= 0 && from % c.meter === 0 && to % c.meter === 0);
		assert.ok(all > 11 && all < 29, `${c.style}: ${all}`);
		assert.equal(drop % (c.form.bars * c.meter), 0);
		if (drop === from) continue;
		drops++;
		assert.equal(turnsOf(c)[(drop / (c.form.bars * c.meter)) % c.form.count], 'drop');
		assert.ok(seconds(c, drop - from) > 1 && seconds(c, drop - from) < 10);
	}
	assert.ok(drops > 300, `${drops}`);
});

test('a clip is louder from its drop on, and every note is told when it sounds', () => {
	const c = generateComposition(8, null, 48, 8);
	const clip = renderClip(c, { sources: sourcesFor(c) });
	const drop = seconds(c, clip.span.drop - clip.span.from);
	const level = (a, b) => {
		let sum = 0;
		for (let i = Math.round(a * SR); i < b * SR; i++) sum += clip.l[clip.before + i] ** 2;
		return 10 * Math.log10(sum / ((b - a) * SR) + 1e-12);
	};
	assert.ok(level(drop, drop + 2) > level(Math.max(0, drop - 2), drop) + 2);
	assert.ok(Math.abs(clip.l.at(-1)) < 1e-3, 'it ends in silence');
	// The kick that makes the drop is where the picture is told it is.
	const kicks = clip.ticks.flatMap((t) => t.notes.filter((n) => c.layers[n.layer].engine === 'drums' && n.row === 0).map((n) => t.time + n.offset / SR));
	assert.ok(kicks.some((t) => Math.abs(t - drop) < 0.03), `${drop}: ${kicks.slice(0, 4)}`);
});

test('the file says what is in it, and where', async () => {
	const sample = (n, key, time, duration) => ({ data: new Uint8Array(n).fill(n), key, time, duration });
	const video = { video: true, scale: 90000, width: 64, height: 32, length: 9000, config: Uint8Array.of(1, 2, 3), samples: [sample(50, true, 0, 3000), sample(20, false, 6000, 3000), sample(10, false, 3000, 3000)] };
	const sound = { scale: 48000, rate: 48000, channels: 2, bitrate: 1e5, length: 4800, skip: 1024, config: Uint8Array.of(0x11, 0x90), samples: [0, 1, 2, 3, 4, 5].map((i) => sample(7, true, i * 1024, 1024)) };
	const file = new Uint8Array(await mp4([video, sound]).arrayBuffer());
	const view = new DataView(file.buffer);
	const boxes = (from, to, deep = {}) => {
		const out = deep;
		for (let at = from; at < to; ) {
			const size = view.getUint32(at);
			const type = String.fromCharCode(...file.subarray(at + 4, at + 8));
			(out[type] ||= []).push([at + 8, at + size]);
			if (['moov', 'trak', 'mdia', 'minf', 'stbl', 'edts'].includes(type)) boxes(at + 8, at + size, out);
			assert.ok(size >= 8 && at + size <= to, type);
			at += size;
		}
		return out;
	};
	const found = boxes(0, file.length);
	assert.deepEqual([found.ftyp.length, found.trak.length, found.stss.length, found.ctts.length, found.mdat.length], [1, 2, 1, 1, 1]);
	// Each track's samples are where it says they begin.
	const [first, second] = found.stco.map(([at]) => view.getUint32(at + 8));
	assert.equal(first, found.mdat[0][0]);
	assert.equal(file[first], 50);
	assert.equal(second, first + 80);
	assert.equal(file[second], 7);
	assert.equal(view.getUint32(found.elst[1][0] + 12), 1024, 'what the encoder put before the sound is left out');
});

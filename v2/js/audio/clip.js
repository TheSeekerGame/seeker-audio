// The sound of a clip: a short stretch of the song around its drop, rendered silently by
// the same code that plays it, with everything a picture of it needs to know. Runs in a
// worker (worker.js).

import { Studio, songMessages, BLOCK } from '../../worklet/dsp/studio.js';
import { tempoBpm } from '../tuning.js';
import { audibleLayers } from '../state.js';
import { turnsOf, playsIn } from '../perform.js';

export const SR = 48000;
// Seconds a clip has before the drop and from it on, about.
const LEAD = 4;
const AFTER = 20;
// What has been sounding for a while when the clip begins: rendered first and left out.
const WARM = 14;
// How much sound before its first picture a clip needs for it (audio/scope.js).
export const BEFORE = 0.5;
const FADE_IN = 0.03;
const FADE_OUT = 0.9;
// Levels are told this often, as the worklet does.
const TICK = Math.round(SR / 30 / BLOCK) * BLOCK;

// Where a clip begins and ends, in beats from the first bar of the song, and where its
// drop is. A song without a drop starts at its fullest section.
export function clipSpan(comp) {
	const { form, meter } = comp;
	const bar = (meter * 60) / tempoBpm(comp.tempo, comp.base);
	const section = form.bars * meter;
	const turns = turnsOf(comp);
	// The first drop that something comes before; the one that begins the song comes
	// before itself when it starts over.
	let drop = turns.findIndex((turn, s) => turn === 'drop' && s > 0);
	if (drop < 0 && turns[0] === 'drop' && form.count > 1) drop = form.count;
	const lead = drop < 0 ? 0 : [1, 2, 4].reduce((a, b) => (Math.abs(b * bar - LEAD) < Math.abs(a * bar - LEAD) ? b : a));
	if (drop < 0) {
		const audible = audibleLayers(comp);
		const full = Array.from({ length: form.count }, (_, s) => comp.layers.filter((l, i) => audible[i] && playsIn(l, s)).length);
		drop = full.indexOf(Math.max(...full));
	}
	const room = Math.floor((AFTER + 1.5) / bar);
	const after = Math.max(1, room - (room % (room < 8 ? 2 : 4)));
	const at = drop * section;
	return { from: at - lead * meter, drop: at, to: at + after * meter };
}

// Renders a clip. Returns its sound from BEFORE its beginning on, the notes that begin in
// it, and the level of every layer, all in seconds from its beginning.
export function renderClip(comp, { mix, sources = new Map(), onProgress } = {}) {
	const span = clipSpan(comp);
	const perSecond = tempoBpm(comp.tempo, comp.base) / 60;
	const warm = Math.min(span.from, Math.ceil((WARM * perSecond) / comp.meter) * comp.meter);
	const studio = new Studio(SR, { sources, quality: 2 });
	for (const msg of songMessages(comp, { audible: audibleLayers(comp), mix })) studio.handle(msg);
	studio.handle({ type: 'play' });
	studio.ctx.beat = span.from - warm;
	const seconds = (span.to - span.from) / perSecond;
	const before = Math.round(BEFORE * SR);
	const skip = Math.round((warm / perSecond) * SR) - before;
	const length = Math.round(seconds * SR);
	const l = new Float32Array(before + length);
	const r = new Float32Array(before + length);
	const L = new Float32Array(BLOCK);
	const R = new Float32Array(BLOCK);
	const ticks = [];
	const total = skip + before + length;
	let notes = [];
	for (let pos = 0; pos < total; pos += BLOCK) {
		studio.render(L, R, BLOCK);
		for (let i = 0; i < BLOCK; i++) {
			const at = pos + i - skip;
			if (at < 0 || at >= l.length) continue;
			l[at] = L[i];
			r[at] = R[i];
		}
		const time = (pos - skip - before) / SR;
		for (const note of studio.song.takeNotes()) notes.push({ ...note, offset: note.offset + (pos % TICK) });
		if ((pos + BLOCK) % TICK) continue;
		const began = time - (TICK - BLOCK) / SR;
		if (time > -2) ticks.push({ time: began, beat: span.from + began * perSecond, notes, levels: studio.song.takeLevels() });
		else studio.song.takeLevels();
		notes = [];
		if (pos % (TICK * 30) < TICK) onProgress?.(pos / total);
	}
	for (let i = 0; i < l.length; i++) {
		const t = (i - before) / SR;
		const gain = Math.max(0, Math.min(1, t / FADE_IN, (seconds - t) / FADE_OUT));
		// The part before the clip is only looked at.
		if (t < 0) continue;
		l[i] *= gain;
		r[i] *= gain;
	}
	return { l, r, ticks, seconds, span, before };
}

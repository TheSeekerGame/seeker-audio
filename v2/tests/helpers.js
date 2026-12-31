import { Studio, songMessages, BLOCK } from '../worklet/dsp/studio.js';
import { cleanComposition, newComposition, newLayer } from '../js/state.js';
import { makeSource, neededSources } from '../js/audio/sources.js';

export const SR = 48000;

export function sourcesFor(comp) {
	return new Map(neededSources(comp).map((id) => [id, makeSource(id, SR)]));
}

export function song(layers, more = {}) {
	return cleanComposition({
		...newComposition(more.base || 48),
		...more,
		layers: layers.map(({ engine, role, ...rest }) => ({ ...newLayer(engine, role), ...rest })),
	});
}

// Renders a song through the whole studio. `each` sees every block.
export function render(comp, seconds, { mix = null, master = true, each = null, audible = null, sources = sourcesFor(comp) } = {}) {
	const studio = new Studio(SR, { sources, quality: 2 });
	for (const msg of songMessages(comp, { mix, audible })) studio.handle(msg);
	studio.bypassMaster = !master;
	studio.handle({ type: 'play' });
	const total = Math.ceil((seconds * SR) / BLOCK) * BLOCK;
	const L = new Float32Array(total);
	const R = new Float32Array(total);
	for (let pos = 0; pos < total; pos += BLOCK) {
		each?.(studio, pos, 'before');
		studio.render(L.subarray(pos, pos + BLOCK), R.subarray(pos, pos + BLOCK), BLOCK);
		each?.(studio, pos, 'after');
	}
	return { L, R, studio };
}

// Power of a signal at one frequency, against its total, in dB.
export function toneDb(x, freq, sr = SR) {
	let re = 0;
	let im = 0;
	let all = 0;
	for (let i = 0; i < x.length; i++) {
		const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / x.length);
		const v = x[i] * w;
		re += v * Math.cos((2 * Math.PI * freq * i) / sr);
		im += v * Math.sin((2 * Math.PI * freq * i) / sr);
		all += v * v;
	}
	return 10 * Math.log10((2 * (re * re + im * im)) / x.length / (all + 1e-20) + 1e-20);
}

// Stem export. The song is rendered silently, faster than real time, by the same
// code that plays it, and every layer is caught after its own effects, room-making,
// and fader. Space and echo, which layers share, come out as two return stems. The
// master's tone and level are applied to each, so the stems add up to the song
// before the master's clipper and limiter. Runs in a worker (worker.js).

import { zip } from './zip.js';
import { Studio, songMessages, BLOCK, MAX_LAYERS } from '../../worklet/dsp/studio.js';
import { Equalizer } from '../../worklet/dsp/console.js';
import { CEILING } from '../../worklet/dsp/master.js';
import { tempoBpm, tempoLabel, indexRatio, ratioLabel, rootHz } from '../tuning.js';
import { ROLES, audibleLayers, isDrums } from '../state.js';
import { INSTRUMENTS } from '../instruments.js';

const SR = 48000;
const TAIL_SECONDS = 4;
const UNITS_PER_BEAT = 24; // every step length is a whole number of 1/24 beats
export const MAX_CYCLE_BARS = 64;

function gcd(a, b) {
	while (b) [a, b] = [b, a % b];
	return a;
}

// Bars until the song starts over: its sections, or, for a song without them, the
// bars until the harmony and every pattern line up again.
export function cycleBars(comp) {
	const { bars, count, tones } = comp.form;
	if (count > 1 || tones.length > 1) return (bars * count * tones.length) / gcd(count, tones.length);
	const bar = comp.meter * UNITS_PER_BEAT;
	let units = comp.harmony.length * bar;
	for (const layer of comp.layers) {
		const layerUnits = Math.round((layer.pattern.length * UNITS_PER_BEAT) / layer.pattern.rate);
		units = (units / gcd(units, layerUnits)) * layerUnits;
		if (units > MAX_CYCLE_BARS * bar) return MAX_CYCLE_BARS;
	}
	return Math.max(1, Math.ceil(units / bar));
}

export function stemSeconds(comp, bars) {
	return (bars * comp.meter * 60) / tempoBpm(comp.tempo, comp.base);
}

export function stemName(comp, index, position) {
	const layer = comp.layers[index];
	return `${String(position + 1).padStart(2, '0')} ${INSTRUMENTS[layer.engine].name} (${ROLES[layer.role]?.name || layer.role}).wav`;
}

// 24-bit PCM stereo WAV.
function wav24(left, right, gain) {
	const frames = left.length;
	const bytes = new Uint8Array(44 + frames * 6);
	const view = new DataView(bytes.buffer);
	const text = (offset, s) => [...s].forEach((c, i) => view.setUint8(offset + i, c.charCodeAt(0)));
	text(0, 'RIFF');
	view.setUint32(4, 36 + frames * 6, true);
	text(8, 'WAVE');
	text(12, 'fmt ');
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, 2, true);
	view.setUint32(24, SR, true);
	view.setUint32(28, SR * 6, true);
	view.setUint16(32, 6, true);
	view.setUint16(34, 24, true);
	text(36, 'data');
	view.setUint32(40, frames * 6, true);
	let o = 44;
	for (let i = 0; i < frames; i++) {
		for (const channel of [left, right]) {
			const v = Math.round(Math.max(-1, Math.min(1, channel[i] * gain)) * 8388607);
			bytes[o] = v & 0xff;
			bytes[o + 1] = (v >> 8) & 0xff;
			bytes[o + 2] = (v >> 16) & 0xff;
			o += 3;
		}
	}
	return bytes;
}

// Renders the chosen layers and returns { blob, names, seconds }.
export function renderStems(comp, { bars, layers: exported, returns, mix, sources = new Map(), onProgress }) {
	const seconds = stemSeconds(comp, bars) + TAIL_SECONDS;
	const length = Math.ceil(seconds * SR);
	const playing = Math.round((seconds - TAIL_SECONDS) * SR);
	// Drums carve the other layers, so they play even when they are not exported
	// themselves, and every stem sounds as it does in the mix.
	const heard = audibleLayers(comp);
	const audible = comp.layers.map((l, i) => exported.includes(i) || (isDrums(l) && heard[i]));
	const song = { ...comp, layers: comp.layers.map((l, i) => (exported.includes(i) ? l : { ...l, space: 0, echo: 0 })) };
	const studio = new Studio(SR, { sources, quality: 2 });
	for (const msg of songMessages(song, { audible, mix })) studio.handle(msg);
	studio.bypassMaster = true;
	const slots = [...exported, ...(returns ? [MAX_LAYERS, MAX_LAYERS + 1] : [])];
	const taps = new Array(MAX_LAYERS + 2).fill(null);
	const stems = slots.map((slot) => {
		taps[slot] = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
		const eq = new Equalizer(SR);
		eq.set(mix?.master?.bands || []);
		return { tap: taps[slot], eq, l: new Float32Array(length), r: new Float32Array(length) };
	});
	studio.console.taps = taps;
	studio.handle({ type: 'play' });
	const L = new Float32Array(BLOCK);
	const R = new Float32Array(BLOCK);
	const level = (mix?.master?.gain ?? 1) * ((comp.master.volume || 0.85) / 0.85) ** 2;
	let stemPeak = 1e-9;
	let mixPeak = 1e-9;
	const report = Math.ceil(length / BLOCK / 40);
	for (let pos = 0, b = 0; pos < length; pos += BLOCK, b++) {
		if (studio.ctx.playing && pos >= playing) studio.handle({ type: 'stop' });
		const n = Math.min(BLOCK, length - pos);
		studio.render(L, R, n);
		studio.song.notes.length = 0;
		L.fill(0);
		R.fill(0);
		for (const { tap, eq, l, r } of stems) {
			if (eq.stages.length) eq.process(tap[0], tap[1], n);
			for (let i = 0; i < n; i++) {
				const x = tap[0][i] * level;
				const y = tap[1][i] * level;
				l[pos + i] = x;
				r[pos + i] = y;
				L[i] += x;
				R[i] += y;
				stemPeak = Math.max(stemPeak, Math.abs(x), Math.abs(y));
			}
		}
		for (let i = 0; i < n; i++) mixPeak = Math.max(mixPeak, Math.abs(L[i]), Math.abs(R[i]));
		if (b % report === 0) onProgress?.(pos / length);
	}
	// One shared gain, so the stems keep their balance and none of them clips.
	const gain = Math.min(CEILING / mixPeak, 0.98 / stemPeak, 8);

	const names = exported.map((index, slot) => stemName(comp, index, slot));
	if (returns) names.push(...returnNames(exported.length));
	const files = stems.map((s, i) => {
		const data = wav24(s.l, s.r, gain);
		s.l = s.r = null;
		return { name: names[i], data };
	});
	files.push({ name: 'about these stems.txt', data: new TextEncoder().encode(aboutText(comp, bars, gain, returns)) });
	onProgress?.(1);
	return { blob: zip(files), names, seconds };
}

export function returnNames(count) {
	return [`${String(count + 1).padStart(2, '0')} space (reverb return).wav`, `${String(count + 2).padStart(2, '0')} echo (delay return).wav`];
}

function aboutText(comp, bars, gain, returns) {
	const bpm = tempoBpm(comp.tempo, comp.base);
	const root = rootHz(comp.root, comp.base);
	const pitches = comp.palette.map((_, d) => {
		const ratio = indexRatio(comp.palette, d);
		return `${ratioLabel(ratio)} (${+((root * ratio[0]) / ratio[1]).toFixed(3)} Hz)`;
	});
	return [
		`${comp.name} — stems from SEEKER`,
		'',
		`tempo: ${bpm} BPM exactly (${tempoLabel(comp.tempo, comp.base)} shown in the app)`,
		`length: ${bars} bars of ${comp.meter}/4 from bar 1, plus ${TAIL_SECONDS} seconds for tails to ring out`,
		`format: 48 kHz, 24-bit stereo WAV`,
		`root: ${root} Hz; every pitch is ${comp.base} Hz × X / 2^N`,
		`palette: ${pitches.join(', ')}`,
		'',
		returns
			? 'Each layer includes its own effects. Space and echo are shared, so they come as two return stems. Line every file up at the start and they add up to the song (before the master clipper and limiter).'
			: 'Each layer includes its own effects but no space or echo, ready for your own reverb and delay.',
		`All stems were scaled together by ${gain >= 1 ? '+' : ''}${(20 * Math.log10(gain)).toFixed(1)} dB so their sum peaks at -1 dBFS; their balance is unchanged.`,
		'',
	].join('\n');
}

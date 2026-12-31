// The automatic mix. It plays the song offline, through the very code that will play
// it live, and listens to every layer and to the space. From that it works out:
//
//   levels    the gain that puts each layer at its role's place against the kick and
//             sub, and, where a bed covers what stands in front of it, one or two
//             gentle cuts in exactly those bands;
//   balance   how the spectrum of the whole compares with the records this
//             instrument was tuned by; the layers that push a region too far are
//             held back there, and the master gets what is left as a broad stroke;
//   space     how loud the reverb comes back against the dry sound;
//   master    the gain that brings the song to one level, and how hard its loudest section
//             is driven into the clipper and the limiter from there.
//
// Kick and sub are never measured: they are made to a fixed level, and everything
// else is set around them. The result depends only on the song (not on its
// faders, mutes, or name), so a link sounds the same everywhere.

import { Studio, songMessages, BLOCK, MAX_LAYERS } from '../../worklet/dsp/studio.js';
import { WIDEST, CEILING, CLIP, Clipper, Limiter } from '../../worklet/dsp/master.js';
import { GatedLoudness, gated } from './loudness.js';
import { Spectrum, BAND_CENTRES, REGIONS, regionPowers } from './spectrum.js';
import { tempoBpm } from '../tuning.js';
import { plainPieces } from '../pieces.js';

export const MIX_SR = 48000;
const REFERENCE_VOLUME = 0.75;
const SPACE_TAP = MAX_LAYERS;
// The level a song's balance is made at, before the master is driven.
const LEVEL = -13;
// How loud the loudest section comes out, in LUFS, and how much of its energy the clipper
// may take for that, in dB: past it a song stays a little quieter rather than break up.
// Without drums there is no drop to be loud.
const LOUD = { drop: { lufs: -8, clipped: -20 }, bass: { lufs: -10, clipped: -24 }, calm: { lufs: -12, clipped: -30 } };
const MOST_DRIVE = 14;
const USUAL_DRIVE = 2.2;

// Loudness of each role with the kick's peak near 0.68, in K-weighted dB. Drums and
// bass keep the level they are made at.
const ROLE_LOUDNESS = { perc: -27, melody: -24, arp: -26, chords: -25.5, drone: -27, rattle: -33, texture: -29.5 };

// Per style: how bright it may be, from the darkness of deep dub (0) to a hard club
// record (1); how far everything around the kick and sub comes forward, in dB; and
// how loud the space is against the dry sound of everything above the lows, in dB.
const CHARACTER = {
	seeker: { bright: 0.08, front: 0, space: -6 },
	ambient: { bright: 0.12, front: 4, space: 0 },
	deep: { bright: 0.2, front: 0.5, space: -4 },
	techno: { bright: 0.42, front: 0.5, space: -7 },
	orbit: { bright: 0.3, front: 2, space: -5 },
	minimal: { bright: 0.3, front: 3, space: -5 },
	cinematic: { bright: 0.18, front: 3, space: -1.5 },
	chime: { bright: 0.35, front: 3.5, space: -4 },
	lofi: { bright: 0.2, front: 2.5, space: -7 },
	pulse: { bright: 0.42, front: 1.5, space: -7 },
	house: { bright: 0.45, front: 1.5, space: -7.5 },
	dnb: { bright: 0.6, front: 1, space: -5 },
	neuro: { bright: 0.75, front: 1, space: -6 },
	breakcore: { bright: 0.65, front: 2, space: -4 },
};
const PLAIN = { bright: 0.3, front: 1.5, space: -5 };
// A song with a line running through it: the line leads, and the beds step behind it.
const lined = (comp) => comp.layers.some((l) => l.engine === 'saws' && l.role === 'arp');
const BEHIND = { chords: -4, drone: -4, texture: -4.5 };
// Distance darkens a song, takes its front away, and puts more of the room around it.
function characterOf(comp) {
	const { bright: usual, front, space } = CHARACTER[comp.style] || PLAIN;
	// A line that runs through a song brings light with it.
	const bright = lined(comp) ? usual + (1 - usual) * 0.6 : usual;
	const far = comp.space.far || 0;
	return { bright: bright * (1 - 0.75 * far), front: front * (1 - 0.7 * far), space: space + (1.5 - space) * 0.6 * far };
}
const ROLE_OFFSET = {
	ambient: { drone: 2, texture: 2.5, chords: 1 },
	cinematic: { drone: 1.5, texture: 1 },
	orbit: { perc: 2, arp: 1 },
	neuro: { perc: 2, texture: 1 },
	chime: { melody: 1 },
	seeker: { arp: 0.5 },
};

// Each region's share of the whole mix's energy, in dB, at both ends of brightness.
const SHARES = {
	dark: { low: -9.5, lowmid: -9, mid: -13.5, himid: -25.5, high: -27 },
	bright: { low: -9.5, lowmid: -11.5, mid: -12.5, himid: -15, high: -16.5 },
};
// Rattles that should be felt before they are heard.
const HUSHED = { paper: -4.5, shadow: -2, flutter: -0.5 };
// What distance does, in dB, when it is all the way up: the notes go behind the bed,
// as they are in the music this instrument follows (4 dB under it, where they used to
// stand 5 to 8 over it), and what surrounds them comes forward.
const DISTANT = { melody: -9, arp: -10, perc: -5, chords: 2.5, drone: 3.5, texture: 3 };
// Glitches are far under everything. Over drums the bed has the kick to stand up to:
// 17 dB under its peak.
const FAINT = { motes: -9 };
const OVER_DRUMS = { melody: -2.5, arp: -6, perc: -5, chords: 8.5, drone: 9.5, texture: 7 };
const CENTRES = { lowmid: 225, mid: 900, himid: 3500, high: 8000 };

// The energy a layer sends to the space at a usual setting, against its own.
const TYPICAL_SEND = -12;
const TYPICAL_RETURN = 3.2;
// What each instrument usually needs, in dB, for the moment before it is measured.
// The loudness of the distant instruments at a usual note, dry and echo together. Their
// notes take longer to arrive than there is time to listen, so what is heard of them
// only moves their level a little from here.
const LOUDNESS = { abyss: -18, drift: -15.5, call: -21, sheet: -23, ether: -26, omen: -20 };
const USUAL = -25;
const TYPICAL_GAIN = { bells: 7, strings: 4, keys: 6, pluck: 9.5, spectra: 1.5, overtones: 10, pad: 9.5, wind: 11, perc: 9, cloud: 7, rattle: 1.5, matter: -1, line: 4.5, felt: 6.5, motes: 12.5, bloom: 0, abyss: -7, drift: -9.5, call: -4, sheet: -2, ether: 1, omen: -5, strand: -9, saws: 0 };
// Instruments that may wait for a quiet section before they are heard at all.
const PATIENT = new Set(['matter', 'line', 'felt', 'motes', 'bloom', 'abyss', 'drift', 'call', 'sheet', 'ether', 'omen', 'strand', 'saws']);

const db = (x) => 10 * Math.log10(x + 1e-14);
const gain = (d) => 10 ** (d / 20);
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const round = (x, k = 1000) => Math.round(x * k) / k;

// What a mix depends on. Two songs with the same key have the same mix.
export function mixKey(comp) {
	const { palette, root, base, tempo, meter, swing, harmony, form, style, space, echo } = comp;
	return JSON.stringify([palette, root, base, tempo, meter, swing, harmony, form, style, space, echo, comp.layers.map((l) => [l.engine, l.role, l.params, l.pattern, l.follow, l.octave, l.gate, l.pan, l.space, l.echo, l.sidechain, l.sections, l.fx, plainPieces(l)])]);
}

// A mix before anything is measured: what is already known about each layer (by
// its id) and typical levels for the rest.
export function roughMix(comp, known = {}) {
	return {
		strips: comp.layers.map((l) => known[l.id] || { gain: round(ROLE_LOUDNESS[l.role] === undefined ? 1 : gain((l.engine === 'bells' && l.role === 'drone' ? -14 : TYPICAL_GAIN[l.engine]) ?? 6)), bands: [] }),
		returns: known.returns || { space: TYPICAL_RETURN, echo: 1.4 },
		master: known.master || { gain: 1, drive: USUAL_DRIVE, bands: [] },
	};
}

// How long to listen: long enough to hear slow layers arrive and loops turn, and
// longer where nothing keeps the time.
function listenSeconds(comp) {
	const beat = 60 / tempoBpm(comp.tempo, comp.base);
	const steady = comp.layers.some((l) => l.role === 'drums' || l.role === 'bass');
	return steady ? clamp(beat * comp.meter * 4, 7, 10) : clamp(beat * comp.meter * 6, 12, 18);
}

function play(comp, sources, mix, heard) {
	const studio = new Studio(MIX_SR, { sources, quality: 2 });
	// What stays out of the first section is listened to as if it played there.
	const early = (l) => (PATIENT.has(l.engine) || comp.space.far > 0) && l.sections !== -1 && !(l.sections & 1);
	// The tide is what happens to the mix, not a part of it.
	const level = { ...comp, space: { ...comp.space, tide: 0 }, layers: comp.layers.map((l) => ({ ...l, volume: REFERENCE_VOLUME, pieces: plainPieces(l), ...(early(l) ? { sections: -1 } : {}) })) };
	for (const msg of songMessages(level, { mix })) studio.handle(msg);
	studio.bypassMaster = true;
	studio.console.tapWhole = true;
	studio.console.taps = Array.from({ length: SPACE_TAP + 2 }, (_, i) => (i < comp.layers.length || i === SPACE_TAP ? [new Float32Array(BLOCK), new Float32Array(BLOCK)] : null));
	studio.handle({ type: 'play' });
	const L = new Float32Array(BLOCK);
	const R = new Float32Array(BLOCK);
	const blocks = Math.ceil((listenSeconds(comp) * MIX_SR) / BLOCK);
	for (let b = 0; b < blocks; b++) {
		studio.render(L, R, BLOCK);
		studio.song.notes.length = 0;
		heard(studio.console.taps);
	}
}

// Bands of a front layer that carry it, and how much a bed covers them.
function unmask(own, front, much = 1) {
	const from = BAND_CENTRES.findIndex((f) => f > 180);
	const top = Math.max(...front.slice(from));
	if (top <= 0) return [];
	const cuts = [];
	const seen = [];
	for (let round_ = 0; round_ < 2; round_++) {
		let best = null;
		for (let k = from; k < BAND_CENTRES.length - 2; k++) {
			if (seen.some((s) => Math.abs(s - k) < 4)) continue;
			// Three neighbouring bands together: masking is not a third-octave wide.
			const a = own[k - 1] + own[k] + own[k + 1];
			const f = front[k - 1] + front[k] + front[k + 1];
			const importance = db(f / top) + 9;
			const cover = db(a / (f + 1e-14)) + 7;
			if (importance <= 0 || cover <= 0) continue;
			const score = Math.min(importance, 9) * cover;
			if (!best || score > best.score) best = { k, score, cover };
		}
		if (!best) break;
		seen.push(best.k);
		cuts.push(['bell', Math.round(BAND_CENTRES[best.k]), -round(clamp(best.cover * 0.32, 0.8, 4.2) * much, 10), 1.1]);
	}
	return cuts;
}

// Which layers stand in front of a layer, by role.
const RANK = { melody: 0, arp: 1, perc: 1, rattle: 9, chords: 2, drone: 3, texture: 4 };

// What a filter does to a band, near enough: a bell's own shape, a shelf's step.
function response([type, freq, cut, q], f) {
	const x = Math.log2(f / freq);
	return type === 'shelf' ? cut / (1 + 2 ** (-3 * x)) : cut / (1 + (x * q * 2.2) ** 2);
}

const shaped = (power, gain_, bands) => power.map((x, k) => x * gain_ ** 2 * bands.reduce((g, band) => g * 10 ** (response(band, BAND_CENTRES[k]) / 10), 1));

function planStrips(comp, heard) {
	const character = characterOf(comp);
	const far = comp.space.far || 0;
	const beaten = comp.layers.some((l) => l.role === 'drums');
	const behind = lined(comp) ? BEHIND : {};
	const strips = comp.layers.map((layer, i) => {
		const target = ROLE_LOUDNESS[layer.role];
		// Where the front leads, the kick and sub step back a little instead.
		if (target === undefined) return { gain: round(gain(-0.55 * character.front)), bands: [] };
		const slow = LOUDNESS[layer.engine];
		const usual = slow ?? USUAL - (TYPICAL_GAIN[layer.engine] ?? 6);
		// Sparse songs may not have said much by now, so a level is not taken too far on it.
		const least = slow !== undefined ? 4 : far ? 8 : 200;
		const now = clamp(heard[i].loud, usual - least, usual + least);
		if (!slow && !far && now < -90) return { gain: PATIENT.has(layer.engine) ? round(gain(TYPICAL_GAIN[layer.engine])) : 1, bands: [] };
		const offset = (ROLE_OFFSET[comp.style]?.[layer.role] || 0) + (layer.role === 'rattle' ? (HUSHED[layer.params.mode] || 0) / 0.75 : character.front);
		// A lamp is one plain tone and needs to stand 4 dB under the bed, not 8.
		const lamp = layer.engine === 'strand' && layer.role === 'melody' ? 3.5 : layer.engine === 'saws' && layer.role === 'arp' ? 3 : 0;
		const back = (((beaten ? OVER_DRUMS : DISTANT)[layer.role] || 0) + (FAINT[layer.engine] || 0)) * far + lamp + (behind[layer.role] || 0);
		return { gain: round(gain(clamp(target + offset * 0.75 + back - now, -26, 26))), bands: [] };
	});
	const power = comp.layers.map((_, i) => shaped(heard[i].bands, strips[i].gain, []));
	comp.layers.forEach((layer, i) => {
		const rank = RANK[layer.role];
		if (rank === undefined || rank < 2 || rank === 9) return;
		const front = new Float64Array(BAND_CENTRES.length);
		comp.layers.forEach((other, j) => {
			if (j !== i && RANK[other.role] < rank) power[j].forEach((x, k) => (front[k] += x));
		});
		strips[i].bands = unmask(power[i], front, 1 - 0.8 * (comp.space.far || 0));
	});
	return strips;
}

// Holds back the layers that push a region of the spectrum too far, and leaves
// what is still off for a broad stroke on the master.
function balance(comp, strips, power, whole, hasLows) {
	const { bright, front } = characterOf(comp);
	const far = comp.space.far || 0;
	// Without hats there is no reason for a top.
	const lid = comp.layers.some((l) => l.role === 'drums') ? 0 : far;
	const regions = regionPowers(whole);
	const total = Object.values(regions).reduce((a, b) => a + b, 0);
	// Styles that lead with their front have more of everything above the lows.
	const target = (name) => SHARES.dark[name] + (SHARES.bright[name] - SHARES.dark[name]) * bright + (name === 'low' ? 0 : front * 0.7) - ({ mid: 2.5, himid: 7, high: 8 }[name] || 0) * lid;
	// Without a kick and sub the middle is what everything is measured against.
	const zero = hasLows ? db(total) : db(regions.mid) - target('mid');
	const master = [];
	const fixed = comp.layers.map(() => []);
	if (hasLows) {
		// Kick and sub are touched together or not at all, so they stay in phase.
		const over = db(regions.low) - zero - target('low') - 2;
		if (over > 0.5) master.push(['bell', Math.round(comp.base * 1.9), -round(clamp(over * 0.8, 0, 3.5), 10), 0.9]);
	}
	for (const name of ['lowmid', 'mid', 'himid', 'high']) {
		if (!hasLows && name === 'mid') continue;
		const error = db(regions[name]) - zero - target(name);
		const slack = name === 'himid' || name === 'high' ? 1 : 2;
		let need = error > slack ? -(error - slack) : error < -slack - 1 ? (-slack - 1 - error) * 0.6 : 0;
		need = clamp(need, -9, name === 'himid' || name === 'high' ? 3 : 2.5);
		if (Math.abs(need) < 0.4) continue;
		let rest = need;
		if (need < 0) {
			// The loudest contributor takes most of the cut.
			const [lo, hi] = REGIONS[name];
			const share = power.map((bands) => bands.reduce((s, x, k) => (BAND_CENTRES[k] >= lo && BAND_CENTRES[k] < hi ? s + x : s), 0));
			const sum = share.reduce((a, b) => a + b, 0) || 1;
			const order = share.map((x, i) => [x / sum, i]).sort((a, b) => b[0] - a[0]);
			for (const [part, i] of order.slice(0, 2)) {
				if (part < 0.3 || comp.layers[i].role === 'bass') continue;
				const cut = round(clamp(need * (0.35 + part * 0.6), -8, 0), 10);
				fixed[i].push(name === 'high' ? ['shelf', 6500, cut, 0.6] : ['bell', CENTRES[name], cut, 0.55]);
				rest -= cut * part;
			}
		}
		rest = round(clamp(rest, -4.5, 3), 10);
		if (Math.abs(rest) >= 0.4) master.push(name === 'high' ? ['shelf', 7000, rest, 0.6] : ['bell', CENTRES[name], rest, 0.5]);
	}
	return { master, strips: strips.map((s, i) => ({ gain: s.gain, bands: [...s.bands, ...fixed[i]] })), regions, total };
}

// The peaks of a signal, block by block, for judging how far they stand out.
class Peaks {
	constructor() {
		this.list = [];
	}

	add(L, R) {
		let p = 0;
		for (let i = 0; i < L.length; i++) p = Math.max(p, Math.abs(L[i]), Math.abs(R[i]));
		this.list.push(p);
	}

	// The level only one block in a hundred passes.
	get high() {
		const sorted = Float32Array.from(this.list).sort();
		return sorted[Math.floor(sorted.length * 0.99)] || 0;
	}
}

// --- Loudness ------------------------------------------------------------------------

// The section with the most going on, drums and bass before all, as a song of its own.
export function dropOf(comp) {
	const { count, tones } = comp.form;
	const plays = (layer, s) => layer.sections === -1 || !!((layer.sections >> s) & 1);
	const weight = (l) => (l.role === 'drums' || l.role === 'bass' ? 3 : 1);
	const much = Array.from({ length: count }, (_, s) => comp.layers.reduce((sum, l) => sum + (plays(l, s) ? weight(l) : 0), 0));
	const at = much.indexOf(Math.max(...much));
	return {
		comp: { ...comp, form: { ...comp.form, count: 1, tones: [tones[at % tones.length]] }, layers: comp.layers.map((l) => ({ ...l, sections: -1 })) },
		audible: comp.layers.map((l) => plays(l, at)),
	};
}

// Plays the drop up to where the clipper begins.
function playDrop(comp, sources, mix) {
	const { comp: drop, audible } = dropOf(comp);
	const studio = new Studio(MIX_SR, { sources, quality: 2 });
	const level = { ...drop, space: { ...drop.space, tide: 0 }, master: undefined, layers: drop.layers.map((l) => ({ ...l, volume: REFERENCE_VOLUME, pieces: plainPieces(l) })) };
	for (const msg of songMessages(level, { audible, mix })) studio.handle(msg);
	studio.master.open = true;
	studio.handle({ type: 'play' });
	// Slow sounds and the space need a moment to be there.
	const beat = 60 / tempoBpm(comp.tempo, comp.base);
	const before = Math.ceil((3 * MIX_SR) / BLOCK);
	const blocks = Math.ceil((clamp(beat * comp.meter * 3, 5, 8) * MIX_SR) / BLOCK);
	const L = new Float32Array(blocks * BLOCK);
	const R = new Float32Array(blocks * BLOCK);
	const [l, r] = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
	for (let b = -before; b < blocks; b++) {
		studio.render(l, r, BLOCK);
		studio.song.notes.length = 0;
		if (b < 0) continue;
		L.set(l, b * BLOCK);
		R.set(r, b * BLOCK);
	}
	const has = (role) => comp.layers.some((x, i) => audible[i] && x.role === role);
	return { L, R, want: has('drums') ? LOUD.drop : has('bass') ? LOUD.bass : LOUD.calm };
}

// What comes out of the clipper and the limiter for a drive: LUFS, and the share of the
// energy that was clipped, in dB.
function driven({ L, R }, drive) {
	const [cl, cr] = [new Clipper(), new Clipper()];
	const limiter = new Limiter(MIX_SR);
	const ear = new GatedLoudness(MIX_SR);
	const [l, r] = [new Float32Array(BLOCK), new Float32Array(BLOCK)];
	let cut = 0;
	let all = 1e-12;
	for (let from = 0; from < L.length; from += BLOCK) {
		for (let i = 0; i < BLOCK; i++) {
			const x = L[from + i] * drive;
			const y = R[from + i] * drive;
			l[i] = cl.process(x / CLIP) * CLIP;
			r[i] = cr.process(y / CLIP) * CLIP;
			cut += (x - l[i]) ** 2 + (y - r[i]) ** 2;
			all += x * x + y * y;
		}
		limiter.process(l, r, BLOCK);
		ear.add(l, r);
	}
	return { lufs: ear.db - 0.69, clipped: db(cut / all) };
}

// How hard to drive a song: up to its loudness, not past what it can take, and never less
// than what brings its highest peak to the ceiling.
function findDrive(drop) {
	const { L, R, want } = drop;
	let peak = 1e-4;
	for (let i = 0; i < L.length; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
	const least = clamp(20 * Math.log10(CEILING / peak), -24, 24);
	let low = least;
	let high = Math.max(least, MOST_DRIVE);
	for (let k = 0; k < 6 && high - low > 0.1; k++) {
		const at = (low + high) / 2;
		const { lufs, clipped } = driven(drop, gain(at));
		if (lufs < want.lufs && clipped < want.clipped) low = at;
		else high = at;
	}
	return round(gain((low + high) / 2));
}

export function automix(comp, sources = new Map()) {
	if (!comp.layers.length) return { strips: [], returns: { space: 1, echo: 1 }, master: { gain: 1, drive: 1, bands: [] } };
	const character = characterOf(comp);
	const isLow = (layer) => ROLE_LOUDNESS[layer.role] === undefined;
	const hasLows = comp.layers.some(isLow);
	const ears = () => ({ loudness: new GatedLoudness(MIX_SR), spectrum: new Spectrum(MIX_SR), mid: 0, side: 0 });
	const hear = (ear, l, r) => {
		ear.loudness.add(l, r);
		ear.spectrum.add(l, r);
		for (let k = 0; k < BLOCK; k++) {
			ear.mid += (l[k] + r[k]) ** 2;
			ear.side += (l[k] - r[k]) ** 2;
		}
	};
	const layers = comp.layers.map(ears);
	const room = ears();
	const peaks = new Peaks();
	const lowL = new Float32Array(BLOCK);
	const lowR = new Float32Array(BLOCK);
	// Rough levels while listening, so layers make room for each other as they will.
	const rough = roughMix(comp);
	play(comp, sources, rough, (taps) => {
		lowL.fill(0);
		lowR.fill(0);
		comp.layers.forEach((layer, i) => {
			const [l, r] = taps[i];
			hear(layers[i], l, r);
			if (!isLow(layer)) return;
			for (let k = 0; k < BLOCK; k++) {
				lowL[k] += l[k];
				lowR[k] += r[k];
			}
		});
		peaks.add(lowL, lowR);
		hear(room, ...taps[SPACE_TAP]);
	});
	// Everything as it would be at a gain of one.
	const heard = layers.map((ear, i) => {
		const g = rough.strips[i].gain;
		return { loud: ear.loudness.db - 2 * db(g), bands: ear.spectrum.bands.map((x) => x / g ** 2) };
	});

	const strips = planStrips(comp, heard);
	const loudness = (i) => 10 ** (heard[i].loud / 10) * strips[i].gain ** 2;

	// The space sits at a set distance behind the dry sound it comes from, moved by
	// how much of it the song asks for: turning a send up is always heard. The echo
	// repeats single layers and keeps the level it was thrown at.
	let dry = 1e-12;
	let sent = 1e-12;
	let sentRough = 1e-12;
	comp.layers.forEach((layer, i) => {
		const send = layer.space ** 4;
		sentRough += 10 ** (heard[i].loud / 10) * rough.strips[i].gain ** 2 * send;
		if (isLow(layer)) return;
		dry += loudness(i);
		sent += loudness(i) * send;
	});
	const asked = clamp(db(sent / dry) - TYPICAL_SEND, -30, 8);
	// What comes back for what goes in, whatever the size and kind of the space.
	const back = room.loudness.db - db(sentRough) - 2 * db(rough.returns.space);
	const silent = room.loudness.db < -80;
	const wet = db(dry) + character.space + asked;
	const returned = silent ? TYPICAL_RETURN : gain(clamp(wet - back - db(sent), -6, 20));
	const wetPower = silent ? 0 : 10 ** ((back + db(sent)) / 10) * returned ** 2;
	const wetScale = silent ? 0 : wetPower / 10 ** (room.loudness.db / 10);

	const whole = () => {
		const sum = room.spectrum.bands.map((x) => x * wetScale);
		strips.forEach((s, i) => shaped(heard[i].bands, s.gain, s.bands).forEach((x, k) => (sum[k] += x)));
		return sum;
	};
	// Where everything above the lows is faint, it comes forward together.
	if (hasLows) {
		const region = regionPowers(whole());
		const all = Object.values(region).reduce((a, b) => a + b, 0);
		const faint = clamp((-17.5 - db(region.mid / all)) * 0.7, 0, 5);
		comp.layers.forEach((layer, i) => {
			if (!isLow(layer) && layer.role !== 'rattle') strips[i].gain *= gain(faint);
		});
	}
	const balanced = balance(comp, strips, strips.map((s, i) => shaped(heard[i].bands, s.gain, s.bands)), whole(), hasLows);

	// Loudness first; then no more than the clipper and limiter can take cleanly. A
	// kick that stands far above a sparse song comes down a little to meet it.
	const together = (scale) => room.loudness.hops.map((x, j) => layers.reduce((sum, ear, i) => sum + ear.loudness.hops[j] * scale(i), x * wetScale));
	const change = (i) => (strips[i].gain / rough.strips[i].gain) ** 2;
	// The equalizers change the loudness too.
	const ear = (bands) => db(bands.reduce((sum, x, k) => sum + x * (BAND_CENTRES[k] < 90 ? (BAND_CENTRES[k] / 90) ** 2 : BAND_CENTRES[k] > 1500 ? 2.2 : 1), 0));
	const equalized = balanced.strips.map((s, i) => shaped(shaped(heard[i].bands, s.gain, s.bands), 1, balanced.master)).reduce((sum, bands) => sum.map((x, k) => x + bands[k]), shaped(room.spectrum.bands.map((x) => x * wetScale), 1, balanced.master));
	const plain = strips.map((s, i) => shaped(heard[i].bands, s.gain, [])).reduce((sum, bands) => sum.map((x, k) => x + bands[k]), room.spectrum.bands.map((x) => x * wetScale));
	// So does the master, where it keeps the sides from outweighing the middle.
	const mid = layers.reduce((sum, l, i) => sum + l.mid * change(i), room.mid * wetScale) + 1e-9;
	const side = layers.reduce((sum, l, i) => sum + l.side * change(i), room.side * wetScale);
	const narrowed = db((mid + Math.min(side, WIDEST ** 2 * mid)) / (mid + side));
	const wanted = LEVEL + (hasLows ? 0 : -2) - 2.5 * (comp.space.tide || 0) - gated(together(change)) - (ear(equalized) - ear(plain)) - narrowed;
	const others = 10 ** (gated(together((i) => (isLow(comp.layers[i]) ? 0 : change(i)))) / 20);
	const lowGain = Math.max(...comp.layers.map((l, i) => (isLow(l) ? strips[i].gain / rough.strips[i].gain : 0)));
	const headroom = 20 * Math.log10(0.891 / Math.max(1e-4, peaks.high * lowGain + others)) + 4.5;
	const over = clamp((wanted - headroom) * 0.7, 0, 5);
	const out = balanced.strips.map((s, i) => ({ gain: round(isLow(comp.layers[i]) ? s.gain * gain(-over) : s.gain), bands: s.bands }));
	const mix = {
		strips: out,
		returns: { space: round(returned), echo: 1.4 },
		master: { gain: round(gain(clamp(Math.min(wanted, headroom + over), -24, 24))), drive: 1, bands: balanced.master },
	};
	mix.master.drive = findDrive(playDrop(comp, sources, mix));
	return mix;
}

// Share links carry the whole song in the address (?s=…), so a static site can
// reproduce any song with no server, and every song has an address of its own
// that link previews fetch fresh. Links with the song in the fragment (#s=…)
// still open. Two forms, and a link uses the shorter:
//
//   seed  "g4.7-42.2kq8f0.k3x1[.patch]": a song made by a roll is rebuilt from its
//         generator version, style, base (left out for 48 Hz), and seed; the four
//         characters after the seed fingerprint the generated song, so one that no
//         longer comes out the same is recognized. Edits since then travel as a
//         patch. Older generators are kept (gen3/, gen5/), so their links stay true.
//   full  "z…": the whole song packed into positional arrays (parameters as
//         knob-grid integers, notes as small deltas), deflated, base64url.
//
// The browser's own storage keeps the full form, which survives generator changes.
//
// Links made by the first SEEKER ("g2…", formats 1 and 2) belong to its own page,
// one folder up, where they play exactly as they always have: decode throws an
// EarlierLink for them, and main.js sends the visitor there.

import { cleanComposition, ROLES, SPACES } from './state.js';
import { BASES } from './tuning.js';
import { INSTRUMENTS, INSTRUMENT_ORDER, EFFECTS, EFFECT_ORDER, gridStep, fromNorm, PARAM_GRID } from './instruments.js';
import { packPieces, unpackPieces } from './pieces.js';
import { STYLE_ORDER, GENERATOR_VERSION, generateComposition } from './generate.js';

const FORMAT = 3;
const FIRST_GENERATOR = 3;
const NOW = { version: GENERATOR_VERSION, INSTRUMENTS, EFFECTS, generateComposition };

// A generator and the parameters it knew. Old ones are fetched when a link needs them.
async function generator(version) {
	// Versions 6 to 8 are the newest one, asking fewer questions.
	if (version > 5 && version < GENERATOR_VERSION) return { ...NOW, version, generateComposition: (seed, style, hz) => generateComposition(seed, style, hz, version) };
	if (version < 3 || version > 5) return NOW;
	const [made, defs] = await Promise.all(version === 3 ? [import('./gen3/generate.js'), import('./gen3/instruments.js')] : [import('./gen5/generate.js'), import('./gen5/instruments.js')]);
	return { version, INSTRUMENTS: defs.INSTRUMENTS, EFFECTS: defs.EFFECTS, generateComposition: (seed, style, hz) => made.generateComposition(seed, style, hz, version) };
}

const ROLE_ORDER = Object.keys(ROLES);
const pct = (x) => Math.round(x * 100);
const twentieths = (x) => Math.round(x * 20);

// --- Packing -------------------------------------------------------------------

function packParams(defs, params) {
	return defs.map((d) => (d.type === 'choice' ? d.options.indexOf(params[d.id]) : d.step ? params[d.id] : gridStep(d, params[d.id])));
}

function unpackParams(defs, values) {
	const out = {};
	defs.forEach((d, i) => {
		const v = values?.[i];
		if (v === undefined || v === null) return;
		if (d.type === 'choice') out[d.id] = d.options[v];
		else out[d.id] = d.step ? v : fromNorm(d, v / PARAM_GRID);
	});
	return out;
}

// withOrigin appends where a generated song came from (for browser storage,
// so a reloaded song can still be shared as a short seed link). `as` packs a song
// the way an older generator's links did, without what came later.
export function pack(comp, withOrigin = false, as = NOW) {
	const packed = [
		FORMAT,
		comp.name,
		STYLE_ORDER.indexOf(comp.style),
		comp.palette,
		comp.root,
		comp.tempo,
		pct(comp.swing),
		comp.harmony,
		[pct(comp.space.size), pct(comp.space.tone), SPACES.indexOf(comp.space.kind), pct(comp.space.shimmer), pct(comp.space.clear), ...(as.version > 5 ? [pct(comp.space.far), pct(comp.space.tide)] : [])],
		[comp.echo.time, pct(comp.echo.feedback), pct(comp.echo.tone)],
		pct(comp.master.volume),
		comp.layers.map((l) => {
			// Notes are sorted, so each step is stored as the distance from the last.
			let last = 0;
			const notes = l.pattern.notes.flatMap((n) => {
				const delta = n[0] - last;
				last = n[0];
				return [delta, n[1], n[2], twentieths(n[3]), twentieths(n[4])];
			});
			return [
				INSTRUMENT_ORDER.indexOf(l.engine),
				ROLE_ORDER.indexOf(l.role),
				l.color,
				(l.follow ? 1 : 0) | (l.mute ? 2 : 0) | (l.solo ? 4 : 0),
				l.octave,
				pct(l.gate),
				pct(l.volume),
				pct(l.pan),
				pct(l.space),
				pct(l.echo),
				packParams((as.INSTRUMENTS[l.engine] || INSTRUMENTS[l.engine]).params, l.params),
				[l.pattern.rate, l.pattern.length, notes],
				l.fx.map((f) => [EFFECT_ORDER.indexOf(f.type), f.on ? 1 : 0, packParams((as.EFFECTS[f.type] || EFFECTS[f.type]).params, f.params)]),
				pct(l.sidechain),
				l.sections,
				// Last, and only when there are any: a song without them packs as it always has.
				...(l.pieces ? [packPieces(l.pieces)] : []),
			];
		}),
		[BASES.indexOf(comp.base), comp.meter, comp.form.bars, comp.form.count, comp.form.fills ? 1 : 0, ...(as.version > 3 ? [comp.form.tones, comp.form.ground ? 1 : 0] : [])],
	];
	if (withOrigin && comp.origin) packed.push([comp.origin.v, comp.origin.seed, comp.origin.style, comp.origin.base]);
	return packed;
}

function unpackNotes(flat) {
	const notes = [];
	let step = 0;
	for (let i = 0; i + 4 < flat.length; i += 5) {
		step += flat[i];
		notes.push([step, flat[i + 1], flat[i + 2], flat[i + 3] / 20, flat[i + 4] / 20]);
	}
	return notes;
}

// A link from the first SEEKER.
export class EarlierLink extends Error {}

export function unpack(data) {
	const format = Array.isArray(data) ? data[0] : null;
	if (format === 1 || format === 2) throw new EarlierLink();
	if (format !== FORMAT) throw new Error('unknown song format');
	const [, name, style, palette, root, tempo, swing, harmony, space, echo, volume, layers, song = [], origin] = data;
	return cleanComposition({
		origin: Array.isArray(origin) ? { v: origin[0], seed: origin[1], style: origin[2], base: origin[3] } : null,
		base: BASES[song[0]],
		meter: song[1],
		form: { bars: song[2], count: song[3], fills: !!song[4], tones: song[5], ground: song[6] !== 0 },
		name,
		style: STYLE_ORDER[style] ?? null,
		palette,
		root,
		tempo,
		swing: swing / 100,
		harmony,
		space: { size: space[0] / 100, tone: space[1] / 100, kind: SPACES[space[2]], shimmer: space[3] / 100, clear: space[4] / 100, far: (space[5] || 0) / 100, tide: (space[6] || 0) / 100 },
		echo: { time: echo[0], feedback: echo[1] / 100, tone: echo[2] / 100 },
		master: { volume: volume / 100 },
		layers: (layers || []).map((l) => {
			const engine = INSTRUMENT_ORDER[l[0]];
			return {
				engine,
				role: ROLE_ORDER[l[1]],
				color: l[2],
				follow: !!(l[3] & 1),
				mute: !!(l[3] & 2),
				solo: !!(l[3] & 4),
				octave: l[4],
				gate: l[5] / 100,
				volume: l[6] / 100,
				pan: l[7] / 100,
				space: l[8] / 100,
				echo: l[9] / 100,
				params: INSTRUMENTS[engine] ? unpackParams(INSTRUMENTS[engine].params, l[10]) : {},
				pattern: { rate: l[11]?.[0], length: l[11]?.[1], notes: unpackNotes(l[11]?.[2] || []) },
				fx: (l[12] || []).map((f) => {
					const type = EFFECT_ORDER[f[0]];
					return { type, on: !!f[1], params: EFFECTS[type] ? unpackParams(EFFECTS[type].params, f[2]) : {} };
				}),
				sidechain: (l[13] ?? 0) / 100,
				sections: l[14],
				pieces: unpackPieces(l[15]),
			};
		}),
	});
}

// --- Patches: what changed since a song was generated -----------------------------
//
// A patch mirrors the packed song: an object lists, by position, what changed
// inside an array ("n" gives a new length); any other value replaces what was
// there. Packed songs contain only numbers, strings, and arrays, so an object
// always means "descend". Each level keeps whichever is shorter, the patch or
// the replacement.

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function diff(a, b) {
	if (same(a, b)) return undefined;
	if (!Array.isArray(a) || !Array.isArray(b)) return b;
	const patch = {};
	for (let i = 0; i < b.length; i++) {
		const d = diff(a[i], b[i]);
		if (d !== undefined) patch[i] = d;
	}
	if (a.length !== b.length) patch.n = b.length;
	return JSON.stringify(patch).length < JSON.stringify(b).length ? patch : b;
}

export function makePatch(base, current) {
	const patch = diff(base, current);
	return patch === undefined ? null : patch;
}

export function applyPatch(base, patch) {
	if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) return patch;
	const out = Array.isArray(base) ? base.slice() : [];
	if (Number.isInteger(patch.n)) out.length = patch.n;
	for (const [key, value] of Object.entries(patch)) {
		if (key === 'n') continue;
		const i = Number(key);
		out[i] = applyPatch(out[i], value);
	}
	return out;
}

// FNV-1a of the generated song, as four base-36 characters.
function fingerprint(packed) {
	const text = JSON.stringify(packed);
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
	return ((h >>> 0) % 36 ** 4).toString(36).padStart(4, '0');
}

// --- Bytes and text ------------------------------------------------------------------

function toBase64Url(bytes) {
	let binary = '';
	for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text) {
	const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
	const bytes = new Uint8Array(binary.length);
	for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
	return bytes;
}

async function transform(bytes, stream) {
	const response = new Response(new Blob([bytes]).stream().pipeThrough(stream));
	return new Uint8Array(await response.arrayBuffer());
}

const canCompress = typeof CompressionStream !== 'undefined';

// "z" + deflated JSON, or "j" + plain JSON when that is shorter (tiny patches)
// or the browser lacks CompressionStream.
async function packText(value) {
	const bytes = new TextEncoder().encode(JSON.stringify(value));
	const plain = `j${toBase64Url(bytes)}`;
	if (!canCompress) return plain;
	try {
		const zipped = `z${toBase64Url(await transform(bytes, new CompressionStream('deflate-raw')))}`;
		return zipped.length < plain.length ? zipped : plain;
	} catch {
		return plain;
	}
}

async function unpackText(text) {
	let bytes = fromBase64Url(text.slice(1));
	if (text[0] === 'z') bytes = await transform(bytes, new DecompressionStream('deflate-raw'));
	else if (text[0] !== 'j') throw new Error('unknown song encoding');
	return JSON.parse(new TextDecoder().decode(bytes));
}

// --- Encoding ------------------------------------------------------------------------

export function encodeFull(comp) {
	return packText(pack(comp));
}

// For this browser's own storage: the full song plus its origin.
export function encodeStored(comp) {
	return packText(pack(comp, true));
}

const bare = (comp) => JSON.stringify(comp, (key, value) => (key === 'id' || key === 'origin' ? undefined : value));

async function encodeSeed(comp) {
	const { v, seed, style, base: hz } = comp.origin;
	const from = await generator(v);
	if (from.version !== v) return null;
	const now = pack(comp, false, from);
	// An older generator's link cannot carry what was added to the song since.
	if (from !== NOW && bare(unpack(now)) !== bare(unpack(pack(comp)))) return null;
	const base = pack(from.generateComposition(seed, style, hz), false, from);
	const head = `g${v}.${style ? STYLE_ORDER.indexOf(style) : 'x'}${hz === BASES[0] ? '' : `-${hz}`}.${seed.toString(36)}.${fingerprint(base)}`;
	const patch = makePatch(base, now);
	return patch ? `${head}.${await packText(patch)}` : head;
}

// The shortest text that reproduces the song.
export async function encode(comp) {
	const full = await encodeFull(comp);
	if (!comp.origin) return full;
	const seeded = await encodeSeed(comp);
	return seeded && seeded.length < full.length ? seeded : full;
}

// Resolves to the song. A seed link that its generator no longer turns into the same
// song comes back marked `outdated`.
export async function decode(text) {
	if (text[0] !== 'g') return unpack(await unpackText(text));
	const [version, kind, seedText, hash, patchText] = text.slice(1).split('.');
	if (Number(version) < FIRST_GENERATOR) throw new EarlierLink();
	const [styleCode, hzText] = (kind || 'x').split('-');
	const hz = BASES.includes(Number(hzText)) ? Number(hzText) : BASES[0];
	const style = styleCode === 'x' ? null : STYLE_ORDER[Number(styleCode)] ?? null;
	const seed = parseInt(seedText, 36) >>> 0;
	const from = await generator(Number(version));
	const base = pack(from.generateComposition(seed, style, hz), false, from);
	const packed = patchText ? applyPatch(base, await unpackText(patchText)) : base;
	const comp = unpack(packed);
	comp.origin = { v: from.version, seed, style, base: hz };
	if (Number(version) !== from.version || fingerprint(base) !== hash) comp.outdated = true;
	return comp;
}

export function songUrl(payload) {
	return `${location.origin}${location.pathname}?s=${payload}`;
}

// The song in an address, from its query or its fragment.
export function payloadFromLocation(loc = location) {
	const match = /[?&#]s=([A-Za-z0-9_.-]+)/.exec(`${loc.search}${loc.hash}`);
	return match ? match[1] : null;
}

// The published song this one was made from, by its name on SEEKER SPACE ("k3x9q2mw-1a2b3c4d").
const PUBLISHED = /^[a-z0-9]{4,24}-[0-9a-f]{8}$/;
export const cleanFrom = (id) => (PUBLISHED.test(id || '') ? id : null);

export function fromLocation(loc = location) {
	return cleanFrom(new URLSearchParams(loc.search).get('from'));
}

// SEEKER SPACE, where songs are published: its front, or the published song this one came from.
// On its own domain the studio is a folder of it; elsewhere the two are beside each other.
export function spaceUrl(from = null) {
	const url = new URL(location.hostname === 'seekerspace.net' ? '/' : '../../seeker-space/', location.href.split(/[?#]/)[0]);
	if (from) url.searchParams.set('song', from);
	return url.href;
}

// The same place, with this song filled in to be published.
export function publishUrl(payload, from = null) {
	const url = new URL(spaceUrl());
	url.searchParams.set('publish', payload);
	if (from) url.searchParams.set('from', from);
	return url.href;
}

// Where we are to be followed.
export const FOLLOW = 'https://x.com/TheSeekerGame';

// A post on Facebook with this link in it: it takes nothing else.
export function facebookUrl(url) {
	return `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`;
}

// A post on X with this text in it.
export function xIntentUrl(text) {
	return `https://x.com/intent/post?text=${encodeURIComponent(text)}`;
}

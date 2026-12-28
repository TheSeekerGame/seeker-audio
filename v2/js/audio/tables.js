// Wavetables for the spectra instrument, made with Paul Nasca's PADsynth method:
// every harmonic of a note is drawn into a long spectrum as a narrow bell of
// energy instead of a line, all phases are random, and one inverse Fourier
// transform turns the whole thing into a seamless loop. What comes out is what a
// room full of players sounds like: no beating pattern, no chorus, just width.
// Reading one loop from two places gives two independent sides.
//
// The bells are centred on exact harmonics, so the pitch stays in the tuning
// however wide they are. Tables are made off the audio thread and cost nothing
// to play. Plain JavaScript, shared by workers and tests.

import { Rng } from '../rng.js';

export const TABLE_SIZE = 131072;
const HALF = TABLE_SIZE / 2;

const near = (f, center, width) => Math.exp(-(((Math.log2(f / center)) / width) ** 2));

// Vowels as formant peaks: [frequency, level, width in octaves].
const OO = [[320, 1, 0.3], [760, 0.35, 0.28], [2500, 0.03, 0.25]];
const AH = [[760, 1, 0.34], [1180, 0.7, 0.28], [2750, 0.22, 0.24], [3500, 0.12, 0.2]];
const EH = [[480, 1, 0.3], [1750, 0.45, 0.25], [2600, 0.25, 0.22]];
const formant = (f, peaks) => peaks.reduce((sum, [c, a, w]) => sum + a * near(f, c, w), 0.004);

const OVERTONE_SET = new Set([1, 3, 7, 9, 19, 21]);
const odd = (h) => {
	while (h % 2 === 0) h /= 2;
	return h;
};

// Each source gives a harmonic's level at two ends of its colour, how wide the
// bells are (in cents), and how fast they widen with harmonic number.
export const SPECTRA = {
	voices: { cents: 26, spread: 0.9, dark: (h, f) => h ** -0.5 * formant(f, OO), bright: (h, f) => h ** -0.35 * (formant(f, AH) + formant(f, EH) * 0.3) },
	strings: { cents: 20, spread: 0.95, dark: (h, f) => h ** -1.5 * (0.6 + near(f, 290, 0.5)), bright: (h, f) => h ** -1.02 * (0.5 + near(f, 480, 0.6) + 0.8 * near(f, 2400, 0.6)) },
	glass: { cents: 5, spread: 0.7, dark: (h) => ([1, 3, 4].includes(h) ? 1 / h : 0.02 / h), bright: (h) => ([1, 3, 5, 8, 13, 21].includes(h) ? h ** -0.6 : 0.01 / h) },
	metal: { cents: 8, spread: 0.8, dark: (h) => (OVERTONE_SET.has(odd(h)) ? h ** -1.2 : 0), bright: (h, f) => (OVERTONE_SET.has(odd(h)) && h > 1 ? h ** -0.45 * (0.3 + near(f, 1900, 0.9)) : h === 1 ? 0.7 : 0) },
	air: { cents: 85, spread: 1, dark: (h) => h ** -1.9, bright: (h, f) => h ** -1.05 * (0.5 + near(f, 3200, 0.8)) },
	horns: { cents: 11, spread: 0.9, dark: (h, f) => h ** -0.6 * near(f, 260, 0.9), bright: (h, f) => h ** -0.5 * (near(f, 520, 1) + 0.35 * near(f, 1500, 0.7)) },
	hollow: { cents: 13, spread: 0.9, dark: (h) => (h % 2 ? h ** -1.8 : 0.03 / h), bright: (h) => (h % 2 ? h ** -1.05 : 0.05 / h) },
	aurora: { cents: 15, spread: 0.85, dark: (h, f) => (h === 1 ? 1 : 0.45 * near(h, 6, 0.7) * (0.3 + near(f, 900, 1))), bright: (h, f) => (h === 1 ? 0.5 : near(h, 11, 0.8) * (0.4 + near(f, 2600, 0.9))) },
	deep: { cents: 24, spread: 1, dark: (h) => h ** -2.6, bright: (h) => h ** -1.7 * (h % 2 ? 1 : 0.55) },
	organum: { cents: 8, spread: 0.85, dark: (h) => ([1, 2, 3, 4].includes(h) ? 1 / h : 0), bright: (h) => (odd(h) <= 3 ? h ** -0.75 : 0) },
};
export const SPECTRA_ORDER = Object.keys(SPECTRA);

// Tables are drawn for notes an octave apart, from 48 Hz up, and played up to
// half an octave either way, so formants stay where voices keep them.
export const TABLE_NOTES = [48, 96, 192, 384, 768, 1536];

export function tableZone(freq) {
	return Math.min(TABLE_NOTES.length - 1, Math.max(0, Math.round(Math.log2(freq / 48))));
}

export const tableId = (source, zone) => `${source}:${zone}`;

// In-place inverse FFT (radix 2), sized for one table. Twiddles are made once.
let COS = null;
let SIN = null;
let REVERSED = null;

function prepare() {
	COS = new Float64Array(HALF);
	SIN = new Float64Array(HALF);
	for (let i = 0; i < HALF; i++) {
		COS[i] = Math.cos((2 * Math.PI * i) / TABLE_SIZE);
		SIN[i] = Math.sin((2 * Math.PI * i) / TABLE_SIZE);
	}
	REVERSED = new Uint32Array(TABLE_SIZE);
	const bits = Math.log2(TABLE_SIZE);
	for (let i = 0; i < TABLE_SIZE; i++) REVERSED[i] = (REVERSED[i >> 1] >> 1) | ((i & 1) << (bits - 1));
}

function transform(re, im) {
	for (let i = 0; i < TABLE_SIZE; i++) {
		const j = REVERSED[i];
		if (i < j) {
			const a = re[i];
			re[i] = re[j];
			re[j] = a;
			const b = im[i];
			im[i] = im[j];
			im[j] = b;
		}
	}
	for (let len = 2; len <= TABLE_SIZE; len <<= 1) {
		const half = len >> 1;
		const stride = TABLE_SIZE / len;
		for (let i = 0; i < TABLE_SIZE; i += len) {
			for (let k = 0, t = 0; k < half; k++, t += stride) {
				const c = COS[t];
				const s = SIN[t];
				const a = i + k;
				const b = a + half;
				const x = re[b] * c - im[b] * s;
				const y = re[b] * s + im[b] * c;
				re[b] = re[a] - x;
				im[b] = im[a] - y;
				re[a] += x;
				im[a] += y;
			}
		}
	}
}

// Two real tables from one complex transform: the dark one in the real part, the
// bright one in the imaginary part.
export function renderTable(source, zone, sr = 48000) {
	if (!COS) prepare();
	const def = SPECTRA[source] || SPECTRA.strings;
	const f0 = TABLE_NOTES[zone];
	const rng = new Rng(0x7ab1e + SPECTRA_ORDER.indexOf(source) * 131 + zone);
	const re = new Float64Array(TABLE_SIZE);
	const im = new Float64Array(TABLE_SIZE);
	const bin = sr / TABLE_SIZE;
	const top = Math.min(11000, sr * 0.32);
	const magA = new Float64Array(HALF);
	const magB = new Float64Array(HALF);
	for (let h = 1; h * f0 < top; h++) {
		const f = h * f0;
		const a = def.dark(h, f);
		const b = def.bright(h, f);
		if (a < 1e-4 && b < 1e-4) continue;
		const width = Math.max(0.35, ((2 ** (def.cents / 1200) - 1) * f0 * h ** def.spread) / bin);
		const center = f / bin;
		const reach = Math.ceil(width * 3.2);
		// Equal energy per harmonic, however wide its bell.
		const norm = 1 / Math.sqrt(width);
		for (let k = Math.max(1, Math.floor(center - reach)); k <= Math.min(HALF - 1, center + reach); k++) {
			const g = Math.exp(-0.5 * ((k - center) / width) ** 2) * norm;
			magA[k] += a * g;
			magB[k] += b * g;
		}
	}
	for (let k = 1; k < HALF; k++) {
		const a = magA[k];
		const b = magB[k];
		if (a < 1e-9 && b < 1e-9) continue;
		// One phase for both, so moving between dark and bright never cancels.
		const p = rng.next() * 2 * Math.PI;
		const c = Math.cos(p);
		const s = Math.sin(p);
		// A (real) gets spectrum a·e^{ip}; B (imaginary) gets b·e^{ip}·i.
		re[k] = a * c - b * s;
		im[k] = a * s + b * c;
		re[TABLE_SIZE - k] = a * c + b * s;
		im[TABLE_SIZE - k] = -a * s + b * c;
	}
	transform(re, im);
	const finish = (data) => {
		let sum = 0;
		for (let i = 0; i < TABLE_SIZE; i++) sum += data[i] * data[i];
		const gain = 0.22 / Math.sqrt(sum / TABLE_SIZE + 1e-12);
		const out = new Float32Array(TABLE_SIZE + 1);
		for (let i = 0; i < TABLE_SIZE; i++) out[i] = data[i] * gain;
		out[TABLE_SIZE] = out[0];
		return out;
	};
	return { id: tableId(source, zone), data: finish(re), right: finish(im), rootHz: f0, sr, gain: 1 };
}

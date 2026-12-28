// Averaged power spectra of stereo signals, for the automatic mix and the tests.
// Plain JavaScript, shared by workers and Node.

const SIZE = 8192;
const HALF = SIZE / 2;
const COS = new Float64Array(HALF);
const SIN = new Float64Array(HALF);
const WINDOW = new Float32Array(SIZE);
const REVERSED = new Uint16Array(SIZE);
for (let i = 0; i < HALF; i++) {
	COS[i] = Math.cos((2 * Math.PI * i) / SIZE);
	SIN[i] = -Math.sin((2 * Math.PI * i) / SIZE);
}
const BITS = Math.log2(SIZE);
for (let i = 0; i < SIZE; i++) {
	WINDOW[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE);
	REVERSED[i] = (REVERSED[i >> 1] >> 1) | ((i & 1) << (BITS - 1));
}
const re = new Float64Array(SIZE);
const im = new Float64Array(SIZE);

function transform() {
	for (let len = 2; len <= SIZE; len <<= 1) {
		const half = len >> 1;
		const stride = SIZE / len;
		for (let i = 0; i < SIZE; i += len) {
			for (let k = 0, t = 0; k < half; k++, t += stride) {
				const a = i + k;
				const b = a + half;
				const x = re[b] * COS[t] - im[b] * SIN[t];
				const y = re[b] * SIN[t] + im[b] * COS[t];
				re[b] = re[a] - x;
				im[b] = im[a] - y;
				re[a] += x;
				im[a] += y;
			}
		}
	}
}

// Third-octave bands from 25 Hz to 16 kHz.
export const BAND_CENTRES = Array.from({ length: 29 }, (_, k) => 1000 * 2 ** ((k - 16) / 3));
export const BAND_COUNT = BAND_CENTRES.length;

export class Spectrum {
	constructor(sr) {
		this.sr = sr;
		this.l = new Float32Array(SIZE);
		this.r = new Float32Array(SIZE);
		this.fill = 0;
		this.frames = 0;
		// Power per band, left and right together.
		this.power = new Float64Array(BAND_COUNT);
		this.edges = BAND_CENTRES.map((f) => [Math.max(1, Math.round((f * 2 ** (-1 / 6) * SIZE) / sr)), Math.min(HALF - 1, Math.round((f * 2 ** (1 / 6) * SIZE) / sr))]);
		this.loud = false;
	}

	add(L, R, n = L.length) {
		for (let i = 0; i < n; i++) {
			const l = L[i];
			const r = R[i];
			if (l || r) this.loud = true;
			this.l[this.fill] = l;
			this.r[this.fill] = r;
			if (++this.fill === SIZE) this.frame();
		}
	}

	frame() {
		this.fill = 0;
		this.frames++;
		if (!this.loud) return;
		this.loud = false;
		for (let i = 0; i < SIZE; i++) {
			const j = REVERSED[i];
			re[j] = this.l[i] * WINDOW[i];
			im[j] = this.r[i] * WINDOW[i];
		}
		transform();
		// |L|² + |R|² of two real signals in one complex transform.
		const scale = 1 / (SIZE * SIZE * 0.375);
		this.edges.forEach(([a, b], k) => {
			let sum = 0;
			for (let i = a; i <= Math.max(a, b - 1); i++) {
				const j = SIZE - i;
				sum += re[i] * re[i] + im[i] * im[i] + re[j] * re[j] + im[j] * im[j];
			}
			this.power[k] += sum * scale;
		});
	}

	// Mean power per band over everything heard.
	get bands() {
		const n = Math.max(1, this.frames);
		return this.power.map((x) => x / n);
	}
}

// The six broad regions of a mix, in Hz.
export const REGIONS = { sub: [20, 62], low: [62, 122], lowmid: [122, 400], mid: [400, 2000], himid: [2000, 6000], high: [6000, 20000] };

export function regionPowers(bands) {
	const out = {};
	for (const [name, [lo, hi]] of Object.entries(REGIONS)) {
		let sum = 0;
		BAND_CENTRES.forEach((f, k) => {
			if (f >= lo && f < hi) sum += bands[k];
		});
		out[name] = sum;
	}
	return out;
}

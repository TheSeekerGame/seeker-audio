// A complex Fourier transform of one size. Plain JavaScript, shared by the page,
// workers, and Node.

export function makeFft(size) {
	const half = size / 2;
	const cos = new Float64Array(half);
	const sin = new Float64Array(half);
	const window = new Float32Array(size);
	const reversed = new Uint16Array(size);
	for (let i = 0; i < half; i++) {
		cos[i] = Math.cos((2 * Math.PI * i) / size);
		sin[i] = -Math.sin((2 * Math.PI * i) / size);
	}
	const bits = Math.log2(size);
	for (let i = 0; i < size; i++) {
		window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size);
		reversed[i] = (reversed[i >> 1] >> 1) | ((i & 1) << (bits - 1));
	}
	const re = new Float64Array(size);
	const im = new Float64Array(size);

	// Works in place on `re` and `im`, which must be filled in `reversed` order.
	function transform() {
		for (let len = 2; len <= size; len <<= 1) {
			const step = len >> 1;
			const stride = size / len;
			for (let i = 0; i < size; i += len) {
				for (let k = 0, t = 0; k < step; k++, t += stride) {
					const a = i + k;
					const b = a + step;
					const x = re[b] * cos[t] - im[b] * sin[t];
					const y = re[b] * sin[t] + im[b] * cos[t];
					re[b] = re[a] - x;
					im[b] = im[a] - y;
					re[a] += x;
					im[a] += y;
				}
			}
		}
	}
	return { size, re, im, window, reversed, transform };
}

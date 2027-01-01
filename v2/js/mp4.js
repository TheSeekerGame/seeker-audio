// Puts encoded pictures (H.264) and sound (AAC) into an MP4 file: one video track, one
// sound track, everything about them first, so that the file plays while it still loads.

const MOVIE_SCALE = 1000;

const bytes = (...parts) => {
	const list = parts.flat(Infinity).map((p) => (p instanceof Uint8Array ? p : typeof p === 'string' ? Uint8Array.from(p, (c) => c.charCodeAt(0)) : Uint8Array.of(p)));
	const out = new Uint8Array(list.reduce((n, x) => n + x.length, 0));
	let at = 0;
	for (const x of list) {
		out.set(x, at);
		at += x.length;
	}
	return out;
};
const u16 = (x) => Uint8Array.of(x >>> 8, x);
const u32 = (x) => Uint8Array.of(x >>> 24, x >>> 16, x >>> 8, x);
const zeros = (n) => new Uint8Array(n);
const box = (type, ...content) => {
	const body = bytes(...content);
	return bytes(u32(body.length + 8), type, body);
};
// A box with a version and flags.
const full = (type, flags, ...content) => box(type, u32(flags), ...content);
const table = (list, entry) => [u32(list.length), list.map(entry)];

const UNITY = [u32(0x10000), zeros(12), u32(0x10000), zeros(12), u32(0x40000000)];

// Equal neighbours as [count, value].
function runs(list) {
	const out = [];
	for (const x of list) {
		const last = out[out.length - 1];
		if (last && last[1] === x) last[0]++;
		else out.push([1, x]);
	}
	return out;
}

// What an MPEG-4 stream says about itself: a tag and its length before every part.
const part = (tag, ...content) => {
	const body = bytes(...content);
	return bytes(tag, 0x80, 0x80, 0x80, body.length, body);
};

function videoEntry({ width, height, config }) {
	return box('avc1', zeros(6), u16(1), zeros(16), u16(width), u16(height), u32(0x480000), u32(0x480000), zeros(4), u16(1), zeros(32), u16(24), u16(0xffff), box('avcC', config), box('colr', 'nclx', u16(1), u16(1), u16(1), 0));
}

function soundEntry({ rate, channels, config, bitrate }) {
	const about = part(3, u16(0), 0, part(4, 0x40, 0x15, zeros(3), u32(bitrate), u32(bitrate), part(5, config)), part(6, 2));
	return box('mp4a', zeros(6), u16(1), zeros(8), u16(channels), u16(16), zeros(4), u32(rate * 65536), full('esds', 0, about));
}

// `samples`: { data, key, time, duration } in the order they are decoded, times in the
// track's own units. `skip`: units at the beginning that are not to be heard or seen.
function trackBox(track, id, offset) {
	const { samples, scale, video, skip = 0, length } = track;
	// When each is decoded, and how much later it is shown.
	let clock = 0;
	const decoded = samples.map((s) => (clock += s.duration) - s.duration);
	const late = Math.max(0, ...samples.map((s, i) => decoded[i] - s.time));
	const shift = samples.map((s, i) => s.time + late - decoded[i]);
	const shown = Math.round((length / scale) * MOVIE_SCALE);
	const all = samples.every((s) => s.key);
	const stbl = box(
		'stbl',
		full('stsd', 0, u32(1), video ? videoEntry(track) : soundEntry(track)),
		full('stts', 0, table(runs(samples.map((s) => s.duration)), ([n, d]) => [u32(n), u32(d)])),
		shift.some((x) => x) ? full('ctts', 0, table(runs(shift), ([n, d]) => [u32(n), u32(d)])) : [],
		all ? [] : full('stss', 0, table(samples.flatMap((s, i) => (s.key ? [i + 1] : [])), u32)),
		full('stsc', 0, u32(1), u32(1), u32(samples.length), u32(1)),
		full('stsz', 0, u32(0), table(samples, (s) => u32(s.data.length))),
		full('stco', 0, u32(1), u32(offset)),
	);
	return box(
		'trak',
		full('tkhd', 3, u32(0), u32(0), u32(id), u32(0), u32(shown), zeros(8), u16(0), u16(0), u16(video ? 0 : 0x100), u16(0), UNITY, u32((track.width || 0) * 65536), u32((track.height || 0) * 65536)),
		box('edts', full('elst', 0, u32(1), u32(shown), u32(skip + late), u16(1), u16(0))),
		box(
			'mdia',
			full('mdhd', 0, u32(0), u32(0), u32(scale), u32(clock), u16(0x55c4), u16(0)),
			full('hdlr', 0, u32(0), video ? 'vide' : 'soun', zeros(12), video ? 'video' : 'sound', 0),
			box('minf', video ? full('vmhd', 1, zeros(8)) : full('smhd', 0, zeros(4)), box('dinf', full('dref', 0, u32(1), full('url ', 1))), stbl),
		),
	);
}

export function mp4(tracks) {
	const about = (offsets) =>
		bytes(
			box('ftyp', 'isom', u32(0x200), 'isom', 'iso2', 'avc1', 'mp41'),
			box(
				'moov',
				full('mvhd', 0, u32(0), u32(0), u32(MOVIE_SCALE), u32(Math.round(Math.max(...tracks.map((t) => t.length / t.scale)) * MOVIE_SCALE)), u32(0x10000), u16(0x100), zeros(10), UNITY, zeros(24), u32(tracks.length + 1)),
				tracks.map((t, i) => trackBox(t, i + 1, offsets[i])),
			),
		);
	const sizes = tracks.map((t) => t.samples.reduce((n, s) => n + s.data.length, 0));
	const start = about(tracks.map(() => 0)).length + 8;
	const head = about(tracks.map((_, i) => start + sizes.slice(0, i).reduce((a, b) => a + b, 0)));
	return new Blob([head, u32(sizes.reduce((a, b) => a + b, 0) + 8), 'mdat', ...tracks.flatMap((t) => t.samples.map((s) => s.data))], { type: 'video/mp4' });
}

// A clip: a few seconds of the song around its drop as a video, for places where people
// scroll past links. The sound is rendered in a worker, the picture is the web of the
// listening view, and both are encoded here, faster than they play. Where a browser
// cannot encode sound by itself, the clip is recorded while it plays instead.

import { Scene, EDGE } from './scene.js';
import { Scope } from '../audio/scope.js';
import { mp4 } from '../mp4.js';
import { moodFor } from '../state.js';
import { STYLES } from '../generate.js';
import { stepHz, tempoBpm, tempoLabel } from '../tuning.js';

export const SHAPES = { square: [1080, 1080], tall: [1080, 1920] };
const FPS = 30;
const VIDEO_BITS = 5e6;
const SOUND_BITS = 256e3;
const SR = 48000;
const SOUND = { codec: 'mp4a.40.2', sampleRate: SR, numberOfChannels: 2, bitrate: SOUND_BITS };
const RECORDED = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4'];
// The scope lags behind the clock by this much (audio/scope.js).
const LAG = 0.045;
const CHUNK = 1600;

const pictures = ([width, height]) => ({ codec: 'avc1.640028', width, height, framerate: FPS, bitrate: VIDEO_BITS, avc: { format: 'avc' } });

// How this browser can make a clip: 'encode', 'record', or not at all.
let way = null;
export function clipWay() {
	return (way ||= (async () => {
		try {
			const ready = await Promise.all([VideoEncoder.isConfigSupported(pictures(SHAPES.tall)), AudioEncoder.isConfigSupported(SOUND)]);
			if (ready.every((x) => x.supported)) return 'encode';
		} catch {
			// One of them is missing.
		}
		return globalThis.MediaRecorder && HTMLCanvasElement.prototype.captureStream && RECORDED.some((type) => MediaRecorder.isTypeSupported(type)) ? 'record' : null;
	})());
}

// Draws the clip at any moment from its beginning on, in order.
class Picture {
	constructor(comp, sound, [width, height]) {
		const bpm = tempoBpm(comp.tempo, comp.base);
		const clock = { sampleRate: SR, currentTime: 0 };
		const audio = { ctx: clock, latency: 0, bpm, playing: true, beatNow: () => sound.span.from + (this.time * bpm) / 60 };
		Object.assign(this, { comp, sound, width, height, clock, time: 0, sent: 0 });
		this.canvas = document.createElement('canvas');
		this.canvas.width = width;
		this.canvas.height = height;
		this.g = this.canvas.getContext('2d', { alpha: false });
		this.scene = new Scene({ comp, audio }, new Scope(audio));
		this.scene.hz = comp.base;
		this.scene.reset();
		this.scene.setLayers();
		this.scene.size = 600;
		this.scene.dpr = (width * (height > width ? 0.98 : 0.86)) / 600;
		this.scene.drawStill({ margin: 46, font: 12, gap: 22 });
		this.ticks = sound.ticks.slice();
		this.about = [STYLES[comp.style]?.name, moodFor(comp.palette)?.name, `${tempoLabel(comp.tempo, comp.base)} bpm`, `${comp.base} hz`].filter((x, i, all) => x && all.indexOf(x) === i).join(' · ');
	}

	at(time) {
		const { scene, sound, clock, g, width, height } = this;
		this.time = time;
		// The scene's clock starts where its sound does, before the clip.
		const now = time + sound.before / SR;
		clock.currentTime = now + LAG;
		while (this.sent < (now + 0.1) * SR && this.sent < sound.l.length) {
			const end = Math.min(sound.l.length, this.sent + CHUNK);
			scene.scope.push({ frame: this.sent, l: sound.l.subarray(this.sent, end), r: sound.r.subarray(this.sent, end) });
			this.sent = end;
		}
		while (this.ticks.length && this.ticks[0].time <= time) {
			const tick = this.ticks.shift();
			const moved = { ...tick, time: tick.time + sound.before / SR };
			scene.levels.push({ at: moved.time, levels: tick.levels });
			scene.take(moved);
		}
		const { form, meter, base } = this.comp;
		const section = Math.floor(scene.app.audio.beatNow() / (form.bars * meter));
		scene.hz = stepHz(base, form.tones[section % form.tones.length]);
		scene.forget();
		scene.scope.analyse();
		scene.takeLevels();
		scene.drawLive(true);

		g.fillStyle = '#000';
		g.fillRect(0, 0, width, height);
		const side = scene.live.width;
		const edge = EDGE * scene.dpr;
		const top = height > width ? (height - side) / 2 - height * 0.03 : -edge * 0.1;
		g.drawImage(scene.still, (width - side) / 2, top);
		g.drawImage(scene.live, (width - side) / 2, top);
		this.words();
		// Out of the dark, and back into it.
		const dark = Math.max(0, 1 - (sound.seconds - time) / 0.6);
		if (dark > 0) {
			g.fillStyle = `rgba(0,0,0,${Math.min(1, dark)})`;
			g.fillRect(0, 0, width, height);
		}
		return this.canvas;
	}

	words() {
		const { g, width, height, comp } = this;
		const tall = height > width;
		const font = (size, weight = 400) => `${weight} ${size}px 'JetBrains Mono', ui-monospace, monospace`;
		const line = height - (tall ? 250 : 58);
		g.textBaseline = 'alphabetic';
		g.textAlign = 'left';
		g.fillStyle = '#ececef';
		let size = 44;
		do g.font = font(size, 500);
		while (g.measureText(comp.name).width > width - (tall ? 128 : 420) && --size > 20);
		g.fillText(comp.name, 64, line - 36);
		g.fillStyle = '#8a8a94';
		g.font = font(23);
		g.fillText(this.about, 64, line + 4);
		g.textAlign = 'right';
		g.fillStyle = '#a9a9b2';
		g.font = font(25, 600);
		if (tall) {
			g.textAlign = 'left';
			g.fillText('S E E K E R  A U D I O', 64, 210);
		} else g.fillText('S E E K E R  A U D I O', width - 64, line + 4);
	}
}

const yieldNow = () => new Promise((resolve) => setTimeout(resolve));
const until = async (test, stop) => {
	while (test() && !stop()) await new Promise((resolve) => setTimeout(resolve, 4));
};

// An encoder of sound begins with a little silence of its own, by a different amount on
// every system. It is found by decoding the beginning and laying it over the original.
async function lead({ samples, config }, { l, before }) {
	const found = [];
	try {
		const decoder = new AudioDecoder({
			output: (piece) => {
				const part = new Float32Array(piece.numberOfFrames);
				piece.copyTo(part, { planeIndex: 0, format: 'f32-planar' });
				found.push(part);
				piece.close();
			},
			error: () => {},
		});
		decoder.configure({ codec: SOUND.codec, sampleRate: SR, numberOfChannels: 2, description: config });
		samples.slice(0, 48).forEach((s, i) => decoder.decode(new EncodedAudioChunk({ type: 'key', timestamp: i * 21333, data: s.data })));
		await decoder.flush();
		decoder.close();
	} catch {
		return 0;
	}
	const heard = new Float32Array(found.reduce((n, x) => n + x.length, 0));
	found.reduce((at, x) => (heard.set(x, at), at + x.length), 0);
	const from = SR / 4;
	const length = 12000;
	let best = 0;
	let most = 0;
	for (let late = 0; late < 4096 && from + length + late < heard.length; late++) {
		let sum = 0;
		for (let i = 0; i < length; i += 2) sum += heard[from + i + late] * l[before + from + i];
		if (sum > most) [best, most] = [late, sum];
	}
	return best;
}

async function encode(picture, sound, [width, height], onProgress, signal) {
	let failed = null;
	const stop = () => failed || signal?.aborted;
	const tracks = [
		{ video: true, samples: [], scale: 90000, width, height, length: 0 },
		{ samples: [], scale: SR, rate: SR, channels: 2, bitrate: SOUND_BITS, length: Math.round(sound.seconds * SR) },
	];
	const catcher = (track) => (chunk, meta) => {
		const { description } = meta?.decoderConfig || {};
		if (description) track.config = new Uint8Array(ArrayBuffer.isView(description) ? description.buffer.slice(description.byteOffset, description.byteOffset + description.byteLength) : description.slice(0));
		const data = new Uint8Array(chunk.byteLength);
		chunk.copyTo(data);
		track.samples.push({ data, key: chunk.type === 'key', time: Math.round((chunk.timestamp * track.scale) / 1e6), duration: track.video ? track.scale / FPS : 1024 });
	};
	const error = (e) => (failed ||= e);
	const video = new VideoEncoder({ output: catcher(tracks[0]), error });
	const audio = new AudioEncoder({ output: catcher(tracks[1]), error });
	try {
		video.configure(pictures([width, height]));
		audio.configure(SOUND);
		const frames = sound.l.length - sound.before;
		for (let at = 0; at < frames && !stop(); at += SR) {
			const n = Math.min(SR, frames - at);
			const data = new Float32Array(n * 2);
			data.set(sound.l.subarray(sound.before + at, sound.before + at + n));
			data.set(sound.r.subarray(sound.before + at, sound.before + at + n), n);
			const piece = new AudioData({ format: 'f32-planar', sampleRate: SR, numberOfFrames: n, numberOfChannels: 2, timestamp: (at * 1e6) / SR, data });
			audio.encode(piece);
			piece.close();
		}
		const count = Math.floor(sound.seconds * FPS);
		tracks[0].length = (count * 90000) / FPS;
		for (let i = 0; i < count && !stop(); i++) {
			const frame = new VideoFrame(picture.at(i / FPS), { timestamp: Math.round((i * 1e6) / FPS), duration: Math.round(1e6 / FPS) });
			video.encode(frame, { keyFrame: i % (FPS * 2) === 0 });
			frame.close();
			if (video.encodeQueueSize > 6) await until(() => video.encodeQueueSize > 2, stop);
			if (i % 4 === 0) {
				onProgress?.(i / count);
				await yieldNow();
			}
		}
		if (stop()) throw failed || new DOMException('stopped', 'AbortError');
		await Promise.all([video.flush(), audio.flush()]);
		if (failed) throw failed;
		tracks[1].skip = await lead(tracks[1], sound);
		return mp4(tracks);
	} finally {
		if (video.state !== 'closed') video.close();
		if (audio.state !== 'closed') audio.close();
	}
}

async function record(picture, sound, [width, height], ctx, onProgress, signal) {
	const type = RECORDED.find((t) => MediaRecorder.isTypeSupported(t));
	const buffer = ctx.createBuffer(2, sound.l.length - sound.before, SR);
	buffer.copyToChannel(sound.l.subarray(sound.before), 0);
	buffer.copyToChannel(sound.r.subarray(sound.before), 1);
	const source = ctx.createBufferSource();
	source.buffer = buffer;
	const out = ctx.createMediaStreamDestination();
	source.connect(out);
	picture.at(0);
	const stream = new MediaStream([...picture.canvas.captureStream(FPS).getVideoTracks(), ...out.stream.getAudioTracks()]);
	const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: VIDEO_BITS, audioBitsPerSecond: SOUND_BITS });
	const parts = [];
	recorder.ondataavailable = (event) => event.data.size && parts.push(event.data);
	const done = new Promise((resolve, reject) => {
		recorder.onstop = resolve;
		recorder.onerror = (event) => reject(event.error || new Error('recording failed'));
	});
	recorder.start(1000);
	const started = ctx.currentTime + 0.06;
	source.start(started);
	await new Promise((resolve) => {
		const step = () => {
			const t = ctx.currentTime - started;
			if (t >= sound.seconds || signal?.aborted) return resolve();
			if (t >= 0) picture.at(t);
			onProgress?.(Math.max(0, t / sound.seconds));
			requestAnimationFrame(step);
		};
		step();
	});
	source.stop();
	recorder.stop();
	await done;
	stream.getTracks().forEach((track) => track.stop());
	if (signal?.aborted) throw new DOMException('stopped', 'AbortError');
	return new Blob(parts, { type: 'video/mp4' });
}

// Makes a clip of the song that is open. `onProgress` is told how far it is, 0 to 1.
export async function makeClip(app, shape, { onProgress, signal } = {}) {
	const how = await clipWay();
	if (!how) throw new Error('no way to make a video here');
	const comp = JSON.parse(JSON.stringify(app.comp));
	const size = SHAPES[shape];
	// Recording needs the sound to run, which only a press can start.
	const ready = how === 'record' ? app.ensureAudio() : null;
	const mix = await app.mixer.measure(comp, 0).catch(() => app.mixer.mixFor(comp));
	const sound = await app.mixer.clip(comp, { mix }, (x) => onProgress?.(x * 0.2));
	await document.fonts?.ready;
	if (signal?.aborted) throw new DOMException('stopped', 'AbortError');
	const picture = new Picture(comp, sound, size);
	const rest = (x) => onProgress?.(0.2 + x * 0.8);
	if (how === 'encode') return encode(picture, sound, size, rest, signal);
	await ready;
	return record(picture, sound, size, app.audio.ctx, rest, signal);
}

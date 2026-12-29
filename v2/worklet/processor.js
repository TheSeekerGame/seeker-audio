// Audio worklet entry: one processor that runs the whole studio (dsp/studio.js),
// reports what is playing, meters and records the output, and watches how much
// of its time it uses, easing the load when a slow machine falls behind.

import { Studio } from './dsp/studio.js';

const POST_INTERVAL = 1 / 30;
const CHUNK = 16384;
const RECORD_FLUSH = CHUNK;
// Room for a little more sound than passes between two reports.
const SHOWN = 4096;

class StudioProcessor extends AudioWorkletProcessor {
	constructor() {
		super();
		this.shared = { quality: 2 };
		this.studio = new Studio(sampleRate, this.shared);
		this.lastPost = 0;
		this.peakL = 0;
		this.peakR = 0;
		this.recording = false;
		this.chunkL = new Float32Array(CHUNK);
		this.chunkR = new Float32Array(CHUNK);
		this.fill = 0;
		// What just played, for the listening view to draw.
		this.showing = false;
		this.shownL = new Float32Array(SHOWN);
		this.shownR = new Float32Array(SHOWN);
		this.shown = 0;
		this.spent = 0;
		this.windowStart = 0;
		this.load = 0;
		this.calm = 0;
		this.port.onmessage = ({ data }) => this.receive(data);
	}

	receive(msg) {
		switch (msg.type) {
			case 'batch':
				for (const m of msg.list) this.studio.handle(m);
				break;
			case 'record':
				if (!msg.on && this.recording) this.flush(true);
				this.recording = !!msg.on;
				this.fill = 0;
				break;
			case 'show':
				this.showing = !!msg.on;
				this.shown = 0;
				break;
			case 'ping':
				this.port.postMessage({ type: 'pong', id: msg.id });
				break;
			default:
				this.studio.handle(msg);
		}
	}

	flush(final) {
		const l = this.chunkL.slice(0, this.fill);
		const r = this.chunkR.slice(0, this.fill);
		this.port.postMessage({ type: 'chunk', l, r, final }, [l.buffer, r.buffer]);
		this.fill = 0;
	}

	show(end) {
		const l = this.shownL.slice(0, this.shown);
		const r = this.shownR.slice(0, this.shown);
		this.port.postMessage({ type: 'wave', frame: end - this.shown, l, r }, [l.buffer, r.buffer]);
		this.shown = 0;
	}

	// The clock here only ticks in whole milliseconds, but blocks start at random
	// points between ticks, so over a second the sum comes out right.
	watch(started) {
		this.spent += Date.now() - started;
		const span = currentTime - this.windowStart;
		if (span < 1) return;
		this.load = this.spent / (span * 1000);
		this.spent = 0;
		this.windowStart = currentTime;
		if (this.load > 0.62 && this.shared.quality > 0) {
			this.shared.quality--;
			this.calm = 0;
		} else if (this.load < 0.3) {
			if (++this.calm > 20 && this.shared.quality < 2) {
				this.shared.quality++;
				this.calm = 0;
			}
		} else this.calm = 0;
	}

	process(_inputs, outputs) {
		const started = Date.now();
		const [outL, outR = outputs[0][0]] = outputs[0];
		const n = outL.length;
		this.studio.render(outL, outR, n);
		for (let i = 0; i < n; i++) {
			const l = Math.abs(outL[i]);
			const r = Math.abs(outR[i]);
			if (l > this.peakL) this.peakL = l;
			if (r > this.peakR) this.peakR = r;
		}
		if (this.recording) {
			this.chunkL.set(outL, this.fill);
			this.chunkR.set(outR, this.fill);
			this.fill += n;
			if (this.fill >= RECORD_FLUSH) this.flush(false);
		}
		if (this.showing && this.shown + n <= SHOWN) {
			this.shownL.set(outL, this.shown);
			this.shownR.set(outR, this.shown);
			this.shown += n;
		}
		if (currentTime - this.lastPost >= POST_INTERVAL) {
			this.lastPost = currentTime;
			if (this.showing) this.show(currentFrame + n);
			const { song, master } = this.studio;
			this.port.postMessage({
				type: 'tick',
				time: currentTime,
				beat: this.shared.beat,
				playing: this.shared.playing,
				levels: song.takeLevels(),
				notes: song.takeNotes(),
				l: this.peakL,
				r: this.peakR,
				reduction: master.limiter.reduction,
				load: this.load,
				quality: this.shared.quality,
			});
			this.peakL = 0;
			this.peakR = 0;
		}
		this.watch(started);
		return true;
	}
}

registerProcessor('seeker-studio', StudioProcessor);

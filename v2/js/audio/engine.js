// The browser side of the sound. All of it is made in one audio worklet node
// (worklet/processor.js): the song, the mix, and the master. This class starts it,
// keeps it running, and sends it whatever changed in the song.

import { songMessages, layerSpec, stripSpec } from '../../worklet/dsp/studio.js';
import { neededSources } from './sources.js';
import { SOON } from './mixer.js';
import { tempoBpm } from '../tuning.js';
import { MAX_LAYERS, audibleLayers } from '../state.js';

const WORKLET_URL = new URL('../../worklet/processor.js', import.meta.url);
const HOLD_FADE_S = 0.04;
const json = (v) => JSON.stringify(v);

export class AudioEngine {
	constructor() {
		this.ctx = null;
		this.starting = null;
		this.listeners = {};
		this.applied = null;
		this.mix = null;
		this.bpm = 90;
		this.position = { beat: 0, time: 0, playing: false };
		this.playing = false;
		// Whether the song is held where it is (`hold`).
		this.held = false;
		this.showing = false;
		this.staged = {};
		// Tables and grain sources the worklet holds or is about to: id → promise.
		this.sources = new Map();
	}

	on(event, fn) {
		(this.listeners[event] ||= []).push(fn);
	}

	emit(event, data) {
		for (const fn of this.listeners[event] || []) fn(data);
	}

	get running() {
		return !!this.ctx && this.ctx.state === 'running';
	}

	// Creates the audio context; must first be called from a user gesture.
	start() {
		if (this.starting) {
			if (this.held) {
				this.stop();
				this.hold(false);
				this.playing = false;
			}
			this.wake();
			return this.starting;
		}
		// Lets iOS play through the ringer switch, as a music app should.
		if (navigator.audioSession) navigator.audioSession.type = 'playback';
		this.starting = this.build();
		return this.starting;
	}

	// Resumes audio the browser has paused: iOS pauses it for calls, alarms, and
	// other apps ("interrupted"), and only lets it resume during a touch or
	// once the interruption ends. Harmless while audio runs.
	wake() {
		const ctx = this.ctx;
		if (ctx && !this.held && ctx.state !== 'running' && ctx.state !== 'closed') ctx.resume().catch(() => {});
	}

	async build() {
		// A little more latency than the least possible: playing along still feels
		// immediate, and a busy or slow computer does not drop out.
		let ctx;
		try {
			ctx = new AudioContext({ latencyHint: 0.03, sampleRate: 48000 });
		} catch {
			ctx = new AudioContext({ latencyHint: 0.03 });
		}
		this.ctx = ctx;
		this.out = ctx.createGain();
		this.out.connect(ctx.destination);
		this.wake();
		ctx.addEventListener('statechange', () => {
			if (this.playing) this.wake();
		});
		await ctx.audioWorklet.addModule(WORKLET_URL);
		this.node = this.makeNode();
		this.emit('ready');
		return this;
	}

	makeNode() {
		const node = new AudioWorkletNode(this.ctx, 'seeker-studio', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
		node.port.onmessage = (event) => this.receive(event.data);
		node.onprocessorerror = () => this.recover();
		node.connect(this.out);
		if (this.showing) node.port.postMessage({ type: 'show', on: true });
		for (const msg of Object.values(this.staged)) node.port.postMessage(msg);
		return node;
	}

	// A processor that fails is silenced by the browser for good, so a new one is
	// built and sent the song again. Three failures within a minute stop the
	// attempts rather than loop.
	recover() {
		const now = performance.now();
		this.failures = (this.failures || []).filter((t) => now - t < 60000);
		if (this.failures.length >= 3) return;
		this.failures.push(now);
		this.node.disconnect();
		this.node.port.onmessage = null;
		this.node = this.makeNode();
		this.sources.clear();
		const comp = this.applied;
		this.applied = null;
		if (!comp) return;
		this.prepare(comp);
		this.apply(comp);
		if (this.playing) this.post({ type: 'play' });
	}

	receive(msg) {
		if (msg.type === 'tick') {
			this.position = { beat: msg.beat, time: msg.time, playing: msg.playing };
			this.load = msg.load;
			this.quality = msg.quality;
			this.emit('tick', msg);
			this.emit('meter', msg);
		} else if (msg.type === 'chunk' || msg.type === 'wave') this.emit(msg.type, msg);
	}

	// Whether the sound itself is sent here as well ('wave'), to be drawn.
	show(on) {
		this.showing = on;
		this.post({ type: 'show', on });
	}

	// Seconds between the audio clock and the ear.
	get latency() {
		return this.ctx ? (this.ctx.outputLatency || 0) + (this.ctx.baseLatency || 0) : 0;
	}

	post(msg, transfer) {
		this.node?.port.postMessage(msg, transfer || []);
	}

	// Makes sure the worklet has every table a song needs, or `all` that playing along
	// could reach. Resolves when it does.
	prepare(comp, priority, all = false) {
		if (!this.node) return Promise.resolve();
		const sr = this.ctx.sampleRate;
		return Promise.all(
			neededSources(comp, all).map((id) => {
				if (!this.sources.has(id)) {
					const promise = this.maker
						.source(id, sr, priority)
						.then((s) => s && this.post({ ...s, type: 'source', id }, [s.data.buffer, ...(s.right && s.right.buffer !== s.data.buffer ? [s.right.buffer] : [])]))
						.catch(() => this.sources.delete(id));
					this.sources.set(id, promise);
				}
				return this.sources.get(id);
			}),
		);
	}

	// Lets go of tables that none of these songs use.
	keepOnly(comps) {
		const used = new Set(comps.flatMap((c) => neededSources(c, true)));
		for (const id of [...this.sources.keys()]) {
			if (used.has(id)) continue;
			this.sources.delete(id);
			this.post({ type: 'forget-source', id });
		}
	}

	// Beat the listener is hearing now, accounting for output latency.
	beatNow() {
		if (!this.ctx || !this.position.playing) return this.position.playing ? this.position.beat : null;
		const elapsed = this.ctx.currentTime - this.position.time - this.latency;
		return Math.max(0, this.position.beat + (elapsed * this.bpm) / 60);
	}

	play() {
		this.playing = true;
		this.post({ type: 'play' });
	}

	stop() {
		this.playing = false;
		this.post({ type: 'stop' });
	}

	// Holds the song where it is, without a click, and lets it go on from there. Nothing is
	// computed meanwhile.
	hold(on) {
		if (!this.node || this.held === on) return;
		this.held = on;
		this.playing = !on;
		const { gain } = this.out;
		const now = this.ctx.currentTime;
		gain.cancelScheduledValues(now);
		gain.setValueAtTime(gain.value, now);
		gain.linearRampToValueAtTime(on ? 0 : 1, now + HOLD_FADE_S);
		if (on) setTimeout(() => this.held && this.ctx.suspend().catch(() => {}), HOLD_FADE_S * 1000 + this.latency * 1000 + 20);
		else this.wake();
	}

	noteOn(index, row, key, vel = 0.8) {
		this.post({ type: 'live', index, row, key, vel, on: true });
	}

	noteOff(index, key) {
		this.post({ type: 'live', index, key, on: false });
	}

	// What a performer does (js/perform.js). What lasts longer than a touch is kept, in case
	// the sound has to be started again or has not started yet.
	stage(msg) {
		if (msg.type === 'stage-off') this.staged = {};
		else if (msg.type === 'stage-keys' || msg.type === 'stage-gains') this.staged[msg.type] = msg;
		this.post(msg);
	}

	record(on) {
		this.post({ type: 'record', on });
	}

	// The automatic mix. Faders glide to it.
	setMix(mix) {
		this.mix = mix;
		if (this.applied) this.post({ type: 'mix', ...mix });
	}

	// Replaces the whole song at once; it starts on its first beat.
	swap(comp, mix, play) {
		if (!this.node) return;
		this.mix = mix;
		const list = songMessages(comp, { audible: audibleLayers(comp), mix });
		if (play) list.push({ type: 'play' });
		this.playing = play;
		this.post({ type: 'swap', list });
		this.bpm = tempoBpm(comp.tempo, comp.base);
		this.applied = JSON.parse(json(comp));
	}

	// Sends whatever changed since the last call.
	apply(comp) {
		if (!this.node) return;
		const prev = this.applied;
		if (!prev) {
			this.bpm = tempoBpm(comp.tempo, comp.base);
			this.post({ type: 'batch', list: songMessages(comp, { audible: audibleLayers(comp), mix: this.mix }) });
			this.applied = JSON.parse(json(comp));
			return;
		}
		const list = [];
		const changed = (...keys) => keys.some((k) => json(prev[k]) !== json(comp[k]));
		this.bpm = tempoBpm(comp.tempo, comp.base);
		if (changed('palette', 'root', 'base')) list.push({ type: 'tuning', palette: comp.palette, root: comp.root, base: comp.base });
		if (changed('tempo', 'swing', 'meter')) list.push({ type: 'tempo', tempo: comp.tempo, swing: comp.swing, meter: comp.meter });
		if (changed('harmony')) list.push({ type: 'harmony', shifts: comp.harmony });
		if (changed('form')) list.push({ type: 'form', ...comp.form });
		if (changed('space', 'base')) list.push({ type: 'space', space: comp.space });
		if (changed('echo')) list.push({ type: 'echo', echo: comp.echo });
		if (changed('master')) list.push({ type: 'volume', value: comp.master.volume });

		const audible = audibleLayers(comp);
		const were = audibleLayers(prev);
		let rebuilt = false;
		for (let i = 0; i < MAX_LAYERS; i++) {
			const layer = comp.layers[i];
			const before = prev.layers[i];
			if (!layer) {
				if (before) list.push({ type: 'remove', index: i });
				continue;
			}
			const spec = layerSpec(layer, audible[i]);
			if (!before || before.id !== layer.id || before.engine !== layer.engine) {
				list.push({ type: 'layer', index: i, layer: spec });
				rebuilt = true;
			} else {
				if (json(before.params) !== json(layer.params)) list.push({ type: 'params', index: i, params: layer.params });
				if (json(before.pieces) !== json(layer.pieces)) list.push({ type: 'pieces', index: i, pieces: layer.pieces, rows: spec.rows });
				if (json(before.pattern) !== json(layer.pattern)) list.push({ type: 'pattern', index: i, pattern: layer.pattern });
				if (['follow', 'octave', 'gate', 'sections'].some((k) => before[k] !== layer[k]) || were[i] !== audible[i]) {
					const { follow, octave, gate, sections, active } = spec;
					list.push({ type: 'flags', index: i, follow, octave, gate, sections, active });
				}
			}
			const strip = stripSpec(layer, audible[i]);
			if (!before || json(strip) !== json(stripSpec(before, were[i]))) list.push({ type: 'strip', index: i, strip });
		}
		if ((rebuilt || prev.layers.length !== comp.layers.length) && this.mix) list.push({ type: 'mix', ...this.mix });
		if (list.length) this.post({ type: 'batch', list });
		this.applied = JSON.parse(json(comp));
		this.prepare(comp, SOON);
	}

	// Forces a full resend.
	reset() {
		this.applied = null;
	}
}

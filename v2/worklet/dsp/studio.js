// Everything that makes sound, in one object: the song, the mix, and the master.
// The audio worklet runs it live; workers and tests run the same code offline, so
// what is measured and exported is exactly what is heard.

import { Song, MAX_LAYERS, BLOCK } from './song.js';
import { Console } from './console.js';
import { Master } from './master.js';
import { Stage } from './stage.js';
import { heardRows } from '../../js/pieces.js';

export { MAX_LAYERS, BLOCK };

// Length of the fade before one song replaces another, in seconds.
const SWAP_FADE = 0.012;

export class Studio {
	constructor(sr, shared = {}) {
		this.sr = sr;
		this.ctx = shared;
		this.song = new Song(sr, shared);
		this.console = new Console(sr, shared, this.song);
		this.master = new Master(sr);
		this.bypassMaster = false;
		this.next = null;
	}

	handle(msg) {
		// While a new song waits for the old one to fade, everything said is about it.
		if (this.next && msg.type !== 'swap' && !msg.type.endsWith('source')) {
			this.next.push(msg);
			return;
		}
		if (msg.type.startsWith('stage')) {
			if (!this.console.stage) {
				if (msg.type === 'stage-off') return;
				this.console.stage = new Stage(this.sr, this.ctx);
			}
			this.console.stage.handle(msg, this.song);
			return;
		}
		switch (msg.type) {
			case 'swap':
				// A whole new song: what plays now fades for a moment, then the new one
				// begins on its first beat while the old space rings out under it.
				this.next = msg.list.slice();
				this.console.fadeStep = 1 / (SWAP_FADE * this.sr);
				break;
			case 'strip':
				this.console.setStrip(msg.index, msg.strip);
				break;
			case 'mix':
				// The automatic mix, found by measuring (js/audio/automix.js).
				msg.strips?.forEach((s, i) => s && this.console.strips[i]?.setMix(s));
				if (msg.returns) this.console.setReturns(msg.returns);
				if (msg.master) this.master.set(msg.master);
				break;
			case 'space':
				this.console.space.set(msg.space);
				this.console.tide = msg.space.tide || 0;
				break;
			case 'echo':
				this.console.echo.set(msg.echo);
				break;
			case 'volume':
				this.master.set({ volume: msg.value });
				break;
			case 'remove':
				this.song.handle(msg);
				this.console.clearStrip(msg.index);
				break;
			case 'tuning':
				this.song.handle(msg);
				for (const s of this.console.strips) s.retune();
				this.master.setBase(this.ctx.base);
				break;
			default:
				this.song.handle(msg);
		}
	}

	swap() {
		const list = this.next;
		this.next = null;
		const before = this.master.gain * this.master.drive * this.console.returns.space;
		this.song = new Song(this.sr, this.ctx);
		this.console.begin(this.song);
		this.master.begin();
		for (const msg of list) this.handle(msg);
		// What still rings in the space goes on at the level it had.
		this.console.returns.space = before / Math.max(1e-3, this.master.gain * this.master.drive);
	}

	// Renders one block (at most 128 samples) of the finished song.
	render(L, R, n) {
		if (this.next && this.console.fade <= 0) this.swap();
		this.song.render(n);
		// The song has moved on; effects want the beat at the block's first sample.
		const ctx = this.ctx;
		const end = ctx.beat;
		if (ctx.playing) ctx.beat = Math.max(0, end - n / this.song.samplesPerBeat);
		this.console.process(L, R, n);
		ctx.beat = end;
		if (!this.bypassMaster) this.master.process(L, R, n);
	}
}

// Every message that sets up a song from nothing, in order.
export function songMessages(comp, { audible = null, mix = null } = {}) {
	const out = [
		{ type: 'tuning', palette: comp.palette, root: comp.root, base: comp.base },
		{ type: 'tempo', tempo: comp.tempo, swing: comp.swing, meter: comp.meter },
		{ type: 'harmony', shifts: comp.harmony },
		{ type: 'form', ...comp.form },
		{ type: 'space', space: comp.space },
		{ type: 'echo', echo: comp.echo },
		{ type: 'volume', value: comp.master?.volume ?? 0.85 },
	];
	comp.layers.forEach((layer, index) => {
		const on = audible ? audible[index] : true;
		out.push({ type: 'layer', index, layer: layerSpec(layer, on) });
		out.push({ type: 'strip', index, strip: stripSpec(layer, on) });
	});
	if (mix) out.push({ type: 'mix', ...mix });
	return out;
}

export function layerSpec(layer, active) {
	return { engine: layer.engine, params: layer.params, pattern: layer.pattern, follow: layer.follow, octave: layer.octave, gate: layer.gate, sections: layer.sections, pieces: layer.pieces, rows: heardRows(layer), active };
}

export function stripSpec(layer, audible) {
	return { role: layer.role, engine: layer.engine, volume: layer.volume, pan: layer.pan, space: layer.space, echo: layer.echo, sidechain: layer.sidechain, fx: layer.fx, audible };
}

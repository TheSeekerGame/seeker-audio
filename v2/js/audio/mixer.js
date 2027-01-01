// The mix desk's office: hands work to background workers, most urgent first, and
// remembers every mix and table it has been given. Nothing here blocks the page.

import { mixKey, roughMix } from './automix.js';

const URGENT = 0;
export const SOON = 1;
export const LATER = 2;

const DEBOUNCE_MS = 450;
const KEEP = 60;

class Pool {
	constructor(size) {
		this.size = size;
		this.workers = [];
		this.queue = [];
		this.next = 1;
	}

	run(message, priority, onProgress) {
		return new Promise((resolve, reject) => {
			this.enqueue({ message, priority, resolve, reject, onProgress, id: this.next++ });
			this.pump();
		});
	}

	enqueue(task) {
		const at = this.queue.findIndex((t) => t.priority > task.priority);
		this.queue.splice(at < 0 ? this.queue.length : at, 0, task);
	}

	// Moves waiting work forward, or drops it (a priority of null).
	reconsider(test, priority) {
		for (const task of this.queue.filter((t) => test(t.message))) {
			if (priority !== null && task.priority <= priority) continue;
			this.queue.splice(this.queue.indexOf(task), 1);
			if (priority === null) task.reject(new Error('no longer wanted'));
			else this.enqueue({ ...task, priority });
		}
		this.pump();
	}

	pump() {
		while (this.queue.length) {
			let worker = this.workers.find((w) => !w.task);
			if (!worker) {
				if (this.workers.length >= this.size) return;
				worker = this.hire();
			}
			worker.task = this.queue.shift();
			worker.postMessage({ id: worker.task.id, ...worker.task.message });
		}
	}

	hire() {
		const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
		worker.task = null;
		worker.onmessage = ({ data }) => {
			const task = worker.task;
			if (!task || data.id !== task.id) return;
			if (data.progress !== undefined) return task.onProgress?.(data.progress);
			worker.task = null;
			if (data.error) task.reject(new Error(data.error));
			else task.resolve(data.result);
			this.pump();
		};
		worker.onerror = (event) => {
			const task = worker.task;
			this.workers = this.workers.filter((w) => w !== worker);
			worker.terminate();
			task?.reject(new Error(event.message || 'worker failed'));
			// Work that cannot be done here is given up rather than tried forever.
			if (!this.workers.length) for (const t of this.queue.splice(0)) t.reject(new Error('no workers'));
			this.pump();
		};
		this.workers.push(worker);
		return worker;
	}
}

export class Mixer {
	constructor(onMix) {
		this.onMix = onMix;
		// Tables are quick to make and always urgent, so they have a worker of their own.
		this.tables = new Pool(1);
		this.pool = new Pool((navigator.hardwareConcurrency || 4) >= 6 ? 2 : 1);
		this.mixes = new Map();
		this.waiting = new Map();
		this.sources = new Map();
		this.known = {};
		this.timer = null;
		this.comp = null;
	}

	// The measured mix of a song, if there is one.
	cached(comp) {
		return this.mixes.get(mixKey(comp)) || null;
	}

	measure(comp, priority = SOON) {
		const key = mixKey(comp);
		const have = this.mixes.get(key);
		if (have) return Promise.resolve(have);
		if (this.waiting.has(key)) {
			this.pool.reconsider((m) => m.key === key, priority);
			return this.waiting.get(key);
		}
		const plain = JSON.parse(JSON.stringify(comp));
		const promise = this.pool
			.run({ job: 'mix', comp: plain, key }, priority)
			.then((mix) => {
				this.mixes.set(key, mix);
				if (this.mixes.size > KEEP) this.mixes.delete(this.mixes.keys().next().value);
				return mix;
			})
			.finally(() => this.waiting.delete(key));
		this.waiting.set(key, promise);
		return promise;
	}

	// Gives up on songs prepared ahead that are no longer wanted.
	keepOnly(comps) {
		const keys = new Set(comps.map(mixKey));
		this.pool.reconsider((m) => m.job === 'mix' && !keys.has(m.key), null);
	}

	// The best mix there is for a song right now.
	mixFor(comp) {
		return this.cached(comp) || roughMix(comp, this.known);
	}

	// Follows the song being edited: measures it once edits settle.
	update(comp) {
		this.comp = comp;
		clearTimeout(this.timer);
		const now = this.cached(comp);
		if (now) return this.publish(now);
		// Layers that came, went, or moved keep what is known about them meanwhile.
		const ids = comp.layers.map((l) => l.id).join();
		if (ids !== this.ids) this.onMix(roughMix(comp, this.known));
		this.ids = ids;
		this.timer = setTimeout(() => {
			const asked = mixKey(comp);
			this.measure(comp, URGENT)
				.then((mix) => this.comp && mixKey(this.comp) === asked && this.publish(mix))
				.catch(() => {});
		}, this.settled ? DEBOUNCE_MS : 0);
	}

	publish(mix) {
		this.settled = true;
		this.known = { returns: mix.returns, master: mix.master };
		this.ids = this.comp.layers.map((l) => l.id).join();
		this.comp.layers.forEach((l, i) => (this.known[l.id] = mix.strips[i]));
		this.onMix(mix);
	}

	// Forgets what it knew about the last song's layers.
	begin() {
		this.known = {};
		this.settled = false;
	}

	source(id, sr, priority = URGENT) {
		const key = `${id}@${sr}`;
		if (!this.sources.has(key)) {
			const promise = this.tables.run({ job: 'source', source: id, sr }, priority);
			promise.catch(() => {}).then(() => this.sources.delete(key));
			this.sources.set(key, promise);
		}
		return this.sources.get(key);
	}

	// The gain that brings a piece of a drum kit to the level of the one it replaces.
	weigh(params, row, piece) {
		return this.tables.run({ job: 'weigh', params: { ...params }, row, piece: { ...piece } }, URGENT);
	}

	// Another sound for a piece, plainly different from the one it has now, at its level.
	another(params, row, now, seed) {
		return this.tables.run({ job: 'another', params: { ...params }, row, piece: { ...now }, seed }, URGENT);
	}

	// The same for an instrument under the keys (js/perform.js).
	weighKeys(sound) {
		return this.tables.run({ job: 'weigh-keys', sound: JSON.parse(JSON.stringify(sound)) }, URGENT);
	}

	stems(comp, options, onProgress) {
		return this.pool.run({ job: 'stems', comp: JSON.parse(JSON.stringify(comp)), options }, URGENT, onProgress);
	}

	clip(comp, options, onProgress) {
		return this.pool.run({ job: 'clip', comp: JSON.parse(JSON.stringify(comp)), options }, URGENT, onProgress);
	}
}

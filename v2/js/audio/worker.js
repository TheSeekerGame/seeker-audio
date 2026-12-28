// Work away from the interface and the sound: measuring mixes, making tables and
// grain sources, and rendering stems. Several run at once (see mixer.js).

import { automix, MIX_SR } from './automix.js';
import { makeSource, neededSources } from './sources.js';
import { renderStems } from './stems.js';

// Sources made for measuring, kept while there is room.
const KEEP = 40;
const cache = new Map();

function sourcesFor(comp) {
	const out = new Map();
	for (const id of neededSources(comp)) {
		let s = cache.get(id);
		if (!s) s = makeSource(id, MIX_SR);
		cache.delete(id);
		if (!s) continue;
		cache.set(id, s);
		out.set(id, s);
	}
	while (cache.size > KEEP) cache.delete(cache.keys().next().value);
	return out;
}

self.onmessage = async ({ data: { id, job, comp, source, sr, options } }) => {
	try {
		if (job === 'mix') self.postMessage({ id, result: automix(comp, sourcesFor(comp)) });
		else if (job === 'source') {
			const s = makeSource(source, sr);
			self.postMessage({ id, result: s }, s ? [s.data.buffer, ...(s.right && s.right.buffer !== s.data.buffer ? [s.right.buffer] : [])] : []);
		} else if (job === 'stems') {
			const result = renderStems(comp, { ...options, sources: sourcesFor(comp), onProgress: (progress) => self.postMessage({ id, progress }) });
			self.postMessage({ id, result });
		}
	} catch (error) {
		self.postMessage({ id, error: String(error?.message || error) });
	}
};

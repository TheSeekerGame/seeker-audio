// Lists every file the page can load, with a name for this exact set of them, in
// files.json. A browser may keep some files from before an update and take others from
// after it; index.html compares this name with the one it saw last and, when they differ,
// fetches everything anew before the two are mixed. Run after any change: npm run files.

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

export function listFiles() {
	const files = ['index.html', ...['css', 'js', 'worklet'].flatMap((dir) => readdirSync(ROOT + dir, { recursive: true }).map((f) => `${dir}/${f}`))].filter((f) => /\.(js|css|html)$/.test(f)).sort();
	const hash = createHash('sha256');
	for (const f of files) hash.update(f).update(readFileSync(ROOT + f));
	return { version: hash.digest('hex').slice(0, 12), files };
}

export const FILE = `${ROOT}files.json`;

if (process.argv[1] === fileURLToPath(import.meta.url)) writeFileSync(FILE, `${JSON.stringify(listFiles(), null, '\t')}\n`);

// What other pages build on: a song read from a link, and the one it was made from.
import test from 'node:test';
import assert from 'node:assert/strict';
import { payloadOf, readSong, describe } from '../js/embed.js';
import { fromLocation, encode, songUrl, publishUrl } from '../js/share.js';
import { generateComposition } from '../js/generate.js';

test('a song is found in a link, in what follows it, and nowhere else', async () => {
	const song = 'g10.3.dx.ritw';
	for (const text of [song, ` https://theseekergame.github.io/seeker-audio/v2/?s=${song} `, `http://localhost/v2/#s=${song}`, `https://a.b/v2/?s=${song}&from=k3x9q2mw-1a2b3c4d`]) assert.equal(payloadOf(text), song);
	for (const text of ['', null, 'hello', 'https://a.b/?q=g10', '<script>', `https://a.b/?s=${song}<b>`]) assert.equal(payloadOf(text), null);
	const comp = await readSong(song);
	const about = describe(comp);
	assert.equal(about.style, 'techno');
	assert.ok(about.seconds > 30 && about.sections > 1);
	await assert.rejects(readSong('zzzzzzzz'));
});

test('a remix remembers the published song it came from', async () => {
	assert.equal(fromLocation({ search: '?s=g10.3.dx.ritw&from=k3x9q2mw-1a2b3c4d' }), 'k3x9q2mw-1a2b3c4d');
	for (const bad of ['', '?from=', '?from=%3Cscript%3E', '?from=abc']) assert.equal(fromLocation({ search: bad }), null);
	globalThis.location = new URL('https://theseekergame.github.io/seeker-audio/v2/?x=1#y');
	const payload = await encode(generateComposition(5, null, 48));
	assert.equal(publishUrl(payload, 'k3x9q2mw-1a2b3c4d'), `https://theseekergame.github.io/seeker-radio/?publish=${payload}&from=k3x9q2mw-1a2b3c4d`);
	assert.ok(songUrl(payload).startsWith('https://theseekergame.github.io/seeker-audio/v2/?s='));
	delete globalThis.location;
});

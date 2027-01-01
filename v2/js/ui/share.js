// The way to SEEKER SPACE and back, and the share dialog: a few seconds of the song as a video, and the link that holds the
// whole of it. Every view opens the same one.

import { h, iconEl, svg, ICONS, modal, toast } from './dom.js';
import { makeClip, clipWay } from './clip.js';
import { encode, songUrl, spaceUrl, publishUrl, xIntentUrl, facebookUrl, FOLLOW } from '../share.js';
import { prefs, setPref } from '../storage.js';

const SHAPE_NAMES = { square: 'square', tall: 'tall' };

// The video: made on request, shown, and then handed to another app or saved.
export function videoPart(app, url, stop) {
	const el = h('div', { class: 'clip' });
	const name = `${app.comp.name}.mp4`;
	const text = `${app.comp.name}\nmade with @TheSeekerGame\n${url}`;
	let shape = prefs().clip === 'tall' ? 'tall' : 'square';

	const offer = () => {
		const pick = (id) =>
			h('button', { class: shape === id ? 'on' : '', 'aria-pressed': String(shape === id), onclick: () => ((shape = id), setPref('clip', id), offer()) }, SHAPE_NAMES[id]);
		el.replaceChildren(h('button', { class: 'btn primary', onclick: make }, iconEl('video'), 'make a video'), h('div', { class: 'seg' }, pick('square'), pick('tall')));
	};

	const make = async () => {
		const bar = h('i', {});
		const label = h('span', {}, '0%');
		el.replaceChildren(h('div', { class: 'making', role: 'status' }, bar, label));
		const onProgress = (x) => {
			bar.style.transform = `scaleX(${x.toFixed(3)})`;
			label.textContent = `${Math.round(x * 100)}%`;
		};
		try {
			const blob = await makeClip(app, shape, { onProgress, signal: stop.signal });
			if (!stop.signal.aborted) show(blob);
		} catch (error) {
			if (stop.signal.aborted) return;
			console.warn('clip', error);
			toast('the video could not be made here');
			offer();
		}
	};

	const show = (blob) => {
		const file = new File([blob], name, { type: 'video/mp4' });
		const src = URL.createObjectURL(blob);
		stop.signal.addEventListener('abort', () => URL.revokeObjectURL(src));
		const video = h('video', { class: shape, src, controls: true, loop: true, playsinline: '', preload: 'auto' });
		video.addEventListener('play', () => app.audio.playing && app.togglePlay(false));
		const save = () => {
			const a = h('a', { href: src, download: name });
			document.body.append(a);
			a.click();
			a.remove();
		};
		const note = h('p', { class: 'note' });
		const actions = h('div', { class: 'actions' });
		// A phone hands the video to the app it is for. Elsewhere it is saved, and the post
		// opens beside it: X takes no video from a link.
		const passes = navigator.canShare?.({ files: [file] }) && matchMedia('(pointer: coarse)').matches;
		if (passes) actions.append(h('button', { class: 'btn primary', onclick: () => navigator.share({ files: [file], text }).catch(() => {}) }, iconEl('share'), 'share the video'));
		else
			actions.append(
				h(
					'a',
					{
						class: 'btn primary',
						href: xIntentUrl(text),
						target: '_blank',
						rel: 'noopener',
						onclick: () => {
							save();
							note.textContent = 'the video is in your downloads: drop it into the post';
						},
					},
					svg(ICONS.x),
					'post with the video',
				),
			);
		actions.append(h('button', { class: 'btn', onclick: save }, iconEl('download'), 'save'), h('button', { class: 'btn', onclick: offer }, 'again'));
		el.replaceChildren(video, note, actions);
	};

	offer();
	return el;
}

// Back to SEEKER SPACE; with a song that came from there, to that song.
export function spaceDoor(app) {
	const door = h('a', { class: 'btn space', title: 'back to SEEKER SPACE' }, iconEl('back'), h('span', {}, 'SEEKER SPACE'));
	const point = () => (door.href = spaceUrl(app.from));
	app.subscribe(point);
	point();
	return door;
}

export const followUs = () => h('a', { class: 'btn follow', href: FOLLOW, target: '_blank', rel: 'noopener', title: '@TheSeekerGame on X' }, iconEl('roll'), 'follow us');

// On to SEEKER SPACE with the song. It is still here on the way back.
export async function publish(app) {
	if (!app.comp.layers.length) return toast('nothing to publish yet');
	app.flow.published();
	location.assign(publishUrl(await encode(app.comp), app.from));
}

export async function openShare(app) {
	const payload = await encode(app.comp);
	const url = songUrl(payload);
	const copy = async () => {
		try {
			await navigator.clipboard.writeText(url);
			toast('link copied');
		} catch {
			toast('select the link and copy it');
		}
	};
	const actions = [h('a', { class: 'btn', href: xIntentUrl(`${app.comp.name}\nmade with @TheSeekerGame\n${url}`), target: '_blank', rel: 'noopener' }, svg(ICONS.x), 'post the link'), h('a', { class: 'btn', href: facebookUrl(url), target: '_blank', rel: 'noopener' }, svg(ICONS.facebook), 'facebook')];
	if (navigator.share) {
		actions.push(
			h(
				'button',
				{ class: 'btn', onclick: () => navigator.share({ title: `${app.comp.name} — SEEKER AUDIO`, text: `${app.comp.name}\nmade with @TheSeekerGame`, url }).catch(() => {}) },
				iconEl('share'),
				'more…',
			),
		);
	}
	const stop = new AbortController();
	modal(
		[
			h('h2', {}, app.comp.name),
			(await clipWay()) ? videoPart(app, url, stop) : h('p', {}, 'to make a video of it, open this page in Chrome or Safari'),
			h('div', { class: 'link-box' }, h('code', {}, url), h('button', { class: 'btn small', onclick: copy }, iconEl('copy'), 'copy link')),
			h('div', { class: 'actions', style: { justifyContent: 'flex-start' } }, ...actions),
			h('div', { class: 'after' }, followUs()),
		].filter(Boolean),
		{ onClose: () => stop.abort() },
	);
}

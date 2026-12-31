// The share dialog: the link that holds the whole song. Every view opens the same one.

import { h, iconEl, svg, ICONS, modal, toast } from './dom.js';
import { encode, songUrl, xIntentUrl } from '../share.js';

export async function openShare(app) {
	app.flow.shared();
	app.notify();
	const url = songUrl(await encode(app.comp));
	const copy = async () => {
		try {
			await navigator.clipboard.writeText(url);
			toast('link copied');
		} catch {
			toast('select the link and copy it');
		}
	};
	const actions = [
		h('a', { class: 'btn primary', href: xIntentUrl(url), target: '_blank', rel: 'noopener' }, svg(ICONS.x), 'post on X'),
		h('button', { class: 'btn', onclick: copy }, iconEl('copy'), 'copy link'),
	];
	if (navigator.share) {
		actions.push(
			h(
				'button',
				{ class: 'btn', onclick: () => navigator.share({ title: `${app.comp.name} — SEEKER`, url }).catch(() => {}) },
				iconEl('share'),
				'more…',
			),
		);
	}
	modal([
		h('h2', {}, 'share this song'),
		h('p', {}, 'The whole song is in the link.'),
		h('div', { class: 'link-box' }, h('code', {}, url), h('button', { class: 'btn small', onclick: copy }, 'copy')),
		h('div', { class: 'actions', style: { justifyContent: 'flex-start' } }, ...actions),
	]);
}

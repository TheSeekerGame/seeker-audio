// Small DOM helpers: element creation, icons, popovers, modals, toasts.

export function h(tag, attrs = {}, ...children) {
	const el = document.createElement(tag);
	for (const [key, value] of Object.entries(attrs || {})) {
		if (value === undefined || value === null || value === false) continue;
		if (key === 'class') el.className = value;
		else if (key === 'style' && typeof value === 'object') {
			// Custom properties (--color) need setProperty; plain ones can be assigned.
			for (const [prop, v] of Object.entries(value)) {
				if (prop.startsWith('--')) el.style.setProperty(prop, v);
				else el.style[prop] = v;
			}
		}
		else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2).toLowerCase(), value);
		else if (key === 'html') el.innerHTML = value;
		else if (key in el && typeof value !== 'string') el[key] = value;
		else el.setAttribute(key, value === true ? '' : value);
	}
	for (const child of children.flat()) {
		if (child === null || child === undefined || child === false) continue;
		el.append(child instanceof Node ? child : document.createTextNode(String(child)));
	}
	return el;
}

export function svg(markup) {
	const template = document.createElement('template');
	template.innerHTML = markup.trim();
	return template.content.firstChild;
}

const icon = (body, view = 24) =>
	`<svg viewBox="0 0 ${view} ${view}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

export const ICONS = {
	play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5v15l12.5-7.5z" fill="currentColor"/></svg>',
	stop: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5.5" y="5.5" width="13" height="13" rx="1.5" fill="currentColor"/></svg>',
	undo: icon('<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>'),
	redo: icon('<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>'),
	rec: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="5.5" fill="currentColor"/></svg>',
	share: icon('<path d="M12 15V3"/><path d="m7 8 5-5 5 5"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/>'),
	menu: icon('<path d="M4 7h16M4 12h16M4 17h16"/>'),
	plus: icon('<path d="M12 5v14M5 12h14"/>'),
	minus: icon('<path d="M5 12h14"/>'),
	left: icon('<path d="m15 6-6 6 6 6"/>'),
	right: icon('<path d="m9 6 6 6-6 6"/>'),
	earlier: icon('<path d="M20 12H9"/><path d="m13 7-5 5 5 5"/><path d="M4 5v14"/>'),
	later: icon('<path d="M4 12h11"/><path d="m11 7 5 5-5 5"/><path d="M20 5v14"/>'),
	up: icon('<path d="m6 15 6-6 6 6"/>'),
	down: icon('<path d="m6 9 6 6 6-6"/>'),
	caret: icon('<path d="m6 9 6 6 6-6"/>'),
	close: icon('<path d="M6 6l12 12M18 6 6 18"/>'),
	trash: icon('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
	power: icon('<path d="M12 3v8"/><path d="M6.3 7a8 8 0 1 0 11.4 0"/>'),
	evolve: icon('<path d="M4 12c2.5-4 5-4 8 0s5.5 4 8 0"/><path d="M4 18c2.5-4 5-4 8 0s5.5 4 8 0" opacity=".45"/><path d="M4 6c2.5-4 5-4 8 0s5.5 4 8 0" opacity=".45"/>'),
	copy: icon('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>'),
	download: icon('<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/>'),
	x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M17.75 3h3.07l-6.7 7.66L22 21h-6.17l-4.83-6.32L5.47 21H2.4l7.17-8.2L2 3h6.33l4.37 5.77zm-1.08 16.18h1.7L7.4 4.73H5.58z"/></svg>',
	lock: icon('<rect x="5.5" y="11" width="13" height="9" rx="2.2" fill="currentColor"/><path d="M8.5 11V8a3.5 3.5 0 0 1 7 0v3"/>'),
	unlock: icon('<rect x="5.5" y="11" width="13" height="9" rx="2.2"/><path d="M8.5 11V7.5a3.5 3.5 0 0 1 6.8-1.2"/>'),
	// The Seeker's own eye, for everything that makes something new.
	roll: '<svg class="eye" viewBox="0 0 40 24" aria-hidden="true"><path d="M22.700 4.830a8.600 8.600 0 1 1-5.400 0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M1.900 11.900H4.500C8.500 11.900 10.200 9.200 13.210 6.210L13.920 6.920A8.600 8.600 0 0 0 13.920 19.080L13.210 19.790C10.200 16.800 8.500 14.100 4.500 14.100H1.900a1.100 1.100 0 0 1 0-2.200zM38.100 11.900H35.500C31.500 11.900 29.800 9.200 26.790 6.210L26.080 6.920A8.600 8.600 0 0 1 26.080 19.080L26.790 19.790C29.800 16.800 31.500 14.100 35.500 14.100H38.100a1.100 1.100 0 0 0 0-2.200z" fill="currentColor"/><path d="M19.600.600h.800l.700 12.400h-2.200z" fill="currentColor" opacity=".55"/><circle cx="20" cy="13" r="1.900" fill="currentColor"/></svg>',
	clear: icon('<path d="M5 19h14"/><path d="m8 15 8-8M8 7l8 8" opacity=".7"/>'),
	lowpass: icon('<path d="M3 8h8.500c4.500 0 5 4 7 10"/>'),
	highpass: icon('<path d="M21 8h-8.500c-4.500 0-5 4-7 10"/>'),
	reverb: icon('<circle cx="5" cy="12" r="1.600" fill="currentColor"/><path d="M9 8a6 6 0 0 1 0 8"/><path d="M13 5.500a10 10 0 0 1 0 13" opacity=".7"/><path d="M17 3a14.500 14.500 0 0 1 0 18" opacity=".4"/>'),
	delay: icon('<path d="M4 4v16"/><path d="M9.500 6.500v11" opacity=".8"/><path d="M15 9v6" opacity=".6"/><path d="M20.500 10.800v2.400" opacity=".4"/>'),
	watch: icon('<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M6.500 12c1.800-4.500 3.700-4.500 5.500 0s3.700 4.500 5.500 0"/>'),
	tune: icon('<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="3.5" r="1.4" fill="currentColor"/><circle cx="19.4" cy="16" r="1.4" fill="currentColor"/><circle cx="6.5" cy="18.5" r="1.4" fill="currentColor"/>'),
	publish: icon('<circle cx="12" cy="12" r="8.500"/><circle cx="12" cy="12" r="4.500" opacity=".55"/><circle cx="12" cy="12" r="1" fill="currentColor"/>'),
	facebook: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M13.600 21.500v-8.600h2.900l.45-3.400H13.600V7.350c0-.98.27-1.650 1.680-1.650h1.770V2.650c-.3-.04-1.350-.15-2.580-.15-2.550 0-4.300 1.560-4.300 4.420V9.500H7.300v3.400h2.870v8.600z"/></svg>',
	back: icon('<path d="M19 12H5"/><path d="m11 6-6 6 6 6"/>'),
	video: icon('<rect x="3" y="5.500" width="13" height="13" rx="2.500"/><path d="m16 10.500 5-3v9l-5-3z"/>'),
	draw: icon('<path d="M4 20l1-4.500L16 4.500l3.500 3.500L8.500 19z"/><path d="m13.500 7 3.500 3.500"/>'),
	select: icon('<rect x="4.500" y="4.500" width="15" height="15" rx="1.500" stroke-dasharray="3 3.200"/>'),
	keys20: icon('<rect x="4" y="4" width="6.500" height="6.500" rx="1.400"/><rect x="13.500" y="4" width="6.500" height="6.500" rx="1.400"/><rect x="4" y="13.500" width="6.500" height="6.500" rx="1.400"/><rect x="13.500" y="13.500" width="6.500" height="6.500" rx="1.400" fill="currentColor"/>'),
	help: icon('<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14"/><circle cx="12" cy="17.2" r=".6" fill="currentColor"/>'),
};

export const INSTRUMENT_ICONS = {
	bells: icon('<path d="M6 17h12M8 17V11a4 4 0 0 1 8 0v6"/><path d="M12 7V4"/><circle cx="12" cy="19.5" r="1.2"/>'),
	strings: icon('<path d="M6 4v16M10 4v16M14 4v16M18 4v16"/><path d="M4 9c5 2 11 2 16 0" opacity=".5"/>'),
	keys: icon('<rect x="3.5" y="5" width="17" height="14" rx="2"/><path d="M8 5v8M12 5v8M16 5v8"/><path d="M8 13v6M12 13v6M16 13v6" opacity=".45"/>'),
	pluck: icon('<path d="M4 20c0-10 2-15 4-15s1.5 6 4 9 5 5 8 6"/><circle cx="8" cy="5" r="1.2" fill="currentColor"/>'),
	spectra: icon('<path d="M4 20V9M7.2 20V4M10.4 20V11M13.6 20V7M16.8 20V13M20 20v-4"/>'),
	overtones: icon('<path d="M3 12c3-9 6-9 9 0s6 9 9 0"/><path d="M3 12c1.5-5 3-5 4.5 0s3 5 4.5 0 3-5 4.5 0 3 5 4.5 0" opacity=".5"/>'),
	perc: icon('<circle cx="7" cy="8" r="3"/><circle cx="17" cy="7" r="2"/><circle cx="15.5" cy="16.5" r="3.5"/><circle cx="6.5" cy="17" r="1.5"/>'),
	rattle: icon('<path d="M2 12c2-7 4-7 6.5 0s4.5 7 7 0 4-6 6.5-1"/><path d="M5 5v2M6.5 3.500v3M17 17v3M18.5 18v2" opacity=".7"/>'),
	pad: icon('<path d="M3 14c3-6 6-6 9 0s6 6 9 0"/><path d="M3 10c3-6 6-6 9 0s6 6 9 0" opacity=".45"/>'),
	bass: icon('<path d="M2 12c2.5-6 5.5-6 8 0s5.5 6 8 0 2.5-3 4-3"/>'),
	wind: icon('<path d="M3 9h11a3 3 0 1 0-3-3"/><path d="M3 14h15a3 3 0 1 1-3 3"/><path d="M3 19h6" opacity=".5"/>'),
	drums: icon('<ellipse cx="12" cy="9" rx="8" ry="3"/><path d="M4 9v7c0 1.7 3.6 3 8 3s8-1.3 8-3V9"/><path d="m15 3-3 6M9 3l3 6" opacity=".6"/>'),
	cloud: icon('<circle cx="6" cy="12" r="1.3"/><circle cx="10" cy="8" r="1"/><circle cx="12" cy="13" r="1.6"/><circle cx="16" cy="9" r="1.2"/><circle cx="18" cy="14" r="1"/><circle cx="9" cy="16.5" r=".9"/><circle cx="15" cy="17" r=".8"/>'),
	matter: icon('<path d="M5 15c-1.500-5 2-10 7-10s8.500 4 7 9-4.500 5.500-8 5.500S6 18.500 5 15z"/><path d="M8.500 14c0-3 1.500-5 4-5.500M12 16c2 0 3.500-1.500 3.500-3.500" opacity=".5"/>'),
	line: icon('<path d="M3 16c3.500 0 3.500-8 7-8s3 6 6 6 2.500-4 5-4"/><circle cx="3.500" cy="16" r="1.200" fill="currentColor"/>'),
	felt: icon('<path d="M4 18h16M4 14h16" opacity=".5"/><path d="M9 11c0-3 1-5 3.500-5S16 8 16 11z"/><path d="M12.500 6V3"/>'),
	motes: icon('<path d="M4 15v-2M7 16v-5M10 14v-1M15 12V9M18 13V7M20.500 11V9"/><path d="M12.500 18v-1M15 19v-2" opacity=".5"/>'),
	bloom: icon('<path d="M12 20V9"/><path d="M12 14c-4 0-6-2.500-6.500-6 4 0 6 2 6.500 6zM12 12c.5-4 2.500-6 6.500-6-.5 3.500-2.500 6-6.500 6z"/><path d="M12 6V3.500" opacity=".5"/>'),
	abyss: icon('<path d="M3 8c4 0 5 10 9 10s5-10 9-10"/><path d="M3 5c4 0 5 7 9 7s5-7 9-7" opacity=".45"/><path d="M6 20.500h12" opacity=".5"/>'),
	drift: icon('<path d="M3 16c4-7 8-9 11-9s6 2 7 5"/><path d="M5 19c3-5 7-7 10-7" opacity=".5"/><circle cx="19" cy="17" r=".9" opacity=".6"/><circle cx="16" cy="19" r=".7" opacity=".4"/>'),
	call: icon('<path d="M4 9c3-1 5 0 7 3s4 5 9 5"/><path d="M4 13c2-.5 4 .5 5.500 2.500" opacity=".5"/><circle cx="4" cy="9" r="1.100" fill="currentColor"/>'),
	sheet: icon('<path d="M5 5c3 1.500 5-1.500 8 0s4 0 6 0l-1 14c-3-1.500-5 1.500-7 0s-4 0-5 0z"/><path d="M8.500 9l5 6M12 8.500l3 4" opacity=".45"/>'),
	ether: icon('<path d="M3 8c3-2 5 2 8 0s5-2 7 0"/><path d="M5 13c3-2 5 2 8 0s5-2 8 0" opacity=".6"/><path d="M4 18c2-1.500 4 1.500 6 0" opacity=".4"/><path d="M15 18h.01M18 17.500h.01M20 19h.01"/>'),
	omen: icon('<path d="M3 18c7 0 11-3 12.500-12"/><path d="M15.500 6v12"/><path d="M18 14c1 1 1 3 0 4M20.500 12c1.500 2 1.500 5 0 7" opacity=".5"/>'),
	strand: icon('<path d="M3 8c6-1.500 12 1.500 18 0M3 12c6 1.500 12-1.500 18 0"/><path d="M3 5.500c6 1 12-1 18 0M3 15c6-1.200 12 1.200 18 0M3 18.500c6 1 12-1 18 0" opacity=".45"/>'),
	saws: icon('<path d="M3 16l6-8v8l6-8v8l6-8v8"/><path d="M3 20l6-4M9 20l6-4M15 20l6-4" opacity=".45"/>'),
};

export function iconEl(name) {
	return svg(ICONS[name] || INSTRUMENT_ICONS[name] || ICONS.plus);
}

// --- Popover -------------------------------------------------------------------

let openPopover = null;

export function closePopover() {
	if (!openPopover) return;
	openPopover.el.remove();
	document.removeEventListener('pointerdown', openPopover.outside, true);
	document.removeEventListener('keydown', openPopover.key, true);
	openPopover = null;
}

// Opens `content` next to `anchor`; clicking outside or pressing Escape closes it.
export function popover(anchor, content, { align = 'start' } = {}) {
	if (openPopover?.anchor === anchor) {
		closePopover();
		return null;
	}
	closePopover();
	const el = h('div', { class: 'popover', role: 'dialog' }, content);
	document.body.append(el);
	const rect = anchor.getBoundingClientRect();
	const width = el.offsetWidth;
	const height = el.offsetHeight;
	let left = align === 'end' ? rect.right - width : rect.left;
	left = Math.max(12, Math.min(left, innerWidth - width - 12));
	let top = rect.bottom + 6;
	if (top + height > innerHeight - 12) top = Math.max(12, rect.top - height - 6);
	el.style.left = `${left}px`;
	el.style.top = `${top}px`;
	const outside = (event) => {
		if (!el.contains(event.target) && !anchor.contains(event.target)) closePopover();
	};
	const key = (event) => {
		if (event.key === 'Escape') {
			event.stopPropagation();
			closePopover();
		}
	};
	document.addEventListener('pointerdown', outside, true);
	document.addEventListener('keydown', key, true);
	openPopover = { el, anchor, outside, key };
	return el;
}

// --- Modal ---------------------------------------------------------------------

export function modal(content, { onClose } = {}) {
	closePopover();
	const box = h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' }, content);
	const scrim = h('div', { class: 'scrim' }, box);
	const close = () => {
		scrim.remove();
		document.removeEventListener('keydown', key, true);
		onClose?.();
	};
	const key = (event) => {
		if (event.key === 'Escape') {
			event.stopPropagation();
			close();
		}
	};
	scrim.addEventListener('pointerdown', (event) => {
		if (event.target === scrim) close();
	});
	document.addEventListener('keydown', key, true);
	document.body.append(scrim);
	return { box, close };
}

// --- Toast ---------------------------------------------------------------------

let toastTimer = 0;
let toastEl = null;

export function toast(message) {
	toastEl?.remove();
	clearTimeout(toastTimer);
	toastEl = h('div', { class: 'toast', role: 'status' }, message);
	document.body.append(toastEl);
	toastTimer = setTimeout(() => {
		toastEl?.remove();
		toastEl = null;
	}, 2200);
}

// --- Tooltip -------------------------------------------------------------------

let tip = null;

export function showTip(x, y, content) {
	if (!tip) {
		tip = h('div', { class: 'tooltip' });
		document.body.append(tip);
	}
	tip.replaceChildren(content);
	tip.style.left = `${x}px`;
	tip.style.top = `${y}px`;
	tip.classList.add('show');
}

export function hideTip() {
	tip?.classList.remove('show');
}

export function formatValue(param, value) {
	if (param.type === 'choice') return String(value);
	if (param.unit === 's') return value < 1 ? `${Math.round(value * 1000)} ms` : `${value.toFixed(value < 10 ? 2 : 1)} s`;
	if (param.unit === '/s') return `${value.toFixed(value < 10 ? 1 : 0)}/s`;
	if (param.step === 1) return String(Math.round(value));
	if (param.min < 0) return `${value > 0 ? '+' : ''}${Math.round(value * 100)}`;
	return `${Math.round(((value - param.min) / (param.max - param.min)) * 100)}%`;
}

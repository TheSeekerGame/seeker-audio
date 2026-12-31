// Holding something and moving it. Everything in the interface that is dragged goes
// through here, so all of it lets go the same way: when the button or the finger is up,
// and also when nobody said so (a menu opened, the window lost the mouse), as soon as the
// mouse moves without its button.

// `start` may return false to leave a press alone. `end` is told whether the drag was
// cut short instead of let go. Each finger that presses an element of its own drags it
// by itself.
export function draggable(el, { start, move, end }) {
	let held = null;
	const stop = (event, cut) => {
		if (held === null) return;
		const id = held;
		held = null;
		if (el.hasPointerCapture?.(id)) el.releasePointerCapture(id);
		end?.(event, cut);
	};
	el.addEventListener('pointerdown', (event) => {
		// The right button is for menus; on a Mac so is the left one with ctrl.
		if (event.button !== 0 || (event.ctrlKey && event.pointerType === 'mouse')) return;
		if (held !== null) {
			// Another finger waits its turn; a mouse can only have come back.
			if (event.pointerType !== 'mouse') return;
			stop(event, true);
		}
		if (start(event) === false) return;
		held = event.pointerId;
		try {
			el.setPointerCapture(held);
		} catch {
			// Already up again.
		}
	});
	el.addEventListener('pointermove', (event) => {
		if (event.pointerId !== held) return;
		if (event.pointerType === 'mouse' && !(event.buttons & 1)) return stop(event, true);
		move?.(event);
	});
	const mine = (cut) => (event) => event.pointerId === held && stop(event, cut);
	el.addEventListener('pointerup', mine(false));
	el.addEventListener('pointercancel', mine(true));
	el.addEventListener('lostpointercapture', mine(true));
	return { get held() { return held !== null; }, stop: (event) => stop(event, true) };
}

// Whether the mouse is really over an element. A wheel that is still turning goes on
// being sent to where it began, wherever the mouse has gone since.
export function under(el, event) {
	const r = el.getBoundingClientRect();
	return event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom;
}

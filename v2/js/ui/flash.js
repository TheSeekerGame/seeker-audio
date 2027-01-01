// A short flash where a button was pressed that does its thing at once: a roll, a step back,
// a repeat. One that stays on or off, or is one of several to choose from, shows that by
// itself. The flash lies over the button, since many are drawn anew by what they do.

const CHOICES = '[aria-pressed], .seg:not(.actions) button, .instrument, .play-btn, .center, .piece-name';

function flash({ left, top, width, height }, radius) {
	const el = document.createElement('i');
	el.className = 'flash';
	el.style.cssText = `left:${left}px;top:${top}px;width:${width}px;height:${height}px;border-radius:${radius}`;
	document.body.append(el);
	setTimeout(() => el.remove(), 380);
}

export function bindFlash() {
	document.addEventListener(
		'click',
		(event) => {
			const button = event.target.closest?.('button');
			if (!button || button.disabled || button.matches(CHOICES) || button.classList.contains('on')) return;
			const rect = button.getBoundingClientRect();
			const radius = getComputedStyle(button).borderRadius;
			// After what it does: a button that led somewhere else is gone, and so is its flash.
			setTimeout(() => {
				if (button.isConnected && button.classList.contains('on')) return;
				const there = button.isConnected && button.getClientRects().length ? button : document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)?.closest('button');
				if (!there) return;
				const now = there.getBoundingClientRect();
				if (Math.abs(now.left - rect.left) + Math.abs(now.top - rect.top) < 12) flash(now, radius);
			});
		},
		true,
	);
}

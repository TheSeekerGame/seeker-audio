// The path most people take through SEEKER: press play, press "new song"
// until a song feels right, then publish it. Flow follows how far along the
// listener is and names the next step, which the interface invites gently
// with a slow ring on that step's button and a short caption. It never limits
// what can be pressed.

import { prefs, setPref } from './storage.js';

// Seconds of listening to one song before publishing it is suggested.
const DWELL_SECONDS = 20;
// How long, after the first surprise, the way back to the song before it is pointed at.
const BACK_SECONDS = 12;

export class Flow {
	constructor(app) {
		this.app = app;
		this.hasPlayed = false;
		this.surprises = 0;
		this.wentBack = false;
		this.hasPublished = !!prefs().published;
		this.touch = matchMedia('(pointer: coarse)').matches;
		// Seconds of playback since the song last changed.
		this.listened = 0;
		this.shown = null;
		setInterval(() => this.tick(), 1000);
	}

	played() {
		this.hasPlayed = true;
	}

	songChanged() {
		this.listened = 0;
	}

	surprised() {
		this.surprises++;
	}

	published() {
		this.hasPublished = true;
		setPref('published', true);
	}

	tick() {
		if (this.app.audio.playing) this.listened++;
		// Redraw only when the invitation changes.
		const shown = `${this.step}|${this.caption}`;
		if (shown !== this.shown) {
			this.shown = shown;
			this.app.notify();
		}
	}

	// 'play', 'surprise', 'back', 'publish', or null when there is nothing to suggest.
	get step() {
		if (!this.app.audio.playing) return this.hasPlayed ? null : 'play';
		if (this.surprises === 1 && !this.wentBack && this.listened < BACK_SECONDS) return 'back';
		if (this.hasPublished) return null;
		return this.listened >= DWELL_SECONDS ? 'publish' : 'surprise';
	}

	get caption() {
		if (this.app.preparing) return 'mixing…';
		switch (this.step) {
			case 'play':
				return 'press play to listen';
			case 'surprise':
				// Now and then, until it has been tried: that one can keep what is good about a song.
				if (this.surprises > 2 && this.surprises % 3 === 0 && !this.app.locks.tried) return this.touch ? 'hold down what you like to lock it' : 'right-click what you like to lock it';
				return this.surprises ? 'not quite? press new song again' : 'press new song for another one';
			case 'back':
				return 'the arrow brings the last song back';
			case 'publish':
				return 'like this one? publish it';
			default:
				return this.app.audio.playing ? 'touch the dots to play along' : 'press play to listen';
		}
	}
}

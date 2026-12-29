// Measures every sound of the drum and percussion kits and every bass model, and
// writes the gains that bring each to its target into
// worklet/dsp/engines/trims.js. Run it after changing a recipe:
//
//   node tools/calibrate.mjs

import { writeFileSync } from 'node:fs';
import { TRIMS } from '../worklet/dsp/engines/trims.js';
import { ROW_LOUDNESS, SNARE_LIFT } from '../worklet/dsp/engines/drums.js';
import { PERC_LOUDNESS } from '../worklet/dsp/engines/perc.js';
import { BASS_TOP_LOUDNESS, BASS_TOP_LIFT, BASS_TOP_FIXED } from '../worklet/dsp/engines/bass.js';
import { drumRows } from '../js/instruments.js';
import { hitLoudness, bassLoudness, DRUM_STYLES, PERC_KITS, BASS_MODELS } from './measure.mjs';

const round = (x) => Number(x.toPrecision(3));

for (const kit of DRUM_STYLES) {
	TRIMS.drums[kit] = new Array(8).fill(1);
	drumRows(kit).forEach((name, row) => {
		if (!row) return;
		const target = (ROW_LOUDNESS[name] ?? -19) + (row === 1 ? SNARE_LIFT[kit] || 0 : 0);
		// The drum bus is not linear, so the gain is found by trying.
		for (let k = 0; k < 6; k++) {
			const now = hitLoudness('drums', { style: kit }, row);
			TRIMS.drums[kit][row] = Math.min(12, TRIMS.drums[kit][row] * 10 ** ((target - now) / 20));
		}
		TRIMS.drums[kit][row] = round(TRIMS.drums[kit][row]);
	});
}
for (const kit of PERC_KITS) {
	TRIMS.perc[kit] = new Array(8).fill(1);
	for (let row = 0; row < 8; row++) {
		const now = hitLoudness('perc', { kit }, row);
		// A thud is felt more than heard: as loud as the rest it would be a drum.
		TRIMS.perc[kit][row] = round(10 ** ((PERC_LOUDNESS - (kit === 'thud' ? 6 : 0) - now) / 20));
	}
}
TRIMS.bass = {};
for (const model of BASS_MODELS) {
	TRIMS.bass[model] = 1;
	if (BASS_TOP_FIXED[model]) continue;
	const now = bassLoudness({ model, top: 0.5 }).top;
	TRIMS.bass[model] = round(10 ** ((BASS_TOP_LOUDNESS + (BASS_TOP_LIFT[model] || 0) - now) / 20));
}

const table = (o) => Object.entries(o).map(([k, v]) => `\t\t${/^\d/.test(k) ? `'${k}'` : k}: ${JSON.stringify(v).replaceAll(',', ', ')},`).join('\n');
writeFileSync(
	new URL('../worklet/dsp/engines/trims.js', import.meta.url),
	`// Written by tools/calibrate.mjs: the gains that put every drum row, percussion
// row, and bass model at its target loudness.
export const TRIMS = {
	drums: {
${table(TRIMS.drums)}
	},
	perc: {
${table(TRIMS.perc)}
	},
	bass: {
${table(TRIMS.bass)}
	},
};
`,
);
console.log('kicks', DRUM_STYLES.map((kit) => `${kit} ${hitLoudness('drums', { style: kit }, 0).toFixed(1)}`).join(', '));

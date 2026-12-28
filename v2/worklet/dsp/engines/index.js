import { BellsEngine } from './bells.js';
import { StringsEngine } from './strings.js';
import { KeysEngine } from './keys.js';
import { PluckEngine } from './pluck.js';
import { SpectraEngine } from './spectra.js';
import { OvertonesEngine } from './overtones.js';
import { PadEngine } from './pad.js';
import { BassEngine } from './bass.js';
import { WindEngine } from './wind.js';
import { DrumsEngine } from './drums.js';
import { PercEngine } from './perc.js';
import { CloudEngine } from './cloud.js';
import { RattleEngine } from './rattle.js';

export const ENGINES = {
	bells: BellsEngine,
	strings: StringsEngine,
	keys: KeysEngine,
	pluck: PluckEngine,
	spectra: SpectraEngine,
	overtones: OvertonesEngine,
	pad: PadEngine,
	bass: BassEngine,
	wind: WindEngine,
	drums: DrumsEngine,
	perc: PercEngine,
	cloud: CloudEngine,
	rattle: RattleEngine,
};

export function createEngine(id, sr, ctx) {
	const Engine = ENGINES[id] || ENGINES.bells;
	return new Engine(sr, ctx);
}

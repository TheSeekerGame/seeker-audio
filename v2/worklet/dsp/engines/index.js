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
import { MatterEngine } from './matter.js';
import { LineEngine } from './line.js';
import { FeltEngine } from './felt.js';
import { MotesEngine } from './motes.js';
import { BloomEngine } from './bloom.js';
import { AbyssEngine } from './abyss.js';
import { DriftEngine } from './drift.js';
import { CallEngine } from './call.js';
import { SheetEngine } from './sheet.js';
import { EtherEngine } from './ether.js';
import { OmenEngine } from './omen.js';
import { StrandEngine } from './strand.js';
import { SawsEngine } from './saws.js';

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
	matter: MatterEngine,
	line: LineEngine,
	felt: FeltEngine,
	motes: MotesEngine,
	bloom: BloomEngine,
	abyss: AbyssEngine,
	drift: DriftEngine,
	call: CallEngine,
	sheet: SheetEngine,
	ether: EtherEngine,
	omen: OmenEngine,
	strand: StrandEngine,
	saws: SawsEngine,
};

export function createEngine(id, sr, ctx) {
	const Engine = ENGINES[id] || ENGINES.bells;
	return new Engine(sr, ctx);
}

import { integer, digest, lookup, object, note, requireValue, time } from '../../lib/shape.mjs';
import { pairingOf } from '../asset/pairings.mjs';
import { staff } from '../asset/sites.mjs';

const bounds = {
  temperature: [-50000, 150000], oxygen: [0, 50000], ph: [0, 14000],
};

export function pairCalibrationOf(state, key) {
  return lookup(state.pairCalibrations, key, 'pair_calibration', '配对校准依据');
}

export function registerPairCalibration(state, actor, raw, ctx) {
  object(raw, ['kind', 'pairing', 'lower', 'upper', 'offset', 'starts', 'ends', 'reference', 'note']);
  const pairing = pairingOf(state, raw.pairing);
  staff(state, actor, 'inspector', pairing.site);
  const starts = time(raw.starts);
  const ends = time(raw.ends);
  requireValue(starts >= ctx.now && starts < ends &&
    starts >= pairing.starts && ends <= pairing.ends,
  'pair_calibration_window', '校准窗口须在配对有效段内，且开始时刻不得早于收录时刻');
  requireValue(!pairing.calibrations.some((code) => {
    const row = pairCalibrationOf(state, code);
    return starts < Math.min(row.ends, row.withdrawal?.at ?? row.ends) && ends > row.starts;
  }), 'pair_calibration_window', '配对校准窗口不可重叠');
  const reference = digest(raw.reference);
  requireValue(!Object.values(state.pairCalibrations).some((entry) => entry.reference === reference) &&
    !Object.values(state.calibrations).some((entry) => entry.reference === reference),
  'reference_used', '校准证据已使用');
  const [minimum, maximum] = bounds[pairing.channel];
  const lower = integer(raw.lower, minimum, maximum);
  const upper = integer(raw.upper, lower + 1, maximum);
  const offset = integer(raw.offset, -4000, 4000);
  const record = { id: ctx.id, pairing: pairing.id, host: pairing.host, probe: pairing.probe,
    site: pairing.site, starts, ends, lower, upper, offset, reference, actor,
    note: note(raw.note), withdrawal: null };
  state.pairCalibrations[record.id] = record;
  pairing.calibrations.push(record.id);
  return { calibration: record.id, pairing: pairing.id, host: pairing.host, probe: pairing.probe,
    starts, ends };
}

export function removePairCalibration(state, actor, raw, ctx) {
  object(raw, ['kind', 'calibration', 'reason']);
  const entry = pairCalibrationOf(state, raw.calibration);
  const pairing = pairingOf(state, entry.pairing);
  staff(state, actor, 'inspector', pairing.site);
  requireValue(!entry.withdrawal, 'pair_calibration_withdrawn', '这份配对校准已撤回');
  entry.withdrawal = { at: ctx.now, actor, reason: note(raw.reason) };
  return entry;
}

export function assessPairReading(state, pairing, frame) {
  const match = pairing.calibrations.map((code) => pairCalibrationOf(state, code)).find((row) =>
    row.starts <= frame.observed && frame.observed < row.ends && !row.withdrawal);
  if (!match) return { calibration: null, corrected: null, quality: 'needs-calibration' };
  const corrected = frame.value + match.offset;
  if (corrected < match.lower || corrected > match.upper) {
    return { calibration: match.id, corrected, quality: 'outside-range' };
  }
  return { calibration: match.id, corrected, quality: 'eligible' };
}

import { integer, digest, object, note, lookup, requireValue, time } from '../../lib/shape.mjs';
import { activeInstallation, installationOf } from '../asset/installations.mjs';
import { staff } from '../asset/sites.mjs';

const bounds = {
  temperature: [-50000, 150000], oxygen: [0, 50000], ph: [0, 14000],
};

export function calibrationOf(state, key) {
  return lookup(state.calibrations, key, 'calibration', '校准依据');
}

export function registerCalibration(state, actor, raw, ctx) {
  object(raw, ['kind', 'installation', 'lower', 'upper', 'offset', 'starts', 'ends', 'reference', 'note']);
  const install = activeInstallation(state, raw.installation, ctx.now);
  staff(state, actor, 'inspector', install.site);
  const starts = time(raw.starts);
  const ends = time(raw.ends);
  requireValue(starts >= ctx.now && starts < ends && ends <= install.ends &&
    !install.calibrations.some((item) => {
      const row = calibrationOf(state, item);
      return starts < Math.min(row.ends, row.withdrawal?.at ?? row.ends) && ends > row.starts;
    }), 'calibration_window', '校准窗口不可重叠，也不可超出正式安装有效期');
  const reference = digest(raw.reference);
  requireValue(!Object.values(state.calibrations).some((entry) => entry.reference === reference), 'reference_used', '校准证据已使用');
  const [minimum, maximum] = bounds[install.channel];
  const lower = integer(raw.lower, minimum, maximum);
  const upper = integer(raw.upper, lower + 1, maximum);
  const offset = integer(raw.offset, -4000, 4000);
  const record = { id: ctx.id, installation: install.id, site: install.site, starts, ends, lower, upper, offset,
    reference, actor, note: note(raw.note), withdrawal: null };
  state.calibrations[record.id] = record;
  install.calibrations.push(record.id);
  return { calibration: record.id, installation: install.id, starts, ends };
}

export function assessReading(state, install, frame) {
  const match = install.calibrations.map((code) => calibrationOf(state, code)).find((row) =>
    row.starts <= frame.observed && frame.observed < row.ends && !row.withdrawal);
  if (!match) return { calibration: null, corrected: null, quality: 'needs-calibration' };
  const corrected = frame.value + match.offset;
  if (corrected < match.lower || corrected > match.upper) {
    return { calibration: match.id, corrected, quality: 'outside-range' };
  }
  return { calibration: match.id, corrected, quality: 'eligible' };
}

export function removeCalibration(state, actor, raw, ctx) {
  object(raw, ['kind', 'calibration', 'reason']);
  const entry = calibrationOf(state, raw.calibration);
  const installation = installationOf(state, entry.installation);
  staff(state, actor, 'inspector', installation.site);
  requireValue(!entry.withdrawal, 'calibration_withdrawn', '这份校准已撤回');
  entry.withdrawal = { at: ctx.now, actor, reason: note(raw.reason) };
  return entry;
}

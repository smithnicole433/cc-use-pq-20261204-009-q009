import { id, integer, note, object, own, requireValue } from '../../lib/shape.mjs';
import { installationOf } from '../asset/installations.mjs';
import { staff } from '../asset/sites.mjs';

export function missingPositions(state, install, limit) {
  const frames = state.frames[install.id];
  const present = Object.values(frames).filter((row) => row.position > install.head);
  const max = present.reduce((maximum, row) => Math.max(maximum, row.position), install.head);
  const slots = [];
  for (let next = install.head + 1; next <= max && slots.length < limit; next += 1) {
    if (!own(frames, String(next))) slots.push(next);
  }
  return { slots, expected: install.head + 1, maximum: max, waiting: present.length };
}

export function recordInvestigation(state, actor, raw, ctx) {
  object(raw, ['kind', 'installation', 'from', 'to', 'reason']);
  const install = installationOf(state, raw.installation);
  staff(state, actor, 'inspector', install.site);
  const from = integer(raw.from, install.head + 1, install.head + 24);
  const to = integer(raw.to, from, install.head + 24);
  const holes = missingPositions(state, install, 24).slots;
  requireValue(holes.some((position) => from <= position && position <= to),
    'gap_investigation', '此范围当前没有已见的断序');
  requireValue(!Object.values(state.investigations).some((row) => row.installation === install.id &&
    !row.closed && from <= row.to && to >= row.from), 'gap_overlap', '此范围已有未结调查');
  const entry = { id: ctx.id, installation: install.id, from, to, reason: note(raw.reason), actor, at: ctx.now, closed: null };
  state.investigations[entry.id] = entry;
  return { id: entry.id, installation: install.id, from, to };
}

export function closeInvestigation(state, actor, raw, ctx) {
  object(raw, ['kind', 'investigation', 'note']);
  const entry = own(state.investigations, id(raw.investigation));
  requireValue(entry && !entry.closed, 'gap_investigation', '没有尚待结案的调查');
  const install = installationOf(state, entry.installation);
  staff(state, actor, ['inspector', 'auditor'], install.site);
  requireValue(actor !== entry.actor, 'gap_close', '需要独立结案人');
  const pending = Object.values(state.frames[install.id]).some((row) => row.phase === 'pending');
  requireValue(install.head >= entry.to || install.closure || (ctx.now >= install.ends && !pending),
    'gap_close', '未覆盖断点或安装收尾未完成');
  const disposition = install.head >= entry.to ? 'received' : install.closure ? 'installation-closed' : 'installation-elapsed';
  entry.closed = { actor, at: ctx.now, note: note(raw.note), disposition };
  return { id: entry.id, disposition: entry.closed.disposition };
}

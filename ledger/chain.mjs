import { canonical, digest, hash, id, integer, object, requireValue, time } from '../lib/shape.mjs';
import { auditAll } from '../domain/asset/sites.mjs';
import { processEvent } from './process.mjs';

export const zero = '0'.repeat(64);
export const limit = 900;
export const maxArchiveBytes = 14 * 1024 * 1024;

export function cursor() {
  return { sequence: 0, head: zero, state: null };
}

export function acceptEvent(former, raw) {
  object(raw, ['sequence', 'previous', 'head', 'at', 'actor', 'request', 'entropy', 'material', 'result']);
  digest(raw.entropy);
  id(raw.actor);
  id(raw.request);
  time(raw.at);
  const { head, ...body } = raw;
  requireValue(body.sequence === former.sequence + 1 && body.previous === former.head &&
    hash(body) === digest(head), 'event_integrity', '流水的顺序、链接或摘要不符');
  const applied = processEvent(former.state, body);
  requireValue(canonical(applied.result) === canonical(body.result), 'event_result', '重放结果与原办理结果不同');
  return { sequence: body.sequence, head, state: applied.state };
}

export function checkArchive(archive, anchor, actor) {
  object(archive, ['scheme', 'events']);
  object(anchor, ['sequence', 'head']);
  integer(anchor.sequence, 1, limit);
  digest(anchor.head);
  requireValue(archive.scheme === 1 && Array.isArray(archive.events) &&
    archive.events.length === anchor.sequence && Buffer.byteLength(canonical(archive)) <= maxArchiveBytes,
  'archive_size', '归档范围或格式与独立检查点不同');
  const seen = new Set();
  let checked = cursor();
  for (const event of archive.events) {
    requireValue(!seen.has(event?.request), 'archive_request', '归档有重复请求号');
    checked = acceptEvent(checked, event);
    seen.add(event.request);
  }
  requireValue(checked.head === anchor.head, 'archive_anchor', '归档没有匹配独立检查点');
  auditAll(checked.state, actor);
  return checked;
}

export function readEvent(row) {
  return JSON.parse(row.document);
}

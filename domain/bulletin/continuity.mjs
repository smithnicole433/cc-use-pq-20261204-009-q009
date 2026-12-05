import { object, own, requireValue } from '../../lib/shape.mjs';
import { staff } from '../asset/sites.mjs';
import { bulletinOf, bulletinStatus } from './desk.mjs';

function sameWindow(left, right) {
  return left.site === right.site && left.starts === right.starts && left.ends === right.ends;
}

export function reportPair(state, actor, raw) {
  object(raw, ['former', 'later']);
  const former = bulletinOf(state, raw.former);
  const later = bulletinOf(state, raw.later);
  staff(state, actor, ['auditor', 'publisher', 'receiver'], former.site);
  requireValue(former.id !== later.id && sameWindow(former, later),
    'report_pair', '只能核对同一监测点位和区间的不同简报');
  const evidenceId = (item) => (item.pairing ?? item.installation) + ':' + item.position;
  const mapKey = (item) => (item.pairing ? 'pair:' : 'inst:') + evidenceId(item);
  const identity = (item) => ({ id: evidenceId(item), channel: item.channel, digest: item.digest,
    ref: item.ref ?? 'installation', pairing: item.pairing ?? null,
    host: item.host ?? null, probe: item.probe ?? null });
  const previous = new Map(former.items.map((item) => [mapKey(item), item]));
  const next = new Map(later.items.map((item) => [mapKey(item), item]));
  const retained = [];
  const omitted = [];
  const added = [];
  for (const [key, item] of previous) {
    if (next.get(key)?.digest === item.digest) retained.push(identity(item));
    else omitted.push(identity(item));
  }
  for (const [key, item] of next) {
    if (previous.get(key)?.digest !== item.digest) added.push(identity(item));
  }
  const receipts = Object.values(state.receipts).filter((row) => row.bulletin === former.id);
  const followed = receipts.map((row) => ({
    id: row.id, consumer: row.consumer,
    needsFollowup: bulletinStatus(former) !== 'published' && row.closed === null,
    hasNewReceipt: Boolean(own(state.receipts, later.id + ':' + row.consumer)),
  }));
  return { former: former.id, later: later.id, site: former.site,
    linked: later.predecessor === former.id, priorStatus: bulletinStatus(former), currentStatus: bulletinStatus(later),
    retained, omitted, added, followed };
}

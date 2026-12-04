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
  const key = (item) => item.installation + ':' + item.position;
  const previous = new Map(former.items.map((item) => [key(item), item]));
  const next = new Map(later.items.map((item) => [key(item), item]));
  const retained = [];
  const omitted = [];
  const added = [];
  for (const [id, item] of previous) {
    if (next.get(id)?.digest === item.digest) retained.push({ id, channel: item.channel, digest: item.digest });
    else omitted.push({ id, channel: item.channel, digest: item.digest });
  }
  for (const [id, item] of next) {
    if (previous.get(id)?.digest !== item.digest) added.push({ id, channel: item.channel, digest: item.digest });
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

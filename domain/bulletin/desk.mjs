import { array, choice, digest, hash, id, integer, lookup, note, object, own, requireValue, time } from '../../lib/shape.mjs';
import { installationOf } from '../asset/installations.mjs';
import { keyOf } from '../asset/keys.mjs';
import { siteOf, staff } from '../asset/sites.mjs';
import { calibrationOf } from '../quality/calibration.mjs';
import { position } from '../transport/receive.mjs';

export function bulletinOf(state, id) {
  return lookup(state.bulletins, id, 'bulletin', '监测简报');
}

export function eligibleFrame(state, row) {
  if (!row || row.phase !== 'accepted') return 'unconfirmed';
  if (row.quality !== 'eligible') return row.quality;
  if (installationOf(state, row.installation).closure?.mode === 'suspect') return 'instrument-suspect';
  if (keyOf(state, row.gateway).withdrawal) return 'gateway-withdrawn';
  if (calibrationOf(state, row.calibration).withdrawal) return 'calibration-withdrawn';
  return 'eligible';
}

function decodeReference(raw) {
  object(raw, ['installation', 'position']);
  return { installation: id(raw.installation), position: integer(raw.position, 1, 1000000000) };
}

export function collectEvidence(state, room, start, end, references) {
  const items = array(references, 1, 80, decodeReference, (row) => row.installation + ':' + row.position);
  return items.map((entry) => {
    const install = installationOf(state, entry.installation);
    const row = position(state, entry.installation, entry.position);
    requireValue(row && install.site === room.id && start <= row.observed && row.observed < end,
      'bulletin_scope', '观测不属于该点位和时段');
    requireValue(eligibleFrame(state, row) === 'eligible', 'bulletin_evidence', '观测缺少当前合格依据');
    return { installation: install.id, position: row.position, observed: row.observed,
      channel: install.channel, digest: row.digest, calibration: row.calibration,
      gateway: row.gateway, corrected: row.corrected };
  }).sort((a, b) => a.installation === b.installation ? a.position - b.position : a.installation < b.installation ? -1 : 1);
}

function briefCoverage(site, items) {
  const counts = Object.fromEntries(site.channels.map((item) => [item, 0]));
  for (const row of items) counts[row.channel] += 1;
  return counts;
}

function frozenBody(bulletin) {
  const { site, starts, ends, items, coverage, mode, predecessor } = bulletin;
  return { site, starts, ends, items, coverage, mode, predecessor };
}

export function draftBulletin(state, actor, raw, ctx) {
  object(raw, ['kind', 'site', 'starts', 'ends', 'readings', 'mode', 'note', 'predecessor']);
  const site = siteOf(state, raw.site);
  staff(state, actor, 'publisher', site.id);
  const starts = time(raw.starts);
  const ends = time(raw.ends);
  requireValue(starts < ends && ends <= ctx.now && ends - starts <= 86400000, 'bulletin_window', '简报时段无效');
  const items = collectEvidence(state, site, starts, ends, raw.readings);
  const coverage = briefCoverage(site, items);
  const mode = choice(raw.mode, ['complete', 'partial']);
  requireValue(mode === 'partial' || Object.values(coverage).every((count) => count > 0),
    'coverage', '完整简报缺少点位配置的指标');
  const ancestor = raw.predecessor === null ? null : bulletinOf(state, raw.predecessor);
  if (ancestor) {
    requireValue(ancestor.site === site.id && ancestor.starts === starts && ancestor.ends === ends && ancestor.published &&
      !Object.values(state.bulletins).some((row) => row.predecessor === ancestor.id && !row.invalidated &&
        row.review?.status !== 'returned'), 'bulletin_predecessor', '更正需指向同一已发布简报且不能出现活跃分叉');
  }
  const bulletin = { id: ctx.id, site: site.id, starts, ends, items, coverage, mode, predecessor: ancestor?.id ?? null,
    created: ctx.now, owner: actor, note: note(raw.note), review: null, published: null, invalidated: null, supersession: null };
  bulletin.seal = hash(frozenBody(bulletin));
  state.bulletins[bulletin.id] = bulletin;
  return { bulletin: bulletin.id, seal: bulletin.seal, count: items.length, coverage };
}

function usable(state, bulletin) {
  requireValue(!bulletin.invalidated && hash(frozenBody(bulletin)) === bulletin.seal &&
    bulletin.items.every(({ installation, position: number, digest }) => {
      const row = position(state, installation, number);
      return row?.digest === digest && eligibleFrame(state, row) === 'eligible';
    }), 'bulletin_evidence', '简报证据现已不符合正式发布条件');
}

export function reviewBulletin(state, actor, raw, ctx) {
  object(raw, ['kind', 'bulletin', 'seal', 'decision', 'note']);
  const bulletin = bulletinOf(state, raw.bulletin);
  staff(state, actor, 'inspector', bulletin.site);
  requireValue(!bulletin.review && actor !== bulletin.owner && digest(raw.seal) === bulletin.seal,
    'bulletin_approval', '应独立审核原简报范围');
  const status = choice(raw.decision, ['approved', 'returned']);
  if (status === 'approved') usable(state, bulletin);
  bulletin.review = { status, actor, at: ctx.now, note: note(raw.note) };
  return { bulletin: bulletin.id, status };
}

export function publishBulletin(state, actor, raw, ctx) {
  object(raw, ['kind', 'bulletin']);
  const bulletin = bulletinOf(state, raw.bulletin);
  staff(state, actor, 'publisher', bulletin.site);
  requireValue(bulletin.owner === actor && bulletin.review?.status === 'approved' && !bulletin.published,
    'bulletin_publication', '须原发起人发布已批准的简报');
  usable(state, bulletin);
  const ancestor = bulletin.predecessor ? bulletinOf(state, bulletin.predecessor) : null;
  requireValue(!ancestor?.supersession, 'bulletin_superseded', '原简报已经被接续发布替代');
  bulletin.published = { actor, at: ctx.now, request: ctx.id };
  if (ancestor) ancestor.supersession = { by: bulletin.id, at: ctx.now };
  return { bulletin: bulletin.id, seal: bulletin.seal, status: 'published' };
}

export function bulletinStatus(bulletin) {
  if (bulletin.invalidated) return 'restricted';
  if (bulletin.supersession) return 'superseded';
  if (bulletin.published) return 'published';
  return bulletin.review?.status ?? 'draft';
}

export function restrictBulletins(state, pick, fact) {
  const affected = [];
  for (const bulletin of Object.values(state.bulletins)) {
    if (bulletin.review?.status === 'returned' || !bulletin.items.some(pick)) continue;
    bulletin.reasons ??= [];
    bulletin.reasons.push(fact);
    if (!bulletin.invalidated) {
      bulletin.invalidated = fact;
      affected.push(bulletin.id);
    }
  }
  return affected.sort();
}

export function packetOf(bulletin) {
  requireValue(bulletin.published, 'not_published', '未发布简报不提供发行材料');
  return { id: bulletin.id, published: bulletin.published.at, seal: bulletin.seal, scope: frozenBody(bulletin) };
}

import { integer, object, page, requireValue } from '../../lib/shape.mjs';
import { siteOf, staff } from '../asset/sites.mjs';
import { hostOf } from '../asset/hosts.mjs';
import { probeOf } from '../asset/probes.mjs';
import { checkPairing, closureChain, pairingOf } from '../asset/pairings.mjs';
import { pairCalibrationOf } from '../quality/pair-calibration.mjs';
import { bulletinOf } from '../bulletin/desk.mjs';
import { attestPairBatch } from '../transport/pair-attest.mjs';
import { eligiblePairFrame, pairFrameOf, verifyPairFrame } from './evidence.mjs';

const broadStaff = ['installer', 'inspector', 'receiver', 'publisher', 'auditor'];

export function bulletinStatusOf(bulletin) {
  if (bulletin.invalidated) return 'restricted';
  if (bulletin.supersession) return 'superseded';
  if (bulletin.published) return 'published';
  return bulletin.review?.status ?? 'draft';
}

function pairingStatus(pairing, now) {
  if (pairing.closure) return pairing.closure.mode === 'suspect' ? 'suspect' : 'retired';
  if (now < pairing.starts) return 'scheduled';
  if (now >= pairing.ends) return 'elapsed';
  return 'active';
}

function pairingSummary(state, item, now) {
  return { id: item.id, host: item.host, hostFingerprint: item.hostFingerprint, probe: item.probe,
    probeFingerprint: item.probeFingerprint, site: item.site, channel: item.channel,
    starts: item.starts, ends: item.ends, status: pairingStatus(item, now), current: pairingStatus(item, now) === 'active',
    closure: item.closure ? closureChain(item)[0] : null, closureChain: closureChain(item),
    head: item.head, calibrations: item.calibrations.length, inspector: item.inspector, registered: item.registered };
}

export function hostListView(state, actor, args, now) {
  object(args, ['site'], ['after', 'limit']);
  const site = siteOf(state, args.site);
  staff(state, actor, ['registrar', 'installer', 'inspector', 'receiver', 'publisher', 'auditor'], site.id);
  const rows = Object.values(state.hosts).filter((row) => row.site === site.id).map((row) => ({
    id: row.id, name: row.name, fingerprint: row.fingerprint, starts: row.starts, ends: row.ends,
    withdrawal: row.withdrawal, available: !row.withdrawal && row.starts <= now && now < row.ends,
    pairings: Object.values(state.pairings).filter((item) => item.host === row.id).length,
    activePairing: Object.values(state.pairings)
      .find((item) => item.host === row.id && !item.closure && item.starts <= now && now < item.ends)?.id ?? null,
  }));
  return { site: site.id, ...page(rows, args) };
}

export function probeListView(state, actor, args, now) {
  object(args, ['site'], ['after', 'limit']);
  const site = siteOf(state, args.site);
  staff(state, actor, ['installer', 'inspector', 'receiver', 'publisher', 'auditor'], site.id);
  const rows = Object.values(state.probes).filter((row) => row.site === site.id).map((row) => ({
    id: row.id, name: row.name, serial: row.serial, channel: row.channel, fingerprint: row.fingerprint,
    inspector: row.inspector, registered: row.registered,
    pairings: Object.values(state.pairings).filter((item) => item.probe === row.id).length,
    activePairing: Object.values(state.pairings)
      .find((item) => item.probe === row.id && !item.closure && item.starts <= now && now < item.ends)?.id ?? null,
  }));
  return { site: site.id, ...page(rows, args) };
}

export function probeHistoryView(state, actor, args, now) {
  object(args, ['probe'], ['after', 'limit']);
  const probe = probeOf(state, args.probe);
  staff(state, actor, ['inspector', 'publisher', 'receiver', 'auditor'], probe.site);
  const pairings = Object.values(state.pairings)
    .filter((item) => item.probe === probe.id).sort((a, b) => a.registered - b.registered);
  const bulletinsOf = (pairingId) => Object.values(state.bulletins)
    .filter((bulletin) => bulletin.items.some((entry) => entry.pairing === pairingId))
    .map((bulletin) => ({ id: bulletin.id, status: bulletinStatusOf(bulletin),
      published: bulletin.published?.at ?? null }));
  const rows = pairings.map((item) => ({ ...pairingSummary(state, item, now),
    bulletins: bulletinsOf(item.id) }));
  return { probe: probe.id, serial: probe.serial, channel: probe.channel, fingerprint: probe.fingerprint,
    acceptedAt: probe.registered, inspector: probe.inspector, ...page(rows, args) };
}

export function pairingListView(state, actor, args, now) {
  object(args, ['site'], ['after', 'limit']);
  const site = siteOf(state, args.site);
  staff(state, actor, broadStaff, site.id);
  const rows = Object.values(state.pairings).filter((row) => row.site === site.id)
    .sort((a, b) => a.registered - b.registered)
    .map((row) => pairingSummary(state, row, now));
  return { site: site.id, ...page(rows, args) };
}

export function pairingView(state, actor, args, now) {
  object(args, ['pairing']);
  const item = pairingOf(state, args.pairing);
  staff(state, actor, broadStaff, item.site);
  return { ...pairingSummary(state, item, now), proof: checkPairing(state, item),
    calibrations: item.calibrations.map((code) => {
      const row = pairCalibrationOf(state, code);
      return { id: code, starts: row.starts, ends: row.ends, offset: row.offset, lower: row.lower, upper: row.upper,
        withdrawal: row.withdrawal };
    }) };
}

export function pairingProofView(state, actor, args) {
  object(args, ['pairing']);
  const item = pairingOf(state, args.pairing);
  staff(state, actor, 'auditor', item.site);
  return checkPairing(state, item);
}

export function pairingTraceView(state, actor, args) {
  object(args, ['bulletin']);
  const bulletin = bulletinOf(state, args.bulletin);
  staff(state, actor, ['inspector', 'publisher', 'receiver', 'auditor'], bulletin.site);
  const references = bulletin.items.filter((entry) => entry.pairing).map((entry) => {
    const item = pairingOf(state, entry.pairing);
    const host = hostOf(state, item.host);
    const probe = probeOf(state, item.probe);
    return { position: entry.position, digest: entry.digest, corrected: entry.corrected,
      calibration: entry.calibration, observed: entry.observed,
      pairing: { id: item.id, host: item.host, hostName: host.name, hostFingerprint: item.hostFingerprint,
        probe: item.probe, probeSerial: item.serial, probeFingerprint: item.probeFingerprint,
        site: item.site, channel: item.channel, starts: item.starts, ends: item.ends,
        closureChain: closureChain(item), currentStatus: item.closure ?
          (item.closure.mode === 'suspect' ? 'source-suspect' : 'retired') : 'approved' },
      disposition: eligiblePairFrame(state, pairFrameOf(state, item.id, entry.position)) };
  });
  return { bulletin: bulletin.id, status: bulletinStatusOf(bulletin), seal: bulletin.seal,
    owner: bulletin.owner, created: bulletin.created, published: bulletin.published,
    predecessor: bulletin.predecessor, supersession: bulletin.supersession,
    reasons: bulletin.reasons ?? [], references };
}

export function pairReadingsView(state, actor, args) {
  object(args, ['pairing'], ['after', 'limit']);
  const pairing = pairingOf(state, args.pairing);
  staff(state, actor, ['inspector', 'receiver', 'publisher', 'auditor'], pairing.site);
  const after = integer(args.after ?? 0, 0, 1000000000);
  const limit = integer(args.limit ?? 25, 1, 80);
  const rows = Object.values(state.pairFrames[pairing.id]).filter((row) => row.position > after)
    .sort((a, b) => a.position - b.position).slice(0, limit + 1);
  const items = rows.slice(0, limit).map(({ frame, ...row }) => ({ ...row, disposition: eligiblePairFrame(state, row) }));
  return { pairing: pairing.id, dual: true, items, next: rows.length > limit ? items.at(-1).position : null };
}

export function pairFrameProofView(state, actor, args) {
  object(args, ['pairing', 'position']);
  const pairing = pairingOf(state, args.pairing);
  staff(state, actor, 'auditor', pairing.site);
  const position = integer(args.position, 1, 1000000000);
  const row = pairFrameOf(state, pairing.id, position);
  requireValue(row, 'observation', '配对读数未收录');
  return { verified: true, ...verifyPairFrame(state, row), disposition: eligiblePairFrame(state, row),
    observed: row.observed, quality: row.quality, calibration: row.calibration, corrected: row.corrected };
}

export function pairBatchView(state, actor, args) {
  object(args, ['batch']);
  const record = state.pairBatches[args.batch];
  requireValue(record, 'batch', '没有该配对交送');
  staff(state, actor, ['receiver', 'auditor'], record.site);
  const { packet, ...answer } = record;
  return answer;
}

export function pairBatchProofView(state, actor, args) {
  object(args, ['batch']);
  return attestPairBatch(state, actor, { batch: args.batch });
}

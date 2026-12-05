import { checkEnvelope } from '../../lib/proof.mjs';
import { hash, lookup, object, requireValue } from '../../lib/shape.mjs';
import { hostOf } from '../asset/hosts.mjs';
import { pairingOf } from '../asset/pairings.mjs';
import { staff } from '../asset/sites.mjs';
import { eligiblePairFrame, verifyPairFrame } from '../pairing/evidence.mjs';

export function attestPairBatch(state, actor, raw) {
  object(raw, ['batch']);
  const record = lookup(state.pairBatches, raw.batch, 'batch', '正式配对交送');
  staff(state, actor, 'auditor', record.site);
  const host = hostOf(state, record.host);
  const pairing = pairingOf(state, record.pairing);
  const material = checkEnvelope(record.packet, 'pair-transport', host.id, host.pub);
  requireValue(host.site === record.site && pairing.site === record.site &&
    material.id === record.batch && material.pairing === pairing.id && material.site === record.site &&
    hash(record.packet) === record.digest,
  'pair_batch_binding', '原配对交送与身份、地点或编号不符');
  const rowsByDigest = new Map();
  for (const row of Object.values(state.pairFrames[pairing.id])) rowsByDigest.set(row.digest, row);
  const outcomes = material.frames.map((signed) => {
    const digest = hash(signed);
    const prior = rowsByDigest.get(digest);
    requireValue(prior, 'pair_batch_member', '交送材料与真实配对收录记录不同');
    verifyPairFrame(state, prior);
    return { pairing: pairing.id, position: prior.position, firstReceipt: prior.batch,
      duplicateAtReceipt: prior.batch !== record.batch, phase: prior.phase,
      disposition: eligiblePairFrame(state, prior), dual: true };
  });
  requireValue(record.saved.length + record.duplicates === outcomes.length &&
    record.duplicates === outcomes.filter((row) => row.duplicateAtReceipt).length &&
    record.saved.every((entry) => outcomes.some((row) => !row.duplicateAtReceipt &&
      row.pairing === entry.pairing && row.position === entry.position)),
  'pair_batch_count', '原接收回证的条目数或重复记录不一致');
  return { batch: record.batch, pairing: pairing.id, host: host.id, hostFingerprint: host.fingerprint,
    probe: pairing.probe, probeFingerprint: pairing.probeFingerprint, site: record.site,
    pairingClosedAt: pairing.closure?.at ?? null, pairingMode: pairing.closure?.mode ?? null,
    hostWithdrawnAt: host.withdrawal?.at ?? null, evidence: record.digest, outcomes, verified: true };
}

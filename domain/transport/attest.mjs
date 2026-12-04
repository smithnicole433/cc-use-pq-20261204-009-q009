import { checkEnvelope } from '../../lib/proof.mjs';
import { hash, lookup, object, requireValue, time } from '../../lib/shape.mjs';
import { installationOf } from '../asset/installations.mjs';
import { keyOf } from '../asset/keys.mjs';
import { staff } from '../asset/sites.mjs';
import { position } from './receive.mjs';
import { eligibleFrame } from '../bulletin/desk.mjs';

export function attestBatch(state, actor, raw) {
  object(raw, ['batch']);
  const record = lookup(state.batches, raw.batch, 'batch', '正式交送');
  staff(state, actor, 'auditor', record.site);
  const gateway = keyOf(state, record.gateway);
  const material = checkEnvelope(record.packet, 'transport', gateway.id, gateway.pub);
  requireValue(gateway.site === record.site && record.site === material.site && record.batch === material.id &&
    hash(record.packet) === record.digest && time(material.sent) <= record.received &&
    gateway.starts <= record.received && record.received < gateway.ends,
  'batch_binding', '原交送与身份、地点或时间不符');
  const outcomes = [];
  for (const signed of material.frames) {
    const install = installationOf(state, signed.body.installation);
    const reading = checkEnvelope(signed, 'reading', install.id, install.pub);
    const prior = position(state, install.id, reading.position);
    requireValue(prior && prior.digest === hash(signed) && prior.site === record.site && prior.gateway === gateway.id &&
      install.site === record.site && install.instrument === reading.instrument,
    'batch_member', '交送材料与真实收录记录不同');
    outcomes.push({ installation: install.id, position: reading.position, firstReceipt: prior.batch,
      duplicateAtReceipt: prior.batch !== record.batch, phase: prior.phase, disposition: eligibleFrame(state, prior) });
  }
  requireValue(record.saved.length + record.duplicates === outcomes.length &&
    record.duplicates === outcomes.filter((row) => row.duplicateAtReceipt).length &&
    record.saved.every((entry) => outcomes.some((row) => !row.duplicateAtReceipt &&
      row.installation === entry.installation && row.position === entry.position)),
  'batch_count', '原接收回证的条目数或重复记录不一致');
  return { batch: record.batch, gateway: gateway.id, gatewayFingerprint: gateway.fingerprint,
    withdrawnAt: gateway.withdrawal?.at ?? null, site: record.site, evidence: record.digest, outcomes, verified: true };
}

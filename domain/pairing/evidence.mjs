import { checkEnvelope } from '../../lib/proof.mjs';
import { canonical, hash, lookup, requireValue, time } from '../../lib/shape.mjs';
import { hostOf } from '../asset/hosts.mjs';
import { pairingOf } from '../asset/pairings.mjs';
import { probeOf } from '../asset/probes.mjs';
import { pairCalibrationOf } from '../quality/pair-calibration.mjs';

export function pairFrameOf(state, pairingId, position) {
  return state.pairFrames[pairingId]?.[String(position)];
}

export function eligiblePairFrame(state, row) {
  if (!row || row.phase !== 'accepted') return 'unconfirmed';
  if (row.quality !== 'eligible') return row.quality;
  const pairing = pairingOf(state, row.pairing);
  if (pairing.closure?.mode === 'suspect') return 'pairing-suspect';
  if (hostOf(state, row.host).withdrawal) return 'host-withdrawn';
  if (pairCalibrationOf(state, row.calibration).withdrawal) return 'pair-calibration-withdrawn';
  return 'eligible';
}

export function verifyPairFrame(state, row) {
  const pairing = pairingOf(state, row.pairing);
  const host = hostOf(state, row.host);
  const probe = probeOf(state, pairing.probe);
  const batch = lookup(state.pairBatches, row.batch, 'batch', '正式配对交送');
  requireValue(batch.pairing === pairing.id && batch.host === host.id && batch.site === pairing.site,
    'archive_pair_batch', '配对交送记录与观测归属不匹配');
  requireValue(hash(batch.packet) === batch.digest, 'archive_pair_batch', '配对交送原材料摘要不符');
  const transport = checkEnvelope(batch.packet, 'pair-transport', host.id, host.pub);
  requireValue(transport.id === batch.batch && transport.pairing === pairing.id &&
    transport.site === pairing.site && time(transport.sent) === batch.sent,
    'archive_pair_batch', '配对交送外层材料与记录不符');
  const frame = row.frame;
  requireValue(frame && frame.body, 'archive_pair_reading', '缺少双签观测原材料');
  const probeBody = checkEnvelope(frame.probe, 'pair-reading-probe', pairing.probe, pairing.probePub);
  const hostBody = checkEnvelope(frame.host, 'pair-reading-host', pairing.host, pairing.hostPub);
  requireValue(canonical(probeBody) === canonical(frame.body) && canonical(hostBody) === canonical(frame.body),
    'pair_attestation', '主机与探头未对同一笔观测作证');
  const body = frame.body;
  requireValue(body.pairing === pairing.id && body.host === pairing.host && body.probe === pairing.probe &&
    body.site === pairing.site && body.channel === pairing.channel &&
    body.position === row.position && body.value === row.value &&
    Date.parse(body.observed) === row.observed && hash(frame) === row.digest &&
    transport.frames.some((entry) => hash(entry) === row.digest),
  'archive_pair_reading', '主机或探头现场签名与实收配对读数不一致');
  requireValue(probe.fingerprint === pairing.probeFingerprint && host.fingerprint === pairing.hostFingerprint,
    'archive_pair_identity', '配对身份与登记的主机、探头公钥不符');
  if (row.calibration) {
    const cal = pairCalibrationOf(state, row.calibration);
    requireValue(cal.pairing === pairing.id && row.observed >= cal.starts && row.observed < cal.ends &&
      row.corrected === row.value + cal.offset && (row.quality === 'eligible') ===
      (row.corrected >= cal.lower && row.corrected <= cal.upper),
    'archive_pair_calibration', '配对读数和原配对校准来源不一致');
  }
  return { pairing: pairing.id, position: row.position, host: pairing.host, probe: pairing.probe,
    hostFingerprint: pairing.hostFingerprint, probeFingerprint: pairing.probeFingerprint,
    digest: row.digest, batch: batch.batch, dual: true };
}

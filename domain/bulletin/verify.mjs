import { checkEnvelope } from '../../lib/proof.mjs';
import { canonical, hash, object, own, requireValue, time } from '../../lib/shape.mjs';
import { installationOf } from '../asset/installations.mjs';
import { keyOf } from '../asset/keys.mjs';
import { staff } from '../asset/sites.mjs';
import { calibrationOf } from '../quality/calibration.mjs';
import { position } from '../transport/receive.mjs';
import { eligiblePairFrame, pairFrameOf, verifyPairFrame } from '../pairing/evidence.mjs';
import { bulletinOf, bulletinStatus, packetOf } from './desk.mjs';

export function codeForReceipt(bulletin, consumer) {
  return bulletin + ':' + consumer;
}

export function verifyFrame(state, frame) {
  const install = installationOf(state, frame.installation);
  const gateway = keyOf(state, frame.gateway);
  const batch = own(state.batches, frame.batch);
  requireValue(batch && batch.gateway === gateway.id && batch.site === install.site &&
    hash(batch.packet) === batch.digest, 'archive_batch', '原采集柜交送记录不匹配');
  const body = checkEnvelope(batch.packet, 'transport', gateway.id, gateway.pub);
  const reading = checkEnvelope(frame.signed, 'reading', install.id, install.pub);
  requireValue(reading.instrument === install.instrument && reading.installation === install.id &&
    reading.site === install.site && reading.gateway === gateway.id && reading.channel === install.channel &&
    reading.position === frame.position && time(reading.observed) === frame.observed && reading.value === frame.value &&
    hash(frame.signed) === frame.digest && body.frames.some((entry) => hash(entry) === frame.digest),
  'archive_reading', '仪器现场签名和实收读数不一致');
  if (frame.calibration) {
    const cal = calibrationOf(state, frame.calibration);
    requireValue(cal.installation === install.id && frame.observed >= cal.starts && frame.observed < cal.ends &&
      frame.corrected === frame.value + cal.offset && (frame.quality === 'eligible') ===
      (frame.corrected >= cal.lower && frame.corrected <= cal.upper),
    'archive_calibration', '现有读数和原校准来源不一致');
  }
  return { installation: install.id, position: frame.position, gateway: gateway.id,
    signedBy: install.fingerprint, digest: frame.digest, batch: batch.batch };
}

export function checkPacket(state, actor, raw) {
  object(raw, ['packet']);
  object(raw.packet, ['id', 'published', 'seal', 'scope']);
  const bulletin = bulletinOf(state, raw.packet.id);
  staff(state, actor, ['auditor', 'receiver'], bulletin.site);
  requireValue(hash(raw.packet.scope) === raw.packet.seal && canonical(raw.packet) === canonical(packetOf(bulletin)), 'bulletin_archive', '简报材料与签发件不符');
  const verified = bulletin.items.map((item) => {
    if (item.pairing) {
      const frame = pairFrameOf(state, item.pairing, item.position);
      requireValue(frame && frame.digest === item.digest && frame.phase === 'accepted' &&
        frame.observed === item.observed && frame.host === item.host && frame.probe === item.probe &&
        frame.calibration === item.calibration && frame.corrected === item.corrected,
      'bulletin_archive', '配对简报引用与原收录内容不一致');
      return verifyPairFrame(state, frame);
    }
    const frame = position(state, item.installation, item.position);
    requireValue(frame && frame.digest === item.digest && frame.phase === 'accepted' &&
      frame.observed === item.observed && frame.gateway === item.gateway &&
      frame.calibration === item.calibration && frame.corrected === item.corrected,
    'bulletin_archive', '简报引用与原收录内容不一致');
    return verifyFrame(state, frame);
  });
  const status = bulletinStatus(bulletin);
  return { bulletin: bulletin.id, seal: bulletin.seal, authentic: true, current: status === 'published',
    status, sources: verified };
}

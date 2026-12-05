import { checkEnvelope } from '../../lib/proof.mjs';
import { array, canonical, hash, id, integer, object, own, requireValue, time } from '../../lib/shape.mjs';
import { hostOf, usableHost } from '../asset/hosts.mjs';
import { pairingOf } from '../asset/pairings.mjs';
import { probeOf } from '../asset/probes.mjs';
import { siteOf, staff } from '../asset/sites.mjs';
import { assessPairReading } from '../quality/pair-calibration.mjs';

const gapLimit = 24;

export function pairPosition(state, pairingId, number) {
  return own(state.pairFrames[pairingId], String(number));
}

function decodePairedFrame(raw) {
  object(raw, ['body', 'probe', 'host']);
  const body = raw.body;
  object(body, ['pairing', 'host', 'probe', 'site', 'channel', 'position', 'observed', 'value']);
  return { raw, body, pairing: id(body.pairing), host: id(body.host), probe: id(body.probe),
    position: integer(body.position, 1, 1000000000), observed: time(body.observed),
    value: integer(body.value, -200000, 200000) };
}

function checkPairedNew(state, candidate, pairing, host, sent, now, site) {
  const { raw, body, observed } = candidate;
  requireValue(body.pairing === pairing.id && body.host === pairing.host && body.probe === pairing.probe &&
    body.site === pairing.site && body.site === site.id && body.channel === pairing.channel,
  'pair_observation_binding', '配对观测未指向实际主机、探头与站点');
  requireValue(pairing.starts <= observed && observed < pairing.ends && observed <= sent &&
    now - observed <= site.maxDelay,
  'pair_observed_time', '观测时间不在原配对有效段或接收窗口内');
  usableHost(state, host.id, site.id, now);
  usableHost(state, host.id, site.id, sent);
  const probe = probeOf(state, pairing.probe);
  const probeBody = checkEnvelope(raw.probe, 'pair-reading-probe', pairing.probe, pairing.probePub);
  const hostBody = checkEnvelope(raw.host, 'pair-reading-host', pairing.host, pairing.hostPub);
  requireValue(canonical(probeBody) === canonical(body) && canonical(hostBody) === canonical(body),
    'pair_attestation', '主机与探头的签名未覆盖同一笔观测');
  requireValue(probe.fingerprint === pairing.probeFingerprint && host.fingerprint === pairing.hostFingerprint,
    'pair_identity', '签名密钥与配对登记的主机或探头不符');
  requireValue(candidate.position <= pairing.head + gapLimit, 'observation_gap', '序号超出可暂存的间断范围');
}

function promotePair(state, pairing) {
  const frames = state.pairFrames[pairing.id];
  const processed = [];
  while (own(frames, String(pairing.head + 1))) {
    const row = frames[pairing.head + 1];
    if (row.phase === 'pending') {
      if (pairing.highestObservation !== null && row.observed < pairing.highestObservation) {
        row.phase = 'quarantined';
        row.quality = 'observation-order';
      } else {
        Object.assign(row, assessPairReading(state, pairing, row));
        row.phase = 'accepted';
        pairing.highestObservation = row.observed;
      }
    }
    pairing.head += 1;
    processed.push({ position: row.position, phase: row.phase, quality: row.quality });
  }
  return processed;
}

export function receivePaired(state, actor, raw, ctx) {
  object(raw, ['kind', 'packet']);
  object(raw.packet, ['key', 'body', 'signature']);
  object(raw.packet.body, ['id', 'pairing', 'site', 'sent', 'frames']);
  const body = raw.packet.body;
  requireValue(id(body.id) === ctx.id, 'batch_identity', '交送编号与本地请求号不同');
  const site = siteOf(state, body.site);
  staff(state, actor, 'receiver', site.id);
  const sent = time(body.sent);
  requireValue(sent <= ctx.now && ctx.now - sent <= site.maxDelay, 'sent_time', '交送时间超出接收窗口');
  const pairing = pairingOf(state, body.pairing);
  requireValue(pairing.site === site.id, 'pairing_scope', '配对不属于该点位');
  const host = hostOf(state, raw.packet.key);
  requireValue(host.id === pairing.host, 'pair_transport_binding', '交送主机与配对记录的主机不一致');
  const transport = checkEnvelope(raw.packet, 'pair-transport', host.id, host.pub);
  requireValue(transport.id === ctx.id && transport.pairing === pairing.id &&
    transport.site === site.id && time(transport.sent) === sent,
  'pair_transport_binding', '主机外层交送材料与配对、站点或编号不符');
  const input = array(body.frames, 1, 32, decodePairedFrame,
    (entry) => entry.pairing + ':' + entry.position);
  const saved = [];
  const touched = new Map();
  let duplicate = 0;
  for (const entry of input) {
    const former = pairPosition(state, entry.pairing, entry.position);
    const digest = hash(entry.raw);
    if (former) {
      requireValue(former.digest === digest && former.host === host.id && former.site === site.id,
        'position_conflict', '观测序号已由不同材料占用');
      duplicate += 1;
      continue;
    }
    const framePairing = pairingOf(state, entry.pairing);
    requireValue(framePairing.id === pairing.id, 'pair_batch_mixed', '一笔交送只能包含同一配对的观测');
    checkPairedNew(state, entry, pairing, host, sent, ctx.now, site);
    state.pairFrames[pairing.id][entry.position] = {
      site: site.id, pairing: pairing.id, position: entry.position,
      host: pairing.host, probe: pairing.probe, observed: entry.observed, value: entry.value,
      digest, batch: ctx.id, phase: 'pending', quality: null, calibration: null,
      corrected: null, frame: entry.raw,
    };
    saved.push({ pairing: pairing.id, position: entry.position });
    touched.set(pairing.id, pairing);
  }
  const advanced = [...touched.values()].sort((a, b) => (a.id < b.id ? -1 : 1)).map((item) =>
    ({ pairing: item.id, consumed: promotePair(state, item), head: item.head }));
  const brief = { batch: ctx.id, site: site.id, pairing: pairing.id, host: host.id,
    received: ctx.now, sent, digest: hash(raw.packet), saved, duplicates: duplicate };
  state.pairBatches[ctx.id] = { ...brief, packet: raw.packet, advanced };
  return { ...brief, advanced };
}

export function quarantinePairPending(state, select, reason) {
  const updated = [];
  for (const [key, frames] of Object.entries(state.pairFrames)) {
    let count = 0;
    for (const row of Object.values(frames)) {
      if (row.phase === 'pending' && select(row)) {
        row.phase = 'quarantined';
        row.quality = reason;
        count += 1;
      }
    }
    if (count) {
      const pairing = pairingOf(state, key);
      const advance = promotePair(state, pairing);
      updated.push({ pairing: key, count, advanced: advance.length });
    }
  }
  return updated.sort((a, b) => (a.pairing < b.pairing ? -1 : 1));
}

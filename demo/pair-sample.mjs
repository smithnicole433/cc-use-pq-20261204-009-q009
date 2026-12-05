import { keyPair, seal } from '../lib/proof.mjs';
import { hash } from '../lib/shape.mjs';
import { at } from './sample.mjs';

export { at };

export function host(put, id, sec, options = {}) {
  const key = options.key ?? keyPair();
  const added = put(id, 'registrar', sec, {
    kind: 'register-host', site: options.site ?? 'pool', name: options.name ?? '合成主机 ' + id,
    pub: key.pub, starts: at(options.starts ?? sec), ends: at(options.ends ?? 900),
  });
  return { ...added, ...key, host: added.host };
}

export function probe(put, proposalId, proofId, decideId, probeId, sec, options = {}) {
  const key = options.key ?? keyPair();
  const site = options.site ?? 'pool';
  const channel = options.channel ?? 'oxygen';
  const pending = put(proposalId, 'installer', sec, {
    kind: 'propose-probe', probe: probeId, site, channel,
    serial: options.serial ?? probeId + '-serial', pub: key.pub, name: options.name ?? '合成探头 ' + probeId,
  });
  put(proofId, 'installer', sec + 1, {
    kind: 'prove-probe', proposal: pending.proposal,
    envelope: seal(key.priv, 'probe-enrollment', pending.probe, pending),
  });
  const accepted = put(decideId, options.inspector ?? 'inspector', sec + 2, {
    kind: 'decide-probe', proposal: pending.proposal, decision: 'accept',
    note: options.note ?? '独立核对探头自身测量身份',
  });
  return { ...accepted, ...key, probe: accepted.probe, site, channel };
}

export function pairing(put, ids, hostRecord, probeRecord, sec, options = {}) {
  const [proposalId, proofId, decideId] = ids;
  const pending = put(proposalId, 'installer', sec, {
    kind: 'propose-pairing', host: hostRecord.host, probe: probeRecord.probe,
    site: hostRecord.site, channel: probeRecord.channel,
    starts: at(options.starts ?? sec + 1), ends: at(options.ends ?? 500),
    note: options.note ?? '现场办理主机与探头配对',
  });
  const probeEnvelope = seal(probeRecord.priv, 'pairing-probe', pending.probe, pending);
  const hostEnvelope = seal(hostRecord.priv, 'pairing-host', pending.host, pending);
  put(proofId, 'installer', sec + 1, {
    kind: 'prove-pairing', proposal: pending.proposal, probeEnvelope, hostEnvelope,
  });
  const decided = put(decideId, options.inspector ?? 'inspector', sec + 2, {
    kind: 'decide-pairing', proposal: pending.proposal, decision: 'accept',
    note: options.note ?? '独立核查主机、探头、站点与有效时段',
  });
  return { ...decided, pairing: decided.pairing };
}

export function pairCalibration(put, id, pairingRecord, sec, options = {}) {
  return put(id, options.actor ?? 'inspector', sec, {
    kind: 'register-pair-calibration', pairing: pairingRecord.pairing,
    lower: options.lower ?? 100, upper: options.upper ?? 15000, offset: options.offset ?? 5,
    starts: at(options.starts ?? sec + 1), ends: at(options.ends ?? 400),
    reference: options.reference ?? hash('合成配对校准 ' + pairingRecord.pairing + id),
    note: options.note ?? '配对基准检查',
  });
}

export function pairedReading(pairingRecord, hostRecord, probeRecord, seq, observed, value = 6000, changes = {}) {
  const body = {
    pairing: pairingRecord.pairing, host: hostRecord.host, probe: probeRecord.probe,
    site: pairingRecord.site ?? hostRecord.site, channel: pairingRecord.channel ?? probeRecord.channel,
    position: seq, observed: at(observed), value, ...changes,
  };
  return {
    body,
    probe: seal(probeRecord.priv, 'pair-reading-probe', probeRecord.probe, body),
    host: seal(hostRecord.priv, 'pair-reading-host', hostRecord.host, body),
  };
}

export function pairedDelivery(id, pairingRecord, hostRecord, seconds, frames, details = {}) {
  const body = { id, pairing: pairingRecord.pairing, site: hostRecord.site, sent: at(seconds), frames, ...details };
  return { kind: 'receive-paired', packet: seal(hostRecord.priv, 'pair-transport', hostRecord.host, body) };
}

export function pairBrief(options = {}) {
  return {
    kind: 'draft-bulletin', site: 'pool', starts: at(8), ends: at(24), readings: [],
    mode: 'partial', predecessor: null, note: '核验配对观测', ...options,
  };
}

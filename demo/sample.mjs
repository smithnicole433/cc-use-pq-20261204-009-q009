import { keyPair, seal } from '../lib/proof.mjs';
import { hash } from '../lib/shape.mjs';

export function at(n) {
  return new Date(Date.UTC(2026, 11, 4, 12, 0, n)).toISOString();
}

export function registry() {
  return {
    name: '合成流域观察组',
    sites: [
      { id: 'pool', name: '合成水池', channels: ['oxygen', 'temperature'], maxDelay: 90 },
      { id: 'inlet', name: '合成进水口', channels: ['oxygen'], maxDelay: 120 },
    ],
    team: [
      ...['registrar', 'installer', 'inspector', 'receiver', 'publisher', 'auditor']
        .map((id) => ({ id, role: id, sites: ['pool', 'inlet'] })),
      { id: 'inlet-inspector', role: 'inspector', sites: ['inlet'] },
      { id: 'inlet-audit', role: 'auditor', sites: ['inlet'] },
    ],
  };
}

export function gateway(put, key, site, sec = 1, pair = keyPair(), ends = 900) {
  const added = put(key, 'registrar', sec, { kind: 'register-gateway', site, name: '合成采集柜 ' + key,
    pub: pair.pub, starts: at(sec), ends: at(ends) });
  return { ...added, ...pair };
}

export function proposal(instrument, options = {}) {
  const site = options.site ?? 'pool';
  return {
    kind: 'propose-installation', instrument, site, channel: options.channel ?? 'oxygen',
    serial: options.serial ?? instrument + '-serial', pub: options.key.pub, starts: at(options.starts ?? 5),
    ends: at(options.ends ?? 700), prior: options.prior ?? null, name: '合成仪器 ' + instrument,
  };
}

export function enroll(put, name, instrument, seconds = 3, options = {}) {
  const key = options.key ?? keyPair();
  const pending = put('proposal-' + name, 'installer', seconds, proposal(instrument, {
    starts: seconds + 2, ...options, key,
  }));
  put('proof-' + name, 'installer', seconds + 1, { kind: 'prove-installation', proposal: pending.proposal,
    envelope: seal(key.priv, 'enrollment', instrument, pending) });
  const accepted = put(name, 'inspector', seconds + 2, { kind: 'decide-installation', proposal: pending.proposal,
    decision: 'accept', note: '独立核对现场合成材料' });
  return { ...accepted, ...key, channel: pending.channel };
}

export function calibration(record, options = {}) {
  return {
    kind: 'register-calibration', installation: record.installation,
    lower: 100, upper: 15000, offset: 5, starts: at(8), ends: at(500),
    reference: hash('合成校准' + record.installation), note: '仪器基准检查', ...options,
  };
}

export function signedReading(inst, cabinet, seq, observed, value = 6000, changes = {}) {
  const body = {
    installation: inst.installation, instrument: inst.instrument, site: inst.site,
    gateway: cabinet.gateway, channel: inst.channel, position: seq, observed: at(observed), value, ...changes,
  };
  return seal(inst.priv, 'reading', inst.installation, body);
}

export function delivery(key, cabinet, seconds, frames, details = {}) {
  const body = { id: key, site: cabinet.site, sent: at(seconds), frames, ...details };
  return { kind: 'receive', packet: seal(cabinet.priv, 'transport', cabinet.gateway, body) };
}

export function brief(options = {}) {
  return { kind: 'draft-bulletin', site: 'pool', starts: at(8), ends: at(24), readings: [],
    mode: 'partial', predecessor: null, note: '核验合成观测', ...options };
}

export const ref = (inst, position) => ({ installation: inst.installation, position });

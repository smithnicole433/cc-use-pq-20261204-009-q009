import { checkEnvelope } from '../../lib/proof.mjs';
import { canonical, choice, digest, id, lookup, note, object, own, requireValue } from '../../lib/shape.mjs';
import { hostOf } from './hosts.mjs';
import { probeOf } from './probes.mjs';
import { siteOf, staff, windowOf } from './sites.mjs';

export function pairingOf(state, key) {
  return lookup(state.pairings, key, 'pairing', '探头配对');
}

function pairProposalOf(state, key) {
  return lookup(state.pairProposals, key, 'pairing_proposal', '配对申请');
}

export function pairingBody(state, row) {
  const host = hostOf(state, row.host);
  const probe = probeOf(state, row.probe);
  return {
    registry: state.registry.name, proposal: row.id, host: row.host, hostFingerprint: host.fingerprint,
    probe: row.probe, probeFingerprint: probe.fingerprint, site: row.site, channel: row.channel,
    serial: probe.serial, challenge: row.challenge, starts: row.starts, ends: row.ends,
  };
}

function windowsOverlap(aStart, aEnd, bStart, bEnd) {
  return aStart < bEnd && bStart < aEnd;
}

function assertUniqueSegment(state, candidate, ignoreId = null) {
  for (const pairing of Object.values(state.pairings)) {
    if (pairing.id === ignoreId || pairing.closure) continue;
    if (pairing.probe === candidate.probe &&
      windowsOverlap(candidate.starts, candidate.ends, pairing.starts, pairing.ends)) {
      requireValue(false, 'probe_pairing_unique', '同一探头在该时段已有一个被认可的实际配对');
    }
    if (pairing.host === candidate.host && pairing.channel === candidate.channel &&
      windowsOverlap(candidate.starts, candidate.ends, pairing.starts, pairing.ends)) {
      requireValue(false, 'host_pairing_unique', '同一主机的同一指标在该时段已有配对探头');
    }
  }
}

export function proposePairing(state, actor, raw, ctx) {
  object(raw, ['kind', 'host', 'probe', 'site', 'channel', 'starts', 'ends', 'note']);
  const site = siteOf(state, raw.site);
  staff(state, actor, 'installer', site.id);
  const host = hostOf(state, raw.host);
  requireValue(host.site === site.id, 'pairing_scope', '配对主机不属于所报站点');
  requireValue(!host.withdrawal && host.starts <= ctx.now && ctx.now < host.ends,
    'host_scope', '主机未在授权有效期内，不能办理配对');
  const probe = probeOf(state, raw.probe);
  const channel = choice(raw.channel, site.channels);
  requireValue(channel === probe.channel, 'pairing_channel', '配对指标与探头自身验收指标不一致');
  const span = windowOf(raw, ctx.now, 120 * 86400000);
  requireValue(!Object.values(state.pairProposals).some((row) =>
    (row.probe === probe.id || row.host === host.id) && !row.decision && ctx.now < row.expires),
  'pairing_proposal_exists', '该主机或探头已有仍可办理的配对申请');
  assertUniqueSegment(state, { probe: probe.id, host: host.id, channel, ...span });
  const row = { id: ctx.id, host: host.id, probe: probe.id, site: site.id, channel,
    ...span, issuer: actor, challenge: digest(ctx.entropy), expires: Math.min(ctx.now + 600000, span.ends),
    note: note(raw.note), evidence: null, decision: null };
  state.pairProposals[row.id] = row;
  return pairingBody(state, row);
}

function openPairProposal(state, key, now) {
  const row = pairProposalOf(state, key);
  requireValue(!row.decision && now < row.expires, 'pairing_proposal_elapsed', '配对申请不能继续办理');
  return row;
}

export function provePairing(state, actor, raw, ctx) {
  object(raw, ['kind', 'proposal', 'probeEnvelope', 'hostEnvelope']);
  const row = openPairProposal(state, raw.proposal, ctx.now);
  staff(state, actor, 'installer', row.site);
  requireValue(actor === row.issuer && !row.evidence, 'pairing_proof', '原经办人才能提交一次配对双证明');
  const host = hostOf(state, row.host);
  const probe = probeOf(state, row.probe);
  const probeBody = checkEnvelope(raw.probeEnvelope, 'pairing-probe', row.probe, probe.pub);
  const hostBody = checkEnvelope(raw.hostEnvelope, 'pairing-host', row.host, host.pub);
  const expected = pairingBody(state, row);
  object(probeBody, Object.keys(expected));
  object(hostBody, Object.keys(expected));
  const matches = (body) => Object.entries(expected).every(([key, value]) => body[key] === value);
  requireValue(matches(probeBody) && matches(hostBody) && canonical(probeBody) === canonical(hostBody),
    'pairing_binding', '主机与探头未对同一配对材料签名确认');
  row.evidence = { at: ctx.now, probeEnvelope: raw.probeEnvelope, hostEnvelope: raw.hostEnvelope };
  return { proposal: row.id, status: 'proved', hostFingerprint: host.fingerprint,
    probeFingerprint: probe.fingerprint };
}

export function decidePairing(state, actor, raw, ctx) {
  object(raw, ['kind', 'proposal', 'decision', 'note']);
  const row = openPairProposal(state, raw.proposal, ctx.now);
  staff(state, actor, 'inspector', row.site);
  const decision = choice(raw.decision, ['accept', 'return']);
  const reason = note(raw.note);
  if (decision === 'return') {
    row.decision = { status: 'returned', actor, note: reason, at: ctx.now };
    return { proposal: row.id, status: 'returned' };
  }
  requireValue(row.evidence && actor !== row.issuer, 'pairing_review', '配对需要双设备证明及独立核查');
  const host = hostOf(state, row.host);
  const probe = probeOf(state, row.probe);
  requireValue(!host.withdrawal && host.starts <= ctx.now && ctx.now < host.ends,
    'host_scope', '核查时主机已不在授权有效期');
  assertUniqueSegment(state, { probe: row.probe, host: row.host, channel: row.channel,
    starts: Math.max(row.starts, ctx.now), ends: row.ends });
  const pairing = { id: ctx.id, proposal: row.id, host: row.host, probe: row.probe, site: row.site,
    channel: row.channel, serial: probe.serial, hostPub: host.pub, hostFingerprint: host.fingerprint,
    probePub: probe.pub, probeFingerprint: probe.fingerprint,
    starts: Math.max(row.starts, ctx.now), ends: row.ends, inspector: actor,
    registered: ctx.now, proofAt: row.evidence.at, closure: null,
    calibrations: [], head: 0, highestObservation: null };
  state.pairings[pairing.id] = pairing;
  state.pairFrames[pairing.id] = {};
  row.decision = { status: 'accepted', actor, note: reason, at: ctx.now, pairing: pairing.id };
  return { pairing: pairing.id, host: pairing.host, probe: pairing.probe, site: pairing.site,
    channel: pairing.channel, generation: Object.values(state.pairings).filter((p) => p.probe === pairing.probe).length,
    starts: pairing.starts, ends: pairing.ends };
}

export function markPairing(state, actor, raw, ctx) {
  object(raw, ['kind', 'pairing', 'mode', 'reason']);
  const entry = pairingOf(state, raw.pairing);
  staff(state, actor, 'inspector', entry.site);
  const mode = choice(raw.mode, ['retire', 'suspect']);
  requireValue(!entry.closure || (entry.closure.mode === 'retire' && mode === 'suspect'),
    'pairing_closed', '配对已处于同等或更高限制状态');
  const former = entry.closure;
  entry.closure = { mode, at: ctx.now, reason: note(raw.reason), actor, prior: former };
  return entry;
}

export function closureChain(pairing) {
  const chain = [];
  let current = pairing.closure;
  while (current) {
    chain.push({ mode: current.mode, at: current.at, actor: current.actor, reason: current.reason });
    current = current.prior;
  }
  return chain;
}

export function checkPairing(state, item) {
  const proposed = pairProposalOf(state, item.proposal);
  const acceptance = proposed.decision;
  requireValue(proposed.evidence && acceptance?.status === 'accepted' && acceptance.pairing === item.id &&
    acceptance.actor === item.inspector &&
    staff(state, item.inspector, 'inspector', item.site).id !== proposed.issuer,
  'pairing_custody_review', '配对缺少双证明或独立验收');
  const probe = probeOf(state, item.probe);
  const host = hostOf(state, item.host);
  const probeBody = checkEnvelope(proposed.evidence.probeEnvelope, 'pairing-probe', item.probe, probe.pub);
  const hostBody = checkEnvelope(proposed.evidence.hostEnvelope, 'pairing-host', item.host, host.pub);
  const expected = pairingBody(state, proposed);
  object(probeBody, Object.keys(expected));
  object(hostBody, Object.keys(expected));
  requireValue(Object.entries(expected).every(([key, value]) =>
    probeBody[key] === value && hostBody[key] === value) &&
    item.hostPub === host.pub && item.hostFingerprint === host.fingerprint &&
    item.probePub === probe.pub && item.probeFingerprint === probe.fingerprint &&
    item.site === proposed.site && item.channel === proposed.channel &&
    item.serial === probe.serial, 'pairing_custody_binding', '已登记配对与原双签材料不一致');
  requireValue(proposed.evidence.at <= acceptance.at && acceptance.at < proposed.expires &&
    item.registered === acceptance.at && item.proofAt === proposed.evidence.at &&
    item.starts === Math.max(proposed.starts, acceptance.at) && item.ends === proposed.ends,
  'pairing_custody_time', '配对的实际办理时间与来件不一致');
  return { id: item.id, site: item.site, host: item.host, hostFingerprint: item.hostFingerprint,
    probe: item.probe, probeFingerprint: item.probeFingerprint, serial: item.serial, channel: item.channel,
    proposal: proposed.id, issuer: proposed.issuer, inspector: acceptance.actor,
    proofAt: proposed.evidence.at, registeredAt: item.registered,
    closure: item.closure ? closureChain(item)[0] : null, verified: true };
}

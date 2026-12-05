import { checkEnvelope } from '../../lib/proof.mjs';
import { digest, id, note, object, own, requireValue } from '../../lib/shape.mjs';
import { assertNewKey } from './keys.mjs';
import { siteOf, staff } from './sites.mjs';

export function probeOf(state, key) {
  return lookupProbe(state, key);
}

function lookupProbe(state, key) {
  const value = own(state.probes, id(key));
  requireValue(value, 'probe', '探头尚未验收登记');
  return value;
}

function probeProposalOf(state, key) {
  const value = own(state.probeProposals, id(key));
  requireValue(value, 'probe_proposal', '探头验收申请不存在');
  return value;
}

export function probeEnrollmentBody(state, row) {
  return {
    registry: state.registry.name, proposal: row.id, probe: row.probe, site: row.site,
    channel: row.channel, serial: row.serial, fingerprint: row.fingerprint, challenge: row.challenge,
  };
}

export function proposeProbe(state, actor, raw, ctx) {
  object(raw, ['kind', 'probe', 'site', 'channel', 'serial', 'pub', 'name']);
  const site = siteOf(state, raw.site);
  staff(state, actor, 'installer', site.id);
  const probe = id(raw.probe);
  const serial = id(raw.serial);
  const channel = choiceChannel(raw.channel, site.channels);
  requireValue(!own(state.probes, probe), 'probe_exists', '探头编号已经验收');
  requireValue(!Object.values(state.probes).some((row) => row.serial === serial),
    'serial_used', '探头实物序列号已绑定其他探头');
  requireValue(!Object.values(state.probeProposals).some((row) =>
    row.probe === probe && !row.decision && ctx.now < row.expires), 'probe_proposal_exists', '已有仍可办理的探头验收申请');
  requireValue(!Object.values(state.probeProposals).some((row) => row.serial === serial && !row.decision),
    'serial_used', '探头序列号已有在办申请');
  const row = { id: ctx.id, probe, site: site.id, channel, serial, issuer: actor,
    pub: raw.pub, fingerprint: assertNewKey(state, raw.pub), challenge: digest(ctx.entropy),
    expires: ctx.now + 600000, name: note(raw.name), evidence: null, decision: null };
  state.probeProposals[row.id] = row;
  return probeEnrollmentBody(state, row);
}

function choiceChannel(value, allowed) {
  requireValue(allowed.includes(value), 'channel', '指标不在点位配置内');
  return value;
}

function openProposal(state, key, now) {
  const row = probeProposalOf(state, key);
  requireValue(!row.decision && now < row.expires, 'probe_proposal_elapsed', '探头验收申请不能继续办理');
  return row;
}

export function proveProbe(state, actor, raw, ctx) {
  object(raw, ['kind', 'proposal', 'envelope']);
  const row = openProposal(state, raw.proposal, ctx.now);
  staff(state, actor, 'installer', row.site);
  requireValue(actor === row.issuer && !row.evidence, 'enrollment_proof', '原经办人才能提交一次探头身份证明');
  const body = checkEnvelope(raw.envelope, 'probe-enrollment', row.probe, row.pub);
  const expected = probeEnrollmentBody(state, row);
  object(body, Object.keys(expected));
  requireValue(Object.entries(expected).every(([key, value]) => body[key] === value),
    'probe_binding', '探头自身签名未对应待验探头、点位与挑战');
  row.evidence = { at: ctx.now, envelope: raw.envelope };
  return { proposal: row.id, status: 'proved', fingerprint: row.fingerprint };
}

export function decideProbe(state, actor, raw, ctx) {
  object(raw, ['kind', 'proposal', 'decision', 'note']);
  const row = openProposal(state, raw.proposal, ctx.now);
  staff(state, actor, 'inspector', row.site);
  const decision = raw.decision === 'accept' || raw.decision === 'return' ? raw.decision : null;
  requireValue(decision, 'choice', '选项无效');
  const reason = note(raw.note);
  if (decision === 'return') {
    row.decision = { status: 'returned', actor, note: reason, at: ctx.now };
    return { proposal: row.id, status: 'returned' };
  }
  requireValue(row.evidence && actor !== row.issuer, 'probe_review', '探头验收需要自身证明及独立核查');
  requireValue(!own(state.probes, row.probe), 'probe_exists', '探头编号已经验收');
  const probe = { id: row.probe, proposal: row.id, site: row.site, channel: row.channel, serial: row.serial,
    pub: row.pub, fingerprint: row.fingerprint, name: row.name, inspector: actor,
    registered: ctx.now, proofAt: row.evidence.at };
  state.probes[probe.id] = probe;
  row.decision = { status: 'accepted', actor, note: reason, at: ctx.now, probe: probe.id };
  return { probe: probe.id, site: probe.site, channel: probe.channel, fingerprint: probe.fingerprint };
}

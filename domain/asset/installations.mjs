import { checkEnvelope } from '../../lib/proof.mjs';
import { choice, digest, id, lookup, note, object, own, requireValue } from '../../lib/shape.mjs';
import { assertNewKey } from './keys.mjs';
import { siteOf, staff, windowOf } from './sites.mjs';

export function instrumentOf(state, id) {
  return lookup(state.instruments, id, 'instrument', '监测仪器');
}

export function installationOf(state, id) {
  return lookup(state.installations, id, 'installation', '安装批次');
}

function proposalOf(state, key) {
  return lookup(state.proposals, key, 'installation_proposal', '安装申请');
}

export function enrollmentBody(state, row) {
  return {
    registry: state.registry.name, proposal: row.id, instrument: row.instrument, site: row.site,
    fingerprint: row.fingerprint, channel: row.channel, serial: row.serial, challenge: row.challenge,
    prior: row.prior, expires: row.expires,
  };
}

export function proposeInstallation(state, actor, raw, ctx) {
  object(raw, ['kind', 'instrument', 'site', 'channel', 'serial', 'pub', 'starts', 'ends', 'prior', 'name']);
  const site = siteOf(state, raw.site);
  staff(state, actor, 'installer', site.id);
  const instrument = id(raw.instrument);
  const serial = id(raw.serial);
  const old = own(state.instruments, instrument);
  const prior = raw.prior === null ? null : id(raw.prior);
  const channel = choice(raw.channel, site.channels);
  const span = windowOf(raw, ctx.now, 120 * 86400000);
  requireValue(old ? old.latest === prior && old.channel === channel && old.serial === serial : prior === null,
    'prior_installation', '换装需要同一仪器、规格与最近一次正式安装');
  requireValue(!Object.values(state.instruments).some((row) => row.serial === serial && row.id !== instrument),
    'serial_used', '实物序列号已绑定其他仪器');
  requireValue(!Object.values(state.proposals).some((row) => row.instrument === instrument && !row.decision && ctx.now < row.expires),
    'proposal_exists', '已有仍可办理的申请');
  const row = { id: ctx.id, site: site.id, issuer: actor, instrument, serial, channel, prior, ...span,
    pub: raw.pub, fingerprint: assertNewKey(state, raw.pub), challenge: digest(ctx.entropy),
    expires: Math.min(ctx.now + 600000, span.ends), name: note(raw.name),
    evidence: null, decision: null };
  state.proposals[row.id] = row;
  return enrollmentBody(state, row);
}

function openProposal(state, key, now) {
  const row = proposalOf(state, key);
  requireValue(!row.decision && now < row.expires, 'proposal_elapsed', '安装申请不能继续办理');
  return row;
}

export function proveInstallation(state, actor, raw, ctx) {
  object(raw, ['kind', 'proposal', 'envelope']);
  const row = openProposal(state, raw.proposal, ctx.now);
  staff(state, actor, 'installer', row.site);
  requireValue(actor === row.issuer && !row.evidence, 'enrollment_proof', '原经办人才能提交一次安装证明');
  const body = checkEnvelope(raw.envelope, 'enrollment', row.instrument, row.pub);
  const expected = enrollmentBody(state, row);
  object(body, Object.keys(expected));
  requireValue(Object.entries(expected).every(([key, value]) => body[key] === value),
  'enrollment_binding', '实物证明未对应待验点位和安装申请');
  row.evidence = { at: ctx.now, envelope: raw.envelope };
  return { proposal: row.id, status: 'proved', fingerprint: row.fingerprint };
}

export function decideInstallation(state, actor, raw, ctx) {
  object(raw, ['kind', 'proposal', 'decision', 'note']);
  const row = openProposal(state, raw.proposal, ctx.now);
  staff(state, actor, 'inspector', row.site);
  const decision = choice(raw.decision, ['accept', 'return']);
  const reason = note(raw.note);
  if (decision === 'return') {
    row.decision = { status: 'returned', actor, note: reason, at: ctx.now };
    return { proposal: row.id, status: 'returned' };
  }
  requireValue(row.evidence && actor !== row.issuer, 'enrollment_review', '正式安装需要证明及独立验收');
  const current = own(state.instruments, row.instrument);
  requireValue((current?.latest ?? null) === row.prior, 'prior_installation', '申请所依据的安装已改变');
  if (current) {
    const previous = installationOf(state, current.latest);
    requireValue(previous.closure !== null || previous.ends <= ctx.now,
      'installation_overlap', '原安装仍在担当有效上报');
  }
  requireValue(!Object.values(state.instruments).some((item) => item.serial === row.serial && item.id !== row.instrument),
    'serial_used', '实物序列号已绑定其他仪器');
  const generation = (current?.generation ?? 0) + 1;
  const installation = { id: ctx.id, proposal: row.id, instrument: row.instrument, serial: row.serial,
    pub: row.pub, fingerprint: row.fingerprint, site: row.site, channel: row.channel, generation,
    starts: Math.max(row.starts, ctx.now), ends: row.ends, inspector: actor, registered: ctx.now,
    closure: null, calibrations: [], head: 0, highestObservation: null };
  state.installations[installation.id] = installation;
  state.instruments[row.instrument] = { id: row.instrument, name: row.name, serial: row.serial, channel: row.channel,
    fingerprint: row.fingerprint, generation, latest: installation.id };
  state.frames[installation.id] = {};
  row.decision = { status: 'accepted', actor, note: reason, at: ctx.now, installation: installation.id };
  return { installation: installation.id, instrument: installation.instrument, site: installation.site, generation };
}

export function activeInstallation(state, key, now) {
  const entry = installationOf(state, key);
  requireValue(entry.closure === null && entry.starts <= now && now < entry.ends &&
    instrumentOf(state, entry.instrument).latest === entry.id,
  'installation_inactive', '安装已经结束、尚未生效或已交割');
  return entry;
}

export function markInstallation(state, actor, raw, ctx) {
  object(raw, ['kind', 'installation', 'mode', 'reason']);
  const entry = installationOf(state, raw.installation);
  staff(state, actor, 'inspector', entry.site);
  const mode = choice(raw.mode, ['retire', 'suspect']);
  requireValue(!entry.closure || (entry.closure.mode === 'retire' && mode === 'suspect'),
    'closed_installation', '安装已处于同等或更高限制状态');
  const former = entry.closure;
  entry.closure = { mode, at: ctx.now, reason: note(raw.reason), actor, prior: former };
  return entry;
}

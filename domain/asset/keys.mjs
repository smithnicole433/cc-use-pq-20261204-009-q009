import { identity } from '../../lib/proof.mjs';
import { lookup, note, object, requireValue } from '../../lib/shape.mjs';
import { siteOf, staff, windowOf } from './sites.mjs';

export function keyOf(state, key) {
  return lookup(state.gateways, key, 'gateway', '采集柜');
}

export function usableGateway(state, key, site, at) {
  const entry = keyOf(state, key);
  requireValue(entry.site === site && entry.starts <= at && at < entry.ends &&
    (entry.withdrawal === null || at < entry.withdrawal.at), 'gateway_scope', '采集柜在该点位或时刻无权上报');
  return entry;
}

export function assertNewKey(state, pub) {
  const { fingerprint } = identity(pub);
  requireValue(!Object.values(state.gateways ?? {}).some((row) => row.fingerprint === fingerprint) &&
    !Object.values(state.instruments ?? {}).some((row) => row.fingerprint === fingerprint) &&
    !Object.values(state.proposals ?? {}).some((row) => row.fingerprint === fingerprint) &&
    !Object.values(state.hosts ?? {}).some((row) => row.fingerprint === fingerprint) &&
    !Object.values(state.probes ?? {}).some((row) => row.fingerprint === fingerprint) &&
    !Object.values(state.probeProposals ?? {}).some((row) => row.fingerprint === fingerprint),
  'key_used', '此公钥已经登记或正在核准');
  return fingerprint;
}

export function gatewayRegister(state, actor, raw, ctx) {
  object(raw, ['kind', 'site', 'pub', 'starts', 'ends', 'name']);
  const site = siteOf(state, raw.site);
  staff(state, actor, 'registrar', site.id);
  const span = windowOf(raw, ctx.now, 120 * 86400000);
  const key = { id: ctx.id, site: site.id, pub: raw.pub, fingerprint: assertNewKey(state, raw.pub),
    ...span, name: note(raw.name), withdrawal: null };
  state.gateways[key.id] = key;
  return { gateway: key.id, site: key.site, fingerprint: key.fingerprint };
}

export function gatewayWithdraw(state, actor, raw, ctx) {
  object(raw, ['kind', 'gateway', 'reason']);
  const gateway = keyOf(state, raw.gateway);
  staff(state, actor, 'registrar', gateway.site);
  requireValue(!gateway.withdrawal, 'gateway_withdrawn', '采集柜已经停止授权');
  gateway.withdrawal = { at: ctx.now, actor, reason: note(raw.reason) };
  return gateway;
}

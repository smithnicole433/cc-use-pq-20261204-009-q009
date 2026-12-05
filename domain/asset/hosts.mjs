import { lookup, note, object, requireValue } from '../../lib/shape.mjs';
import { assertNewKey } from './keys.mjs';
import { siteOf, staff, windowOf } from './sites.mjs';

export function hostOf(state, key) {
  return lookup(state.hosts, key, 'host', '仪器主机');
}

export function usableHost(state, key, site, at) {
  const entry = hostOf(state, key);
  requireValue(entry.site === site && entry.starts <= at && at < entry.ends &&
    (entry.withdrawal === null || at < entry.withdrawal.at), 'host_scope', '主机在该点位或时刻无权作证');
  return entry;
}

export function registerHost(state, actor, raw, ctx) {
  object(raw, ['kind', 'site', 'pub', 'starts', 'ends', 'name']);
  const site = siteOf(state, raw.site);
  staff(state, actor, 'registrar', site.id);
  const span = windowOf(raw, ctx.now, 120 * 86400000);
  const key = { id: ctx.id, site: site.id, pub: raw.pub, fingerprint: assertNewKey(state, raw.pub),
    ...span, name: note(raw.name), withdrawal: null };
  state.hosts[key.id] = key;
  return { host: key.id, site: key.site, fingerprint: key.fingerprint };
}

export function markHostWithdrawal(state, actor, raw, ctx) {
  object(raw, ['kind', 'host', 'reason']);
  const host = hostOf(state, raw.host);
  staff(state, actor, 'registrar', host.site);
  requireValue(!host.withdrawal, 'host_withdrawn', '主机已经停止授权');
  host.withdrawal = { at: ctx.now, actor, reason: note(raw.reason) };
  return host;
}

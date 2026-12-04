import { object, page } from '../../lib/shape.mjs';
import { siteOf, staff } from './sites.mjs';

export function applications(state, actor, raw, now) {
  object(raw, ['site'], ['after', 'limit']);
  const site = siteOf(state, raw.site);
  staff(state, actor, ['installer', 'inspector', 'auditor'], site.id);
  const present = Object.values(state.proposals).filter((row) => row.site === site.id).map((row) => ({
    id: row.id, instrument: row.instrument, serial: row.serial, requestedBy: row.issuer,
    proofAt: row.evidence?.at ?? null, decision: row.decision, expires: row.expires,
    status: row.decision?.status ?? (now >= row.expires ? 'elapsed' : row.evidence ? 'proved' : 'waiting-proof'),
  }));
  return { site: site.id, ...page(present, raw) };
}

export function gateways(state, actor, raw, now) {
  object(raw, ['site'], ['after', 'limit']);
  const site = siteOf(state, raw.site);
  staff(state, actor, ['registrar', 'receiver', 'auditor'], site.id);
  const rows = Object.values(state.gateways).filter((row) => row.site === site.id).map((row) => ({
    id: row.id, name: row.name, fingerprint: row.fingerprint, starts: row.starts, ends: row.ends, withdrawal: row.withdrawal,
    available: !row.withdrawal && row.starts <= now && now < row.ends,
    received: Object.values(state.batches).filter((batch) => batch.gateway === row.id).length,
  }));
  return { site: site.id, ...page(rows, raw) };
}

import { array, choice, id, ids, integer, lookup, note, object, own, requireValue, time } from '../../lib/shape.mjs';

export const measures = ['oxygen', 'ph', 'temperature'];
const roles = ['registrar', 'installer', 'inspector', 'receiver', 'publisher', 'auditor'];

function site(raw) {
  object(raw, ['id', 'name', 'channels', 'maxDelay']);
  return { id: id(raw.id), name: note(raw.name), channels: array(raw.channels, 1, 3,
    (value) => choice(value, measures), (value) => value).sort(), maxDelay: integer(raw.maxDelay, 60, 3600) * 1000 };
}

export function initializeRegistry(raw, actor) {
  object(raw, ['kind', 'name', 'sites', 'team']);
  const sites = array(raw.sites, 1, 20, site, (row) => row.id);
  const index = Object.fromEntries(sites.map((row) => [row.id, row]));
  const team = array(raw.team, 6, 90, (entry) => {
    object(entry, ['id', 'role', 'sites']);
    const role = choice(entry.role, roles);
    const scope = ids(entry.sites, 1, sites.length);
    requireValue(scope.every((key) => own(index, key)), 'team_scope', '人员范围内有未知点位');
    return { id: id(entry.id), role, sites: scope };
  }, (entry) => entry.id);
  requireValue(team.some((row) => row.id === actor && row.role === 'registrar' &&
    row.sites.length === sites.length), 'bootstrap', '须由辖全部点位的登记员初始化');
  for (const { id: key } of sites) {
    const coverage = new Set(team.filter((member) => member.sites.includes(key)).map((row) => row.role));
    requireValue(roles.every((role) => coverage.has(role)), 'site_roles', '每个点位需要相互独立的职责');
  }
  return { name: note(raw.name), sites: index, team: Object.fromEntries(team.map((row) => [row.id, row])) };
}

export function siteOf(state, key) {
  return lookup(state.registry.sites, key, 'site', '监测点位');
}

export function staff(state, actor, role, location = null) {
  const member = lookup(state.registry.team, actor, 'staff', '办理人员');
  requireValue((Array.isArray(role) ? role : [role]).includes(member.role) &&
    (location === null || member.sites.includes(location)), 'role_scope', '职责或点位范围不符');
  return member;
}

export function windowOf(raw, now, maxLength) {
  const starts = time(raw.starts);
  const ends = time(raw.ends);
  requireValue(starts >= now && ends > starts && ends - starts <= maxLength, 'window', '有效窗口超出允许范围');
  return { starts, ends };
}

export function auditAll(state, actor) {
  const reviewer = staff(state, actor, 'auditor');
  requireValue(reviewer.sites.length === Object.keys(state.registry.sites).length,
    'global_audit', '全台账审计需要辖全部点位');
}

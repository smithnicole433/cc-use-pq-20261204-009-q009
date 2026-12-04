import { checkEnvelope } from '../../lib/proof.mjs';
import { array, hash, id, integer, object, own, requireValue, time } from '../../lib/shape.mjs';
import { activeInstallation } from '../asset/installations.mjs';
import { usableGateway } from '../asset/keys.mjs';
import { siteOf, staff } from '../asset/sites.mjs';
import { assessReading } from '../quality/calibration.mjs';

const gapLimit = 24;

export function position(state, installation, number) {
  return own(state.frames[installation], String(number));
}

function decodeFrame(raw) {
  object(raw, ['key', 'body', 'signature']);
  const body = raw.body;
  object(body, ['installation', 'instrument', 'site', 'gateway', 'channel', 'position', 'observed', 'value']);
  return { raw, body, installation: id(body.installation), position: integer(body.position, 1, 1000000000),
    observed: time(body.observed), value: integer(body.value, -200000, 200000) };
}

function checkNew(state, candidate, gateway, sent, now, site) {
  const install = activeInstallation(state, candidate.installation, now);
  const { raw, body, observed } = candidate;
  requireValue(install.instrument === body.instrument && install.site === body.site && body.site === site.id &&
    install.channel === body.channel && body.gateway === gateway.id, 'observation_binding', '观测未指向原安装与采集柜');
  requireValue(install.starts <= observed && observed <= sent && now - observed <= site.maxDelay,
    'observed_time', '观测时间和有效接收窗口不符');
  usableGateway(state, gateway.id, site.id, observed);
  checkEnvelope(raw, 'reading', install.id, install.pub);
  requireValue(candidate.position <= install.head + gapLimit, 'observation_gap', '序号超出可暂存的间断范围');
  return install;
}

function promote(state, install) {
  const frames = state.frames[install.id];
  const processed = [];
  while (own(frames, String(install.head + 1))) {
    const row = frames[install.head + 1];
    if (row.phase === 'pending') {
      if (install.highestObservation !== null && row.observed < install.highestObservation) {
        row.phase = 'quarantined';
        row.quality = 'observation-order';
      } else {
        Object.assign(row, assessReading(state, install, row));
        row.phase = 'accepted';
        install.highestObservation = row.observed;
      }
    }
    install.head += 1;
    processed.push({ position: row.position, phase: row.phase, quality: row.quality });
  }
  return processed;
}

export function receiveBatch(state, actor, raw, ctx) {
  object(raw, ['kind', 'packet']);
  object(raw.packet, ['key', 'body', 'signature']);
  object(raw.packet.body, ['id', 'site', 'sent', 'frames']);
  const body = raw.packet.body;
  requireValue(id(body.id) === ctx.id, 'batch_identity', '交送编号与本地请求号不同');
  const site = siteOf(state, body.site);
  staff(state, actor, 'receiver', site.id);
  const sent = time(body.sent);
  requireValue(sent <= ctx.now && ctx.now - sent <= site.maxDelay, 'sent_time', '交送时间超出接收窗口');
  const gateway = usableGateway(state, raw.packet.key, site.id, ctx.now);
  usableGateway(state, gateway.id, site.id, sent);
  checkEnvelope(raw.packet, 'transport', gateway.id, gateway.pub);
  const input = array(body.frames, 1, 32, decodeFrame, (entry) => entry.installation + ':' + entry.position);
  const saved = [];
  const installs = new Map();
  let duplicate = 0;
  for (const entry of input) {
    const former = state.frames[entry.installation] && position(state, entry.installation, entry.position);
    const digest = hash(entry.raw);
    if (former) {
      requireValue(former.digest === digest && former.gateway === gateway.id && former.site === site.id,
        'position_conflict', '观测序号已由不同材料占用');
      duplicate += 1;
      continue;
    }
    const install = checkNew(state, entry, gateway, sent, ctx.now, site);
    installs.set(install.id, install);
    state.frames[install.id][entry.position] = {
      site: site.id, position: entry.position, installation: install.id, gateway: gateway.id,
      observed: entry.observed, value: entry.value, digest, batch: ctx.id,
      phase: 'pending', quality: null, calibration: null, corrected: null, signed: entry.raw,
    };
    saved.push({ installation: install.id, position: entry.position });
  }
  const advanced = [...installs.values()].sort((a, b) => a.id < b.id ? -1 : 1).map((install) =>
    ({ installation: install.id, consumed: promote(state, install), head: install.head }));
  const brief = { batch: ctx.id, site: site.id, gateway: gateway.id, received: ctx.now,
    digest: hash(raw.packet), saved, duplicates: duplicate };
  state.batches[ctx.id] = { ...brief, packet: raw.packet, advanced };
  return { ...brief, advanced };
}

export function quarantinePending(state, select, reason) {
  const updated = [];
  for (const [key, frames] of Object.entries(state.frames)) {
    let count = 0;
    for (const row of Object.values(frames)) {
      if (row.phase === 'pending' && select(row)) {
        row.phase = 'quarantined';
        row.quality = reason;
        count += 1;
      }
    }
    if (count) {
      const advance = promote(state, state.installations[key]);
      updated.push({ installation: key, count, advanced: advance.length });
    }
  }
  return updated.sort((a, b) => a.installation < b.installation ? -1 : 1);
}

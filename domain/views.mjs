import { choice, id, integer, object, own, page, requireValue, time } from '../lib/shape.mjs';
import { installationOf, instrumentOf } from './asset/installations.mjs';
import { historyOfInstrument, installationProof } from './asset/custody.mjs';
import { applications, gateways } from './asset/register-view.mjs';
import { keyOf } from './asset/keys.mjs';
import { siteOf, staff } from './asset/sites.mjs';
import { bulletinOf, bulletinStatus, eligibleFrame, packetOf } from './bulletin/desk.mjs';
import { reportPair } from './bulletin/continuity.mjs';
import { receiptCheck } from './bulletin/receipts.mjs';
import { checkPacket, verifyFrame } from './bulletin/verify.mjs';
import { calibrationOf } from './quality/calibration.mjs';
import { attestBatch } from './transport/attest.mjs';
import { position } from './transport/receive.mjs';
import { viewerQueue } from './transport/reconcile.mjs';
import { missingPositions } from './transport/retention.mjs';
import { pairingOf } from './asset/pairings.mjs';
import { hostOf } from './asset/hosts.mjs';
import { pairCalibrationOf } from './quality/pair-calibration.mjs';
import {
  hostListView, probeListView, probeHistoryView, pairingListView, pairingView, pairingProofView,
  pairingTraceView, pairReadingsView, pairFrameProofView, pairBatchView, pairBatchProofView,
} from './pairing/queries.mjs';

function stationView(state, actor, args) {
  object(args, ['site'], ['after', 'limit']);
  const site = siteOf(state, args.site);
  staff(state, actor, ['inspector', 'receiver', 'publisher', 'auditor'], site.id);
  const rows = Object.values(state.installations).filter((row) => row.site === site.id).map((row) => ({
    id: row.id, instrument: row.instrument, serial: row.serial, channel: row.channel,
    generation: row.generation, starts: row.starts, ends: row.ends, closure: row.closure, head: row.head,
  }));
  return { site: site.id, ...page(rows, args) };
}

function installationView(state, actor, args, now) {
  object(args, ['installation']);
  const install = installationOf(state, args.installation);
  staff(state, actor, ['installer', 'inspector', 'receiver', 'publisher', 'auditor'], install.site);
  const { id, instrument, generation, fingerprint, starts, ends, head, closure, highestObservation } = install;
  return { id, instrument, generation, fingerprint, starts, ends, head, closure, highestObservation,
    current: now >= starts && now < ends && !closure && instrumentOf(state, instrument).latest === id,
    calibrations: install.calibrations.map((key) => {
      const row = calibrationOf(state, key);
      return { id: key, starts: row.starts, ends: row.ends, withdrawal: row.withdrawal };
    }) };
}

function readingView(state, actor, args) {
  object(args, ['installation'], ['after', 'limit']);
  const install = installationOf(state, args.installation);
  staff(state, actor, ['inspector', 'receiver', 'publisher', 'auditor'], install.site);
  const after = integer(args.after ?? 0, 0, 1000000000);
  const limit = integer(args.limit ?? 25, 1, 80);
  const rows = Object.values(state.frames[install.id]).filter((row) => row.position > after)
    .sort((a, b) => a.position - b.position).slice(0, limit + 1);
  const items = rows.slice(0, limit).map(({ signed, ...row }) => ({ ...row, disposition: eligibleFrame(state, row) }));
  return { installation: install.id, items, next: rows.length > limit ? items.at(-1).position : null };
}

function gapView(state, actor, args) {
  object(args, ['installation'], ['limit']);
  const install = installationOf(state, args.installation);
  staff(state, actor, ['inspector', 'receiver', 'auditor'], install.site);
  const limit = integer(args.limit ?? 12, 1, 24);
  const investigations = Object.values(state.investigations).filter((row) => row.installation === install.id)
    .sort((a, b) => a.at - b.at);
  return { installation: install.id, ...missingPositions(state, install, limit), investigations };
}

function bulletinView(state, actor, args) {
  object(args, ['bulletin']);
  const bulletin = bulletinOf(state, args.bulletin);
  staff(state, actor, ['inspector', 'publisher', 'receiver', 'auditor'], bulletin.site);
  return { ...bulletin, status: bulletinStatus(bulletin) };
}

function packetView(state, actor, args) {
  object(args, ['bulletin']);
  const bulletin = bulletinOf(state, args.bulletin);
  staff(state, actor, ['publisher', 'receiver', 'auditor'], bulletin.site);
  return packetOf(bulletin);
}

function batchView(state, actor, args) {
  object(args, ['batch']);
  const batch = own(state.batches, id(args.batch));
  requireValue(batch, 'batch', '没有该交送');
  staff(state, actor, ['receiver', 'auditor'], batch.site);
  const { packet, ...answer } = batch;
  return answer;
}

function readingProof(state, actor, args) {
  object(args, ['installation', 'position']);
  const install = installationOf(state, args.installation);
  staff(state, actor, 'auditor', install.site);
  const row = position(state, install.id, integer(args.position, 1, 1000000000));
  requireValue(row, 'observation', '读数未收录');
  return { ...verifyFrame(state, row), disposition: eligibleFrame(state, row), observed: row.observed };
}

function incidentImpact(state, actor, args) {
  object(args, ['kind', 'id'], ['after', 'limit']);
  const kind = choice(args.kind, ['installation', 'gateway', 'calibration', 'pairing', 'host', 'pair-calibration']);
  const key = id(args.id);
  let target;
  let crossesItem;
  let frames;
  if (kind === 'installation') {
    target = installationOf(state, key);
    crossesItem = (row) => row.installation === key;
    frames = Object.values(state.frames).flatMap(Object.values).filter((row) => row.installation === key);
  } else if (kind === 'gateway') {
    target = keyOf(state, key);
    crossesItem = (row) => row.gateway === key;
    frames = Object.values(state.frames).flatMap(Object.values).filter((row) => row.gateway === key);
  } else if (kind === 'calibration') {
    target = calibrationOf(state, key);
    crossesItem = (row) => row.calibration === key && !row.pairing;
    frames = Object.values(state.frames).flatMap(Object.values).filter((row) => row.calibration === key);
  } else if (kind === 'pairing') {
    target = pairingOf(state, key);
    crossesItem = (row) => row.pairing === key;
    frames = Object.values(state.pairFrames).flatMap(Object.values).filter((row) => row.pairing === key);
  } else if (kind === 'host') {
    target = hostOf(state, key);
    crossesItem = (row) => row.host === key;
    frames = Object.values(state.pairFrames).flatMap(Object.values).filter((row) => row.host === key);
  } else {
    target = pairCalibrationOf(state, key);
    crossesItem = (row) => Boolean(row.pairing) && row.calibration === key;
    frames = Object.values(state.pairFrames).flatMap(Object.values).filter((row) => row.calibration === key);
  }
  staff(state, actor, ['auditor', 'inspector', 'registrar'], target.site);
  const bulletins = Object.values(state.bulletins).filter((row) => row.items.some(crossesItem)).map((row) => ({
    id: row.id, status: bulletinStatus(row),
    followups: Object.values(state.receipts).filter((receipt) => receipt.bulletin === row.id && !receipt.closed).length,
  }));
  return { kind, source: key, observations: frames.length, pending: frames.filter((row) => row.phase === 'pending').length,
    ...page(bulletins, args) };
}

function receiptView(state, actor, args) {
  object(args, ['bulletin'], ['after', 'limit']);
  const bulletin = bulletinOf(state, args.bulletin);
  staff(state, actor, ['receiver', 'auditor'], bulletin.site);
  const status = bulletinStatus(bulletin);
  const records = Object.values(state.receipts).filter((row) => row.bulletin === bulletin.id).map((row) => ({
    ...row, followupRequired: status !== 'published' && row.closed === null,
  }));
  return { bulletin: bulletin.id, status, ...page(records, args) };
}

const views = new Map([
  ['applications', applications], ['gateways', gateways], ['custody', historyOfInstrument], ['installation-proof', installationProof], ['backlog', viewerQueue],
  ['site', stationView], ['installation', installationView], ['readings', readingView], ['gaps', gapView],
  ['batch-proof', attestBatch], ['compare', reportPair], ['batch', batchView], ['bulletin', bulletinView], ['packet', packetView], ['verify', checkPacket],
  ['frame-proof', readingProof], ['impact', incidentImpact], ['receipts', receiptView], ['verify-receipt', receiptCheck],
  ['hosts', hostListView], ['probes', probeListView], ['probe-history', probeHistoryView],
  ['pairings', pairingListView], ['pairing', pairingView], ['pairing-proof', pairingProofView],
  ['pairing-trace', pairingTraceView], ['pair-readings', pairReadingsView], ['pair-frame-proof', pairFrameProofView],
  ['pair-batch', pairBatchView], ['pair-batch-proof', pairBatchProofView],
]);

export function inspect(state, actor, raw, current) {
  object(raw, ['view', 'args']);
  const handler = views.get(id(raw.view));
  const now = time(current);
  requireValue(now >= state.now, 'as_of', '历史观察需要明确的流水位置');
  requireValue(handler, 'view', '没有此查询');
  return handler(state, actor, raw.args, now);
}

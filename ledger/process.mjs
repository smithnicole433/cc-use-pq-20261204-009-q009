import { id, requireValue, time } from '../lib/shape.mjs';
import { initializeRegistry } from '../domain/asset/sites.mjs';
import { gatewayRegister } from '../domain/asset/keys.mjs';
import { registerHost } from '../domain/asset/hosts.mjs';
import { decideProbe, proposeProbe, proveProbe } from '../domain/asset/probes.mjs';
import { decidePairing, proposePairing, provePairing } from '../domain/asset/pairings.mjs';
import { closeHostIncident, closePairCalibrationIncident, closePairingIncident } from '../domain/asset/pair-incidents.mjs';
import { decideInstallation, proposeInstallation, proveInstallation } from '../domain/asset/installations.mjs';
import { closeCalibration, closeGateway, closeInstallation } from '../domain/asset/incidents.mjs';
import { registerCalibration } from '../domain/quality/calibration.mjs';
import { registerPairCalibration } from '../domain/quality/pair-calibration.mjs';
import { reconcileExpired } from '../domain/transport/reconcile.mjs';
import { receiveBatch } from '../domain/transport/receive.mjs';
import { receivePaired } from '../domain/transport/pair-receive.mjs';
import { closeInvestigation, recordInvestigation } from '../domain/transport/retention.mjs';
import { draftBulletin, publishBulletin, reviewBulletin } from '../domain/bulletin/desk.mjs';
import { acknowledgeBulletin, closeReceipt } from '../domain/bulletin/receipts.mjs';

const handlers = new Map([
  ['register-gateway', gatewayRegister], ['withdraw-gateway', closeGateway],
  ['register-host', registerHost], ['withdraw-host', closeHostIncident],
  ['propose-probe', proposeProbe], ['prove-probe', proveProbe], ['decide-probe', decideProbe],
  ['propose-pairing', proposePairing], ['prove-pairing', provePairing], ['decide-pairing', decidePairing],
  ['close-pairing', closePairingIncident],
  ['propose-installation', proposeInstallation], ['prove-installation', proveInstallation],
  ['decide-installation', decideInstallation], ['close-installation', closeInstallation],
  ['register-calibration', registerCalibration], ['withdraw-calibration', closeCalibration],
  ['register-pair-calibration', registerPairCalibration], ['withdraw-pair-calibration', closePairCalibrationIncident],
  ['receive', receiveBatch], ['receive-paired', receivePaired],
  ['reconcile-expired', reconcileExpired], ['investigate-gap', recordInvestigation], ['close-gap', closeInvestigation],
  ['draft-bulletin', draftBulletin], ['review-bulletin', reviewBulletin], ['publish-bulletin', publishBulletin],
  ['acknowledge-bulletin', acknowledgeBulletin], ['close-receipt', closeReceipt],
]);

export function processEvent(state, entry) {
  const now = time(entry.at);
  const actor = id(entry.actor);
  const ctx = { now, id: id(entry.request), entropy: entry.entropy };
  const material = entry.material;
  requireValue(material && Object.getPrototypeOf(material) === Object.prototype, 'operation', '需要 JSON 办理材料');
  const kind = id(material.kind);
  if (!state) {
    requireValue(kind === 'initialize', 'initialize', '须先建立监测台账');
    const registry = initializeRegistry(material, actor);
    return {
      state: { now, registry, gateways: {}, hosts: {}, probes: {}, probeProposals: {},
        pairProposals: {}, pairings: {}, pairFrames: {}, pairCalibrations: {}, pairBatches: {},
        instruments: {}, proposals: {}, installations: {},
        frames: {}, calibrations: {}, batches: {}, investigations: {}, bulletins: {}, receipts: {} },
      result: { name: registry.name, sites: Object.keys(registry.sites).sort(), status: 'ready' },
    };
  }
  requireValue(now >= state.now, 'clock_order', '记录的收录时刻不能倒退');
  const handler = handlers.get(kind);
  requireValue(handler, 'operation', '不支持此办理事项');
  const result = handler(state, actor, material, ctx);
  state.now = now;
  return { state, result };
}

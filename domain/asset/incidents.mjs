import { markInstallation } from './installations.mjs';
import { gatewayWithdraw } from './keys.mjs';
import { removeCalibration } from '../quality/calibration.mjs';
import { quarantinePending } from '../transport/receive.mjs';
import { restrictBulletins } from '../bulletin/desk.mjs';

function currentFact(kind, reference, ctx, actor) {
  return { kind, reference, at: ctx.now, actor };
}

export function closeInstallation(state, actor, raw, ctx) {
  const item = markInstallation(state, actor, raw, ctx);
  const pending = quarantinePending(state, (row) => row.installation === item.id, 'installation-closed');
  const affected = item.closure.mode === 'suspect' ?
    restrictBulletins(state, (row) => row.installation === item.id, currentFact('installation', item.id, ctx, actor)) : [];
  return { installation: item.id, mode: item.closure.mode, pending, affected };
}

export function closeGateway(state, actor, raw, ctx) {
  const item = gatewayWithdraw(state, actor, raw, ctx);
  const pending = quarantinePending(state, (row) => row.gateway === item.id, 'gateway-withdrawn');
  const affected = restrictBulletins(state, (row) => row.gateway === item.id, currentFact('gateway', item.id, ctx, actor));
  return { gateway: item.id, pending, affected };
}

export function closeCalibration(state, actor, raw, ctx) {
  const item = removeCalibration(state, actor, raw, ctx);
  const affected = restrictBulletins(state, (row) => row.calibration === item.id, currentFact('calibration', item.id, ctx, actor));
  return { calibration: item.id, affected };
}

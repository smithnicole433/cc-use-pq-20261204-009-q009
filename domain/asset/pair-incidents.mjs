import { markHostWithdrawal } from './hosts.mjs';
import { markPairing } from './pairings.mjs';
import { removePairCalibration } from '../quality/pair-calibration.mjs';
import { quarantinePairPending } from '../transport/pair-receive.mjs';
import { restrictBulletins } from '../bulletin/desk.mjs';

function fact(kind, reference, ctx, actor) {
  return { kind, reference, at: ctx.now, actor };
}

export function closePairingIncident(state, actor, raw, ctx) {
  const item = markPairing(state, actor, raw, ctx);
  const pending = quarantinePairPending(state, (row) => row.pairing === item.id, 'pairing-closed');
  const affected = item.closure.mode === 'suspect' ?
    restrictBulletins(state, (entry) => entry.pairing === item.id,
      fact('pairing', item.id, ctx, actor)) : [];
  return { pairing: item.id, mode: item.closure.mode, pending, affected };
}

export function closeHostIncident(state, actor, raw, ctx) {
  const item = markHostWithdrawal(state, actor, raw, ctx);
  const pending = quarantinePairPending(state, (row) => row.host === item.id, 'host-withdrawn');
  const affected = restrictBulletins(state, (entry) => entry.host === item.id,
    fact('host', item.id, ctx, actor));
  return { host: item.id, pending, affected };
}

export function closePairCalibrationIncident(state, actor, raw, ctx) {
  const item = removePairCalibration(state, actor, raw, ctx);
  const affected = restrictBulletins(state,
    (entry) => Boolean(entry.pairing) && entry.calibration === item.id,
    fact('pair-calibration', item.id, ctx, actor));
  return { calibration: item.id, pairing: item.pairing, affected };
}

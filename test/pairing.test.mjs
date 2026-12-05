import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Book } from '../ledger/book.mjs';
import { at, calibration, delivery, enroll, gateway, ref, registry, signedReading } from '../demo/sample.mjs';
import { keyPair, seal } from '../lib/proof.mjs';
import { hash } from '../lib/shape.mjs';
import { setup } from './support.mjs';
import {
  host, probe, pairing, pairCalibration, pairedReading, pairedDelivery,
} from '../demo/pair-sample.mjs';

function publishBulletin(f, id, sec, readings, extra = {}) {
  const draft = f.draft(id, sec, readings, extra);
  f.approve(draft, sec + 1);
  const issued = f.publish(draft, sec + 2);
  const packet = f.read('packet', { bulletin: issued.bulletin }, sec + 2);
  return { draft, issued, packet };
}

test('removable probes pair with real hosts under independent check and dual-sign observations', (t) => {
  const f = setup(t);
  const hostA = host(f.put, 'host-a', 1);
  const hostB = host(f.put, 'host-b', 2);
  const probe7 = probe(f.put, 'p7-proposal', 'p7-proof', 'p7-decide', 'probe-7', 3);
  const pairA = pairing(f.put, ['pair-a-proposal', 'pair-a-proof', 'pair-a'], hostA, probe7, 6,
    { starts: 7 });
  assert.equal(pairA.pairing, 'pair-a');
  const proof = f.read('pairing-proof', { pairing: 'pair-a' }, 9);
  assert.equal(proof.verified, true);
  assert.equal(proof.host, 'host-a');
  assert.equal(proof.probe, 'probe-7');
  assert.equal(proof.inspector, 'inspector');
  assert.notEqual(proof.hostFingerprint, proof.probeFingerprint);

  pairCalibration(f.put, 'cal-a', pairA, 9, { starts: 10, offset: 5 });
  const framesA = [pairedReading(pairA, hostA, probe7, 1, 10, 6000),
    pairedReading(pairA, hostA, probe7, 2, 11, 6001)];
  const receivedA = f.put('batch-a', 'receiver', 14, pairedDelivery('batch-a', pairA, hostA, 14, framesA));
  assert.equal(receivedA.advanced[0].head, 2);
  assert.deepEqual(receivedA.advanced[0].consumed.map((row) => row.quality), ['eligible', 'eligible']);
  const rowsA = f.read('pair-readings', { pairing: 'pair-a' }, 15).items;
  assert.deepEqual(rowsA.map((row) => row.corrected), [6005, 6006]);
  assert.equal(f.read('pair-frame-proof', { pairing: 'pair-a', position: 1 }, 15).dual, true);
  assert.equal(f.read('pair-batch-proof', { batch: 'batch-a' }, 15).verified, true);

  const oldReport = publishBulletin(f, 'old-bulletin', 24,
    [{ pairing: 'pair-a', position: 1 }, { pairing: 'pair-a', position: 2 }],
    { starts: at(8), ends: at(24) });
  assert.equal(f.read('verify', { packet: oldReport.packet }, 26).current, true);
  assert.equal(f.read('verify', { packet: oldReport.packet }, 26).sources[0].dual, true);
  f.ack(oldReport.draft, 'board-old', 27, 'board-old-consumer');

  // Rotate the accepted probe to the second host: the old segment is retired first.
  const retired = f.put('close-a', 'inspector', 28,
    { kind: 'close-pairing', pairing: 'pair-a', mode: 'retire', reason: '探头轮换到主机乙' });
  assert.deepEqual(retired.affected, []);
  const pairB = pairing(f.put, ['pair-b-proposal', 'pair-b-proof', 'pair-b'], hostB, probe7, 29,
    { starts: 30 });
  assert.equal(pairB.generation, 2);
  const calB = pairCalibration(f.put, 'cal-b', pairB, 32, { starts: 33, offset: 40,
    reference: hash('cal-b-pair-b') });
  assert.notEqual(calB.calibration, 'cal-a');
  const framesB = [pairedReading(pairB, hostB, probe7, 1, 34, 6000),
    pairedReading(pairB, hostB, probe7, 2, 35, 6001)];
  const receivedB = f.put('batch-b', 'receiver', 38, pairedDelivery('batch-b', pairB, hostB, 38, framesB));
  assert.deepEqual(receivedB.advanced[0].consumed.map((row) => row.quality), ['eligible', 'eligible']);
  const rowsB = f.read('pair-readings', { pairing: 'pair-b' }, 39).items;
  assert.deepEqual(rowsB.map((row) => row.corrected), [6040, 6041]);
  assert.deepEqual(rowsB.map((row) => row.calibration), ['cal-b', 'cal-b']);

  // Signature material formed under the old pairing arrives after the swap and new pairing is live.
  const lateOld = [pairedReading(pairA, hostA, probe7, 3, 12, 6002),
    pairedReading(pairA, hostA, probe7, 4, 13, 6003)];
  const late = f.put('batch-a-late', 'receiver', 41,
    pairedDelivery('batch-a-late', pairA, hostA, 40, lateOld));
  assert.equal(late.advanced[0].pairing, 'pair-a');
  assert.equal(late.advanced[0].head, 4);
  assert.deepEqual(late.advanced[0].consumed.map((row) => row.quality), ['eligible', 'eligible']);
  const lateProof = f.read('pair-frame-proof', { pairing: 'pair-a', position: 3 }, 42);
  assert.equal(lateProof.verified, true);
  assert.equal(lateProof.calibration, 'cal-a');
  assert.equal(lateProof.hostFingerprint, hostA.fingerprint);
  const lateBatch = f.read('pair-batch-proof', { batch: 'batch-a-late' }, 42);
  assert.equal(lateBatch.verified, true);
  assert.deepEqual(lateBatch.outcomes.map((row) => [row.position, row.disposition]),
    [[3, 'eligible'], [4, 'eligible']]);

  const newReport = publishBulletin(f, 'new-bulletin', 42,
    [{ pairing: 'pair-b', position: 1 }, { pairing: 'pair-b', position: 2 }],
    { starts: at(31), ends: at(42) });
  const newVerify = f.read('verify', { packet: newReport.packet }, 44);
  assert.equal(newVerify.current, true);
  assert.equal(newVerify.sources[0].pairing, 'pair-b');
  assert.equal(newVerify.sources[0].hostFingerprint, hostB.fingerprint);
  f.ack(newReport.draft, 'board-new', 45, 'board-new-consumer');

  // A correction of the old window can now include the late old-segment material, still on pair-a/cal-a.
  const corrected = publishBulletin(f, 'old-corrected', 46,
    [{ pairing: 'pair-a', position: 1 }, { pairing: 'pair-a', position: 2 },
      { pairing: 'pair-a', position: 3 }, { pairing: 'pair-a', position: 4 }],
    { starts: at(8), ends: at(24), predecessor: oldReport.draft.bulletin });
  const oldVerify = f.read('verify', { packet: oldReport.packet }, 49);
  assert.equal(oldVerify.authentic, true);
  assert.equal(oldVerify.status, 'superseded');
  assert.equal(f.read('verify', { packet: corrected.packet }, 49).current, true);
  const diff = f.read('compare', { former: oldReport.draft.bulletin, later: corrected.draft.bulletin }, 49);
  assert.deepEqual(diff.added.map((row) => row.id), ['pair-a:3', 'pair-a:4']);
  assert.equal(diff.added[0].probe, 'probe-7');
  const traceOld = f.read('pairing-trace', { bulletin: corrected.draft.bulletin }, 49);
  assert.equal(traceOld.references[0].pairing.id, 'pair-a');
  assert.equal(traceOld.references[0].pairing.host, 'host-a');
  assert.equal(traceOld.references[0].pairing.closureChain[0].mode, 'retire');
  assert.match(traceOld.references[0].pairing.closureChain[0].reason, /轮换/);
  const traceNew = f.read('pairing-trace', { bulletin: newReport.draft.bulletin }, 49);
  assert.equal(traceNew.references[0].pairing.id, 'pair-b');
  assert.equal(traceNew.references[0].pairing.closureChain.length, 0);

  // An unrelated second probe on a third host and a legacy fixed instrument keep working.
  const hostC = host(f.put, 'host-c', 50);
  const probe8 = probe(f.put, 'p8-proposal', 'p8-proof', 'p8-decide', 'probe-8', 51);
  const pairC = pairing(f.put, ['pair-c-proposal', 'pair-c-proof', 'pair-c'], hostC, probe8, 54,
    { starts: 55 });
  pairCalibration(f.put, 'cal-c', pairC, 57, { starts: 58, reference: hash('cal-c') });
  f.put('batch-c', 'receiver', 60, pairedDelivery('batch-c', pairC, hostC, 60,
    [pairedReading(pairC, hostC, probe8, 1, 58, 5000)]));
  const cReport = publishBulletin(f, 'c-bulletin', 62, [{ pairing: 'pair-c', position: 1 }],
    { starts: at(56), ends: at(62) });

  const cabinet = gateway(f.put, 'cab-fixed', 'pool', 65);
  const fixed = enroll(f.put, 'fixed-meter', 'meter', 66, { key: keyPair() });
  f.put('cal-fixed', 'inspector', 69, calibration(fixed, { starts: at(70), ends: at(500) }));
  f.receive('batch-fixed', cabinet, 72, [signedReading(fixed, cabinet, 1, 71, 5000)]);
  const fixedReport = publishBulletin(f, 'fixed-bulletin', 74, [ref(fixed, 1)],
    { starts: at(68), ends: at(74) });

  // Source doubt on the designated pair-a segment blocks only bulletins depending on that segment.
  const suspect = f.put('suspect-a', 'inspector', 80,
    { kind: 'close-pairing', pairing: 'pair-a', mode: 'suspect', reason: '核查 probe-7 在 pair-a 使用段的来源' });
  assert.deepEqual(suspect.affected.sort(), ['old-bulletin', 'old-corrected']);
  assert.equal(f.read('verify', { packet: oldReport.packet }, 81).status, 'restricted');
  assert.equal(f.read('verify', { packet: corrected.packet }, 81).status, 'restricted');
  assert.equal(f.read('verify', { packet: newReport.packet }, 81).current, true);
  assert.equal(f.read('verify', { packet: cReport.packet }, 81).current, true);
  assert.equal(f.read('verify', { packet: fixedReport.packet }, 81).current, true);
  const impactA = f.read('impact', { kind: 'pairing', id: 'pair-a' }, 81);
  assert.deepEqual(impactA.items.map((row) => row.id).sort(), ['old-bulletin', 'old-corrected']);
  assert.equal(impactA.observations, 4);
  const impactB = f.read('impact', { kind: 'pairing', id: 'pair-b' }, 81);
  assert.deepEqual(impactB.items.map((row) => row.id), ['new-bulletin']);
  assert.equal(f.read('pair-frame-proof', { pairing: 'pair-a', position: 1 }, 81).disposition, 'pairing-suspect');
  assert.equal(f.db.verify('auditor').status, 'consistent');
  assert.equal(f.db.audit('auditor').status, 'verified');
});

test('pairing ceremony rejects mismatched signatures, roles and overlapping active segments', (t) => {
  const f = setup(t);
  const hostA = host(f.put, 'host-a', 1);
  const hostB = host(f.put, 'host-b', 2);
  const probe7 = probe(f.put, 'p7-proposal', 'p7-proof', 'p7-decide', 'probe-7', 3);

  const pending = f.put('pair-x-prop', 'installer', 6, {
    kind: 'propose-pairing', host: 'host-a', probe: 'probe-7', site: 'pool',
    channel: 'oxygen', starts: at(7), ends: at(500), note: '配对',
  });
  // The probe signs a pairing body bound to a different site.
  const wrongBody = { ...pending, site: 'inlet' };
  assert.throws(() => f.put('pair-x-proof', 'installer', 7, {
    kind: 'prove-pairing', proposal: pending.proposal,
    probeEnvelope: seal(probe7.priv, 'pairing-probe', 'probe-7', wrongBody),
    hostEnvelope: seal(hostA.priv, 'pairing-host', 'host-a', pending),
  }), { code: 'pairing_binding' });
  // A foreign probe key cannot answer for probe-7.
  assert.throws(() => f.put('pair-x-proof2', 'installer', 7, {
    kind: 'prove-pairing', proposal: pending.proposal,
    probeEnvelope: seal(keyPair().priv, 'pairing-probe', 'probe-7', pending),
    hostEnvelope: seal(hostA.priv, 'pairing-host', 'host-a', pending),
  }), { code: 'signature' });
  // The host envelope must be keyed by the paired host identity.
  assert.throws(() => f.put('pair-x-proof3', 'installer', 7, {
    kind: 'prove-pairing', proposal: pending.proposal,
    probeEnvelope: seal(probe7.priv, 'pairing-probe', 'probe-7', pending),
    hostEnvelope: seal(hostA.priv, 'pairing-host', 'host-b', pending),
  }), { code: 'key_binding' });
  f.put('pair-x-proof-ok', 'installer', 7, {
    kind: 'prove-pairing', proposal: pending.proposal,
    probeEnvelope: seal(probe7.priv, 'pairing-probe', 'probe-7', pending),
    hostEnvelope: seal(hostA.priv, 'pairing-host', 'host-a', pending),
  });
  // The proposer cannot be the independent approver.
  assert.throws(() => f.put('pair-x-decide-self', 'installer', 8, {
    kind: 'decide-pairing', proposal: pending.proposal, decision: 'accept', note: '自批',
  }), { code: 'role_scope' });
  const decided = f.put('pair-x', 'inspector', 8, {
    kind: 'decide-pairing', proposal: pending.proposal, decision: 'accept', note: '独立核查通过',
  });
  assert.equal(decided.pairing, 'pair-x');

  // A second overlapping pairing for the same probe is refused while pair-x is approved and open.
  assert.throws(() => pairing(f.put, ['pair-y-prop', 'pair-y-proof', 'pair-y'], hostB, probe7, 9,
    { starts: 10 }), { code: 'probe_pairing_unique' });
  // After retirement a non-overlapping new segment with the other host is accepted.
  f.put('close-x', 'inspector', 20, { kind: 'close-pairing', pairing: 'pair-x', mode: 'retire', reason: '轮换' });
  const pairY = pairing(f.put, ['pair-y2-prop', 'pair-y2-proof', 'pair-y2'], hostB, probe7, 21,
    { starts: 22 });
  assert.equal(pairY.pairing, 'pair-y2');

  // Pairing must name a host registered at the same site.
  assert.throws(() => f.put('pair-z-prop', 'installer', 24, {
    kind: 'propose-pairing', host: 'host-a', probe: 'probe-7', site: 'inlet',
    channel: 'oxygen', starts: at(25), ends: at(500), note: '跨点位',
  }), { code: 'pairing_scope' });
  assert.equal(f.db.verify('auditor').status, 'consistent');
});

test('pair calibration is bound to the pairing and withdrawal scopes only its bulletins', (t) => {
  const f = setup(t);
  const hostA = host(f.put, 'host-a', 1);
  const probe7 = probe(f.put, 'p7-proposal', 'p7-proof', 'p7-decide', 'probe-7', 3);
  const pairA = pairing(f.put, ['pa-prop', 'pa-proof', 'pa'], hostA, probe7, 6, { starts: 7 });
  const calA = pairCalibration(f.put, 'cal-a', pairA, 9, { starts: 10, offset: 5 });
  f.put('batch-a', 'receiver', 14, pairedDelivery('batch-a', pairA, hostA, 14,
    [pairedReading(pairA, hostA, probe7, 1, 10, 6000)]));
  const rowA = f.read('pair-readings', { pairing: 'pa' }, 15).items[0];
  assert.equal(rowA.corrected, 6005);
  assert.equal(rowA.disposition, 'eligible');

  const report = publishBulletin(f, 'cal-bulletin', 24, [{ pairing: 'pa', position: 1 }],
    { starts: at(8), ends: at(24) });

  // The probe is rotated to another host: the old segment is retired first.
  f.put('close-pa-retire', 'inspector', 27,
    { kind: 'close-pairing', pairing: 'pa', mode: 'retire', reason: '轮换主机' });
  const otherHost = host(f.put, 'host-b', 28);
  const pairB = pairing(f.put, ['pb-prop', 'pb-proof', 'pb'], otherHost, probe7, 29, { starts: 30 });
  // The new pairing cannot inherit pair-a calibration.
  f.put('batch-b', 'receiver', 35, pairedDelivery('batch-b', pairB, otherHost, 35,
    [pairedReading(pairB, otherHost, probe7, 1, 32, 6000)]));
  assert.equal(f.read('pair-readings', { pairing: 'pb' }, 36).items[0].disposition, 'needs-calibration');
  assert.throws(() => f.draft('inherit-bulletin', 36, [{ pairing: 'pb', position: 1 }],
    { starts: at(31), ends: at(36) }), { code: 'bulletin_evidence' });

  const withdrawn = f.put('withdraw-cal-a', 'inspector', 39,
    { kind: 'withdraw-pair-calibration', calibration: calA.calibration, reason: '校准来源撤回' });
  assert.deepEqual(withdrawn.affected, ['cal-bulletin']);
  assert.equal(f.read('verify', { packet: report.packet }, 40).status, 'restricted');
  assert.equal(f.read('pair-frame-proof', { pairing: 'pa', position: 1 }, 40).disposition,
    'pair-calibration-withdrawn');
  assert.equal(f.db.verify('auditor').status, 'consistent');
});

test('host withdrawal stops new paired intake and restricts host-bound bulletins only', (t) => {
  const f = setup(t);
  const hostA = host(f.put, 'host-a', 1);
  const hostB = host(f.put, 'host-b', 2);
  const probe7 = probe(f.put, 'p7-proposal', 'p7-proof', 'p7-decide', 'probe-7', 3);
  const pairA = pairing(f.put, ['pa-prop', 'pa-proof', 'pa'], hostA, probe7, 6, { starts: 7 });
  pairCalibration(f.put, 'cal-a', pairA, 9, { starts: 10 });
  f.put('batch-a', 'receiver', 14, pairedDelivery('batch-a', pairA, hostA, 14,
    [pairedReading(pairA, hostA, probe7, 1, 10)]));
  const reportA = publishBulletin(f, 'a-bulletin', 24, [{ pairing: 'pa', position: 1 }],
    { starts: at(8), ends: at(24) });

  const probe8 = probe(f.put, 'p8-proposal', 'p8-proof', 'p8-decide', 'probe-8', 27);
  const pairB = pairing(f.put, ['pb-prop', 'pb-proof', 'pb'], hostB, probe8, 30, { starts: 31 });
  pairCalibration(f.put, 'cal-b', pairB, 33, { starts: 34, reference: hash('cal-b-host-b') });
  f.put('batch-b', 'receiver', 37, pairedDelivery('batch-b', pairB, hostB, 37,
    [pairedReading(pairB, hostB, probe8, 1, 34)]));
  const reportB = publishBulletin(f, 'b-bulletin', 40, [{ pairing: 'pb', position: 1 }],
    { starts: at(32), ends: at(40) });

  const stopped = f.put('stop-host-a', 'registrar', 44,
    { kind: 'withdraw-host', host: 'host-a', reason: '主机资格停止' });
  assert.deepEqual(stopped.affected, ['a-bulletin']);
  assert.throws(() => f.put('late-by-a', 'receiver', 46,
    pairedDelivery('late-by-a', pairA, hostA, 46, [pairedReading(pairA, hostA, probe7, 2, 30)])),
  { code: 'host_scope' });
  assert.equal(f.read('verify', { packet: reportA.packet }, 47).status, 'restricted');
  assert.equal(f.read('verify', { packet: reportB.packet }, 47).current, true);
  assert.equal(f.db.verify('auditor').status, 'consistent');
});

test('pairing events replay through an independent archive checkpoint and keep proof readable', (t) => {
  const f = setup(t);
  const hostA = host(f.put, 'host-a', 1);
  const probe7 = probe(f.put, 'p7-proposal', 'p7-proof', 'p7-decide', 'probe-7', 3);
  const pairA = pairing(f.put, ['pa-prop', 'pa-proof', 'pa'], hostA, probe7, 6, { starts: 7 });
  pairCalibration(f.put, 'cal-a', pairA, 9, { starts: 10 });
  f.put('batch-a', 'receiver', 14, pairedDelivery('batch-a', pairA, hostA, 14,
    [pairedReading(pairA, hostA, probe7, 1, 10)]));
  publishBulletin(f, 'archive-bulletin', 24, [{ pairing: 'pa', position: 1 }],
    { starts: at(8), ends: at(24) });
  const checkpoint = f.db.audit('auditor');
  const archive = f.db.archive('auditor', checkpoint.sequence);

  const destination = new Book(':memory:');
  t.after(() => destination.close());
  const restored = destination.restore('auditor', archive, { sequence: checkpoint.sequence, head: checkpoint.head });
  assert.equal(restored.status, 'restored');
  const proof = destination.query('auditor', at(26), { view: 'pairing-proof', args: { pairing: 'pa' } });
  assert.equal(proof.verified, true);
  assert.equal(proof.probeFingerprint, probe7.fingerprint);
  const frame = destination.query('auditor', at(26),
    { view: 'pair-frame-proof', args: { pairing: 'pa', position: 1 } });
  assert.equal(frame.dual, true);
  assert.equal(frame.calibration, 'cal-a');
  const packet = destination.query('auditor', at(26), { view: 'packet', args: { bulletin: 'archive-bulletin' } });
  const checked = destination.query('auditor', at(26), { view: 'verify', args: { packet } });
  assert.equal(checked.current, true);
  assert.equal(destination.verify('auditor').status, 'consistent');
});

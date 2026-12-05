import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { keyPair } from '../lib/proof.mjs';
import { at, calibration, delivery, enroll, gateway, ref, registry, signedReading } from './sample.mjs';
import { hash } from '../lib/shape.mjs';
import {
  host, probe, pairing, pairCalibration, pairedReading, pairedDelivery, pairBrief,
} from './pair-sample.mjs';

const command = fileURLToPath(new URL('../bin/desk.mjs', import.meta.url));
const work = mkdtempSync(join(tmpdir(), 'watershed-pair-acceptance-'));
try {
  const database = join(work, 'pair-demo.sqlite');
  const call = (args, input, code = 0) => {
    const result = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', command, database, ...args],
      { encoding: 'utf8', input: input === undefined ? '' : JSON.stringify(input) });
    assert.equal(result.status, code, result.stderr);
    return JSON.parse(code === 0 ? result.stdout : result.stderr);
  };
  const put = (request, actor, sec, input) => call(['submit', actor, at(sec), request, '-'], input).result;
  const read = (view, args, sec) => call(['query', 'auditor', at(sec), '-'], { view, args });
  call(['init', 'registrar', at(0), 'init', '-'], registry());

  const publish = (id, sec, readings, extra = {}) => {
    const draft = put(id, 'publisher', sec, pairBrief({ readings, ...extra }));
    put('review-' + id, 'inspector', sec + 1, {
      kind: 'review-bulletin', bulletin: id, seal: draft.seal, decision: 'approved',
      note: '独立复核主机与探头双签名及配对归属',
    });
    put('publish-' + id, 'publisher', sec + 2, { kind: 'publish-bulletin', bulletin: id });
    return { draft, packet: read('packet', { bulletin: id }, sec + 2) };
  };

  // Two real hosts share one already-accepted signable probe.
  const hostA = host(put, 'host-a', 1);
  const hostB = host(put, 'host-b', 2);
  const probe7 = probe(put, 'p7-proposal', 'p7-proof', 'p7-decide', 'probe-7', 3);
  const pairA = pairing(put, ['pair-a-proposal', 'pair-a-proof', 'pair-a'], hostA, probe7, 6, { starts: 7 });
  const pairProof = read('pairing-proof', { pairing: 'pair-a' }, 9);
  assert.equal(pairProof.verified, true);
  assert.equal(pairProof.hostFingerprint, hostA.fingerprint);
  assert.equal(pairProof.probeFingerprint, probe7.fingerprint);

  // Calibration recognizes the actual pairing.
  const calA = pairCalibration(put, 'cal-a', pairA, 9, { starts: 10, offset: 5 });
  const batchA = put('batch-a', 'receiver', 14, pairedDelivery('batch-a', pairA, hostA, 14, [
    pairedReading(pairA, hostA, probe7, 1, 10, 6000),
    pairedReading(pairA, hostA, probe7, 2, 11, 6001),
  ]));
  assert.equal(batchA.advanced[0].head, 2);
  assert.deepEqual(batchA.advanced[0].consumed.map((row) => row.quality), ['eligible', 'eligible']);
  assert.equal(read('pair-frame-proof', { pairing: 'pair-a', position: 1 }, 15).calibration, calA.calibration);
  assert.equal(read('pair-batch-proof', { batch: 'batch-a' }, 15).verified, true);

  // The original bulletin references exactly pairing pair-a.
  const oldReport = publish('old-bulletin', 24,
    [{ pairing: 'pair-a', position: 1 }, { pairing: 'pair-a', position: 2 }],
    { starts: at(8), ends: at(24) });
  const oldCheck = read('verify', { packet: oldReport.packet }, 26);
  assert.equal(oldCheck.authentic, true);
  assert.equal(oldCheck.current, true);
  assert.equal(oldCheck.sources[0].pairing, 'pair-a');
  assert.equal(oldCheck.sources[0].dual, true);
  put('ack-old', 'receiver', 27, { kind: 'acknowledge-bulletin', bulletin: 'old-bulletin',
    seal: oldReport.draft.seal, consumer: 'board-old', note: '站点看板实际使用旧通报' });

  // Field swap: retire pair-a, approve the unique new segment pair-b with host-b.
  const retired = put('close-a', 'inspector', 28,
    { kind: 'close-pairing', pairing: 'pair-a', mode: 'retire', reason: '探头 probe-7 轮换到主机 host-b' });
  assert.deepEqual(retired.affected, []);
  const pairB = pairing(put, ['pair-b-proposal', 'pair-b-proof', 'pair-b'], hostB, probe7, 29, { starts: 30 });
  assert.equal(pairB.generation, 2);
  const calB = pairCalibration(put, 'cal-b', pairB, 32,
    { starts: 33, offset: 40, reference: hash('cal-b-pair-b-host-b') });
  const batchB = put('batch-b', 'receiver', 38, pairedDelivery('batch-b', pairB, hostB, 38, [
    pairedReading(pairB, hostB, probe7, 1, 34, 6000),
    pairedReading(pairB, hostB, probe7, 2, 35, 6001),
  ]));
  assert.deepEqual(batchB.advanced[0].consumed.map((row) => row.quality), ['eligible', 'eligible']);
  assert.deepEqual(read('pair-readings', { pairing: 'pair-b' }, 39).items.map((row) => row.corrected), [6040, 6041]);
  assert.equal(read('pair-readings', { pairing: 'pair-b' }, 39).items[0].calibration, calB.calibration);

  // Late signature material formed under the retired pair-a still verifies against pair-a and cal-a.
  const late = put('batch-a-late', 'receiver', 41, pairedDelivery('batch-a-late', pairA, hostA, 40, [
    pairedReading(pairA, hostA, probe7, 3, 12, 6002),
    pairedReading(pairA, hostA, probe7, 4, 13, 6003),
  ]));
  assert.equal(late.advanced[0].head, 4);
  const lateProof = read('pair-frame-proof', { pairing: 'pair-a', position: 3 }, 42);
  assert.equal(lateProof.verified, true);
  assert.equal(lateProof.calibration, calA.calibration);
  assert.equal(lateProof.hostFingerprint, hostA.fingerprint);
  assert.equal(read('pair-batch-proof', { batch: 'batch-a-late' }, 42).verified, true);

  // New bulletin on the swapped pairing.
  const newReport = publish('new-bulletin', 42,
    [{ pairing: 'pair-b', position: 1 }, { pairing: 'pair-b', position: 2 }],
    { starts: at(31), ends: at(42) });
  const newCheck = read('verify', { packet: newReport.packet }, 44);
  assert.equal(newCheck.current, true);
  assert.equal(newCheck.sources[0].pairing, 'pair-b');
  assert.equal(newCheck.sources[0].hostFingerprint, hostB.fingerprint);
  put('ack-new', 'receiver', 45, { kind: 'acknowledge-bulletin', bulletin: 'new-bulletin',
    seal: newReport.draft.seal, consumer: 'board-new', note: '轮换后新通报实际使用' });

  // Corrected re-issue of the old window carrying the late old-segment evidence.
  const corrected = publish('old-corrected', 46, [
    { pairing: 'pair-a', position: 1 }, { pairing: 'pair-a', position: 2 },
    { pairing: 'pair-a', position: 3 }, { pairing: 'pair-a', position: 4 },
  ], { starts: at(8), ends: at(24), predecessor: 'old-bulletin' });
  const oldAgain = read('verify', { packet: oldReport.packet }, 49);
  assert.equal(oldAgain.authentic, true);
  assert.equal(oldAgain.status, 'superseded');
  assert.equal(read('verify', { packet: corrected.packet }, 49).current, true);
  const trace = read('pairing-trace', { bulletin: 'old-corrected' }, 49);
  assert.equal(trace.references[0].pairing.id, 'pair-a');
  assert.equal(trace.references[0].pairing.closureChain[0].mode, 'retire');
  assert.match(trace.references[0].pairing.closureChain[0].reason, /轮换/);
  const traceNew = read('pairing-trace', { bulletin: 'new-bulletin' }, 49);
  assert.equal(traceNew.references[0].pairing.id, 'pair-b');
  assert.equal(traceNew.references[0].pairing.closureChain.length, 0);

  // Unrelated probe on a third host, and a legacy fixed instrument, remain independently usable.
  const hostC = host(put, 'host-c', 50);
  const probe8 = probe(put, 'p8-proposal', 'p8-proof', 'p8-decide', 'probe-8', 51);
  const pairC = pairing(put, ['pair-c-proposal', 'pair-c-proof', 'pair-c'], hostC, probe8, 54, { starts: 55 });
  pairCalibration(put, 'cal-c', pairC, 57, { starts: 58, reference: hash('cal-c-pair-c') });
  put('batch-c', 'receiver', 60, pairedDelivery('batch-c', pairC, hostC, 60,
    [pairedReading(pairC, hostC, probe8, 1, 58, 5000)]));
  const cReport = publish('c-bulletin', 62, [{ pairing: 'pair-c', position: 1 }],
    { starts: at(56), ends: at(62) });

  const cabinet = gateway(put, 'cab-fixed', 'pool', 65);
  const fixed = enroll(put, 'fixed-meter', 'meter', 66, { key: keyPair() });
  put('cal-fixed', 'inspector', 69, calibration(fixed, { starts: at(70), ends: at(500) }));
  put('batch-fixed', 'receiver', 72, delivery('batch-fixed', cabinet, 72,
    [signedReading(fixed, cabinet, 1, 71, 5000)]));
  const fixedReport = publish('fixed-bulletin', 74, [ref(fixed, 1)],
    { starts: at(68), ends: at(74) });

  // Source doubt on the designated pair-a usage segment blocks only its dependent publications.
  const suspect = put('suspect-a', 'inspector', 80, {
    kind: 'close-pairing', pairing: 'pair-a', mode: 'suspect', reason: '核查 probe-7 在 pair-a 指定使用段的来源疑问',
  });
  assert.deepEqual(suspect.affected.sort(), ['old-bulletin', 'old-corrected']);
  assert.equal(read('verify', { packet: oldReport.packet }, 81).status, 'restricted');
  assert.equal(read('verify', { packet: corrected.packet }, 81).status, 'restricted');
  assert.equal(read('verify', { packet: newReport.packet }, 81).current, true);
  assert.equal(read('verify', { packet: cReport.packet }, 81).current, true);
  assert.equal(read('verify', { packet: fixedReport.packet }, 81).current, true);
  const impact = read('impact', { kind: 'pairing', id: 'pair-a' }, 81);
  assert.deepEqual(impact.items.map((row) => row.id).sort(), ['old-bulletin', 'old-corrected']);
  assert.equal(impact.observations, 4);

  const state = call(['verify-state', 'auditor']);
  assert.equal(state.status, 'consistent', JSON.stringify(state.problems));
  const complete = call(['audit', 'auditor']);
  assert.equal(complete.status, 'verified');
  console.log(JSON.stringify({
    pairings: 3, probes: 2, hosts: 3,
    oldBulletin: oldAgain.status, correctedCurrent: read('verify', { packet: corrected.packet }, 81).status,
    newBulletinCurrent: read('verify', { packet: newReport.packet }, 81).current,
    unrelatedPairCurrent: read('verify', { packet: cReport.packet }, 81).current,
    legacyFixedCurrent: read('verify', { packet: fixedReport.packet }, 81).current,
    lateOldHead: late.advanced[0].head, events: complete.sequence,
  }));
} finally {
  rmSync(work, { recursive: true, force: true });
}

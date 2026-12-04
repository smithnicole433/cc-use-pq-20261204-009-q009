import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { at, brief, calibration, delivery, enroll, gateway, ref, registry, signedReading } from './sample.mjs';

const command = fileURLToPath(new URL('../bin/desk.mjs', import.meta.url));
const work = mkdtempSync(join(tmpdir(), 'watershed-acceptance-'));
try {
  const database = join(work, 'demo.sqlite');
  const call = (args, input, code = 0) => {
    const result = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', command, database, ...args],
      { encoding: 'utf8', input: input === undefined ? '' : JSON.stringify(input) });
    assert.equal(result.status, code, result.stderr);
    return JSON.parse(code === 0 ? result.stdout : result.stderr);
  };
  const put = (request, actor, sec, input) => call(['submit', actor, at(sec), request, '-'], input).result;
  const read = (view, args, sec) => call(['query', 'auditor', at(sec), '-'], { view, args });
  call(['init', 'registrar', at(0), 'init', '-'], registry());
  const cabinet = gateway(put, 'north-desk', 'pool');
  const inst = enroll(put, 'oxygen-1', 'meter');
  put('calibration', 'inspector', 7, calibration(inst));
  assert.equal(read('installation-proof', { installation: inst.installation }, 7).verified, true);
  const ahead = signedReading(inst, cabinet, 2, 13);
  const later = put('second-first', 'receiver', 14, delivery('second-first', cabinet, 14, [ahead]));
  assert.equal(later.advanced[0].head, 0);
  const first = signedReading(inst, cabinet, 1, 11);
  const received = put('earlier-second', 'receiver', 15, delivery('earlier-second', cabinet, 15, [first]));
  assert.equal(received.advanced[0].head, 2);
  assert.ok(received.advanced[0].consumed.every((row) => row.quality === 'eligible'));
  const proposal = put('morning', 'publisher', 24, brief({ readings: [ref(inst, 1), ref(inst, 2)] }));
  put('approval', 'inspector', 25, { kind: 'review-bulletin', bulletin: proposal.bulletin,
    seal: proposal.seal, decision: 'approved', note: '已核查读数及签名归属' });
  put('posted', 'publisher', 26, { kind: 'publish-bulletin', bulletin: proposal.bulletin });
  const packet = read('packet', { bulletin: proposal.bulletin }, 26);
  put('received', 'receiver', 27, { kind: 'acknowledge-bulletin', bulletin: proposal.bulletin,
    seal: proposal.seal, consumer: 'teaching-board', note: '记录实际使用' });
  const checkpoint = call(['audit', 'auditor']);
  const stopping = put('recalled', 'registrar', 28, { kind: 'withdraw-gateway', gateway: cabinet.gateway, reason: '停止该柜资格' });
  assert.deepEqual(stopping.affected, [proposal.bulletin]);
  const historical = read('verify-receipt', { packet, consumer: 'teaching-board' }, 29);
  assert.equal(historical.authentic, true);
  assert.equal(historical.followupRequired, true);
  assert.equal(historical.current, false);
  const old = call(['as-of', 'auditor', String(checkpoint.sequence), at(27), '-'], { view: 'verify', args: { packet } });
  assert.equal(old.answer.current, true);
  assert.equal(call(['verify-state', 'auditor']).status, 'consistent');
  const complete = call(['audit', 'auditor']);
  assert.equal(complete.status, 'verified');
  console.log(JSON.stringify({ assembled: received.advanced[0].head, qualified: proposal.count,
    restricted: stopping.affected.length, followup: historical.followupRequired,
    historical: historical.authentic, events: complete.sequence }));
} finally {
  rmSync(work, { recursive: true, force: true });
}

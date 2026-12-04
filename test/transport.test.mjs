import assert from 'node:assert/strict';
import { test } from 'node:test';
import { at, delivery, signedReading } from '../demo/sample.mjs';
import { seal } from '../lib/proof.mjs';
import { setup } from './support.mjs';

test('double signature and location checks roll back a mixed invalid collection', (t) => {
  const f = setup(t);
  const cabinet = f.connect();
  const other = f.connect('south', 'inlet', 2);
  const meter = f.bind();
  f.calibrate(meter);
  const good = signedReading(meter, cabinet, 1, 10);
  const wrongRoom = signedReading(meter, cabinet, 2, 11, 6000, { site: 'inlet' });
  assert.throws(() => f.receive('bundle', cabinet, 13, [good, wrongRoom]), { code: 'observation_binding' });
  const wrongDevice = signedReading(meter, cabinet, 2, 11);
  wrongDevice.signature = good.signature;
  assert.throws(() => f.receive('bundle', cabinet, 13, [good, wrongDevice]), { code: 'signature' });
  const wrongCabinet = delivery('bundle', cabinet, 13, [good]);
  wrongCabinet.packet.signature = seal(other.priv, 'transport', cabinet.gateway, wrongCabinet.packet.body).signature;
  assert.throws(() => f.put('bundle', 'receiver', 13, wrongCabinet), { code: 'signature' });
  assert.throws(() => f.receive('bundle', other, 13, [good]), { code: 'observation_binding' });
  assert.throws(() => f.receive('bundle', cabinet, 13, [good], { site: 'inlet' }), { code: 'gateway_scope' });
  assert.equal(f.read('readings', { installation: meter.installation }, 13).items.length, 0);
  assert.equal(f.receive('bundle', cabinet, 13, [good]).advanced[0].head, 1);
});

test('later arrivals wait without consuming positions until the real prefix closes', (t) => {
  const f = setup(t);
  const { cabinet, meter } = f.basic();
  const second = signedReading(meter, cabinet, 2, 13);
  const third = signedReading(meter, cabinet, 3, 16);
  const delayed = f.receive('ahead', cabinet, 17, [third, second]);
  assert.equal(delayed.advanced[0].head, 0);
  assert.deepEqual(f.read('gaps', { installation: meter.installation }, 17).slots, [1]);
  assert.equal(f.read('backlog', { site: 'pool' }, 17).items[0].pending, 2);
  const inquiry = f.put('inquiry', 'inspector', 18, { kind: 'investigate-gap', installation: meter.installation,
    from: 1, to: 1, reason: '等待前一笔' });
  const close = { kind: 'close-gap', investigation: inquiry.id, note: '核对真实缺位的决定' };
  assert.throws(() => f.put('cannot-close', 'auditor', 18, close), { code: 'gap_close' });
  const earlier = signedReading(meter, cabinet, 1, 10);
  const drained = f.receive('arrived', cabinet, 19, [earlier]);
  assert.deepEqual(drained.advanced[0].consumed.map((row) => row.position), [1, 2, 3]);
  assert.throws(() => f.put('cannot-self', 'inspector', 19, close), { code: 'gap_close' });
  assert.equal(f.put('closed', 'auditor', 19, close).disposition, 'received');
  const proof = f.read('batch-proof', { batch: 'ahead' }, 19);
  assert.equal(proof.verified, true);
  assert.deepEqual(proof.outcomes.map((row) => row.phase), ['accepted', 'accepted']);
  assert.deepEqual(f.read('backlog', { site: 'pool' }, 19).items, []);
});

test('retries preserve original request and positional receipts while conflicting bytes fail', (t) => {
  const f = setup(t);
  const { cabinet, meter } = f.basic();
  const first = signedReading(meter, cabinet, 1, 12);
  const batch = delivery('first', cabinet, 13, [first]);
  const accepted = f.submit('first', 'receiver', 13, batch);
  const repeated = f.submit('first', 'receiver', 15, batch);
  assert.deepEqual(repeated, { ...accepted, repeat: true });
  assert.throws(() => f.put('first', 'publisher', 15, batch), { code: 'request_collision' });
  assert.throws(() => f.put('wrong-id', 'receiver', 15, batch), { code: 'batch_identity' });
  const duplicate = f.receive('re-signed', cabinet, 15, [first]);
  assert.equal(duplicate.duplicates, 1);
  assert.deepEqual(duplicate.saved, []);
  assert.equal(f.read('batch-proof', { batch: 're-signed' }, 15).outcomes[0].firstReceipt, 'first');
  assert.throws(() => f.receive('duplicate-input', cabinet, 15, [first, first]), { code: 'duplicate' });
  assert.throws(() => f.receive('conflict', cabinet, 15, [signedReading(meter, cabinet, 1, 12, 6002)]),
    { code: 'position_conflict' });
  assert.throws(() => f.receive('beyond-gap', cabinet, 15, [signedReading(meter, cabinet, 28, 14)]), { code: 'observation_gap' });
  assert.equal(f.read('readings', { installation: meter.installation }, 15).items[0].batch, 'first');
  assert.equal(f.db.verify('auditor').status, 'consistent');
});

test('a delayed reading with a decreasing field clock is isolated but does not block the next legitimate frame', (t) => {
  const f = setup(t);
  const { cabinet, meter } = f.basic();
  const stale = signedReading(meter, cabinet, 2, 9);
  const next = signedReading(meter, cabinet, 3, 15);
  f.receive('delayed', cabinet, 16, [next, stale]);
  const first = f.receive('first', cabinet, 17, [signedReading(meter, cabinet, 1, 12)]);
  assert.deepEqual(first.advanced[0].consumed.map(({ phase, quality }) => [phase, quality]), [
    ['accepted', 'eligible'], ['quarantined', 'observation-order'], ['accepted', 'eligible'],
  ]);
  assert.equal(first.advanced[0].head, 3);
  assert.equal(f.read('readings', { installation: meter.installation }, 17).items[1].disposition, 'unconfirmed');
  assert.equal(f.read('frame-proof', { installation: meter.installation, position: 2 }, 17).observed, Date.parse(at(9)));
  assert.equal(f.db.verify('auditor').status, 'consistent');
});

test('late upload and receipt boundaries use both gateway and observation clocks', (t) => {
  const f = setup(t);
  const cab = f.connect('limited', 'pool', 6, undefined, 110);
  const inst = f.bind('seat', 'meter', 6);
  f.calibrate(inst, 9, { starts: at(10) });
  const cases = [
    ['future-sent', 15, [signedReading(inst, cab, 1, 10)], { sent: at(16) }, 'sent_time'],
    ['future-observed', 15, [signedReading(inst, cab, 1, 16)], {}, 'observed_time'],
    ['too-old', 102, [signedReading(inst, cab, 1, 11)], {}, 'observed_time'],
    ['expired', 110, [signedReading(inst, cab, 1, 108)], {}, 'gateway_scope'],
  ];
  for (const [id, sec, frames, details, expected] of cases) {
    assert.throws(() => f.receive(id, cab, sec, frames, details), { code: expected });
  }
  const result = f.receive('right-boundary', cab, 101, [signedReading(inst, cab, 1, 11)]);
  assert.equal(result.saved.length, 1);
  assert.equal(f.read('installation', { installation: inst.installation }, 101).head, 1);
});

test('terminal closure quarantines only pending work under the withdrawn gateway', (t) => {
  const f = setup(t);
  const first = f.connect('cab-a');
  const second = f.connect('cab-b', 'pool', 2);
  const meter = f.bind();
  f.calibrate(meter);
  f.receive('second-by-a', first, 14, [signedReading(meter, first, 2, 12)]);
  f.receive('third-by-b', second, 15, [signedReading(meter, second, 3, 13)]);
  const before = f.read('backlog', { site: 'pool' }, 16);
  assert.equal(before.items[0].pending, 2);
  const recalled = f.put('stop-a', 'registrar', 16,
    { kind: 'withdraw-gateway', gateway: first.gateway, reason: '停止拟定采集渠道' });
  assert.deepEqual(recalled.pending, [{ installation: meter.installation, count: 1, advanced: 0 }]);
  assert.throws(() => f.receive('old-access', first, 17, [signedReading(meter, first, 1, 11)]), { code: 'gateway_scope' });
  const stored = f.receive('resumed', second, 17, [signedReading(meter, second, 1, 11)]);
  assert.deepEqual(stored.advanced[0].consumed.map(({ quality }) => quality), ['eligible', 'gateway-withdrawn', 'eligible']);
  const firstBatch = f.read('batch-proof', { batch: 'second-by-a' }, 17);
  assert.equal(firstBatch.outcomes[0].phase, 'quarantined');
  assert.equal(f.read('batch-proof', { batch: 'third-by-b' }, 18).outcomes[0].phase, 'accepted');
  assert.equal(f.db.verify('auditor').status, 'consistent');
});

test('expired installations must reconcile pending readings before independent closure of gaps', (t) => {
  const f = setup(t);
  const cabinet = f.connect();
  const a = f.bind('short-one', 'meter-a', 3, { ends: 30 });
  const b = f.bind('short-two', 'meter-b', 6, { ends: 31 });
  f.calibrate(a, 9, { starts: at(10), ends: at(30) });
  f.calibrate(b, 9, { starts: at(10), ends: at(31) });
  f.receive('ahead', cabinet, 20, [signedReading(a, cabinet, 2, 12), signedReading(b, cabinet, 2, 13)]);
  f.put('review-gap', 'inspector', 21, { kind: 'investigate-gap', installation: a.installation,
    from: 1, to: 2, reason: '缺少前一项' });
  const finish = { kind: 'close-gap', investigation: 'review-gap', note: '独立核对期满材料' };
  assert.throws(() => f.put('too-early', 'auditor', 31, finish), { code: 'gap_close' });
  const sweep = { kind: 'reconcile-expired', site: 'pool', limit: 1 };
  assert.throws(() => f.put('wrong-role', 'receiver', 31, sweep), { code: 'role_scope' });
  const first = f.put('first', 'inspector', 31, sweep);
  assert.equal(first.next, a.installation);
  assert.deepEqual(first.results.map((row) => row.installation), [a.installation]);
  assert.equal(f.put('finished', 'auditor', 31, finish).disposition, 'installation-elapsed');
  const next = f.put('last', 'inspector', 31, { ...sweep, after: first.next });
  assert.equal(next.next, null);
  assert.deepEqual(next.results.map((row) => row.installation), [b.installation]);
  assert.equal(f.read('readings', { installation: a.installation }, 31).items[0].quality, 'installation-elapsed');
  assert.equal(f.db.verify('auditor').status, 'consistent');
});

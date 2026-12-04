import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { test } from 'node:test';
import { at, delivery, registry, signedReading } from '../demo/sample.mjs';
import { hash } from '../lib/shape.mjs';
import { Book } from '../ledger/book.mjs';
import { verifyState } from '../domain/quality/invariants.mjs';
import { setup } from './support.mjs';

test('initialization for a partial jurisdiction cannot leave any registered state', (t) => {
  const db = new Book(':memory:');
  t.after(() => db.close());
  assert.throws(() => db.initialize('auditor', at(0), 'init', registry()), { code: 'bootstrap' });
  assert.equal(db.state(), null);
  const unready = registry();
  unready.team.find((item) => item.id === 'receiver').sites = ['inlet'];
  assert.throws(() => db.initialize('registrar', at(0), 'init', unready), { code: 'site_roles' });
  assert.equal(db.tail(), undefined);
  const original = db.initialize('registrar', at(0), 'init', registry());
  assert.equal(original.sequence, 1);
  assert.equal(db.audit('auditor').status, 'verified');
  assert.throws(() => db.audit('inlet-audit'), { code: 'global_audit' });
});

test('checkpoint restore independently verifies effects and preserves replayed signed evidence', (t) => {
  const f = setup(t);
  const destination = new Book(':memory:');
  t.after(() => destination.close());
  const { item, packet, cabinet } = f.report();
  f.ack(item, 'receipt', 27);
  const before = f.db.audit('auditor');
  const { sequence, head } = before;
  const data = f.db.archive('auditor', sequence);
  assert.throws(() => destination.restore('auditor', data, { sequence, head: '1'.repeat(64) }), { code: 'archive_anchor' });
  assert.equal(destination.state(), null);
  assert.throws(() => destination.restore('inlet-audit', data, { sequence, head }), { code: 'global_audit' });
  assert.equal(destination.state(), null);
  const altered = structuredClone(data);
  altered.events.at(-1).result.consumer = 'other';
  const { head: _, ...body } = altered.events.at(-1);
  altered.events.at(-1).head = hash(body);
  assert.throws(() => destination.restore('auditor', altered, { sequence, head: altered.events.at(-1).head }),
    { code: 'event_result' });
  assert.deepEqual(destination.restore('auditor', data, { sequence, head }), { sequence, head, status: 'restored' });
  assert.equal(destination.query('auditor', at(27), { view: 'verify-receipt', args: { packet, consumer: 'classroom' } }).activeUse, true);
  const incoming = { kind: 'withdraw-gateway', gateway: cabinet.gateway, reason: '收回该采集柜资格' };
  const left = f.submit('withdraw', 'registrar', 30, incoming);
  const restored = destination.submit('registrar', at(30), 'withdraw', incoming);
  assert.deepEqual(left.result, restored.result);
  assert.deepEqual(destination.state(), f.db.state());
  assert.throws(() => destination.restore('auditor', data, { sequence, head }), { code: 'restore_nonempty' });
});

test('rebuild uses original events and differentiates corrupted projection and corrupted source', (t) => {
  const f = setup(t);
  f.report();
  const before = f.db.audit('auditor');
  const events = f.db.records('auditor', before.sequence - 2, 1);
  assert.equal(events.next, before.sequence - 1);
  assert.equal(events.items[0].kind, 'review-bulletin');
  assert.throws(() => f.db.records('receiver', 0, 20), { code: 'role_scope' });
  f.db.db.exec("UPDATE material SET state='{}'");
  assert.throws(() => f.db.state(), { code: 'projection_hash' });
  assert.equal(f.db.audit('auditor').status, 'state-differs');
  assert.equal(f.db.audit('auditor', true).status, 'rebuilt');
  assert.deepEqual(f.db.audit('auditor'), before);
  f.db.db.prepare('UPDATE event SET head=? WHERE sequence=?').run('0'.repeat(64), before.sequence - 1);
  assert.throws(() => f.db.audit('auditor', true), { code: 'event_index' });
});

test('state verification detects impossible promoted prefixes and malformed receipt evidence', (t) => {
  const f = setup(t);
  const { meter, item } = f.report();
  f.ack(item, 'used', 27);
  const state = f.db.state();
  assert.equal(verifyState(state, 'auditor').status, 'consistent');
  state.installations[meter.installation].head = 1;
  state.receipts[item.bulletin + ':classroom'].seal = hash('伪造摘要');
  const report = verifyState(state, 'auditor');
  assert.deepEqual(report.problems, [
    { section: 'installation', id: meter.installation, code: 'accepted_after_gap' },
    { section: 'receipt', id: 'used', code: 'receipt_lineage' },
  ]);
});

test('two CLI processes cannot allocate the same instrument position to different packets', async (t) => {
  const base = mkdtempSync(join(tmpdir(), 'watershed-race-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const path = join(base, 'ledger.sqlite');
  const f = setup(null, path);
  const { cabinet, meter } = f.basic();
  f.db.close();
  const bin = fileURLToPath(new URL('../bin/desk.mjs', import.meta.url));
  const run = promisify(execFile);
  async function receive(id, value) {
    const input = join(base, id + '.json');
    writeFileSync(input, JSON.stringify(delivery(id, cabinet, 15, [signedReading(meter, cabinet, 1, 14, value)])));
    try {
      const { stdout } = await run(process.execPath,
        ['--disable-warning=ExperimentalWarning', bin, path, 'submit', 'receiver', at(15), id, input]);
      return JSON.parse(stdout);
    } catch (error) {
      assert.equal(error.code, 1);
      return JSON.parse(error.stderr);
    }
  }
  const results = await Promise.all([receive('first', 6120), receive('second', 6121)]);
  assert.equal(results.filter((row) => row.result).length, 1);
  assert.equal(results.find((row) => row.code)?.code, 'position_conflict');
  const latest = new Book(path);
  try {
    const sheet = latest.query('auditor', at(15), { view: 'readings', args: { installation: meter.installation } });
    assert.equal(sheet.items.length, 1);
    assert.equal(sheet.items[0].batch, results.find((row) => row.result).result.batch);
    assert.equal(latest.audit('auditor').status, 'verified');
  } finally {
    latest.close();
  }
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { at, calibration, proposal, signedReading } from '../demo/sample.mjs';
import { keyPair, seal } from '../lib/proof.mjs';
import { hash } from '../lib/shape.mjs';
import { setup } from './support.mjs';

test('enrollment binds the instrument key, challenge, location and independent inspection', (t) => {
  const f = setup(t);
  const key = keyPair();
  const want = proposal('meter', { key });
  assert.throws(() => f.put('wrong-role', 'inspector', 3, want), { code: 'role_scope' });
  const request = f.put('register', 'installer', 3, want);
  const decide = { kind: 'decide-installation', proposal: request.proposal, decision: 'accept', note: '独立验收' };
  assert.throws(() => f.put('without-proof', 'inspector', 4, decide), { code: 'enrollment_review' });
  const stamp = { kind: 'prove-installation', proposal: request.proposal,
    envelope: seal(key.priv, 'enrollment', request.instrument, request) };
  const moved = { ...request, site: 'inlet' };
  assert.throws(() => f.put('other-place', 'installer', 4, { ...stamp,
    envelope: seal(key.priv, 'enrollment', request.instrument, moved) }), { code: 'enrollment_binding' });
  assert.throws(() => f.put('bad-key', 'installer', 4, { ...stamp,
    envelope: seal(keyPair().priv, 'enrollment', request.instrument, request) }), { code: 'signature' });
  assert.throws(() => f.put('bad-domain', 'installer', 4, { ...stamp,
    envelope: seal(key.priv, 'reading', request.instrument, request) }), { code: 'signature' });
  assert.equal(f.put('proof', 'installer', 4, stamp).status, 'proved');
  assert.throws(() => f.put('elsewhere', 'inlet-inspector', 5, decide), { code: 'role_scope' });
  const first = f.put('install', 'inspector', 5, decide);
  const verify = f.read('installation-proof', { installation: first.installation }, 5);
  assert.equal(verify.verified, true);
  assert.equal(verify.proofAt, Date.parse(at(4)));
  assert.equal(verify.inspector, 'inspector');
  assert.equal(f.read('applications', { site: 'pool' }, 5).items[0].status, 'accepted');
  assert.equal(f.db.verify('auditor').status, 'consistent');
});

test('the same key or physical serial cannot silently identify another installation', (t) => {
  const f = setup(t);
  const key = keyPair();
  f.connect('cabinet', 'pool', 1, key);
  assert.throws(() => f.put('key-used', 'installer', 3, proposal('meter', { key })), { code: 'key_used' });
  const first = f.bind();
  const sameSerial = proposal('different', { key: keyPair(), serial: 'meter-serial', starts: 8 });
  assert.throws(() => f.put('serial-busy', 'installer', 7, sameSerial), { code: 'serial_used' });
  const badPrior = proposal('meter', { key: keyPair(), starts: 10, prior: 'not-the-current' });
  assert.throws(() => f.put('unknown-prior', 'installer', 7, badPrior), { code: 'prior_installation' });
  const sameThing = proposal('meter', { key: keyPair(), starts: 10, prior: first.installation, serial: 'different' });
  assert.throws(() => f.put('wrong-serial', 'installer', 7, sameThing), { code: 'prior_installation' });
  assert.equal(f.read('gateways', { site: 'pool' }, 7).items[0].available, true);
});

test('replacement preserves installation custody and rejects the retired meter signature', (t) => {
  const f = setup(t);
  const { cabinet, meter } = f.basic();
  const replacement = keyPair();
  const prospective = f.put('move', 'installer', 10, proposal('meter', {
    key: replacement, starts: 12, prior: meter.installation, site: 'inlet',
  }));
  f.put('replacement-proof', 'installer', 11, { kind: 'prove-installation', proposal: prospective.proposal,
    envelope: seal(replacement.priv, 'enrollment', meter.instrument, prospective) });
  const approved = { kind: 'decide-installation', proposal: prospective.proposal, decision: 'accept', note: '换装独立复核' };
  assert.throws(() => f.put('both-live', 'inspector', 12, approved), { code: 'installation_overlap' });
  const first = signedReading(meter, cabinet, 1, 11);
  f.receive('still-live', cabinet, 12, [first]);
  f.put('stopped', 'inspector', 13, { kind: 'close-installation', installation: meter.installation, mode: 'retire', reason: '按计划换装' });
  const newOne = f.put('moved', 'inspector', 13, approved);
  assert.equal(newOne.generation, 2);
  assert.equal(f.read('installation', { installation: meter.installation }, 13).current, false);
  assert.equal(f.read('installation', { installation: newOne.installation }, 13).current, true);
  assert.equal(f.read('readings', { installation: meter.installation }, 13).items[0].disposition, 'eligible');
  assert.throws(() => f.receive('new-old-data', cabinet, 14, [signedReading(meter, cabinet, 2, 13)]), { code: 'installation_inactive' });
  const onlyInlet = f.read('custody', { instrument: meter.instrument }, 14, 'inlet-audit').items;
  assert.equal(onlyInlet.length, 1);
  assert.equal(onlyInlet[0].id, newOne.installation);
  assert.equal(f.read('custody', { instrument: meter.instrument }, 14).items.length, 2);
});

test('calibration is point-bound, effective on half-open windows, and keeps observed units', (t) => {
  const f = setup(t);
  const cabinet = f.connect();
  const meter = f.bind();
  const first = f.calibrate(meter, 7, { lower: 1000, upper: 8000, ends: at(15), offset: -10 });
  const overlap = calibration(meter, { starts: at(14), ends: at(30), reference: hash('overlap') });
  assert.throws(() => f.put('overlap', 'inspector', 7, overlap), { code: 'calibration_window' });
  assert.throws(() => f.put('different', 'inlet-inspector', 8, overlap), { code: 'role_scope' });
  const second = f.calibrate(meter, 8, { starts: at(15), ends: at(30), lower: 1000, upper: 8000, offset: 40,
    reference: hash('correct second calibration') }, 'second');
  f.receive('bundle', cabinet, 20, [
    signedReading(meter, cabinet, 1, 8, 1010), signedReading(meter, cabinet, 2, 14, 1009), signedReading(meter, cabinet, 3, 15, 1000),
  ]);
  const rows = f.read('readings', { installation: meter.installation }, 20).items;
  assert.deepEqual(rows.map((row) => row.calibration), [first.calibration, first.calibration, second.calibration]);
  assert.deepEqual(rows.map((row) => row.corrected), [1000, 999, 1040]);
  assert.deepEqual(rows.map((row) => row.disposition), ['eligible', 'outside-range', 'eligible']);
  assert.equal(f.read('frame-proof', { installation: meter.installation, position: 3 }, 20).disposition, 'eligible');
});

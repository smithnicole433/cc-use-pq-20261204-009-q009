import { Book } from '../ledger/book.mjs';
import { at, brief, calibration, delivery, enroll, gateway, ref, registry, signedReading } from '../demo/sample.mjs';

export function setup(t, path = ':memory:') {
  const db = new Book(path);
  if (t) t.after(() => db.close());
  db.initialize('registrar', at(0), 'init', registry());
  const submit = (id, who, sec, item) => db.submit(who, at(sec), id, item);
  const put = (id, who, sec, item) => submit(id, who, sec, item).result;
  const read = (view, args, sec, who = 'auditor') => db.query(who, at(sec), { view, args });
  const connect = (id = 'cabinet', site = 'pool', sec = 1, pair, ends) => gateway(put, id, site, sec, pair, ends);
  const bind = (id = 'meter-1', instrument = 'meter', sec = 3, options) => enroll(put, id, instrument, sec, options);
  const calibrate = (inst, sec = 7, options, key = 'cal-' + inst.installation) => put(key, 'inspector', sec, calibration(inst, options));
  const receive = (id, cabinet, sec, frames, options) => put(id, 'receiver', sec, delivery(id, cabinet, sec, frames, options));
  const draft = (id, sec, readings, extra) => put(id, 'publisher', sec, brief({ readings, ...extra }));
  const approve = (item, sec, by = 'inspector', extra = {}) => put('review-' + item.bulletin, by, sec,
    { kind: 'review-bulletin', bulletin: item.bulletin, seal: item.seal, decision: 'approved', note: '独立复核', ...extra });
  const publish = (item, sec, who = 'publisher') => put('publish-' + item.bulletin, who, sec,
    { kind: 'publish-bulletin', bulletin: item.bulletin });
  const ack = (item, id, sec, consumer = 'classroom') => put(id, 'receiver', sec, {
    kind: 'acknowledge-bulletin', bulletin: item.bulletin, seal: item.seal, consumer, note: '已正式采用',
  });
  function basic() {
    const cabinet = connect();
    const meter = bind();
    const cal = calibrate(meter);
    return { cabinet, meter, cal };
  }
  function report() {
    const { cabinet, meter, cal } = basic();
    receive('batch', cabinet, 20, [signedReading(meter, cabinet, 1, 14), signedReading(meter, cabinet, 2, 17, 6001)]);
    const item = draft('report', 24, [ref(meter, 1), ref(meter, 2)]);
    approve(item, 25);
    publish(item, 26);
    return { cabinet, meter, cal, item, packet: read('packet', { bulletin: item.bulletin }, 26) };
  }
  return { db, submit, put, read, connect, bind, calibrate, receive, draft, approve, publish, ack, basic, report };
}

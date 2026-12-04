import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { canonical, hash, id, integer, object, requireValue, time } from '../lib/shape.mjs';
import { auditAll } from '../domain/asset/sites.mjs';
import { verifyState } from '../domain/quality/invariants.mjs';
import { inspect } from '../domain/views.mjs';
import { acceptEvent, checkArchive, cursor, limit, maxArchiveBytes, readEvent } from './chain.mjs';
import { processEvent } from './process.mjs';

const schema = [
  'CREATE TABLE IF NOT EXISTS event(sequence INTEGER PRIMARY KEY, request TEXT NOT NULL UNIQUE,',
  '  head TEXT NOT NULL UNIQUE, document TEXT NOT NULL CHECK(json_valid(document))) STRICT;',
  'CREATE TABLE IF NOT EXISTS material(slot INTEGER PRIMARY KEY CHECK(slot=1),',
  '  sequence INTEGER NOT NULL REFERENCES event, head TEXT NOT NULL,',
  '  state TEXT NOT NULL CHECK(json_valid(state)), check_hash TEXT NOT NULL) STRICT;',
].join('\n');

export class Book {
  constructor(path) {
    this.db = new DatabaseSync(path);
    try {
      this.db.exec('PRAGMA busy_timeout=6000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;');
      this.db.exec(schema);
    } catch (error) {
      this.close();
      throw error;
    }
  }

  close() {
    this.db.close();
  }

  within(write, action) {
    this.db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
    try {
      const result = action();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  tail() {
    return this.db.prepare('SELECT sequence,head,document FROM event ORDER BY sequence DESC LIMIT 1').get();
  }

  snapshot() {
    return this.db.prepare('SELECT * FROM material WHERE slot=1').get();
  }

  state() {
    const last = this.tail();
    const snapshot = this.snapshot();
    if (!last && !snapshot) return null;
    requireValue(last && snapshot && last.sequence === snapshot.sequence && last.head === snapshot.head,
      'projection_position', '当前状态与流水边界不符');
    const state = JSON.parse(snapshot.state);
    requireValue(hash(state) === snapshot.check_hash && time(readEvent(last).at) === state.now,
      'projection_hash', '当前状态的摘要或时点不符');
    return state;
  }

  insert(event) {
    this.db.prepare('INSERT INTO event VALUES(?,?,?,?)')
      .run(event.sequence, event.request, event.head, canonical(event));
  }

  save(point) {
    this.db.prepare('INSERT INTO material VALUES(1,?,?,?,?) ON CONFLICT(slot) DO UPDATE SET ' +
      'sequence=excluded.sequence,head=excluded.head,state=excluded.state,check_hash=excluded.check_hash')
      .run(point.sequence, point.head, canonical(point.state), hash(point.state));
  }

  submit(actor, at, request, material) {
    id(actor);
    time(at);
    id(request);
    canonical(material);
    return this.within(true, () => {
      const state = this.state();
      const old = this.db.prepare('SELECT document FROM event WHERE request=?').get(request);
      if (old) {
        const event = readEvent(old);
        requireValue(event.actor === actor && canonical(event.material) === canonical(material),
          'request_collision', '请求号曾提交不同材料或人员');
        return { sequence: event.sequence, head: event.head, repeat: true, result: event.result };
      }
      const previous = this.tail() ?? cursor();
      const raw = { sequence: previous.sequence + 1, previous: previous.head, request, actor, at,
        entropy: randomBytes(32).toString('hex'), material };
      const applied = processEvent(state, raw);
      const body = { ...raw, result: applied.result };
      const head = hash(body);
      this.insert({ ...body, head });
      this.save({ sequence: body.sequence, head, state: applied.state });
      return { sequence: body.sequence, head, repeat: false, result: body.result };
    });
  }

  initialize(actor, at, request, body) {
    object(body, ['name', 'sites', 'team']);
    return this.submit(actor, at, request, { ...body, kind: 'initialize' });
  }

  replay(sequence) {
    let known = cursor();
    for (const row of this.db.prepare('SELECT * FROM event WHERE sequence<=? ORDER BY sequence').iterate(sequence)) {
      const event = readEvent(row);
      requireValue(row.head === event.head && row.sequence === event.sequence && row.request === event.request,
        'event_index', '原材料与流水索引不一致');
      known = acceptEvent(known, event);
    }
    requireValue(known.sequence === sequence, 'history_missing', '没有此历史流水位置');
    return known;
  }

  query(actor, at, raw, sequence = null) {
    return this.within(false, () => {
      const point = sequence === null ? { state: this.state() } :
        this.replay(integer(sequence, 1, Number.MAX_SAFE_INTEGER));
      requireValue(point.state, 'initialize', '尚未建立台账');
      if (sequence !== null) auditAll(point.state, actor);
      const answer = inspect(point.state, actor, raw, at);
      return sequence === null ? answer : { sequence, head: point.head, answer };
    });
  }

  audit(actor, rebuild = false) {
    return this.within(rebuild, () => {
      const end = this.tail();
      requireValue(end, 'initialize', '尚未建立台账');
      const point = this.replay(end.sequence);
      auditAll(point.state, actor);
      const saved = this.snapshot();
      const same = saved?.sequence === point.sequence && saved.head === point.head &&
        saved.state === canonical(point.state) && saved.check_hash === hash(point.state);
      if (rebuild && !same) this.save(point);
      return { sequence: point.sequence, head: point.head, status: same ? 'verified' : rebuild ? 'rebuilt' : 'state-differs' };
    });
  }

  archive(actor, sequence) {
    integer(sequence, 1, limit);
    return this.within(false, () => {
      const point = this.replay(sequence);
      auditAll(point.state, actor);
      const events = this.db.prepare('SELECT document FROM event WHERE sequence<=? ORDER BY sequence').all(sequence).map(readEvent);
      const archive = { scheme: 1, events };
      requireValue(Buffer.byteLength(canonical(archive)) <= maxArchiveBytes, 'archive_size', '归档超过大小上限');
      return archive;
    });
  }

  restore(actor, archive, anchor) {
    return this.within(true, () => {
      requireValue(!this.tail() && !this.snapshot(), 'restore_nonempty', '只可恢复到空台账');
      const point = checkArchive(archive, anchor, actor);
      for (const event of archive.events) this.insert(event);
      this.save(point);
      return { sequence: point.sequence, head: point.head, status: 'restored' };
    });
  }

  verify(actor) {
    return this.within(false, () => {
      const state = this.state();
      requireValue(state, 'initialize', '尚未建立台账');
      return verifyState(state, actor);
    });
  }

  records(actor, after, limit) {
    integer(after, 0, Number.MAX_SAFE_INTEGER);
    integer(limit, 1, 120);
    return this.within(false, () => {
      const state = this.state();
      requireValue(state, 'initialize', '尚未建立台账');
      auditAll(state, actor);
      const rows = this.db.prepare('SELECT document FROM event WHERE sequence>? ORDER BY sequence LIMIT ?')
        .all(after, limit + 1).map(readEvent);
      const items = rows.slice(0, limit).map(({ sequence, request, at, actor, material, head }) =>
        ({ sequence, request, at, actor, kind: material.kind, head }));
      return { items, next: rows.length > limit ? items.at(-1).sequence : null };
    });
  }
}

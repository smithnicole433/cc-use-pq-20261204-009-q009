import { constants, closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { resolve } from 'node:path';
import { integer, requireValue } from '../lib/shape.mjs';
import { Book } from '../ledger/book.mjs';
import { maxArchiveBytes } from '../ledger/chain.mjs';

const help = [
  'desk DB init ACTOR UTC REQUEST JSON',
  'desk DB submit ACTOR UTC REQUEST JSON',
  'desk DB query ACTOR UTC JSON',
  'desk DB as-of ACTOR POSITION UTC JSON',
  'desk DB audit ACTOR',
  'desk DB rebuild ACTOR',
  'desk DB verify-state ACTOR',
  'desk DB events ACTOR AFTER LIMIT',
  'desk DB export ACTOR POSITION',
  'desk DB restore ACTOR ARCHIVE.json ANCHOR.json',
].join('\n');

function json(path, limit = 192 * 1024) {
  const stdin = path === '-';
  const file = stdin ? 0 : openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const check = fstatSync(file);
    requireValue(stdin || check.isFile(), 'input_file', '应输入普通文件或标准输入');
    requireValue(!check.isFile() || check.size <= limit, 'input_bytes', '材料超出大小上限');
    const parts = [];
    let bytes = 0;
    while (bytes <= limit) {
      const chunk = Buffer.alloc(Math.min(8192, limit + 1 - bytes));
      const got = readSync(file, chunk, 0, chunk.length, null);
      if (!got) break;
      parts.push(chunk.subarray(0, got));
      bytes += got;
    }
    requireValue(bytes <= limit, 'input_bytes', '材料超出大小上限');
    try {
      return JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(Buffer.concat(parts)));
    } catch {
      requireValue(false, 'input_json', '材料须采用 UTF-8 JSON');
    }
  } finally {
    if (!stdin) closeSync(file);
  }
}

function natural(raw) {
  requireValue(/^\d{1,16}$/.test(raw), 'arguments', '需要数值参数');
  return integer(Number(raw), 0, Number.MAX_SAFE_INTEGER);
}

function count(args, size) {
  requireValue(args.length === size, 'arguments', '参数数量不符，请查看 --help');
}

function main([file, action, actor, ...args]) {
  if (!file || file === '--help') {
    console.log(help);
    return;
  }
  requireValue(action && actor, 'arguments', '需要操作和人员代号');
  process.umask(0o077);
  const book = new Book(resolve(file));
  try {
    let result;
    switch (action) {
      case 'init':
      case 'submit': {
        count(args, 3);
        const raw = json(args[2]);
        requireValue(action === 'init' || raw?.kind !== 'initialize', 'operation', '名册使用 init');
        result = action === 'init' ? book.initialize(actor, args[0], args[1], raw) : book.submit(actor, args[0], args[1], raw);
        break;
      }
      case 'query':
        count(args, 2);
        result = book.query(actor, args[0], json(args[1]));
        break;
      case 'as-of':
        count(args, 3);
        result = book.query(actor, args[1], json(args[2]), natural(args[0]));
        break;
      case 'audit':
      case 'rebuild':
        count(args, 0);
        result = book.audit(actor, action === 'rebuild');
        break;
      case 'verify-state':
        count(args, 0);
        result = book.verify(actor);
        break;
      case 'events':
        count(args, 2);
        result = book.records(actor, natural(args[0]), natural(args[1]));
        break;
      case 'export':
        count(args, 1);
        result = book.archive(actor, natural(args[0]));
        break;
      case 'restore':
        count(args, 2);
        requireValue(args.some((arg) => arg !== '-'), 'arguments', '归档和检查点需要不同输入');
        result = book.restore(actor, json(args[0], maxArchiveBytes), json(args[1], 4096));
        break;
      default:
        requireValue(false, 'arguments', '无此操作');
    }
    console.log(JSON.stringify(result));
    if (['state-differs', 'inconsistent'].includes(result.status)) process.exitCode = 2;
  } finally {
    book.close();
  }
}

try {
  main(process.argv.slice(2));
} catch (error) {
  process.stderr.write(JSON.stringify({ code: error.code ?? 'failed', message: error.message }) + '\n');
  process.exitCode = 1;
}

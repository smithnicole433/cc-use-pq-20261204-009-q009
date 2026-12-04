import { createHash } from 'node:crypto';

export class Rejected extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export function requireValue(ok, code, message) {
  if (!ok) throw new Rejected(code, message);
}

export function object(value, required, optional = []) {
  requireValue(value && Object.getPrototypeOf(value) === Object.prototype, 'object', '需要 JSON 对象');
  const names = new Set([...required, ...optional]);
  requireValue(required.every((name) => Object.hasOwn(value, name)), 'required', '办理材料缺少必填字段');
  requireValue(Object.keys(value).every((name) => names.has(name)), 'unknown_field', '办理材料含有未知字段');
}

export function id(value) {
  requireValue(typeof value === 'string' && /^[a-z][a-z0-9-]{0,47}$/.test(value), 'identifier', '标识需使用规范代号');
  return value;
}

export function digest(value) {
  requireValue(typeof value === 'string' && /^[0-9a-f]{64}$/.test(value), 'digest', '需要小写 SHA-256 摘要');
  return value;
}

export function note(value, max = 200) {
  requireValue(typeof value === 'string' && value.length > 0 && value.length <= max &&
    value.trim() === value && !/[\p{Cc}\p{Cf}\p{Cs}]/u.test(value), 'text', '文本格式不符');
  return value;
}

export function integer(value, min, max) {
  requireValue(Number.isSafeInteger(value) && value >= min && value <= max, 'number', '数值超出范围');
  return value;
}

export function choice(value, allowed) {
  requireValue(allowed.includes(value), 'choice', '选项无效');
  return value;
}

export function time(value) {
  requireValue(typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value),
    'time', '时刻应为带毫秒的 UTC 文本');
  const millis = Date.parse(value);
  requireValue(Number.isFinite(millis) && new Date(millis).toISOString() === value, 'time', '无效 UTC 时间');
  return millis;
}

export function array(value, min, max, parse, identity = null) {
  requireValue(Array.isArray(value) && value.length >= min && value.length <= max, 'count', '条目数量不正确');
  const output = value.map((row) => parse(row));
  if (identity) requireValue(new Set(output.map(identity)).size === output.length, 'duplicate', '条目重复');
  return output;
}

export function ids(value, min, max) {
  return array(value, min, max, id, (entry) => entry).sort();
}

export function own(table, key) {
  return Object.hasOwn(table, key) ? table[key] : undefined;
}

export function lookup(table, key, code, label) {
  const item = own(table, id(key));
  requireValue(item, code, label + '未登记');
  return item;
}

export function canonical(value) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || Number.isSafeInteger(value)) {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  requireValue(value && Object.getPrototypeOf(value) === Object.prototype, 'normalize', '无法规范化 JSON');
  return '{' + Object.keys(value).sort().map((k) => JSON.stringify(k) + ':' + canonical(value[k])).join(',') + '}';
}

export function hash(value) {
  return createHash('sha256').update(canonical(value)).digest('hex');
}

export function b64(value, size) {
  requireValue(typeof value === 'string' && value.length === Math.ceil(size / 3) * 4 &&
    /^[a-zA-Z0-9+/]+={0,2}$/.test(value), 'encoding', '二进制编码不符');
  const output = Buffer.from(value, 'base64');
  requireValue(output.length === size && output.toString('base64') === value, 'encoding', '字节数或规范编码不符');
  return output;
}

export function page(rows, args, max = 100) {
  const after = args.after === undefined ? '' : id(args.after);
  const limit = integer(args.limit ?? 30, 1, max);
  const result = rows.filter((row) => row.id > after)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).slice(0, limit + 1);
  return { items: result.slice(0, limit), next: result.length > limit ? result[limit - 1].id : null };
}

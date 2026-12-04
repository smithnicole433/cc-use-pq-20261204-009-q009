import { bulletinOf, bulletinStatus } from './desk.mjs';
import { codeForReceipt, checkPacket } from './verify.mjs';
import { digest, id, note, object, own, requireValue } from '../../lib/shape.mjs';
import { staff } from '../asset/sites.mjs';

export function acknowledgeBulletin(state, actor, raw, ctx) {
  object(raw, ['kind', 'bulletin', 'seal', 'consumer', 'note']);
  const bulletin = bulletinOf(state, raw.bulletin);
  staff(state, actor, 'receiver', bulletin.site);
  requireValue(bulletinStatus(bulletin) === 'published' && bulletin.seal === digest(raw.seal),
    'receipt_current', '只能签收当前简报的原发行摘要');
  const consumer = id(raw.consumer);
  const receiptKey = codeForReceipt(bulletin.id, consumer);
  requireValue(!own(state.receipts, receiptKey), 'receipt_duplicate', '此接收方已登记实际使用');
  const receipt = { id: ctx.id, bulletin: bulletin.id, seal: bulletin.seal, consumer,
    actor, at: ctx.now, note: note(raw.note), closed: null };
  state.receipts[receiptKey] = receipt;
  return { id: receipt.id, bulletin: bulletin.id, consumer, status: 'received' };
}

export function closeReceipt(state, actor, raw, ctx) {
  object(raw, ['kind', 'bulletin', 'consumer', 'reference', 'note']);
  const bulletin = bulletinOf(state, raw.bulletin);
  staff(state, actor, 'receiver', bulletin.site);
  const consumer = id(raw.consumer);
  const receipt = own(state.receipts, codeForReceipt(bulletin.id, consumer));
  requireValue(receipt && !receipt.closed && bulletinStatus(bulletin) !== 'published',
    'receipt_close', '此简报没有可结清的下游使用');
  const reference = digest(raw.reference);
  requireValue(!Object.values(state.receipts).some((row) => row.closed?.reference === reference),
    'receipt_reference', '下游收尾依据已用');
  receipt.closed = { actor, at: ctx.now, reference, note: note(raw.note) };
  return { id: receipt.id, bulletin: bulletin.id, consumer, status: 'ended' };
}

export function receiptCheck(state, actor, raw) {
  object(raw, ['packet', 'consumer']);
  const result = checkPacket(state, actor, { packet: raw.packet });
  const prior = own(state.receipts, codeForReceipt(result.bulletin, id(raw.consumer)));
  return { ...result, received: prior?.at ?? null, activeUse: prior ? prior.closed === null && result.current : false,
    followupRequired: prior ? prior.closed === null && !result.current : false };
}

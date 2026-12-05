import { checkInstallation } from '../asset/custody.mjs';
import { auditAll, staff } from '../asset/sites.mjs';
import { checkPairing } from '../asset/pairings.mjs';
import { bulletinStatus, eligibleFrame, packetOf } from '../bulletin/desk.mjs';
import { checkPacket, verifyFrame } from '../bulletin/verify.mjs';
import { eligiblePairFrame, verifyPairFrame } from '../pairing/evidence.mjs';
import { own, requireValue } from '../../lib/shape.mjs';

function noteProblem(problems, section, id, visit) {
  try {
    visit();
  } catch (error) {
    if (!error.code) throw error;
    problems.push({ section, id, code: error.code });
  }
}

function verifyInstall(state, install, problems) {
  noteProblem(problems, 'installation', install.id, () => {
    checkInstallation(state, install);
    const frames = state.frames[install.id];
    requireValue(frames, 'frame_table', '缺少观测序号表');
    const ordered = Object.values(frames).sort((a, b) => a.position - b.position);
    let lastAt = null;
    let head = 0;
    for (const row of ordered) {
      requireValue(row.installation === install.id && row.site === install.site, 'frame_owner', '读数归属不同');
      if (row.position === head + 1 && row.phase !== 'pending') head = row.position;
      requireValue(row.position > install.head || row.phase !== 'pending', 'pending_before_head', '已收前缀内仍有待定读数');
      requireValue(row.position <= install.head || row.phase !== 'accepted', 'accepted_after_gap', '断序外出现正式收录读数');
      if (row.phase === 'accepted') {
        requireValue(lastAt === null || row.observed >= lastAt, 'observed_order', '已收录的现场时间倒退');
        lastAt = row.observed;
      }
    }
    requireValue(head === install.head && lastAt === install.highestObservation,
      'head_progress', '前缀或已收录观测末尾不匹配');
    for (const row of ordered) {
      noteProblem(problems, 'reading', install.id + ':' + row.position, () => verifyFrame(state, row));
    }
  });
}

function verifyPairing(state, pairing, problems) {
  noteProblem(problems, 'pairing', pairing.id, () => {
    checkPairing(state, pairing);
    const frames = state.pairFrames[pairing.id];
    requireValue(frames, 'pair_frame_table', '缺少配对观测序号表');
    const ordered = Object.values(frames).sort((a, b) => a.position - b.position);
    let lastAt = null;
    let head = 0;
    for (const row of ordered) {
      requireValue(row.pairing === pairing.id && row.site === pairing.site &&
        row.host === pairing.host && row.probe === pairing.probe, 'pair_frame_owner', '配对读数归属不同');
      if (row.position === head + 1 && row.phase !== 'pending') head = row.position;
      requireValue(row.position > pairing.head || row.phase !== 'pending', 'pending_before_head', '已收前缀内仍有待定配对读数');
      requireValue(row.position <= pairing.head || row.phase !== 'accepted', 'accepted_after_gap', '断序外出现正式收录配对读数');
      if (row.phase === 'accepted') {
        requireValue(lastAt === null || row.observed >= lastAt, 'observed_order', '已收录配对现场时间倒退');
        lastAt = row.observed;
      }
    }
    requireValue(head === pairing.head && lastAt === pairing.highestObservation,
      'pair_head_progress', '配对前缀或已收录观测末尾不匹配');
    for (const row of ordered) {
      noteProblem(problems, 'pair-reading', pairing.id + ':' + row.position, () => verifyPairFrame(state, row));
    }
  });
}

function verifyPublications(state, actor, problems) {
  for (const bulletin of Object.values(state.bulletins)) {
    noteProblem(problems, 'bulletin', bulletin.id, () => {
      if (bulletin.published) checkPacket(state, actor, { packet: packetOf(bulletin) });
      if (bulletinStatus(bulletin) === 'published') {
        requireValue(bulletin.items.every((ref) => {
          const row = ref.pairing ? state.pairFrames[ref.pairing]?.[ref.position] :
            state.frames[ref.installation]?.[ref.position];
          return row && (ref.pairing ? eligiblePairFrame(state, row) : eligibleFrame(state, row)) === 'eligible';
        }), 'bulletin_unsupported', '简报仍引用不合格读数');
      }
      if (bulletin.predecessor && bulletin.published) {
        const former = own(state.bulletins, bulletin.predecessor);
        requireValue(former?.supersession?.by === bulletin.id, 'bulletin_lineage', '更正未指向真实旧版');
      }
    });
  }
  for (const receipt of Object.values(state.receipts)) {
    noteProblem(problems, 'receipt', receipt.id, () => {
      const bulletin = own(state.bulletins, receipt.bulletin);
      requireValue(bulletin?.published && receipt.at >= bulletin.published.at && receipt.seal === bulletin.seal &&
        (!receipt.closed || receipt.closed.at >= receipt.at), 'receipt_lineage', '签收与已发行记录不符');
      staff(state, receipt.actor, 'receiver', bulletin.site);
    });
  }
}

export function verifyState(state, actor) {
  auditAll(state, actor);
  const problems = [];
  for (const install of Object.values(state.installations)) verifyInstall(state, install, problems);
  for (const pairing of Object.values(state.pairings ?? {})) verifyPairing(state, pairing, problems);
  verifyPublications(state, actor, problems);
  return { status: problems.length ? 'inconsistent' : 'consistent', problems,
    installations: Object.keys(state.installations).length,
    pairings: Object.keys(state.pairings ?? {}).length,
    bulletins: Object.keys(state.bulletins).length };
}

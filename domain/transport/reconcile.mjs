import { object, page } from '../../lib/shape.mjs';
import { siteOf, staff } from '../asset/sites.mjs';
import { quarantinePending } from './receive.mjs';
import { missingPositions } from './retention.mjs';

function reasonFor(install, now) {
  if (install.closure) return 'installation-closed';
  if (now >= install.ends) return 'installation-elapsed';
  return null;
}

export function reconcileExpired(state, actor, raw, ctx) {
  object(raw, ['kind', 'site'], ['after', 'limit']);
  const site = siteOf(state, raw.site);
  staff(state, actor, 'inspector', site.id);
  const candidates = [];
  for (const install of Object.values(state.installations)) {
    const reason = reasonFor(install, ctx.now);
    if (install.site !== site.id || !reason) continue;
    const rows = Object.values(state.frames[install.id]).filter((row) => row.phase === 'pending');
    if (rows.length) candidates.push({ id: install.id, reason });
  }
  const selected = page(candidates, raw, 60);
  const results = [];
  for (const { id, reason } of selected.items) {
    results.push(...quarantinePending(state, (row) => row.installation === id, reason));
  }
  return { site: site.id, results, next: selected.next };
}

export function viewerQueue(state, actor, raw, now) {
  object(raw, ['site'], ['after', 'limit']);
  const site = siteOf(state, raw.site);
  staff(state, actor, ['inspector', 'auditor', 'receiver'], site.id);
  const queue = [];
  for (const install of Object.values(state.installations)) {
    if (install.site !== site.id) continue;
    const holes = missingPositions(state, install, 24);
    if (!holes.waiting) continue;
    queue.push({ id: install.id, instrument: install.instrument, endState: reasonFor(install, now), ...holes,
      pending: Object.values(state.frames[install.id]).filter((row) => row.phase === 'pending').length });
  }
  return { site: site.id, queued: queue.length, ...page(queue, raw) };
}


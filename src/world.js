import { validBoard } from './count-line.js';
// The desk supplies lifecycle metadata. Only the Pages index supplies a recipe.
export const project = 'circuit-cookbook';
export const claimUrl = id => 'https://loopfunder.com/help-build/' + project + '?claim=' + encodeURIComponent(id);
export const validId = id => typeof id === 'string' && /^e[0-9]{3}$/.test(id);
export const handle = (value, verified = false) => typeof value === 'string' && /^[~@]?[a-z0-9][a-z0-9-]{0,38}$/i.test(value) && value !== 'unknown'
  ? (verified && !/^[~@]/.test(value) ? '@' + value : value) : '';
// Desk guests keep their tilde. GitHub accounts may be shown with an @.
const account = value => handle(value).replace(/^@/, '').toLowerCase();
export function placed(author, verified = false) {
  const name = handle(author, verified);
  if (!name) return 'Placed · builder unrecorded';
  return !verified && !/^[~@]/.test(name) ? 'Git author · ' + name : 'Placed by ' + name;
}
const states = new Set(['claimed', 'submitted', 'checked', 'agreeing']);

export function marker(row) {
  if (!row) return '';
  if (row.state === 'unconfirmed') return 'Desk availability unconfirmed';
  if (row.state === 'study') return 'Circuit study · no open desk ticket';
  const builder = handle(row.handle);
  if (row.state === 'claimed') return 'Claimed' + (builder ? ' by ' + builder : '');
  if (row.state === 'accepted') return 'Accepted · awaiting published recipe';
  return 'Being checked · ' + row.state + (builder ? ' · ' + builder : '');
}

function briefKey(detail) {
  if (!detail) return '';
  return JSON.stringify([detail.tier,detail.summary,detail.preview,detail.needs,
    detail.effort?.minutes,detail.effort?.model,detail.effort?.why]);
}

export function relativeTime(at, now = Date.now()) {
  const mins = Math.max(0, Math.floor((now - Date.parse(at)) / 60000));
  if (!Number.isFinite(mins)) return 'Date unrecorded';
  if (!mins) return 'Just now';
  if (mins < 60) return mins + 'm ago';
  if (mins < 1440) return Math.floor(mins / 60) + 'h ago';
  return Math.floor(mins / 1440) + 'd ago';
}

export class Drawer {
  index = null;
  cursor = '';
  seq = -1;
  live = new Map();
  accepted = new Map();
  removed = new Map();
  observed = new Map();
  briefs = new Map();
  board = null;
  failures = 0;
  retryAt = 0;

  activity(page) {
    if (!Array.isArray(page?.live) || !Array.isArray(page.events) || typeof page.cursor !== 'string')
      throw Error('Invalid activity');
    this.live = new Map(page.live.filter(r => validId(r?.item_id) && states.has(r.state)).map(r => [r.item_id, r]));
    for (const e of [...page.events].sort((a,b) => a?.seq - b?.seq)) {
      if (!validId(e?.item_id) || !Number.isSafeInteger(e.seq) || e.seq <= this.seq) continue;
      this.seq = e.seq;
      if (e.kind === 'accepted') this.accepted.set(e.item_id, e);
      if (e.kind === 'removed') {
        const old = this.index?.circuits.find(c => c.id === e.item_id);
        this.removed.set(e.item_id, { old, event:e, dated:Number.isSafeInteger(old?.installedAt) });
        this.observed.delete(e.item_id);
        this.accepted.delete(e.item_id);
      }
    }
    this.cursor = page.cursor;
    this.rememberMerged();
  }

  publish(index, now) {
    if (index?.version !== 1 || !Array.isArray(index.circuits)) throw Error('Invalid index');
    if (this.index && !this.index.seedPreview && index.seedPreview) return;
    const previous = new Map(this.index?.circuits.map(c => [c.id, c]));
    for (const c of index.circuits) {
      if (this.index && !previous.has(c.id)) this.observed.set(c.id, new Date(now).toISOString());
      const withdrawal = this.removed.get(c.id);
      if (withdrawal && Number.isSafeInteger(c.installedAt)) withdrawal.dated = true;
      if (withdrawal && !withdrawal.old && !this.accepted.has(c.id)) withdrawal.old = c;
    }
    for (const [id] of previous) {
      if (!index.circuits.some(c => c.id === id)) {
        this.observed.delete(id);
        // A publication can catch up with a removal, before a replacement lands.
        if (!this.removed.has(id)) this.accepted.delete(id);
      }
    }
    for (const [id, withdrawal] of this.removed) {
      if (!index.seedPreview && !index.circuits.some(c => c.id === id)) withdrawal.vacant = true;
    }
    for (const slot of index.slots ?? []) this.briefs.set(slot.id, slot);
    this.index = index;
    this.rememberMerged();
  }

  pieces() {
    return (this.index?.circuits ?? []).filter(c => {
      const withdrawal = this.removed.get(c.id);
      if (!withdrawal) return true;
      const arrival = this.accepted.get(c.id);
      // Git records the adding commit separately for each installation, even for
      // identical wiring from a returning maker. Older Pages responses can arrive
      // after both a vacancy and the latest acceptance.
      const removedAt = Date.parse(withdrawal.event.at);
      if (Number.isSafeInteger(c.installedAt) && Number.isFinite(removedAt)) {
        return c.installedAt * 1000 > removedAt && Boolean(arrival || withdrawal.vacant || withdrawal.confirmedAt === c.installedAt);
      }
      // Older cached indexes have no adding timestamp.
      // A vacancy followed by an undated cache response cannot prove a new installation.
      if (withdrawal.dated || !arrival) return false;
      if (withdrawal.old && JSON.stringify(withdrawal.old) !== JSON.stringify(c)) return true;
      return handle(c.author) && handle(c.author) === handle(arrival.handle) && handle(c.author) !== handle(withdrawal.event.handle);
    });
  }
  availability(reply) {
    if (validBoard(reply, project)) this.boardRead = reply;
    this.board = reply?.project?.slug === project && reply.project.state === 'open' && Array.isArray(reply.items)
      ? new Map(reply.items.filter(row => validId(row?.item_id)).map(row => [row.item_id,row])) : null;
    this.rememberMerged();
  }

  rememberMerged() {
    // The activity cursor may have advanced past an acceptance while Pages
    // and the current board independently identify its installation.
    if (!this.board || !this.removed.size) return;
    for (const c of this.index?.circuits ?? []) {
      const withdrawal = this.removed.get(c.id);
      const row = this.board.get(c.id);
      if (!withdrawal || row?.state !== 'merged' || !account(c.author) || account(row.by) !== account(c.author)) continue;
      const removedAt = Date.parse(withdrawal.event.at);
      if (!Number.isSafeInteger(c.installedAt) || !(c.installedAt * 1000 > removedAt)) continue;
      if (row.merged_at != null && !(Date.parse(row.merged_at) > removedAt)) continue;
      withdrawal.confirmedAt = c.installedAt;
    }
  }

  credit(id) {
    const published = this.index?.circuits.find(c => c.id === id);
    const arrival = this.accepted.get(id);
    const board = this.board?.get(id);
    const publishedAccount = account(published?.author);
    if (!publishedAccount) return board?.by || arrival?.handle;
    return [board?.by, arrival?.handle].find(value => account(value) === publishedAccount);
  }

  status(id) {
    if (this.live.has(id)) return this.live.get(id);
    if (this.accepted.has(id)) return {...this.accepted.get(id),state:'accepted'};
    const slot = this.briefs.get(id);
    if (!slot) return null;
    if (!this.board) return {state:'unconfirmed'};
    const row = this.board.get(id);
    if (!row) return {state:'study'};
    if (row.state === 'taken' || row.live_agents > 0) return {state:'claimed'};
    if (row.state === 'merged') return {state:'accepted'};
    if (['review','submitted'].includes(row.state)) return {state:'submitted'};
    if (row.state !== 'open' || row.live_agents !== 0 || row.slot_path !== 'circuits/' + id + '.json' ||
        row.title !== slot.title || briefKey(row.detail) !== briefKey(slot.detail)) return {state:'unconfirmed'};
    return null;
  }
}

async function json(url, signal, get) {
  const reply = await get(url, { credentials:'omit', cache:'no-store', signal });
  if (!reply.ok) throw Error('Feed unavailable');
  return reply.json();
}
export function deskUrl(action, cursor) {
  const query = new URLSearchParams({action, project});
  if (cursor) query.set('since', cursor);
  return 'https://loopfunder.com/api/desk?' + query;
}

export async function readIndex(signal, get = fetch, initial = true) {
  try { return await json('./circuits/index.json', signal, get); }
  catch (error) {
    if (!initial || signal.aborted) throw error;
    return json('./src/seed-index.json', signal, get);
  }
}
export async function readHistory(get = fetch) {
  try {
    const data = await json(deskUrl('timeline'), AbortSignal.timeout(8000), get);
    if (data.project === project && Array.isArray(data.items)) return data;
  } catch {}
  return null;
}

// A slow cross-origin request never holds up a successful local read.
export async function refresh(drawer, signal, update, get = fetch, now = Date.now()) {
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(9000)]);
  await Promise.all([
    readIndex(bounded, get, !drawer.index || drawer.index.seedPreview).then(index => {
      if (!signal.aborted) { drawer.publish(index, now); update(); }
    }).catch(() => {}),
    now >= drawer.retryAt && Promise.all([json(deskUrl('activity', drawer.cursor), bounded, get),
      json(deskUrl('board'), bounded, get)]).then(([page,board]) => {
      if (signal.aborted) return;
      drawer.activity(page);
      drawer.availability(board);
      drawer.failures = drawer.retryAt = 0;
      update();
    }).catch(() => {
      if (signal.aborted) return;
      drawer.failures++;
      drawer.retryAt = now + Math.min(240000, 15000 * 2 ** Math.min(4, drawer.failures));
      drawer.live.clear();
      drawer.availability(null);
      update();
    }),
  ]);
}

export function watchDrawer(drawer, update) {
  let timer, request;
  const poll = () => {
    if (request) return;
    const current = request = new AbortController();
    refresh(drawer, current.signal, update).finally(() => {
      if (request === current) request = null;
    });
  };
  return enabled => {
    if (enabled && !timer) { timer = setInterval(poll, 15000); poll(); }
    if (!enabled) { clearInterval(timer); timer = null; request?.abort(); request = null; drawer.availability(null); update(); }
  };
}

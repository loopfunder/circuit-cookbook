import { handle, project, validId } from './world.js';

// Each drawer position has a stable cell, independent of filters, scroll and column layout.
const columns = 6;
export function focusPoint(id, x = .5, y = .5) {
  const cell = Number(id.slice(1)) - 1;
  const local = n => Math.max(0, Math.min(.999, n));
  return {slot:id, x:cell % columns + local(x), y:Math.floor(cell / columns) + local(y)};
}
export function visitors(state) {
  if (!state?.enabled || !Array.isArray(state.visitors)) return {count:null, peers:[]};
  const peers = [];
  for (const row of state.visitors.slice(0, 50)) {
    if (!row || (state.selfKey && row.key === state.selfKey) || !Number.isFinite(row.x) || !Number.isFinite(row.y)) continue;
    const x = Math.max(0, Math.min(5.999, row.x)), y = Math.max(0, Math.min(166, row.y));
    const n = Math.floor(y) * columns + Math.floor(x) + 1;
    const id = validId(row.slot) ? row.slot : 'e' + String(n).padStart(3,'0');
    peers.push({id, x:x % 1, y:y % 1, label:handle(row.handle) || 'A visitor'});
  }
  return {count:Number.isSafeInteger(state.count) && state.count >= 0 ? state.count : peers.length, peers};
}

export function mountPresence({draw, load = () => import('https://loopfunder.com/js/world-presence.js')}) {
  let generation = 0, channel, wanted = false, queue = Promise.resolve(), timer, latest, last = -Infinity;
  function flush() {
    timer = null;
    if (!channel || !latest) return;
    const point = latest; latest = null; last = performance.now();
    try { Promise.resolve(channel.move(point)).catch(() => {}); } catch {}
  }
  return {
    enable(next) {
      if (next === wanted) return queue;
      wanted = next;
      const turn = ++generation;
      clearTimeout(timer); timer = null; latest = null; last = -Infinity;
      draw(visitors(null));
      queue = queue.then(async () => {
        if (channel) { const previous = channel; channel = null; await previous.leave(); }
        if (!next || generation !== turn) return;
        const api = await load();
        if (generation !== turn) return;
        const joined = await api.join(project, {onChange:state => {
          if (generation === turn) draw(visitors(state));
        }});
        if (joined === false || joined?.active === false) return;
        channel = typeof joined?.move === 'function' ? joined : api;
        if (generation === turn) flush();
      }).catch(() => {});
      return queue;
    },
    move(point) {
      if (!wanted) return;
      latest = point;
      if (!channel || timer !== null && timer !== undefined) return;
      const delay = 200 - (performance.now() - last);
      if (delay <= 0) flush(); else timer = setTimeout(flush, delay);
    }
  };
}

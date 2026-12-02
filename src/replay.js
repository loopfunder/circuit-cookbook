import { handle, readHistory, validId } from './world.js';

export function planReplay(pieces, history) {
  const rows = (history?.items ?? []).filter(r => validId(r?.item_id) && Number.isFinite(Date.parse(r.accepted_at)));
  const current = new Set(rows.filter(r => !r.removed_at).map(r => r.item_id));
  const retired = new Set(rows.filter(r => r.removed_at).map(r => r.item_id));
  const published = new Map(pieces.map(c => [c.id, c]));
  const steps = [];
  function add(row, remove, time) {
    steps.push({row, remove, time, date:remove ? row.removed_at : row.accepted_at});
  }
  for (const row of rows) {
    add(row, false, Date.parse(row.accepted_at));
    if (Number.isFinite(Date.parse(row.removed_at))) add(row, true, Date.parse(row.removed_at));
  }
  for (const c of pieces) if (!current.has(c.id))
    add({item_id:c.id, title:c.title, handle:c.author, fromGit:true}, false, retired.has(c.id) ? Infinity : -Infinity);
  steps.sort((a,b) => a.time - b.time || a.row.item_id.localeCompare(b.row.item_id));
  return {
    length:steps.length, duration:Math.min(40000, steps.length * 250),
    frame(position) {
      const active = new Map();
      for (const step of steps.slice(0, position)) {
        const id = step.row.item_id;
        if (!step.remove) active.set(id, step.row);
        else if (active.get(id) === step.row) active.delete(id);
      }
      const circuits = [], outlines = [];
      for (const [id, row] of active) {
        if (published.has(id) && !row.removed_at) circuits.push(published.get(id));
        else outlines.push(row);
      }
      const end = position === steps.length;
      return {circuits:end ? pieces : circuits, outlines:end ? [] : outlines, step:steps[position-1], end};
    }
  };
}

export function mountReplay({pieces, render, mode, reduced}) {
  const $ = id => document.getElementById(id);
  const scrub = $('scrubber'), play = $('play'), panel = $('replay-panel');
  let historyRead, active = false, generation = 0, plan, position = 0, elapsed, last, animation, playing;
  const date = new Intl.DateTimeFormat('en', {dateStyle:'medium', timeZone:'UTC'});
  function pause() {
    cancelAnimationFrame(animation);
    playing = false;
    play.textContent = plan && position === plan.length ? 'Play again' : 'Play';
  }
  function seek(next) {
    position = next;
    scrub.value = String(next);
    const frame = plan.frame(next), step = frame.step;
    const credit = handle(step?.row.handle, !step?.row.fromGit);
    const caption = step ? step.row.item_id.toUpperCase() + (step.remove ? ' removed' : ' placed' + (credit ? ' by ' + credit : '')) : 'Before the first placement';
    const when = step?.date ? date.format(new Date(step.date)) + ' UTC' : step ? 'Date unrecorded' : '';
    const count = frame.circuits.length + frame.outlines.length;
    const description = [count + (count === 1 ? ' circuit' : ' circuits'), when, caption].filter(Boolean).join(' · ');
    $('replay-position').textContent = description;
    scrub.setAttribute('aria-valuetext', description);
    render(frame);
  }
  function tick(now) {
    elapsed += Math.max(0, now - last) * Number($('speed').value);
    last = now;
    const next = Math.min(plan.length, Math.floor(elapsed * plan.length / plan.duration));
    if (position !== next) seek(next);
    if (next === plan.length) pause();
    else animation = requestAnimationFrame(tick);
  }
  function start() {
    if (!plan?.length || playing) return;
    if (position === plan.length) seek(0);
    elapsed = plan.duration * position / plan.length;
    last = performance.now();
    playing = true;
    play.textContent = 'Pause';
    animation = requestAnimationFrame(tick);
  }
  async function sync(focus = false) {
    const want = new URL(location.href).searchParams.get('replay') === '1';
    if (want === active) return;
    active = want;
    const turn = ++generation;
    pause();
    plan = null;
    panel.hidden = !want;
    $('replay-link').hidden = want;
    $('happening').hidden = want;
    mode(want);
    if (focus) $(want ? 'back-live' : 'replay-link').focus();
    if (!want) { render(null); return; }
    delete panel.dataset.ready;
    play.disabled = scrub.disabled = true;
    $('replay-position').textContent = 'Loading history…';
    render({circuits:[], outlines:[]});
    const history = await (historyRead ??= readHistory());
    if (generation !== turn) return;
    plan = planReplay(pieces(), history);
    $('history-note').textContent = history?.truncated ? 'Partial desk history' : history ? '' : 'Published order · desk history unavailable';
    scrub.max = String(plan.length);
    play.disabled = scrub.disabled = !plan.length;
    seek(0); pause();
    panel.dataset.ready = 'true';
    if (!document.hidden && !reduced.matches) start();
  }
  function change(enabled) {
    const url = new URL(location.href);
    if (enabled) url.searchParams.set('replay','1'); else url.searchParams.delete('replay');
    history.pushState(null, '', url);
    void sync(true);
  }
  $('replay-link').onclick = e => {
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault(); change(true);
  };
  $('back-live').onclick = () => change(false);
  play.onclick = () => playing ? pause() : start();
  scrub.oninput = () => { if (plan) { seek(scrub.valueAsNumber); pause(); } };
  window.addEventListener('popstate', () => sync());
  reduced.addEventListener('change', () => { if (reduced.matches) pause(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
  return {sync};
}

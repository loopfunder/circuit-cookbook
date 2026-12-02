import { countLine, validBoard } from './count-line.js';
import { COUNT_WORDS, PROJECT, SEED_IDS } from './count-words.js';
import { partNames, responseFor, schematicFor, sparklineFor, valueLabel } from './diagrams.js';

import { Drawer, claimUrl, handle, marker, placed, readIndex, relativeTime, watchDrawer } from './world.js';
import { mountReplay } from './replay.js';
import { focusPoint, mountPresence } from './presence.js';

const byId = (id) => document.getElementById(id);
const labels = { divider: 'Voltage divider', 'low-pass': 'Low-pass target', 'high-pass': 'High-pass target' };
const number = new Intl.NumberFormat('en');
const decimal = new Intl.NumberFormat('en', { maximumFractionDigits: 4 });

function node(tag, content, className) {
  const element = document.createElement(tag);
  if (content !== undefined) element.textContent = content;
  if (className) element.className = className;
  return element;
}

function row(...values) {
  const tr = node('tr');
  for (const [i, value] of values.entries()) {
    const cell = node(i === 0 ? 'th' : 'td', value);
    if (i === 0) cell.scope = 'row';
    tr.append(cell);
  }
  return tr;
}

const authorLabel = author => !handle(author) ? 'Author unrecorded' : /^[~@]/.test(author) ? 'By ' + author : 'Git author · ' + author;
const keyFor = circuit => circuit.key ?? circuit.id;
const edition = circuit => circuit.admission === 'study' ? `${circuit.tier} study`
  : circuit.admission === 'archive' ? 'Founding collection' : circuit.admission;
const STANDING = {showcase: 0, standard: 1, starter: 2};
const standing = circuit => STANDING[circuit.admission] ?? 3;
const byStanding = rows => [...rows].sort((a, b) => standing(a) - standing(b) || keyFor(a).localeCompare(keyFor(b)));
const maker = circuit => circuit.admission === 'study' ? 'Worked example by the cookbook editors' : authorLabel(circuit.author);
const gainLabel = (ppm) => `${number.format(BigInt(ppm))} ppm`;
const frequencyLabel = (omega) => `${number.format(omega)} rad/s`;

function showRecipe(circuit) {
  const { id, title, purpose, author, parts, output, target, stats } = circuit;
  byId('recipe-kind').textContent = `${id.toUpperCase()} / ${labels[target.kind]} · ${edition(circuit)}`;
  byId('recipe-title').textContent = title;
  byId('recipe-purpose').textContent = purpose;
  byId('recipe-author').textContent = maker(circuit);
  byId('recipe-counts').textContent = `${stats.parts} parts · ${stats.nodes} nodes · Output at node ${output}`;
  const neighbours = parts.filter(part => part.a === output || part.b === output);
  const branches = neighbours.map(part => `${valueLabel(part)} to node ${part.a === output ? part.b : part.a}`);
  const signal = target.kind === 'divider'
    ? `With a one-volt input, the unloaded tap sits at ${decimal.format(Number(stats.measurements[0].ppm) / 1000)} mV.`
    : `For a one-volt sinusoid, the output measures ${decimal.format(Number(stats.measurements[0].ppm) / 1000)} mV at the pass point and ${decimal.format(Number(stats.measurements[1].ppm) / 1000)} mV at the stop point.`;
  byId('bench-note').textContent = `Trace node ${output} through its ${neighbours.length} connections (${branches.join(', ')}). ${signal}`;
  byId('schematic').replaceChildren(schematicFor(circuit));
  const chart = responseFor(circuit);
  byId('response').replaceChildren(chart.svg);
  byId('out-node').textContent = `Output · node ${output}`;
  const probe = byId('probe');
  probe.max = circuit.response.length - 1;
  probe.value = Math.floor(circuit.response.length / 2);
  probe.oninput = () => {
    const [omega, ppm] = circuit.response[probe.valueAsNumber];
    const readout = `${frequencyLabel(omega)} · ${decimal.format(ppm / 1000000)} V/V`;
    byId('probe-value').value = readout;
    byId('out-voltage').textContent = `${decimal.format(ppm / 1000000)} V`;
    probe.setAttribute('aria-valuetext', readout);
    chart.probe(probe.valueAsNumber);
  };
  probe.oninput();
  byId('copy-status').textContent = '';
  byId('manual-link').hidden = true;
  byId('copy-link').onclick = async () => {
    const url = new URL(`#${keyFor(circuit)}`, location.href).href;
    try {
      await navigator.clipboard.writeText(url);
      byId('copy-status').textContent = 'Link copied';
    } catch {
      const input = byId('manual-link');
      input.value = url;
      input.hidden = false;
      input.select();
      byId('copy-status').textContent = 'Copy the selected address';
    }
  };
  byId('curve-note').textContent = target.kind === 'divider'
    ? 'A resistive divider has the same gain at every frequency in this ideal model.'
    : stats.corner ? 'The checker verifies the two marked probes and the reference corner. The curve shows sampled gains.'
    : 'Only the two marked frequencies are verified. The curve shows sampled gains between and beyond them.';
  const names = partNames(parts);
  byId('part-rows').replaceChildren(...parts.map((part, i) => row(
    names[i], valueLabel(part), part.type === 'V' ? '1 (+) to 0 (ground)' : `${part.a} to ${part.b}`,
  )));
  const measured = stats.measurements.map(({ ppm }) => gainLabel(ppm));
  const checks = target.kind === 'divider'
    ? [row('DC gain', measured[0], `${number.format(target.min_ppm)}–${gainLabel(target.max_ppm)}`)]
    : [row(`Pass · ${frequencyLabel(target.pass_omega)}`, measured[0], `≥ ${gainLabel(target.pass_min_ppm)}`),
      row(`Stop · ${frequencyLabel(target.stop_omega)}`, measured[1], `≤ ${gainLabel(target.stop_max_ppm)}`)];
  if (stats.corner) checks.push(row('Reference corner', frequencyLabel(stats.corner.low) + ' to ' + frequencyLabel(stats.corner.high), '0.707107 V/V threshold'));
  byId('check-rows').replaceChildren(...checks);
  byId('recipe').hidden = false;
}

function thumbnail(url) {
  const img = node('img', undefined, 'thumbnail');
  img.src = url;
  img.alt = '';
  img.width = 200;
  img.height = 134;
  img.loading = 'lazy';
  return img;
}

function recipeCard(circuit, credit) {
  const card = node('a', undefined, 'card');
  const title = node('strong', circuit.title);
  const type = node('span', circuit.admission === 'study' ? edition(circuit) : labels[circuit.target.kind], 'card-kind');
  const stats = `${circuit.stats.parts} parts · ${circuit.stats.nodes} nodes`;
  const tab = node('span', circuit.id.toUpperCase(), 'card-id');
  const top = node('span', undefined, 'card-top');
  top.append(tab, type);
  const trace = node('span', undefined, 'trace');
  trace.append(sparklineFor(circuit.response));
  const measured = circuit.stats.measurements[0];
  const gain = `${decimal.format(Number(measured.ppm) / 1000000)} V/V`;
  const caption = node('span', undefined, 'mini-readout');
  caption.append(node('small', measured.omega ? `At ${frequencyLabel(measured.omega)}` : 'DC gain'), node('b', gain));
  trace.append(caption);
  card.href = `#${keyFor(circuit)}`;
  card.append(top, title, trace, node('span', stats, 'card-stats'), node('span', maker(circuit), 'card-author'));
  if (circuit.admission !== 'study') {
    card.dataset.spot = circuit.id;
    card.querySelector('.card-author').textContent = placed(credit || circuit.author, Boolean(credit));
  }
  return card;
}

function slotCard(slot, status) {
  const {id,title,detail} = slot;
  const card = node('li', undefined, 'slot');
  card.dataset.spot = id;
  card.dataset.state = status?.state ?? 'open';
  card.id = 'slot-' + id;
  const header = node('div', undefined, 'slot-header');
  const heading = node('div');
  heading.append(node('span', id.toUpperCase() + ' · ' + detail.tier, 'kicker'), node('h3',title));
  header.append(thumbnail(detail.preview), heading);
  const requirements = node('details');
  const list = node('ul');
  for (const need of detail.needs) list.append(node('li',need));
  requirements.append(node('summary','Requirements and effort'), list, node('p',detail.effort.why));
  card.append(header, node('p',detail.summary), node('strong',detail.effort.minutes + ' min · ' + detail.effort.model + ' effort','slot-effort'), requirements);
  if (status) {
    card.tabIndex = 0;
    card.title = marker(status);
    card.append(node('strong',card.title,'builder-mark'));
  } else {
    const link = node('a','Claim this spot','slot-link');
    link.href = claimUrl(id);
    link.setAttribute('aria-label','Claim this spot · ' + title);
    card.append(node('p','How it works — reserve this slot and give its brief to your agent.'), link);
  }
  return card;
}

// Keep focus, disclosed requirements and the bench probe intact on quiet polls.
const versions = new WeakMap();
function reconcile(list, rows, key, signature, build) {
  const old = new Map([...list.children].map(li => [li.dataset.key, li]));
  rows.forEach((row, i) => {
    const id = key(row), version = signature(row);
    let li = old.get(id);
    old.delete(id);
    if (!li || versions.get(li) !== version) {
      const next = build(row);
      next.dataset.key = id;
      versions.set(next,version);
      if (li) {
        const focused = li.contains(document.activeElement);
        if (li.querySelector('details[open]')) next.querySelector('details')?.setAttribute('open','');
        li.replaceWith(next);
        if (focused) (next.querySelector('a') ?? next).focus({preventScroll:true});
      }
      li = next;
    }
    if (list.children[i] !== li) list.insertBefore(li,list.children[i] ?? null);
  });
  for (const li of old.values()) li.remove();
}

function mountDrawer() {
  const drawer = new Drawer();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const people = byId('people'), picker = byId('slot-tier');
  let frame = null, replaying = false, active, selectedData, featured, available = new Map();
  let peers = {count:null, peers:[]}, previousPieces, announcements = new Map();
  people.checked = !reduced.matches;
  function drawPeople() {
    document.querySelectorAll('.visitor-dot').forEach(dot => dot.remove());
    byId('people-count').textContent = peers.count === null ? '' : peers.count + (peers.count === 1 ? ' person here' : ' people here');
    for (const peer of peers.peers) {
      const card = document.querySelector('[data-spot="' + peer.id + '"]');
      if (!card) continue;
      const dot = node('span',undefined,'visitor-dot');
      dot.title = peer.label;
      dot.setAttribute('aria-label',peer.label);
      dot.setAttribute('role','img');
      dot.style.left = (4 + peer.x * 92) + '%';
      dot.style.top = (4 + peer.y * 92) + '%';
      card.append(dot);
    }
  }
  const presence = mountPresence({draw:state => {peers = state; drawPeople();}});
  function sendPoint(event) {
    const card = event.target.closest?.('[data-spot],[data-bench-spot]');
    if (!card) return;
    const box = card.getBoundingClientRect();
    const id = card.dataset.spot ?? card.dataset.benchSpot;
    presence.move(event.type === 'focusin' ? focusPoint(id) : focusPoint(id,(event.clientX-box.left)/box.width,(event.clientY-box.top)/box.height));
  }
  document.addEventListener('focusin',sendPoint);
  document.addEventListener('pointermove',sendPoint);
  function select(focus = false) {
    const hash = location.hash.slice(1);
    const section = ['catalogue','commissions','studies'].includes(hash) || hash.startsWith('slot-');
    const next = available.get(section ? active : hash) ?? featured;
    const bench = byId('recipe');
    if (next && next.admission !== 'study') bench.dataset.benchSpot = next.id;
    else delete bench.dataset.benchSpot;
    if (!next) { bench.hidden = true; active = selectedData = undefined; return; }
    const byline = drawer.credit(next.id);
    const version = JSON.stringify([next,byline]);
    if (selectedData !== version) {
      showRecipe(next);
      if (byline && next.admission !== 'study') byId('recipe-author').textContent = 'By ' + handle(byline,true);
      active = keyFor(next);
      selectedData = version;
    }
    for (const a of document.querySelectorAll('.card')) {
      if (a.hash === '#' + active) a.setAttribute('aria-current','true');
      else a.removeAttribute('aria-current');
    }
    if (focus) { byId('recipe-title').focus(); bench.scrollIntoView(); }
  }
  let focusBench = false;
  document.addEventListener('click', e => {
    const link = e.target.closest('.card,#open-bench');
    if (!link || e.button || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (location.hash === link.hash) select(true);
    else focusBench = true;
  });
  window.addEventListener('hashchange', () => { select(focusBench); focusBench = false; });
  function recipeList(id, rows) {
    reconcile(byId(id), rows, keyFor, c => JSON.stringify([c, drawer.credit(c.id)]), c => {
      const li = node('li');
      li.append(recipeCard(c,drawer.credit(c.id)));
      return li;
    });
  }
  function strip(slots, pieces) {
    const lines = [];
    for (const s of slots) {
      const status = drawer.status(s.id);
      if (status) lines.push({id:s.id, text:s.title + ' · ' + marker(status), at:status.since ?? status.at});
    }
    const arrivals = pieces.map(c => {
      const event = drawer.accepted.get(c.id);
      return {id:c.id, text:c.title + ' · ' + placed(drawer.credit(c.id) || c.author, Boolean(drawer.credit(c.id))), at:event?.at ?? drawer.observed.get(c.id)};
    }).sort((a,b) => (Date.parse(b.at)||0) - (Date.parse(a.at)||0));
    lines.push(...arrivals.slice(0,5));
    const updates = lines.filter(line => announcements.get(line.id) !== line.text).map(line => line.text);
    const next = new Map(lines.map(line => [line.id,line.text]));
    // Removals and reopened slots are not announced: a removed piece simply leaves the list.
    if (updates.length) byId('announcement').textContent = updates.join('. ');
    announcements = next;
    const messages = lines.map(line => ({id:line.id, text:line.text + ' · ' + relativeTime(line.at)}));
    if (!messages.length) messages.push({id:'empty',text:'Waiting for the first arrival.'});
    reconcile(byId('activity-list'),messages,line => line.id,line => line.text,line => node('li',line.text));
  }
  function draw() {
    if (!drawer.index) return;
    const index = drawer.index, live = drawer.pieces(), circuits = frame?.circuits ?? live;
    const studies = replaying ? [] : index.studies ?? [];
    const outlines = frame?.outlines ?? [];
    const collection = [...circuits,...studies];
    available = new Map(collection.map(c => [keyFor(c),c]));
    const ranked = byStanding(circuits);
    featured = ranked.find(c => standing(c) < 2) ?? circuits.find(c => c.target.kind === 'low-pass') ?? collection[0];
    const open = byId('open-bench');
    open.hidden = !featured;
    if (featured && open.hash !== '#' + keyFor(featured)) {
      open.href = '#' + keyFor(featured);
      byId('featured-id').replaceChildren(sparklineFor(featured.response), node('span',featured.id.toUpperCase() + ' / ' + featured.title));
    }
    byId('featured-id').hidden = !featured;
    byId('studies').hidden = !studies.length;
    byId('commissions').hidden = replaying;
    byId('state-panel').hidden = true;
    if (!collection.length && !replaying)
      showState('An empty drawer', 'The first checked circuit will appear here.', 'Browse recipe slots', '#commissions');
    if (!replaying) {
      const line = countLine(live.map(c => c.id), drawer.boardRead, COUNT_WORDS, SEED_IDS, PROJECT).text;
      if (byId('count-line').textContent !== line) byId('count-line').textContent = line;
    }
    const count = circuits.length + outlines.length;
    const label = count + (count === 1 ? ' circuit' : ' circuits');
    if (byId('load-status').textContent !== label) byId('load-status').textContent = label;
    recipeList('cards',replaying ? circuits : ranked);
    recipeList('study-cards',studies);
    reconcile(byId('former-cards'), outlines, r => r.item_id, r => JSON.stringify(r), r => {
      const li = node('li', undefined, 'slot');
      li.append(node('span',r.item_id.toUpperCase(),'kicker'), node('h3',r.title || r.item_id), node('p','Historical outline · ' + placed(r.handle, !r.fromGit)));
      return li;
    });
    if (!replaying) {
      const built = new Set(live.map(c => c.id));
      const slots = [...drawer.briefs.values()].filter(s => !built.has(s.id) && (index.slots?.some(row => row.id === s.id) || drawer.removed.has(s.id)));
      const selected = slots.filter(s => picker.value === 'all' || s.detail.tier === picker.value);
      byId('tier-picker').hidden = false;
      byId('slot-count').textContent = selected.filter(s => !drawer.status(s.id)).length + ' open';
      byId('slot-state').textContent = index.seedPreview ? 'Bundled snapshot · confirm availability at the contribution desk.' : selected.length ? '' : 'No slots in this selection.';
      reconcile(byId('slot-cards'), selected, s => s.id, s => JSON.stringify([s,marker(drawer.status(s.id))]), s => slotCard(s,drawer.status(s.id)));
      strip(slots,live);
      for (const id of built) if (previousPieces && !previousPieces.has(id)) {
        document.querySelector('#cards [data-spot="' + id + '"]')?.classList.add('arrived');
      }
      previousPieces = built;
    }
    select();
    drawPeople();
    document.querySelector('.loading').hidden = true;
  }
  const watch = watchDrawer(drawer,draw);
  function syncPresence() {
    presence.enable(!document.hidden && !replaying && people.checked);
  }
  function syncLive() { watch(!document.hidden && !replaying); syncPresence(); }
  const player = mountReplay({pieces:() => drawer.pieces(), reduced, render:f => {frame = f; draw();}, mode:on => {
    replaying = on; byId('people-control').hidden = on; syncLive();
  }});
  people.onchange = syncPresence;
  reduced.addEventListener('change', () => { people.checked = !reduced.matches; syncPresence(); });
  picker.onchange = draw;
  document.addEventListener('visibilitychange',syncLive);
  window.addEventListener('pagehide',() => {watch(false);presence.enable(false);});
  window.addEventListener('pageshow',e => {if (e.persisted) syncLive();});
  async function init() {
    try { drawer.publish(await readIndex(AbortSignal.timeout(8000)), Date.now()); draw(); }
    catch {
      byId('load-status').textContent = 'The cookbook could not be loaded.';
      document.querySelector('.loading').hidden = true;
      showState('The index is unavailable','Try opening the drawer again.','Reload the index','./');
    }
    await player.sync(); syncLive();
    if (available.has(location.hash.slice(1))) byId('recipe').scrollIntoView();
  }
  void init();
}
function showState(title, note, label, url) {
  byId('state-title').textContent = title;
  byId('state-note').textContent = note;
  byId('state-link').textContent = label;
  byId('state-link').href = url;
  byId('state-panel').hidden = false;
}

const scheme = matchMedia('(prefers-color-scheme: dark)');
let preference;
try { preference = localStorage.getItem('cookbook-theme'); } catch {}
function applyTheme() {
  const theme = preference || (scheme.matches ? 'dark' : 'light');
  document.documentElement.dataset.theme = theme;
  byId('theme').setAttribute('aria-pressed', String(theme === 'dark'));
}
applyTheme();
scheme.addEventListener('change', applyTheme);
byId('theme').onclick = () => {
  preference = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem('cookbook-theme', preference); } catch {}
  applyTheme();
};
mountDrawer();

import { partNames, responseFor, schematicFor, sparklineFor, valueLabel } from './diagrams.js';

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

const authorLabel = (author) => author === 'unknown' ? 'Author unknown' : `By ${author.startsWith('~') ? author : `@${author}`}`;
const keyFor = circuit => circuit.key ?? circuit.id;
const edition = circuit => circuit.admission === 'study' ? `${circuit.tier} study`
  : circuit.admission === 'archive' ? 'Founding collection' : circuit.admission;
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
  byId('check-rows').replaceChildren(...checks);
  byId('recipe').hidden = false;
}

async function loadCookbook() {
  const merged = await fetch('./circuits/index.json');
  const response = merged.status === 404 ? await fetch('./src/seed-index.json') : merged;
  if (!response.ok) throw new Error('The cookbook index could not be loaded.');
  const index = await response.json();
  if (index.version !== 1 || !Array.isArray(index.circuits)) throw new Error('The cookbook index format is invalid.');
  return index;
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

function showSlots(slots, seedPreview) {
  const picker = byId('slot-tier');
  const draw = () => {
    const selected = slots.filter(slot => picker.value === 'all' || slot.detail.tier === picker.value);
    byId('slot-count').textContent = `${selected.length} open`;
    byId('slot-state').textContent = seedPreview
      ? 'These briefs come from the bundled snapshot. Check the contribution desk for current availability.'
      : selected.length ? '' : 'All slots in this selection are filled.';
    const cards = selected.map(({id,title,detail}) => {
      const li = node('li',undefined,'slot');
      const header = node('div',undefined,'slot-header');
      const heading = node('div');
      heading.append(node('span',id.toUpperCase() + ' · ' + detail.tier,'kicker'),node('h3',title));
      header.append(thumbnail(detail.preview),heading);
      const requirements = node('details');
      const list = node('ul');
      for (const need of detail.needs) list.append(node('li',need));
      requirements.append(node('summary','Requirements and effort'), list, node('p',detail.effort.why));
      const link = node('a','Add this piece with your own agent','slot-link');
      link.href = document.querySelector('.contribute').href;
      li.append(header,node('p',detail.summary),node('strong',`${detail.effort.minutes} min · ${detail.effort.model} model`,'slot-effort'),requirements,link);
      return li;
    });
    byId('slot-cards').replaceChildren(...cards);
  };
  byId('tier-picker').hidden = false;
  picker.addEventListener('change', draw);
  draw();
}

async function main() {
  const status = byId('load-status');
  try {
    const {circuits, slots, studies, seedPreview} = await loadCookbook();
    showSlots(slots ?? [], seedPreview ?? true);
    const collection = [...circuits, ...(studies ?? [])];
    byId('studies').hidden = !studies?.length;
    status.textContent = `${circuits.length} ${circuits.length === 1 ? 'circuit' : 'circuits'}`;
    if (!collection.length) {
      status.textContent = 'No recipes yet';
      showState('An empty drawer', 'The first circuit that passes the check will appear here, with its wiring and measurements.', 'Add the first recipe', document.querySelector('.contribute').href);
      return;
    }
    const cards = new Map();
    const data = new Map(collection.map(circuit => [keyFor(circuit), circuit]));
    const featured = circuits.find(circuit => circuit.target.kind === 'low-pass') ?? collection[0];
    const open = byId('open-bench');
    open.href = `#${keyFor(featured)}`;
    open.hidden = false;
    byId('featured-id').append(sparklineFor(featured.response), node('span', `${featured.id.toUpperCase()} / ${featured.title}`));
    let active;
    let focusNext = false;
    const select = () => {
      const hash = location.hash.slice(1);
      const next = data.get(['catalogue', 'commissions', 'studies'].includes(hash) ? active : hash) ?? featured;
      if (active !== keyFor(next)) {
        cards.get(active)?.removeAttribute('aria-current');
        cards.get(keyFor(next)).setAttribute('aria-current', 'true');
        showRecipe(next);
        active = keyFor(next);
      }
      if (focusNext) {
        byId('recipe-title').focus();
        byId('recipe').scrollIntoView();
      }
      focusNext = false;
    };
    const activate = (event) => {
      if (event.button || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      focusNext = true;
      if (location.hash === event.currentTarget.hash) select();
    };
    open.addEventListener('click', activate);
    for (const circuit of collection) {
      const item = node('li');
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
      card.addEventListener('click', activate);
      cards.set(keyFor(circuit), card);
      item.append(card);
      byId(circuit.admission === 'study' ? 'study-cards' : 'cards').append(item);
    }
    select();
    if (data.has(location.hash.slice(1))) byId('recipe').scrollIntoView();
    window.addEventListener('hashchange', select);
  } catch {
    status.textContent = 'The cookbook could not be loaded. Reload to try again.';
    showState('The index is unavailable', 'The recipe data did not load. Try opening the drawer again.', 'Reload the index', './');
  } finally {
    document.querySelector('.loading').hidden = true;
  }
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
main();

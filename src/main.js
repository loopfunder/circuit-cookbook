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
const gainLabel = (ppm) => `${number.format(BigInt(ppm))} ppm`;
const frequencyLabel = (omega) => `${number.format(omega)} rad/s`;

function showRecipe(circuit) {
  const { id, title, purpose, author, parts, output, target, stats } = circuit;
  byId('recipe-kind').textContent = `${id.toUpperCase()} / ${labels[target.kind]}`;
  byId('recipe-title').textContent = title;
  byId('recipe-purpose').textContent = purpose;
  byId('recipe-author').textContent = authorLabel(author);
  byId('recipe-counts').textContent = `${stats.parts} parts · ${stats.nodes} nodes · Output at node ${output}`;
  byId('schematic').replaceChildren(schematicFor(circuit));
  byId('response').replaceChildren(responseFor(circuit));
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
  return index.circuits;
}

async function main() {
  const status = byId('load-status');
  try {
    const circuits = await loadCookbook();
    status.textContent = `${circuits.length} ${circuits.length === 1 ? 'circuit' : 'circuits'}`;
    if (!circuits.length) return;
    const cards = new Map();
    const data = new Map(circuits.map((circuit) => [circuit.id, circuit]));
    let active;
    let focusNext = false;
    const select = () => {
      const hash = location.hash.slice(1);
      const next = data.get(hash) ?? (hash === 'catalogue' ? data.get(active) : undefined) ?? circuits[0];
      if (active !== next.id) {
        cards.get(active)?.removeAttribute('aria-current');
        cards.get(next.id).setAttribute('aria-current', 'true');
        showRecipe(next);
        active = next.id;
      }
      if (focusNext) byId('recipe-title').focus();
      focusNext = false;
    };
    for (const circuit of circuits) {
      const item = node('li');
      const card = node('a', undefined, 'card');
      const title = node('strong', circuit.title);
      const type = node('span', labels[circuit.target.kind], 'card-kind');
      const stats = circuit.target.kind === 'divider'
        ? `${decimal.format(Number(circuit.stats.measurements[0].ppm) / 1000000)} V/V at DC`
        : `${circuit.stats.parts} parts · ${circuit.stats.nodes} nodes`;
      card.href = `#${circuit.id}`;
      card.append(type, sparklineFor(circuit.response), title, node('span', stats, 'card-stats'),
        node('span', authorLabel(circuit.author), 'card-author'));
      card.addEventListener('click', (event) => {
        if (event.button || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        focusNext = true;
        if (location.hash === card.hash) select();
      });
      cards.set(circuit.id, card);
      item.append(card);
      byId('cards').append(item);
    }
    select();
    if (data.has(location.hash.slice(1))) byId('recipe').scrollIntoView();
    window.addEventListener('hashchange', select);
  } catch {
    status.textContent = 'The cookbook could not be loaded. Reload to try again.';
  }
}

main();

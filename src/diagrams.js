const ns = 'http://www.w3.org/2000/svg';

function element(tag, attrs = {}, content) {
  const node = document.createElementNS(ns, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  if (content !== undefined) node.textContent = content;
  return node;
}

function image(width, height, description) {
  const svg = element('svg', { viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': description });
  svg.append(element('title', {}, description));
  return svg;
}

const line = (x1, y1, x2, y2, className) => element('line', { x1, y1, x2, y2, class: className });
const dot = (cx, cy, r, className) => element('circle', { cx, cy, r, class: className });
const label = (x, y, content, className = '', anchor = 'start') =>
  element('text', { x, y, class: className, 'text-anchor': anchor }, content);

export function partNames(parts) {
  const counts = { V: 0, R: 0, C: 0, L: 0 };
  return parts.map(({ type }) => `${type}${++counts[type]}`);
}

export function valueLabel({ type, value }) {
  if (type === 'V') return '1 V';
  if (type === 'R') {
    if (value >= 1000000) return `${value / 1000000} MΩ`;
    return value >= 1000 ? `${value / 1000} kΩ` : `${value} Ω`;
  }
  if (type === 'C') return value >= 1000 ? `${value / 1000} µF` : `${value} nF`;
  return value >= 1000 ? `${value / 1000} mH` : `${value} µH`;
}

const symbols = {
  R: 'M0 -19v3l-5 3 10 5-10 5 10 5-10 5 10 5-5 3v4',
  C: 'M0 -19v15m-9 0H9m-18 8H9M0 4v15',
  L: 'M0 -19v3c-13 0-13 8 0 8-13 0-13 8 0 8-13 0-13 8 0 8-13 0-13 8 0 8v3',
};

export function schematicFor(circuit) {
  const { parts, output, stats, title } = circuit;
  const nodes = Array.from({ length: stats.nodes - 1 }, (_, i) => i + 1).concat(0);
  const width = Math.max(315, 101 + parts.length * 48);
  const height = 94 + (nodes.length - 1) * 45;
  const right = width - 63;
  const svg = image(width, height, `Schematic of ${title}. Input is node 1, ground is node 0, and output is node ${output}. Full connections are given in the parts table.`);
  svg.style.minWidth = `${width}px`;
  const y = (node) => 48 + nodes.indexOf(node) * 45;
  const names = partNames(parts);
  for (const node of nodes) {
    const text = node === 1 ? 'IN 1' : node === 0 ? 'GND 0' : String(node);
    svg.append(line(52, y(node), right, y(node), node === output ? 'rail output-rail' : 'rail'),
      label(42, y(node) + 4, text, 'rail-label', 'end'));
  }
  svg.append(label(right + 7, y(output) + 4, `OUT ${output}`, 'output-label'),
    line(right, y(output), right + 5, y(output), 'output-rail'));
  const order = [...parts.keys()].sort((a, b) => Number(parts[b].type === 'V') - Number(parts[a].type === 'V'));
  for (const [column, index] of order.entries()) {
    const { a, b, type } = parts[index];
    const x = 77 + column * (right - 93) / Math.max(1, parts.length - 1);
    const top = Math.min(y(a), y(b));
    const bottom = Math.max(y(a), y(b));
    // Place the symbol between the first two rails on that branch. Keep the
    // long vertical trace visually separated from any crossed, unjoined rail.
    const center = top + 22.5;
    for (const node of nodes) {
      if (y(node) > top && y(node) < bottom) {
        svg.append(line(x - 5, y(node), x + 5, y(node), 'wire-gap'));
      }
    }
    svg.append(line(x, top, x, center - 19, 'wire'), line(x, center + 19, x, bottom, 'wire'),
      dot(x, top, 3.4, 'junction'), dot(x, bottom, 3.4, 'junction'));
    const device = element('g', { class: 'wire device', transform: `translate(${x} ${center})` });
    if (type === 'V') {
      device.append(element('path', { d: 'M0 -19v8m0 22v8m-4-23h8m-4-4v8m-4 4h8' }), dot(0, 0, 11, 'source-body'));
    } else {
      device.append(element('path', { d: symbols[type] }));
    }
    svg.append(device, label(x + 11, center + 4, names[index], 'part-label'));
  }
  return svg;
}

const logPosition = (value, min, max) => (Math.log(value) - Math.log(min)) / (Math.log(max) - Math.log(min));

export function sparklineFor(response) {
  const scaled = Math.max(1000000, ...response.map(([, ppm]) => ppm));
  const svg = element('svg', { viewBox: '0 0 105 41', 'aria-hidden': 'true' });
  const min = response[0][0];
  const max = response.at(-1)[0];
  const points = response.map(([omega, ppm]) => `${3 + 99 * logPosition(omega, min, max)},${38 - 35 * ppm / scaled}`).join(' ');
  svg.append(line(3, 38, 102, 38, 'spark-axis'), element('polyline', { points, class: 'spark-trace' }));
  return svg;
}

const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 2 });

export function responseFor(circuit) {
  const { response, stats, title, target } = circuit;
  const min = response[0][0];
  const max = response.at(-1)[0];
  const peak = Math.max(1000000, ...response.map(([, ppm]) => ppm));
  const unit = 10 ** Math.floor(Math.log10(peak));
  const top = Math.ceil(peak / unit) * unit;
  const x = (w) => 63 + 410 * logPosition(w, min, max);
  const y = (ppm) => 207 - 175 * ppm / top;
  const svg = image(500, 265, `Magnitude response for ${title}, with angular frequency on a logarithmic axis. Verified measurements are given in the accompanying table.`);
  for (let i = 0; i <= 4; i++) {
    const gain = top * i / 4;
    svg.append(line(63, y(gain), 473, y(gain), 'chart-grid'),
      label(54, y(gain) + 4, compact.format(gain / 1000000), 'chart-label', 'end'));
  }
  for (let i = 0; i <= 4; i++) {
    const w = Math.round(min * (max / min) ** (i / 4));
    svg.append(line(x(w), 32, x(w), 207, 'chart-grid'),
      label(x(w), 225, compact.format(w), 'chart-label', 'middle'));
  }
  const trace = response.map(([w, ppm]) => `${x(w)},${y(ppm)}`).join(' ');
  svg.append(element('polygon', { points: `63,207 ${trace} 473,207`, class: 'chart-area' }),
    element('polyline', { points: trace, class: 'chart-trace' }),
    label(268, 252, 'Angular frequency (rad/s)', 'chart-label', 'middle'));
  if (target.kind !== 'divider') {
    for (const { omega, ppm } of stats.measurements) {
      svg.append(line(x(omega), y(Number(ppm)), x(omega), 207, 'chart-guide'), dot(x(omega), y(Number(ppm)), 4.2, 'chart-point'));
    }
  }
  const cursor = dot(0, 0, 5, 'probe-point');
  svg.append(cursor);
  const probe = (index) => {
    const [omega, ppm] = response[index];
    cursor.setAttribute('cx', x(omega));
    cursor.setAttribute('cy', y(ppm));
  };
  probe(0);
  return { svg, probe };
}

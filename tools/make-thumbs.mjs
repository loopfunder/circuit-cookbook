// Offline artwork for the same base checkout as the published index.
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { exactArithmetic, gainPpm, solveNetwork } from './desk-check/lib/network.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const escape = text => String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const round = n => Number(n.toFixed(2));
const gold = '#f3c878';
const cream = '#f4f1dd';
const green = '#a1b8a4';
const label = (x, y, value, size = 12, color = cream, align = 'start') =>
  `<text x="${x}" y="${y}" font-size="${size}" fill="${color}" text-anchor="${align}">${escape(value)}</text>`;
const path = (d, stroke, width = 1.6, extra = '') =>
  `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${width}" ${extra}/>`;
const dot = (x,y,r,color) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${color}"/>`;

function plate(id, heading, description, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="134" viewBox="0 0 200 134" role="img" font-family="monospace"><title>${escape(description)}</title><rect width="200" height="134" fill="#223a32"/>${label(9,17,id.toUpperCase(),13,gold)}${label(191,17,heading,11,cream,'end')}${path('M8 25H192',green,0.6)}${body}</svg>\n`;
}

const symbols = {
  R: 'M0 -5l-3 2 6 2 -6 2 6 2 -3 2',
  C: 'M0 -5v3m-5 0H5M-5 2H5M0 2v3',
  L: 'M0 -5q-7 2 0 3.3q-7 2 0 3.4q-7 2 0 3.3',
  V: 'M-2.2 -1.8h4.4M0 -4v4.4M-2.2 2.7h4.4',
};

export function circuitPlate(circuit) {
  const {id, parts, output, title} = circuit;
  const topNode = Math.max(...parts.flatMap(p => [p.a,p.b]));
  const nodes = Array.from({length:topNode}, (_,i)=>i+1).concat(0);
  const y = n => round(39 + nodes.indexOf(n) * 74 / topNode);
  const x = i => round(35 + i * 146 / (parts.length - 1));
  const drawing = [];
  for (const n of nodes) {
    const color = n === output ? gold : green;
    drawing.push(label(8,y(n)+3,n === 0 ? '0' : n === 1 ? '1' : String(n),10,color),path(`M23 ${y(n)}H192`,color,1.1));
  }
  for (const [i,p] of parts.entries()) {
    const column = x(i);
    const start = Math.min(y(p.a),y(p.b));
    const end = Math.max(y(p.a),y(p.b));
    const center = round(start + 37 / topNode);
    const color = p.type === 'V' ? green : cream;
    // The dark sleeve breaks an unconnected rail at every crossing.
    drawing.push(`<g><title>${p.type} ${p.value ?? '1 V'} between nodes ${p.a} and ${p.b}</title>`,
      path(`M${column} ${start}V${end}`,'#223a32',5),
      path(`M${column} ${start}V${round(center-5)}M${column} ${round(center+5)}V${end}`,color),
      `<g transform="translate(${column} ${center})">`,
      p.type === 'V' ? '<circle r="5" fill="#223a32" stroke="#a1b8a4"/>' : '',
      path(symbols[p.type],color,1.3),'</g>',dot(column,start,2.3,gold),dot(column,end,2.3,gold),'</g>');
  }
  const dc = parts.every(part => part.type === 'V' || part.type === 'R');
  const ppm = dc ? gainPpm(solveNetwork(circuit,0,exactArithmetic()).voltage) : null;
  const readout = dc ? `${round(Number(ppm)/1000)} mV · OUT ${output}` : `OUT · NODE ${output}`;
  drawing.push(label(9,128,'1 V IN',10,green),label(191,128,readout,11,gold,'end'));
  return plate(id,`${parts.length} PARTS`,title,drawing.join(''));
}

export function slotPlate({item_id:id, detail, spec:{target:t, allowed}}) {
  const divider = t.kind === 'divider';
  const description = divider ? `DC gain ${t.min_ppm} to ${t.max_ppm} ppm`
    : `${t.kind}, at least ${t.pass_min_ppm} ppm at ${t.pass_omega} rad/s and at most ${t.stop_max_ppm} ppm at ${t.stop_omega} rad/s`;
  const y = ppm => round(107 - 68 * ppm / 1000000);
  const drawing = [path('M18 36V107H185',green,1), label(9,36,'1',9,green),label(9,109,'0',9,green)];
  if (divider) {
    const mid = y((t.min_ppm + t.max_ppm)/2);
    drawing.push(path(`M19 ${mid}H185`,gold,2,'stroke-dasharray="5 3"'),dot(101,mid,3,gold),
      label(101,125,`${round(t.min_ppm/10000)}–${round(t.max_ppm/10000)}% DC`,12,cream,'middle'));
  } else {
    const bottom = Math.min(10, t.pass_omega, t.stop_omega);
    const top = Math.max(100000,t.pass_omega,t.stop_omega);
    const x = w => round(20 + 160 * Math.log(w/bottom) / Math.log(top/bottom));
    const [a,b] = [[x(t.pass_omega), y(t.pass_min_ppm)], [x(t.stop_omega),y(t.stop_max_ppm)]].sort((p,q)=>p[0]-q[0]);
    const center = round((a[0]+b[0])/2);
    const d = `M18 ${a[1]}H${a[0]}C${center} ${a[1]} ${center} ${b[1]} ${b[0]} ${b[1]}H185`;
    // Illustrative interpolation only. The dots are the two exact requirements.
    drawing.push(path(d,cream,1.8,'stroke-dasharray="4 3"'));
    // Single-family filter briefs share some probe pairs. Draw the required
    // reactive element in the header so the two component kits are visible.
    if (allowed && Boolean(allowed.C.length) !== Boolean(allowed.L.length)) {
      const type = allowed.C.length ? 'C' : 'L';
      drawing.push(`<g transform="translate(97 12) rotate(90)"><title>${type === 'C' ? 'Capacitor' : 'Inductor'}</title>`,
        path('M0 -11v6M0 5v6',gold),path(symbols[type],gold),'</g>');
    }
    for (const [px,py] of [a,b]) drawing.push(path(`M${px} 107V${py}`,green,0.7),dot(px,py,3.3,gold));
    drawing.push(label(101,125,`${Math.min(t.pass_omega,t.stop_omega)} / ${Math.max(t.pass_omega,t.stop_omega)} rad/s`,11,cream,'middle'));
  }
  return plate(id,detail.tier.toUpperCase(),description,drawing.join(''));
}

export function makeThumbs(root=ROOT,{check=false}={}) {
  const dir = join(root,'thumbs');
  if (!check) mkdirSync(dir,{recursive:true});
  const names = new Set();
  function emit(name,svg) {
    if (Buffer.byteLength(svg) >= 20000) throw new Error(`oversize plate ${name}`);
    names.add(name);
    const file = join(dir,name);
    if (existsSync(file) && readFileSync(file,'utf8') === svg) return;
    if (check) throw new Error(`stale thumbnail ${name}`);
    writeFileSync(file,svg);
  }
  for (const name of readdirSync(join(root,'desk/items')).sort()) {
    if (!/^e\d{3}\.json$/.test(name)) continue;
    const item = JSON.parse(readFileSync(join(root,'desk/items',name),'utf8'));
    const id = name.slice(0,-5);
    const study = join(root,'docs/seeds',name);
    if (existsSync(study)) emit('study-'+id+'.svg',circuitPlate(JSON.parse(readFileSync(study,'utf8'))));
    const file = join(root,'circuits',name);
    if (existsSync(file)) {
      const svg = circuitPlate(JSON.parse(readFileSync(file,'utf8')));
      emit(id+'.svg',svg);
      if (item.detail.preview !== `thumbs/${id}.svg`) emit('slot-'+id+'.svg',svg);
    } else emit('slot-'+id+'.svg',slotPlate(item));
  }
  for (const name of readdirSync(dir)) {
    if (/^(?:slot-|study-)?e\d{3}\.svg$/.test(name) && !names.has(name)) {
      if (check) throw new Error(`stale thumbnail ${name}`);
      unlinkSync(join(dir,name));
    }
  }
}

if (import.meta.main) makeThumbs(ROOT,{check:process.argv.includes('--check')});

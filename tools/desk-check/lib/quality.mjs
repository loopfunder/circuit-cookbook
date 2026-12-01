// Fixed-node roles are 0 (ground), 1 (input) and 2 (output) in a canonical key.
export function circuitMeasures(data) {
  const passives = data.parts.filter(p => p.type !== 'V');
  const neighbors = new Map();
  const branches = new Set();
  for (const {a, b, type} of passives) {
    branches.add(slug(type, a, b));
    for (const [from, to] of [[a,b],[b,a]]) {
      if (from < 2) continue;
      if (!neighbors.has(from)) neighbors.set(from, new Set());
      neighbors.get(from).add(to);
    }
  }
  return {
    branches: branches.size,
    nodes: neighbors.size,
    values: new Set(passives.map(p => p.type + p.value)).size,
    junctions: [...neighbors.values()].filter(set => set.size >= 3).length,
  };
}

function slug(type, a, b) {
  return [type, Math.min(a,b), Math.max(a,b)].join(':');
}

function decode(key) {
  return key.split('|').map(edge => {
    const [type,a,b,value] = edge.split(':');
    return {type, a: Number(a), b: Number(b), value: Number(value)};
  });
}

function groups(edges, names) {
  const result = new Map();
  for (const {type,a,b,value} of edges) {
    const key = slug(type, names[a], names[b]);
    if (!result.has(key)) result.set(key, []);
    result.get(key).push(value);
  }
  for (const list of result.values()) list.sort((a,b) => a-b);
  return result;
}

export function circuitDistance(first, second) {
  let a = decode(first), b = decode(second);
  const highest = edges => Math.max(...edges.flatMap(p => [p.a, p.b]));
  if (highest(a) > highest(b)) [a,b] = [b,a];
  const labels = Array.from({length: highest(b)+1}, (_,i) => i);
  const peer = groups(b, labels);
  const count = Math.max(a.length,b.length);
  let best = 100;
  // At most 24 injections of the smaller network's free nodes.
  function compare(names, free) {
    if (names.length <= highest(a)) {
      for (const node of free) compare([...names,node], free.filter(v => v !== node));
      return;
    }
    const matched = [];
    for (const [key, values] of groups(a, names)) {
      const other = peer.get(key) ?? [];
      const n = Math.min(values.length, other.length);
      if (n) matched.push({first: values.slice(0,n), second: other.slice(0,n), sign: key.startsWith('C:') ? -1 : 1});
    }
    const matchedCount = matched.reduce((n, g) => n + g.first.length, 0);
    const missing = count - matchedCount;
    if (!matchedCount) return;
    // Leave out one pair from the same branch before rank-matching. A
    // retuned member of a parallel bank can move from first to last.
    for (const bank of matched) {
      for (let i = 0; i < bank.first.length; i++) {
        for (let j = 0; j < bank.second.length; j++) {
          const shifts = [];
          for (const group of matched) {
            const x = group === bank ? group.first.filter((_, k) => k !== i) : group.first;
            const y = group === bank ? group.second.filter((_, k) => k !== j) : group.second;
            for (let k = 0; k < x.length; k++) shifts.push(group.sign * Math.log2(x[k] / y[k]));
          }
          for (const scale of shifts.length ? shifts : [0]) {
            const residual = shifts.reduce((sum,x) => sum + Math.min(1, Math.abs(x-scale)), 0);
            best = Math.min(best, 100*(missing + residual)/count);
          }
        }
      }
    }
  }
  compare([0,1,2],labels.slice(3));
  return best;
}

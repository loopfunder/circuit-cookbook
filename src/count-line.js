// One honest count line for the site. Built pieces are split into founding pieces (in the repository
// but not desk tickets) and contributors' pieces (tickets the desk board reports as merged). The open
// and ticket numbers always come from the desk's public board read, never from a local total; when the
// board cannot be read the line states the built and founding part only.

export const DESK = 'https://loopfunder.com/api/desk';

export function validBoard(board, project) {
  if (!board || !Array.isArray(board.items)) return false;
  const slug = typeof board.project === 'string' ? board.project : board.project?.slug;
  return !project || slug === undefined || slug === project;
}

export function tally(pieceIds, board, seeds = [], project) {
  const ids = [...new Set((pieceIds || []).filter((id) => typeof id === 'string'))];
  if (!validBoard(board, project)) {
    const founding = ids.filter((id) => seeds.includes(id));
    return { board: false, built: ids.length, founding: founding.length, builtIds: new Set(ids) };
  }
  const items = board.items.filter((item) => item && typeof item.item_id === 'string');
  const tickets = new Set(items.map((item) => item.item_id));
  const founding = ids.filter((id) => !tickets.has(id));
  const merged = items.filter((item) => item.state === 'merged').map((item) => item.item_id);
  const counted = Number.isSafeInteger(board.counters?.open) && board.counters.open >= 0
    ? board.counters.open : items.filter((item) => item.state === 'open').length;
  return {
    board: true,
    built: founding.length + merged.length,
    founding: founding.length,
    contributors: merged.length,
    open: counted,
    tickets: tickets.size,
    builtIds: new Set([...founding, ...merged]),
  };
}

// words: { one, many, verb, slots } e.g. { one: 'bin', many: 'bins', verb: 'built', slots: 'drawer slots' }
export function countText(t, words) {
  const noun = (n) => `${n} ${n === 1 ? words.one : words.many}`;
  const head = `${noun(t.built)} ${words.verb}`;
  if (!t.board) return `${head}, ${t.founding} founding`;
  return `${head}: ${t.founding} founding, ${t.contributors} by contributors · ${t.open} open of ${t.tickets} ${words.slots}`;
}

export function countLine(pieceIds, board, words, seeds = [], project) {
  const t = tally(pieceIds, board, seeds, project);
  return { ...t, text: countText(t, words) };
}

export async function readBoard(project, get = fetch) {
  try {
    const url = `${DESK}?action=board&project=${encodeURIComponent(project)}`;
    const response = await get(url, { credentials: 'omit', cache: 'no-cache', signal: AbortSignal.timeout(8000) });
    if (!response.ok) return null;
    const board = await response.json();
    return validBoard(board, project) ? board : null;
  } catch {
    return null;
  }
}

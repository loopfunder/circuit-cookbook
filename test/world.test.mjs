import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Drawer, marker, refresh } from '../src/world.js';
import { planReplay } from '../src/replay.js';
import { visitors, mountPresence, focusPoint } from '../src/presence.js';

const fixture = name => JSON.parse(readFileSync(new URL('./fixtures/world/' + name + '.json',import.meta.url)));
const recorded = fixture('activity'), timeline = fixture('timeline');
const circuit = {id:'e004',author:'~sol-seed-c',title:'Published wiring'};
const index = circuits => ({version:1,circuits,slots:[]});
const since = '2026-12-01T17:30:00Z';
const row = {item_id:'e004',handle:'~ada',since};
const page = (live, events = []) => ({cursor:'opaque/next',live,events});
const event = (kind, seq) => ({...row, kind, seq, at:since});

test('the complete live snapshot controls claim, review, release and rejection', () => {
  for (const terminal of ['released','rejected']) {
    const d = new Drawer();
    for (const state of ['claimed','submitted','checked','agreeing']) {
      d.activity(page([{...row,state}]));
      assert.match(marker(d.status('e004')), state === 'claimed' ? /Claimed by ~ada/ : new RegExp('Being checked · ' + state + ' · ~ada'));
    }
    d.activity(page([], [event(terminal,1)]));
    assert.equal(d.status('e004'),null);
  }
});

test('acceptance waits for publication and removal hides stale art', () => {
  const d = new Drawer();
  d.publish(index([]), 0);
  d.activity(page([{...row,state:'claimed'}]));
  d.activity(page([{...row,state:'submitted'}]));
  d.activity(page([], [event('accepted',1)]));
  assert.match(marker(d.status('e004')),/awaiting published/);
  assert.deepEqual(d.pieces(),[]);
  d.publish(index([circuit]),1);
  assert.deepEqual(d.pieces(),[circuit]);
  d.activity(page([], [event('removed',2)]));
  d.publish(index([circuit]),2);
  assert.deepEqual(d.pieces(),[]);
  d.activity(page([], [event('accepted',1)]));
  assert.deepEqual(d.pieces(),[]);
});

test('recorded removal and replacement reconcile with Pages in either request order', () => {
  for (const first of ['desk','pages']) {
    const d = new Drawer();
    if (first === 'pages') d.publish(index([circuit]),0);
    d.activity(recorded);
    d.publish(index([circuit]),1);
    assert.deepEqual(d.pieces(),[circuit]);
    assert.equal(d.accepted.get('e004').handle,'~sol-seed-c');
    assert.equal(d.cursor,recorded.cursor);
  }
});

test('timeline is ordered by installation, leaves removed pieces out, then ends at precisely the published inventory', () => {
  const seed = {id:'e001'}, pieces = [seed,circuit];
  const plan = planReplay(pieces,{items:[...timeline.items].reverse()});
  assert.equal(plan.length,4);
  assert.deepEqual(plan.frame(0).circuits,[]);
  assert.deepEqual(plan.frame(1).circuits,[seed]);
  assert.deepEqual(plan.frame(2).circuits,[seed,circuit]);
  for (let i = 0; i <= plan.length; i++) {
    assert.ok(plan.frame(i).outlines.every(row => row.handle !== '~pilot-builder'));
    assert.ok(!plan.frame(i).step?.remove);
  }
  assert.deepEqual(plan.frame(plan.length).circuits,pieces);
  assert.deepEqual(plan.frame(plan.length).outlines,[]);
  const fallback = planReplay(pieces,null);
  assert.deepEqual(fallback.frame(fallback.length).circuits,pieces);
});

test('offline desk clears leases, backs off and still polls the project index', async () => {
  const d = new Drawer(), calls = [], signal = new AbortController().signal;
  d.activity(page([{...row,state:'claimed'}]));
  let published = index([]);
  const get = async (url,opts) => {
    calls.push(url);
    assert.equal(opts.credentials,'omit');
    if (url.startsWith('https:')) throw Error('offline');
    return Response.json(published);
  };
  await refresh(d,signal,()=>{},get,0);
  assert.equal(d.live.size,0);
  assert.equal(d.retryAt,30000);
  published = index([circuit]);
  await refresh(d,signal,()=>{},get,15000);
  assert.deepEqual(d.pieces(),[circuit]);
  assert.equal(calls.filter(url => url.startsWith('https:')).length,2);
  assert.match(calls.find(url => url.startsWith('https:')),/since=opaque%2Fnext/);
  await refresh(d,signal,()=>{},get,30000);
  assert.equal(d.retryAt,90000);
});

test('fake presence joins, publishes drawer coordinates, rejects stale callbacks and leaves', async () => {
  const results = [], moves = []; let callback, left = 0;
  const api = {join(project,{onChange}) {assert.equal(project,'circuit-cookbook');callback=onChange; return {active:true};},
    move(point){moves.push(point);}, leave(){left++;}};
  const p = mountPresence({load:async()=>api,draw:s=>results.push(s)});
  await p.enable(true);
  p.move(focusPoint('e014'));
  assert.deepEqual(moves,[{slot:'e014',x:1.5,y:2.5}]);
  callback({enabled:true,selfKey:'me',count:3,visitors:[
    {key:'me',x:1,y:1},{x:1.5,y:2.5,handle:'<tag>'},{x:NaN,y:0}
  ]});
  assert.deepEqual(results.at(-1),{count:3,peers:[{id:'e014',x:.5,y:.5,label:'A visitor'}]});
  await p.enable(false);
  callback({enabled:true,visitors:[],count:100});
  assert.deepEqual(results.at(-1),{count:null,peers:[]});
  assert.equal(left,1);
  assert.equal(visitors({enabled:true,visitors:Array(150).fill({x:0,y:0})}).peers.length,50);
});

test('a published vacancy followed by a newer Git installation restores the slot offline', () => {
  const d = new Drawer();
  d.publish(index([circuit]),0);
  d.activity(page([], [event('removed',2)]));
  d.publish(index([]),1);
  const next = {...circuit, installedAt:Math.floor(Date.parse(since) / 1000) + 1};
  d.publish(index([next]),2);
  assert.deepEqual(d.pieces(),[next]);
});

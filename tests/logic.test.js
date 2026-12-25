// Run: node --test tests/
const test = require('node:test'), assert = require('node:assert');
const L = require('../logic.js');
const mk = (nJ, scores) => ({ cfg: { judges: Object.fromEntries(Array.from({ length: nJ }, (_, i) => ['j' + (i + 1), 'J' + (i + 1)])) },
  p: Object.fromEntries(scores.map((_, i) => ['p' + (i + 1), { no: i + 1, name: 'N' + (i + 1) }])),
  s: Object.fromEntries(Array.from({ length: nJ }, (_, j) => ['j' + (j + 1), Object.fromEntries(scores.map((r, i) => ['p' + (i + 1), r[j]]).filter(x => x[1] !== undefined))])) });
const full = (room, size) => { room.br = { size, slots: Object.fromEntries(Array.from({ length: size }, (_, i) => ['s' + i, 'p' + (i + 1)])) }; room.w = {}; return room; };

test('totals add up without float noise, rank high to low, ties share a rank', () => {
  const r = L.ranking(mk(3, [[8, 7.5, 9], [0.1, 0.2, 0], [9, 7.5, 8], [10, 10, 10]]));
  assert.deepEqual(r.map(x => [x.id, x.total, x.rank]), [['p4', 30, 1], ['p1', 24.5, 2], ['p3', 24.5, 2], ['p2', 0.3, 4]]);
});
test('a zero is a score, a blank is missing', () => {
  const r = L.ranking(mk(2, [[0, 5], [5, undefined]]));
  assert.equal(r.find(x => x.id === 'p1').missing, 0); assert.equal(r.find(x => x.id === 'p2').missing, 1);
});
test('scores from a removed judge do not count', () => {
  const room = mk(2, [[5, 5]]); delete room.cfg.judges.j2; assert.equal(L.ranking(room)[0].total, 5);
});
test('cut line: clean, tied across, and everyone through', () => {
  const rows = a => L.ranking(mk(1, a.map(x => [x])));
  let c = L.cut(rows([9, 8, 7, 6]), 2); assert.deepEqual([c.sure.length, c.need], [2, 0]);
  c = L.cut(rows([9, 7, 7, 7]), 2); assert.deepEqual([c.sure.length, c.tied.length, c.need], [1, 3, 1]);
  c = L.cut(rows([7, 7, 7]), 2); assert.deepEqual([c.sure.length, c.tied.length, c.need], [0, 3, 2]);
  c = L.cut(rows([9, 8, 8, 1]), 3); assert.equal(c.need, 0);
  assert.equal(L.cut(rows([9, 8]), 8).sure.length, 2);
});
for (const size of [8, 16]) test(`bracket of ${size} plays through to a champion`, () => {
  const room = full(mk(3, Array(size).fill([1, 1, 1])), size);
  let n = 0, b; while ((b = L.bracket(room)).current) { room.w[b.current.id] = b.current.b; n++; }
  assert.equal(n, size - 1); assert.equal(b.champion, 'p' + size); assert.equal(b.rounds.at(-1).name, '決賽'); assert.equal(b.rounds[0].name, size + '強');
});
test('matches can be recorded in any order, and a stray winner is ignored', () => {
  const room = full(mk(1, Array(8).fill([1])), 8); room.w = { m0_3: 'p7', m0_0: 'p5' };
  const b = L.bracket(room); assert.equal(b.all.find(m => m.id === 'm0_3').winner, 'p7'); assert.equal(b.current.id, 'm0_0');
});
test('undoing a result clears the later matches it feeds and nothing else', () => {
  let room = full(mk(1, Array(8).fill([1])), 8), b; while ((b = L.bracket(room)).current) room.w[b.current.id] = b.current.a;
  assert.deepEqual(L.undoPaths(room, 'm0_1'), { 'w/m0_1': null, 'w/m1_0': null, 'w/m2_0': null });
  assert.deepEqual(L.undoPaths(room, 'm2_0'), { 'w/m2_0': null });
  for (const [p, v] of Object.entries(L.undoPaths(room, 'm0_1'))) room = L.setPath(room, p, v);
  b = L.bracket(room); assert.equal(b.current.id, 'm0_1'); assert.equal(b.champion, undefined); assert.equal(b.all.find(m => m.id === 'm1_1').state, 'done');
});
test('empty slots are byes, even two together', () => {
  const room = mk(1, Array(8).fill([1])); room.br = { size: 8, slots: { s0: 'p1', s2: 'p2', s3: 'p3', s6: 'p4' } };
  const b = L.bracket(room); assert.equal(b.current.id, 'm0_1'); assert.equal(b.all.find(m => m.id === 'm1_1').winner, 'p4');
});
test('contestant list: own numbers, auto numbers, clashes', () => {
  let r = L.parsePlayers('小明\n12 阿花\n\n #13. B-Boy 3000 \nCC', []);
  assert.deepEqual(Object.values(r.players).map(p => [p.no, p.name]), [[1, '小明'], [12, '阿花'], [13, 'B-Boy 3000'], [14, 'CC']]);
  r = L.parsePlayers('12 X\nY', [{ id: 'p4', no: 12 }]); assert.deepEqual(r.clash, [12]); assert.deepEqual(r.players, { p5: { no: 13, name: 'Y' } });
});
test('unsent queue never holds a parent and its child together', () => {
  assert.deepEqual(L.queue({ 'v/m0/r0/j1': 'p1', x: 1 }, { v: null }), { x: 1, v: null });
  assert.deepEqual(L.queue({ br: { size: 8 } }, { 'br/slots/s0': 'p1' }), { br: { size: 8, slots: { s0: 'p1' } } });
});
test('random draw uses everyone once and never leaves a match empty when it can be avoided', () => {
  for (const [n, size] of [[16, 16], [8, 8], [9, 16], [5, 8], [2, 8]]) for (let t = 0; t < 50; t++) {
    const ids = Array.from({ length: n }, (_, i) => 'p' + i), s = L.draw(ids, size);
    assert.deepEqual(Object.values(s).sort(), ids.sort()); assert.ok(Object.keys(s).every(k => +k.slice(1) < size));
    const filled = new Set(Object.keys(s).map(k => +k.slice(1) >> 1)); assert.equal(filled.size, Math.min(n, size / 2));
  }
  const first = new Set(Array.from({ length: 300 }, () => L.draw(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'], 8).s0)); assert.equal(first.size, 8);
});
for (const size of [8, 16]) test(`layout of ${size}: no overlaps, semi-finals are left against right`, () => {
  const { W, H, BH, boxes } = L.layout(size); assert.equal(boxes.length, 2 * size - 2);
  for (const a of boxes) { assert.ok(a.x >= 0 && a.x + a.w <= W && a.y >= BH / 2 && a.y <= H - BH / 2);
    for (const b of boxes) if (a !== b) assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || Math.abs(a.y - b.y) >= BH, JSON.stringify([a, b])); }
  const semi = boxes.filter(b => b.r === Math.log2(size) - 2).sort((a, b) => a.k - b.k); assert.deepEqual(semi.map(b => b.right), [false, true, false, true]);
  assert.ok(semi[0].y === semi[1].y && semi[2].y === semi[3].y && semi[0].y < semi[2].y);
  for (const b of boxes.filter(b => b.r < Math.log2(size) - 2)) assert.equal(boxes.find(x => x.r === b.r + 1 && x.k === b.k >> 1).right, b.right);
});
test('audience data holds no scores, judges or unpublished draws', () => {
  const c1 = { ...mk(2, [[5, 5], [4, 4], [1, 1]]), name: 'U18', qual: { q00: 'p1', q01: 'p2' }, br: { size: 8, slots: { s0: 'p1' } } }; delete c1.cfg;
  const room = { cfg: { name: 'E', judges: { j1: 'Secret' } }, view: 'VIEWID', c: { c1, c2: { name: 'All', p: { p1: { no: 1, name: 'Hidden' } } } } };
  let v = L.publicView(room); assert.equal(v.c.c1.br, undefined); assert.deepEqual(Object.keys(v.c.c1.p), ['p1', 'p2']); assert.deepEqual(v.c.c2, { name: 'All' });
  assert.ok(!/Secret|VIEWID|Hidden|"s"/.test(JSON.stringify(v)));
  room.c.c1.br.on = true; v = L.publicView(room); assert.equal(v.c.c1.br.slots.s0, 'p1');
});
test('an event from before categories moves into the first category', () => {
  let room = { cfg: { name: 'E', size: 16, judges: { j1: 'A' } }, p: { p1: { no: 1, name: 'X' } }, s: { j1: { p1: 5 } }, br: { size: 8, slots: {} } };
  for (const [k, v] of Object.entries(L.migrate(room))) room = L.setPath(room, k, v);
  assert.equal(room.p, undefined); assert.equal(room.c.c1.s.j1.p1, 5); assert.equal(room.c.c1.size, 16); assert.equal(room.c.c1.br.on, true);
});
test('anything that is not a number is treated as a missing score', () => {
  const room = mk(1, [[5]]); room.s.j1.p1 = '<img>'; const r = L.ranking(room)[0]; assert.equal(r.missing, 1); assert.equal(r.scores[0], undefined); assert.equal(r.total, 0);
});

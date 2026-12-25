// Run: node --test tests/
const test = require('node:test'), assert = require('node:assert');
const L = require('../logic.js');
const mk = (nJ, scores) => ({ cfg: { judges: Object.fromEntries(Array.from({ length: nJ }, (_, i) => ['j' + (i + 1), 'J' + (i + 1)])) },
  p: Object.fromEntries(scores.map((_, i) => ['p' + (i + 1), { no: i + 1, name: 'N' + (i + 1) }])),
  s: Object.fromEntries(Array.from({ length: nJ }, (_, j) => ['j' + (j + 1), Object.fromEntries(scores.map((r, i) => ['p' + (i + 1), r[j]]).filter(x => x[1] !== undefined))])) });
const vote = (room, m, k, arr) => { room.v ??= {}; room.v[m] ??= {}; room.v[m]['r' + k] = Object.fromEntries(arr.map((p, i) => ['j' + (i + 1), p]).filter(x => x[1])); };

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
  const room = mk(3, Array(size).fill([1, 1, 1])); room.br = { size, slots: Object.fromEntries(Array.from({ length: size }, (_, i) => ['s' + i, 'p' + (i + 1)])) };
  let n = 0, b; while ((b = L.bracket(room)).current) { const m = b.current; vote(room, m.id, m.k, [m.b, m.a, m.b]); n++; }
  assert.equal(n, size - 1); assert.equal(b.champion, 'p' + size); assert.equal(b.rounds.at(-1).name, '決賽'); assert.equal(b.rounds[0].name, size + '強');
});
test('even split goes to an extra round; partial votes never decide', () => {
  const room = mk(2, Array(8).fill([1, 1])); room.br = { size: 8, slots: Object.fromEntries(Array.from({ length: 8 }, (_, i) => ['s' + i, 'p' + (i + 1)])) };
  vote(room, 'm0_0', 0, ['p1']); assert.equal(L.bracket(room).current.id, 'm0_0');
  vote(room, 'm0_0', 0, ['p1', 'p2']); let c = L.bracket(room).current; assert.deepEqual([c.id, c.k, c.extra], ['m0_0', 1, 1]);
  vote(room, 'm0_0', 1, ['p2', 'p2']); assert.equal(L.bracket(room).current.id, 'm0_1');
});
test('replay restarts the match and later ones; old votes stay dead', () => {
  const room = mk(1, Array(8).fill([1])); room.br = { size: 8, slots: Object.fromEntries(Array.from({ length: 8 }, (_, i) => ['s' + i, 'p' + (i + 1)])) };
  let b; while ((b = L.bracket(room)).current) vote(room, b.current.id, b.current.k, [b.current.a]);
  let r = room; for (const [p, v] of Object.entries(L.resetPaths(room, 'm0_1'))) r = L.setPath(r, p, v);
  b = L.bracket(r); assert.equal(b.current.id, 'm0_1'); assert.equal(b.champion, undefined);
  assert.equal(b.all.find(m => m.id === 'm0_0').state, 'done'); assert.equal(b.all.find(m => m.id === 'm1_1').state, 'done');
  vote(r, 'm0_1', b.current.k, ['p4']); b = L.bracket(r); assert.equal(b.current.id, 'm1_0'); assert.deepEqual(b.current.votes, {});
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
test('seeding pairs 1 with last and keeps 1 and 2 in opposite halves', () => {
  const o = L.seedOrder(16); assert.deepEqual([...o].sort((a, b) => a - b), Array.from({ length: 16 }, (_, i) => i + 1));
  for (let i = 0; i < 16; i += 2) assert.equal(o[i] + o[i + 1], 17);
  assert.ok(o.indexOf(1) < 8 && o.indexOf(2) >= 8);
});
test('anything that is not a number is treated as a missing score', () => {
  const room = mk(1, [[5]]); room.s.j1.p1 = '<img>'; const r = L.ranking(room)[0]; assert.equal(r.missing, 1); assert.equal(r.scores[0], undefined); assert.equal(r.total, 0);
});

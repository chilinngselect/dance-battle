// Pure scoring and bracket rules. No screen or network code here, so it can be tested alone.
(function (root) {
  const num = id => parseInt(String(id).replace(/\D/g, ''), 10) || 0;
  const judges = room => Object.entries(room?.cfg?.judges || {})
    .map(([id, name]) => ({ id, name })).sort((a, b) => num(a.id) - num(b.id));
  const players = room => Object.entries(room?.p || {})
    .map(([id, p]) => ({ id, no: p.no, name: p.name })).sort((a, b) => a.no - b.no || num(a.id) - num(b.id));

  function ranking(room) {
    const js = judges(room);
    const rows = players(room).map(p => {
      const scores = js.map(j => room.s?.[j.id]?.[p.id]).map(x => typeof x === 'number' ? x : undefined);
      const got = scores.filter(x => x !== undefined);
      return { ...p, scores, missing: js.length - got.length, total: Math.round(got.reduce((a, b) => a + b, 0) * 100) / 100 };
    });
    rows.sort((a, b) => b.total - a.total || a.no - b.no);
    rows.forEach((r, i) => { r.rank = i && rows[i - 1].total === r.total ? rows[i - 1].rank : i + 1; });
    return rows;
  }

  // Who is safely through, and who is tied across the cut line.
  function cut(rows, size) {
    if (rows.length <= size) return { sure: rows, tied: [], need: 0 };
    const line = rows[size - 1].total;
    if (rows[size].total !== line) return { sure: rows.slice(0, size), tied: [], need: 0 };
    const sure = rows.filter(r => r.total > line);
    return { sure, tied: rows.filter(r => r.total === line), need: size - sure.length };
  }

  const roundName = n => n === 1 ? '決賽' : n === 2 ? '4強' : n * 2 + '強';

  // entrant: undefined = not known yet, null = empty slot (bye). The organiser records each winner in room.w.
  function bracket(room) {
    if (!room?.br?.size) return null;
    const rounds = [];
    let entrants = Array.from({ length: room.br.size }, (_, i) => room.br.slots?.['s' + i] ?? null);
    for (let r = 0; entrants.length > 1; r++) {
      const count = entrants.length / 2, matches = [];
      for (let i = 0; i < count; i++) {
        const id = `m${r}_${i}`, a = entrants[2 * i], b = entrants[2 * i + 1], w = room.w?.[id];
        const m = { id, r, i, a, b, title: roundName(count) + (count > 1 ? ` 第${i + 1}場` : ''), winner: undefined, state: 'wait' };
        if (a !== undefined && b !== undefined) {
          if (a === null || b === null) { m.winner = a ?? b; m.state = 'bye'; }
          else if (w === a || w === b) { m.winner = w; m.state = 'done'; }
          else m.state = 'open';
        }
        matches.push(m);
      }
      rounds.push({ name: roundName(count), matches });
      entrants = matches.map(m => m.winner);
    }
    const all = rounds.flatMap(r => r.matches);
    return { rounds, all, current: all.find(m => m.state === 'open') || null, champion: entrants[0] };
  }

  // Undoing a result also clears every later match it feeds.
  function undoPaths(room, id) {
    const out = {}; let [, r, i] = id.match(/^m(\d+)_(\d+)$/).map(Number);
    for (let left = room.br.size / 2 ** (r + 1); left >= 1; left /= 2, r++, i >>= 1) out[`w/m${r}_${i}`] = null;
    return out;
  }

  // One contestant per line. "12 小明" keeps 12 as the number; otherwise numbers continue.
  function parsePlayers(text, existing) {
    let next = Math.max(0, ...existing.map(p => p.no)) + 1, id = Math.max(0, ...existing.map(p => num(p.id))) + 1;
    const used = new Set(existing.map(p => p.no)), out = {}, clash = [];
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim(); if (!line) continue;
      const m = line.match(/^#?(\d{1,4})(?:\s*[.、,，:：)]\s*|\s+)(\S.*)$/);
      let no = m ? +m[1] : next; const name = (m ? m[2] : line).slice(0, 40);
      if (m && used.has(no)) { clash.push(no); continue; }
      while (used.has(no)) no++;
      used.add(no); next = Math.max(next, no + 1);
      out['p' + id++] = { no, name };
    }
    return { players: out, clash };
  }

  function setPath(obj, path, val) {
    const keys = path.split('/').filter(Boolean);
    if (!keys.length) return val ?? {};
    const top = { ...(obj || {}) }; let o = top;
    keys.slice(0, -1).forEach(k => { o = o[k] = { ...(o[k] && typeof o[k] === 'object' ? o[k] : {}) }; });
    const last = keys[keys.length - 1];
    if (val === null || val === undefined) delete o[last]; else o[last] = val;
    return top;
  }

  // Merge new writes into the unsent queue. The database refuses a parent and its child in one update.
  function queue(pending, updates) {
    let out = { ...pending };
    for (const [path, val] of Object.entries(updates)) {
      const parent = Object.keys(out).find(k => path.startsWith(k + '/'));
      if (parent) { out[parent] = setPath(out[parent], path.slice(parent.length + 1), val); continue; }
      Object.keys(out).forEach(k => { if (k.startsWith(path + '/')) delete out[k]; });
      out[path] = val;
    }
    return out;
  }

  // 1 v 16, 8 v 9 ...: the top two can only meet in the final.
  function seedOrder(size) {
    let o = [1];
    while (o.length < size) { const sum = o.length * 2 + 1; o = o.flatMap(x => [x, sum - x]); }
    return o;
  }

  const api = { seedOrder, judges, players, ranking, cut, bracket, undoPaths, parsePlayers, setPath, queue, roundName };
  if (typeof module !== 'undefined') module.exports = api; else root.L = api;
})(this);

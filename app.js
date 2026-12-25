'use strict';
// Link shape: #<database host>/<room>/<h | judge id>. "h" is the organiser.
// Host "local" means one phone enters everything and no database is needed.
// Inside Claude (IN_CLAUDE) that one phone is also backed up to the page's own storage.
const inClaude = !!window.IN_CLAUDE;
let cloudAsk = null;
const cloud = () => cloudAsk ||= inClaude && window.claude?.use ? window.claude.use('db').catch(() => null) : Promise.resolve(null);
const app = document.getElementById('app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const memory = {};   // used when the browser refuses to save, so the page still works while open
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k) ?? memory[k] ?? 'null') ?? d; } catch { return JSON.parse(memory[k] ?? 'null') ?? d; } },
  set(k, v) { const t = JSON.stringify(v); try { localStorage.setItem(k, t); delete memory[k]; return true; } catch { memory[k] = t; return false; } }
};
const okHost = h => /^local$|^[a-z0-9-]+(\.[a-z0-9-]+)?\.firebasedatabase\.app$|^[a-z0-9-]+\.firebaseio\.com$|^127\.0\.0\.1:\d+$/.test(h);
const local = h => h.startsWith('127.0.0.1');
const roomUrl = (h, r) => `${local(h) ? 'http' : 'https'}://${h}/rooms/${r}.json${local(h) ? '?ns=demo-battle' : ''}`;

let at = null, base = null, room = {}, pending = {}, loaded = false;
let es = null, live = false, beat = 0, sending = false, sendErr = '', retry = 0;
let ui = {};
let unsub = null, cloudOk = false, cloudOn = false, kept = true;

/* ---------- live connection ---------- */
function open_(h, r, me) {
  at = { h, r, me, one: h === 'local', key: `room/${r}/${me}` };
  const saved = store.get(at.key, {});
  base = saved.base || null; pending = saved.pending || {}; loaded = false; cloudOk = false; cloudOn = false; sendErr = '';
  ui = { tab: h === 'local' && room0(saved) ? 'score' : 'setup', votes: {}, order: 'player', entry: null, sel: null, slots: [], tie: [], draft: {} };
  ui.slots = store.get('slots/' + r, []);
  merge(); connect(); flush();
}
const room0 = saved => !!(saved.base?.cfg || saved.pending?.cfg);
function merge() {
  room = Object.entries(pending).reduce((o, [p, v]) => L.setPath(o, p, v), base || {});
}
function keep() { kept = store.set(at.key, { base, pending }); }
async function connectOne() {
  const here = at; live = true; loaded = !inClaude;
  const db = await cloud(); if (here !== at) return;
  if (!db) { loaded = true; draw(); return flush(); }
  cloudOn = true;
  unsub = db.doc('rooms/' + here.r).onSnapshot(s => {
    if (here !== at || s.metadata.fromCache || s.metadata.hasPendingWrites) return;
    if (s.exists && !sending) base = s.data();
    cloudOk = loaded = true; sendErr = ''; merge(); keep(); draw(); flush();
  }, () => { if (here === at) { cloudOk = false; loaded = true; sendErr = '備份中斷'; draw(); setTimeout(() => { if (here === at) { unsub = null; connectOne(); } }, 8000); } });
}
function connect() {
  if (at.one) { if (!unsub) connectOne(); return; }
  if (es) es.close();
  live = false; beat = Date.now();
  const mine = es = new EventSource(roomUrl(at.h, at.r));
  const on = e => {
    if (mine !== es) return;
    const { path, data } = JSON.parse(e.data);
    if (e.type === 'put') base = L.setPath(base, path, data);
    else for (const [k, v] of Object.entries(data || {})) base = L.setPath(base, path + '/' + k, v);
    if (e.type === 'put' && path === '/' && data === null) base = null;
    live = loaded = true; beat = Date.now(); merge(); keep(); draw(); flush();
  };
  mine.addEventListener('put', on); mine.addEventListener('patch', on);
  mine.addEventListener('keep-alive', () => { beat = Date.now(); });
  mine.onerror = () => { if (mine !== es) return; live = false; draw(); if (mine.readyState === 2) setTimeout(() => mine === es && connect(), 2500); };
}
setInterval(() => { if (at && !at.one && Date.now() - beat > 50000) connect(); }, 5000);
addEventListener('online', () => { if (at) { connect(); flush(); } });
document.addEventListener('visibilitychange', () => { if (!document.hidden) { awake(); if (at) { connect(); flush(); } } });

function write(updates) { pending = L.queue(pending, updates); merge(); keep(); draw(); flush(); }
async function flush() {
  if (sending || !at || !Object.keys(pending).length) return;
  if (at.one && inClaude && !cloudOn && !loaded) return;   // still finding out whether there is a backup store
  if (at.one && cloudOn && !cloudOk) return;                // never overwrite a backup we have not read yet
  sending = true; clearTimeout(retry);
  const here = at, sent = { ...pending };
  try {
    if (here.one) { if (cloudOn) await Promise.race([(await cloud()).doc('rooms/' + here.r).set(room), new Promise((_, no) => setTimeout(no, 12000, new Error('slow')))]); }
    else {
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 10000);
    const res = await fetch(roomUrl(here.h, here.r), { method: 'PATCH', body: JSON.stringify(sent), signal: stop.signal });
    clearTimeout(timer);
    if (!res.ok) throw Object.assign(new Error(), { status: res.status });
    }
    if (here === at) {
      for (const [p, v] of Object.entries(sent)) {
        base = L.setPath(base, p, v);
        if (pending[p] === v) delete pending[p];
      }
      sendErr = ''; merge(); keep();
    }
  } catch (e) { sendErr = here.one ? '未能備份' : e.status ? `資料庫拒絕(${e.status})` : '未連線'; }
  sending = false; draw();
  if (Object.keys(pending).length) retry = setTimeout(flush, sendErr ? (at?.one ? 5000 : 2000) : 0);
}
let lock = null;
async function awake() { if (lock && !lock.released) return; try { lock = await navigator.wakeLock?.request('screen'); } catch { lock = null; } }

/* ---------- drawing ---------- */
// Never redraw while a finger is down or someone is typing: it would swallow the tap or break 中文 input.
let held = false, due = 0, shown = '';
const typing = () => /^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName) && app.contains(document.activeElement);
function draw(force) {
  if (!force && (held || typing())) { clearTimeout(due); due = setTimeout(draw, 250); return; }
  const html = view() + (at ? '<div class="foot">@chilinng.select</div>' : '');
  if (html === shown) return;
  shown = html; app.innerHTML = html;
  app.querySelectorAll('[data-draft]').forEach(e => { e.value = ui.draft[e.id] ?? e.value; });
}
addEventListener('pointerdown', () => { held = true; }, true);
for (const t of ['pointerup', 'pointercancel']) addEventListener(t, () => setTimeout(() => { held = false; }, 60), true);
app.addEventListener('input', e => { if (e.target.dataset.draft !== undefined) { ui.draft[e.target.id] = e.target.value; if (!at) store.set('draft', ui.draft); } });

const btn = (act, text, cls = '', arg = '', extra = '') => `<button class="${cls}" data-act="${act}" data-arg="${esc(arg)}" ${extra}>${text}</button>`;
// Risky buttons need a second tap within 4 seconds.
const risky = (act, text, arg = '', cls = '') => { const on = ui.arm === act + arg; return btn('arm', on ? '再按一次確定' : text, on ? cls + ' arm' : cls, arg, `data-do="${act}"`); };
// Shared data is only trusted after checking: anyone holding a link could write to it.
const numOr = v => typeof v === 'number' ? v : undefined;
const maxOf = () => room.cfg.max === 100 ? 100 : 10, sizeOf = () => room.cfg.size === 16 ? 16 : 8;
const P = id => room.p?.[id] || { no: '', name: '(已刪除)' };
const tag = id => { const p = P(id); return `${esc(p.no)} ${esc(p.name)}`; };
function top_(sub) {
  const n = Object.keys(pending).length;
  const s = n ? (sendErr || !live ? [`未送出${n}項`, 'bad'] : ['傳送中', '']) : live ? ['已同步', ''] : ['重新連線中', 'bad'];
  if (at.one) {
    const t = !kept && !cloudOn ? ['未能儲存', 'bad'] : sendErr ? ['未備份', 'bad'] : n ? ['備份中', ''] : ['已儲存', ''];
    return `<header><b>${esc(room.cfg?.name)}<small>一部手機輸入</small></b><span class="net ${t[1]}" role="status">${t[0]}</span></header>` +
      (sendErr ? `<p class="pad warn">${esc(sendErr)}，${kept ? '分數暫時只存在這部手機，會自動再試。' : '請不要關閉這一頁。'}</p>` : '');
  }
  return `<header><b>${esc(room.cfg?.name)}<small>${esc(sub)}</small></b><span class="net ${s[1]}" role="status">${s[0]}</span></header>` +
    (n && sendErr ? `<p class="pad warn">${esc(sendErr)}，分數已存在手機，會自動重送。請勿清除瀏覽器資料。</p>` : '');
}
function view() {
  if (!at) return create();
  if (!room.cfg) return `<div class="pad"><h1>${loaded ? '找不到這場比賽' : '連線中…'}</h1><p>${loaded ? '請向主辦重新拿連結。' : '如果等很久，請檢查網絡。'}</p></div>`;
  if (at.me === 'h') return host();
  if (!room.cfg.judges?.[at.me]) return `<div class="pad"><h1>這條評審連結已停用</h1><p>請向主辦拿新連結。</p></div>`;
  return judge();
}

const RULES = '{"rules":{"rooms":{"$room":{".read":"$room.length >= 20",".write":"$room.length >= 20"}}}}';
const dbHelp = `<details><summary>怎樣拿到這條網址(免費，只做一次)</summary><ol>
<li>用Google帳號打開 <a href="https://console.firebase.google.com" target="_blank" rel="noopener">console.firebase.google.com</a>，建立一個專案。</li>
<li>左邊選Databases &amp; Storage，再選Realtime Database，按Create database。地區選新加坡，再選Locked mode。</li>
<li>打開Rules分頁，全部換成下面這段，按Publish。<textarea readonly id="rules" rows="4">${esc(RULES)}</textarea></li>
<li>回到Data分頁，複製最上面的https網址，貼到上面那一格。</li></ol></details>`;
function create() {
  const mine = store.get('mine', []), old = [...mine, ...(ui.cloudRooms || []).filter(c => !mine.some(m => m.hash === c.hash))].slice(0, 10);
  const f = (id, label, hint, tagName = 'input', ph = '') => `<label for="${id}">${label}<small>${hint}</small></label>` +
    (tagName === 'input' ? `<input id="${id}" data-draft placeholder="${ph}" autocomplete="off">` : `<textarea id="${id}" data-draft placeholder="${ph}"></textarea>`);
  return `<div class="top"><h1>舞蹈比賽<em>即時計分</em></h1><p>由海選到冠軍 分數打完就有結果</p></div><div class="foot">@chilinng.select</div><div class="pad">
    <p></p>${btn('demo', '先用示範資料試一次')}
    ${old.length ? `<h2>繼續之前的比賽</h2>${old.map(o => btn('goto', esc(o.name), 'go', o.hash)).join('<p></p>')}<h2>建立新比賽</h2>` : ''}
    ${f('name', '比賽名稱', '評審會在手機頂部看到')}
    ${inClaude ? '' : f('db', 'Firebase資料庫網址(可以不填)', '不填：這一部手機輸入所有評審的分數。填了：每位評審用自己手機') + dbHelp}
    ${f('js', '評審', '每行一位', 'textarea', '評審A&#10;評審B&#10;評審C')}
    ${f('ps', '選手', '每行一位。名字前面可以加號碼，不加就自動編號', 'textarea', '小明&#10;阿花&#10;或者：12 小明')}
    <label>滿分</label><div class="seg">${[10, 100].map(x => btn('max', x + '分', '', x, `aria-pressed="${(ui.max || 10) === x}"`)).join('')}</div>
    ${ui.err ? `<p class="warn" role="alert">${esc(ui.err)}</p>` : ''}<p></p>
    ${btn('create', ui.busy ? '建立中…' : '建立比賽', 'go', '', ui.busy ? 'disabled' : '')}</div>`;
}

/* ---------- organiser ---------- */
function host() {
  const tabs = [['setup', '設定'], ...(at.one ? [['score', '計分']] : []), ['rank', '排名'], ['battle', '對戰']];
  return top_('主辦') + `<nav class="seg">${tabs.map(([k, t]) => btn('tab', t, '', k, `aria-pressed="${ui.tab === k}"`)).join('')}</nav><div class="pad">` +
    ({ setup: hostSetup, score: oneScore, rank: hostRank, battle: hostBattle }[ui.tab])() + '</div>';
}
const link = me => location.href.split('#')[0] + `#${at.h}/${at.r}/${me}`;
function qr(text) { const q = qrcode(0, 'M'); q.addData(text); q.make(); return `<div class="qr">${q.createSvgTag({ cellSize: 4, margin: 2, scalable: true })}</div>`; }
const renameRow = (id, name) => `<div class="row"><span class="f"><input id="rn" value="${esc(name)}" aria-label="新名字" autocomplete="off"></span>${btn('rename', '儲存', '', id)}${btn('ren', '取消', '', '')}</div>`;
function hostSetup() {
  const js = L.judges(room), ps = L.players(room), locked = !!room.qual;
  return (at.one ? '<h2>評審</h2>' : `<h2>評審連結</h2><p class="dim">每人一條，不可共用。讓評審掃QR code，或者複製後傳給對方。</p>`) +
    js.map(j => `${ui.ren === j.id ? renameRow(j.id, j.name) : `<div class="row"><span class="f">${esc(j.name)}</span>${btn('ren', '改名', '', j.id)}${at.one ? '' : btn('qr', 'QR', '', j.id) + btn('copy', ui.copied === j.id ? '已複製' : '複製', '', j.id)}${locked ? '' : risky('delJudge', '刪除', j.id)}</div>`}${ui.qr === j.id ? qr(link(j.id)) : ''}`).join('') +
    (ui.copyText ? `<p>無法自動複製，請長按選取：</p><textarea readonly>${esc(ui.copyText)}</textarea>` : '') +
    (locked ? '<p class="dim">晉級名單已確定，評審和選手已鎖定。要改的話，先到「對戰」分頁退回海選。</p>' :
      `<label for="nj">加評審</label><input id="nj" data-draft autocomplete="off"><p></p>${btn('addJudge', '加入評審')}`) +
    `<h2>選手(${ps.length}位)</h2>` + (locked ? '' : `<label for="np">加選手<small>每行一位</small></label><textarea id="np" data-draft></textarea>${ui.err ? `<p class="warn" role="alert">${esc(ui.err)}</p>` : ''}<p></p>${btn('addPlayers', '加入選手')}`) +
    ps.map(p => ui.ren === p.id ? renameRow(p.id, p.name) : `<div class="row"><span class="n">${esc(p.no)}</span><span class="f">${esc(p.name)}</span>${btn('ren', '改名', '', p.id)}${locked ? '' : risky('delPlayer', '刪除', p.id)}</div>`).join('') +
    (at.one ? `<p></p>${btn('home', '回到首頁')}` : `<h2>主辦連結</h2><p class="dim">存一條給自己，換手機也能接手。不要傳給評審。</p>${btn('copy', ui.copied === 'h' ? '已複製' : '複製主辦連結', '', 'h')} ${btn('home', '回到首頁')}`);
}
// One phone: a score box per judge for each contestant.
function oneScore() {
  if (room.qual) return '<p>晉級名單已確定，請到「對戰」。要改分，先在「對戰」退回海選。</p>';
  const js = L.judges(room), ps = L.players(room), max = maxOf(), has = (j, p) => numOr(room.s?.[j]?.[p]);
  if (!js.length || !ps.length) return '<p>先在「設定」加入評審和選手。</p>';
  if (!ps.some(p => p.id === ui.sel) || !js.some(j => j.id === ui.j)) {
    const p = ps.find(q => js.some(j => has(j.id, q.id) === undefined)) || ps[0];
    ui.sel = p.id; ui.j = (js.find(j => has(j.id, p.id) === undefined) || js[0]).id; ui.entry = null;
  }
  const p = P(ui.sel), left = ps.length * js.length - ps.reduce((n, q) => n + js.filter(j => has(j.id, q.id) !== undefined).length, 0);
  const rows = Object.fromEntries(L.ranking(room).map(r => [r.id, r]));
  return `<div class="who one"><i>${esc(p.no)}</i><span>${esc(p.name)}</span></div>
    <div class="boxes">${js.map(j => btn('jsel', `<small>${esc(j.name)}</small>${j.id === ui.j ? esc(ui.entry ?? has(j.id, ui.sel) ?? '–') : has(j.id, ui.sel) ?? '–'}`, '', j.id, `aria-pressed="${j.id === ui.j}"`)).join('')}</div>
    ${keys()}${btn('saveOne', !left && ui.entry === null ? '全部輸入完了' : '儲存，下一個', 'go', '', ui.entry === null || !/\d/.test(ui.entry) ? 'disabled' : '')}
    <p class="${ui.err ? 'warn' : 'dim'}" role="status">${ui.err ? esc(ui.err) : left ? `還欠${left}個分數，滿分${max}。` : '全部齊了，可以去「排名」。'}</p>
    <div class="seg">${[['player', '逐位選手輸入'], ['judge', '逐位評審輸入']].map(([k, t]) => btn('order', t, '', k, `aria-pressed="${ui.order === k}"`)).join('')}</div>
    <div class="list">${ps.map(q => btn('sel', `<span class="n">${esc(q.no)}</span><span class="f">${esc(q.name)}</span><strong>${rows[q.id].missing ? `欠${rows[q.id].missing}` : rows[q.id].total}</strong>`, q.id === ui.sel ? 'on' : '', q.id)).join('')}</div>`;
}
const keys = () => `<div class="keys">${[1, 2, 3, 4, 5, 6, 7, 8, 9, '.', 0].map(k => btn('key', k, '', k, k === '.' ? 'aria-label="小數點"' : '')).join('')}${btn('key', '⌫', '', 'x', 'aria-label="刪除"')}</div>`;
// One phone: tap the name each judge chose, then confirm the match.
function oneVote(m, js) {
  const key = m.id + '/' + m.k; if (ui.mkey !== key) { ui.mkey = key; ui.votes = {}; }
  const n = js.filter(j => ui.votes[j.id]).length;
  return `<h2>${m.title}${m.extra ? `，平手加賽第${m.extra}次` : ''}</h2>` + js.map(j => `<p class="jn">${esc(j.name)}選：</p><div class="two">${[[m.a, 'a'], [m.b, 'b']].map(([id, c]) => btn('mark', tag(id), `${c} ${ui.votes[j.id] ? (ui.votes[j.id] === id ? 'pick' : 'off') : ''}`, j.id + '/' + id, `aria-pressed="${ui.votes[j.id] === id}"`)).join('')}</div>`).join('') +
    `<p></p>${btn('decide', n < js.length ? `已選${n}/${js.length}位評審` : '確定這場結果', 'go sure', '', n < js.length ? 'disabled' : '')}`;
}
function hostRank() {
  const rows = L.ranking(room), js = L.judges(room), size = sizeOf(), c = L.cut(rows, size);
  const miss = js.map((j, i) => ({ name: j.name, n: rows.filter(r => r.scores[i] === undefined).length })).filter(x => x.n);
  const locked = !!room.qual;
  let out = `<div class="seg">${[8, 16].map(x => btn('size', x + '強', '', x, `aria-pressed="${size === x}" ${locked ? 'disabled' : ''}`)).join('')}</div>`;
  if (locked) out += `<p><b>晉級名單已確定。</b></p>`;
  else if (!js.length || rows.length < 2) out += '<p class="warn">至少要有1位評審和2位選手。</p>';
  else if (miss.length) out += `<p class="warn">還欠分數：${miss.map(m => `${esc(m.name)}欠${m.n}個`).join('、')}</p><p class="dim">有選手缺席的話，到「設定」刪除那個名字，就不用等。</p>`;
  else {
    if (rows.length <= size) out += `<p>只有${rows.length}位選手，全部晉級，空位當輪空。</p>`;
    if (c.tied.length) out += `<h2>同分，要選${c.need}位</h2><p>這${c.tied.length}位同樣是${c.tied[0].total}分。加賽後按晉級者的名字。</p><div class="chips">${c.tied.map(r => btn('tie', tag(r.id), ui.tie.includes(r.id) ? 'on' : '', r.id, `aria-pressed="${ui.tie.includes(r.id)}"`)).join('')}</div>`;
    const ok = ui.tie.filter(id => c.tied.some(t => t.id === id)).length === c.need;
    out += `<p></p>${btn('qual', '確定晉級名單', 'go', '', ok ? '' : 'disabled')}`;
  }
  out += rows.map((r, i) => (i === size ? `<div class="line">${size}強界線</div>` : '') +
    `<div class="row"><span class="n">${r.missing ? '…' : r.rank}</span><span class="f">${tag(r.id)}<small>${r.scores.map(s => s ?? '未評').join(' + ')}</small></span><strong>${r.total}</strong></div>`).join('');
  return out + `<p></p>${btn('copyAll', ui.copied === 'all' ? '已複製' : '複製全部結果')}`;
}
function hostBattle() {
  if (!room.qual) return '<p>先在「排名」確定晉級名單。</p>';
  const q = Object.values(room.qual), size = sizeOf();
  const back = `<h2>退回</h2><p class="dim">會清除對戰表和所有投票，海選分數保留。有晉級者臨時退出時：退回海選，到「設定」刪除那個名字，再重新確定名單，後一名會自動補上。</p>${risky('unqual', '退回海選')}`;
  if (!room.br) {
    const s = ui.slots, left = q.filter(id => !s.includes(id));
    return `<h2>排對戰表</h2><p>按名字，會依次填入下一個空位。按已填的位置可以取走。</p><div class="chips">${left.map(id => btn('fill', tag(id), '', id)).join('') || '全部排好了。'}</div><p></p>${btn('seed', '先按名次填好(第1對第' + size + ')')}` +
      Array.from({ length: size / 2 }, (_, i) => `<div class="pair"><b>第${i + 1}場</b>${[0, 1].map(k => { const n = 2 * i + k, id = s[n]; return btn('take', id ? tag(id) : '空位', id ? 'ab'[k] : 'empty', n); }).join('')}</div>`).join('') +
      (left.length ? '' : q.length < size ? '<p class="dim">空位當輪空，對手自動晉級。</p>' : '') +
      btn('start', '開始對戰', 'go', '', left.length ? 'disabled' : '') + back;
  }
  const b = L.bracket(room), js = L.judges(room);
  const side = (m, id, n) => `<div class="s ${m.winner && id ? (m.winner === id ? 'win' : 'lose') : ''}"><span>${id ? tag(id) : id === null ? '輪空' : '待定'}</span>${m.state === 'done' ? n + '票' : ''}</div>`;
  return (b.champion ? `<div class="champ"><span>冠軍</span><b>${tag(b.champion)}</b></div>` : '') +
    (at.one && b.current ? oneVote(b.current, js) : '') +
    b.rounds.map(r => `<h2>${r.name}</h2>` + r.matches.map(m => {
      const now = b.current?.id === m.id;
      const info = now ? `進行中${m.extra ? `，平手，加賽第${m.extra}次` : ''}${at.one ? '' : '。已投：' + (js.filter(j => m.votes[j.id]).map(j => esc(j.name)).join('、') || '未有')}` : { done: '完成', bye: '輪空', open: '等候', wait: '等候' }[m.state];
      return `<div class="m ${now ? 'now' : ''}"><div class="t"><span>${m.title}，${info}</span>${m.state === 'done' || (now && (m.extra || Object.keys(m.votes).length)) ? risky('reset', '重投', m.id) : ''}</div>${side(m, m.a, m.va)}${side(m, m.b, m.vb)}</div>`;
    }).join('')).join('') + btn('copyAll', ui.copied === 'all' ? '已複製' : '複製全部結果') + back;
}
function resultText() {
  const js = L.judges(room), b = L.bracket(room), t = id => id ? `${P(id).no} ${P(id).name}` : '輪空';
  let s = `${room.cfg.name}\n\n海選(${js.map(j => j.name).join(' + ')})\n` + L.ranking(room).map(r => `${r.rank}. ${t(r.id)}：${r.scores.map(x => x ?? '未評').join(' + ')} = ${r.total}`).join('\n');
  if (b) s += '\n' + b.rounds.map(r => `\n${r.name}\n` + r.matches.map(m => m.state === 'done' ? `${t(m.a)} ${m.va}:${m.vb} ${t(m.b)}，勝：${t(m.winner)}` : `${m.a === undefined ? '待定' : t(m.a)} 對 ${m.b === undefined ? '待定' : t(m.b)}`).join('\n')).join('\n') + (b.champion ? `\n\n冠軍：${t(b.champion)}` : '');
  return s;
}

/* ---------- judge ---------- */
function judge() {
  const me = room.cfg.judges[at.me], head = top_('評審：' + me);
  if (room.br) return head + judgeBattle();
  if (room.qual) return head + `<div class="pad"><h1>晉級名單</h1><p>等主辦排好對戰表，這裡會自動跳到投票。</p>${Object.values(room.qual).map(id => `<div class="row">${tag(id)}</div>`).join('')}</div>`;
  const ps = L.players(room), mine = Object.fromEntries(Object.entries(room.s?.[at.me] || {}).filter(e => typeof e[1] === 'number')), done = ps.filter(p => mine[p.id] !== undefined).length, max = maxOf();
  if (!ps.length) return head + '<p class="pad">主辦還沒有加入選手。</p>';
  if (!ps.some(p => p.id === ui.sel)) { ui.sel = (ps.find(p => mine[p.id] === undefined) || ps[0]).id; ui.entry = null; }
  const p = P(ui.sel), has = mine[ui.sel];
  return head + `<div class="who"><i>${esc(p.no)}</i><span>${esc(p.name)}</span><output>${esc(ui.entry ?? has ?? '–')}</output></div>
    ${keys()}
    <div class="pad">${btn('save', done === ps.length && ui.entry === null ? '全部評完了' : '儲存，下一位', 'go', '', ui.entry === null || !/\d/.test(ui.entry) ? 'disabled' : '')}
    <p class="${ui.err ? 'warn' : 'dim'}" role="status">${ui.err ? esc(ui.err) : `已評${done}/${ps.length}位，滿分${max}。按下面的名字可以改分。`}</p>
    <div class="list">${ps.map(q => btn('sel', `<span class="n">${esc(q.no)}</span><span class="f">${esc(q.name)}</span><strong>${mine[q.id] ?? '未評'}</strong>`, q.id === ui.sel ? 'on' : '', q.id)).join('')}</div></div>`;
}
function judgeBattle() {
  const b = L.bracket(room), m = b.current, l = b.last;
  const last = l ? `<div class="last">上一場：<b>${tag(l.winner)}</b>勝，${Math.max(l.va, l.vb)}比${Math.min(l.va, l.vb)}</div>` : '';
  if (!m) return b.champion ? `<div class="champ"><span>冠軍</span><b>${tag(b.champion)}</b></div>` + last : last;
  const key = m.id + '/' + m.k;
  if (ui.mkey !== key) { ui.mkey = key; ui.pick = null; ui.since = Date.now(); }
  const voted = m.votes[at.me], pick = voted || ui.pick, n = Object.keys(m.votes).length;
  const side = (id, c) => btn('pick', `<small>${esc(P(id).no)}</small>${esc(P(id).name)}`, `${c} ${pick ? (pick === id ? 'pick' : 'off') : ''}`, id, `aria-pressed="${pick === id}" ${voted ? 'disabled' : ''}`);
  return last + `<div class="pad"><h2>${m.title}${m.extra ? `，平手加賽第${m.extra}次` : ''}</h2></div><div class="vs">${side(m.a, 'a')}${side(m.b, 'b')}</div><div class="pad">` +
    (voted ? `<p><b>已投${esc(P(voted).name)}。</b>等其他評審，${n}/${L.judges(room).length}。投錯了請找主辦按「重投」。</p>` : btn('vote', ui.pick ? `確定選${esc(P(ui.pick).name)}` : '按贏家的名字', 'go sure', '', ui.pick ? '' : 'disabled')) + '</div>';
}

/* ---------- buttons ---------- */
const val = id => (document.getElementById(id)?.value || '').trim();
const unlocked = () => !room.qual;
async function copy(text, mark) {
  try { await navigator.clipboard.writeText(text); ui.copied = mark; ui.copyText = ''; } catch { ui.copyText = text; ui.tab = 'setup'; }
  draw(true); setTimeout(() => { ui.copied = ''; draw(); }, 2000);
}
const newId = (ids) => Math.max(0, ...ids.map(i => parseInt(i.slice(1), 10))) + 1;
const remember = (name, hash) => store.set('mine', [{ name, hash }, ...store.get('mine', [])].slice(0, 10));
// Inside Claude the address bar cannot carry the room, so remember it instead.
function go(hash) { if (inClaude) { store.set('last', hash); route(); } else if (location.hash === hash) route(); else { location.hash = hash; if (hash.startsWith('#local')) route(); } }
function newRoom() {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  return [...crypto.getRandomValues(new Uint8Array(24))].map(x => abc[x % abc.length]).join('');
}
function begin(r, first) {
  store.set(`room/${r}/h`, { base: {}, pending: first });
  remember(first.cfg.name, `#local/${r}/h`); go(`#local/${r}/h`);
  if (!room.cfg) write(first);
}
const act = {
  goto(h) { go(h); }, home() { go(''); },
  max(x) { ui.max = +x; },
  async create() {
    if (ui.busy) return;
    const h = inClaude || !val('db') ? 'local' : val('db').replace(/^https?:\/\//, '').replace(/\/.*$/, '').toLowerCase(), names = val('js').split(/\r?\n/).map(x => x.trim().slice(0, 30)).filter(Boolean);
    const { players, clash } = L.parsePlayers(val('ps'), []);
    ui.err = !val('name') ? '請填比賽名稱。' : !okHost(h) ? '資料庫網址不對，應該以firebasedatabase.app或firebaseio.com結尾。' : !names.length ? '至少填1位評審。' : clash.length ? `選手號碼重複：${clash.join('、')}` : '';
    if (ui.err) return;
    const r = newRoom();
    const cfg = { name: val('name').slice(0, 60), size: Object.keys(players).length >= 32 ? 16 : 8, max: ui.max || 10, judges: Object.fromEntries(names.map((n, i) => ['j' + (i + 1), n])) };
    if (h === 'local') { store.set('draft', {}); ui.draft = {}; begin(r, { cfg, p: players }); return; }
    ui.busy = true; draw(true);
    try {
      const res = await fetch(roomUrl(h, r), { method: 'PATCH', body: JSON.stringify({ cfg, p: players }) });
      if (!res.ok) throw Object.assign(new Error(), { status: res.status });
      const hash = `#${h}/${r}/h`;
      store.set('db', 'https://' + h); remember(cfg.name, hash); store.set('draft', {});
      location.hash = hash;
    } catch (e) { ui.err = e.status === 401 || e.status === 403 ? '資料庫拒絕寫入。請檢查「規則」分頁有沒有貼好並按「發布」。' : '連不上資料庫，請檢查網址和網絡。'; }
    ui.busy = false;
  },
  // A made-up event with one contestant left to score, so the whole flow can be tried in half a minute.
  demo() {
    const r = newRoom(), names = ['小明', '阿花', '小傑', '阿樂', '小雨', '阿豪', '小美', '阿力', '小天', '阿晴'];
    const p = Object.fromEntries(names.map((name, i) => ['p' + (i + 1), { no: i + 1, name }])), base10 = [8.5, 9, 7.5, 8, 6.5, 9.5, 7, 8, 6];
    const s = Object.fromEntries([0, 0.5, -0.5].map((d, j) => ['j' + (j + 1), Object.fromEntries(base10.map((v, i) => ['p' + (i + 1), v + d]))]));
    begin(r, { cfg: { name: '示範比賽', size: 8, max: 10, judges: { j1: '評審A', j2: '評審B', j3: '評審C' } }, p, s });
  },
  tab(t) { ui.tab = t; ui.err = ''; scrollTo(0, 0); },
  qr(id) { ui.qr = ui.qr === id ? '' : id; },
  copy(id) { copy(link(id), id); }, copyAll() { copy(resultText(), 'all'); },
  ren(id) { ui.ren = id; }, rename(id) {
    const n = val('rn').slice(0, id[0] === 'j' ? 30 : 40); ui.ren = ''; if (!n) return;
    if (id[0] === 'j' ? room.cfg.judges?.[id] : room.p?.[id]) write({ [id[0] === 'j' ? 'cfg/judges/' + id : `p/${id}/name`]: n });
  },
  addJudge() { const n = val('nj').slice(0, 30); if (!n || !unlocked()) return; ui.draft.nj = ''; write({ ['cfg/judges/j' + newId([...Object.keys(room.cfg.judges || {}), ...Object.keys(room.s || {})])]: n }); },
  delJudge(id) { if (unlocked()) write({ ['cfg/judges/' + id]: null }); },
  addPlayers() {
    if (!unlocked()) return;
    const { players, clash } = L.parsePlayers(val('np'), L.players(room));
    ui.err = clash.length ? `這些號碼已有人用，沒有加入：${clash.join('、')}` : '';
    ui.draft.np = ''; const up = {};
    for (const [id, p] of Object.entries(players)) up['p/' + id] = p;
    if (Object.keys(up).length) write(up);
  },
  delPlayer(id) {
    if (!unlocked()) return; const up = { ['p/' + id]: null };
    Object.keys(room.s || {}).forEach(j => { if (room.s[j][id] !== undefined) up[`s/${j}/${id}`] = null; }); write(up);
  },
  size(x) { if (unlocked()) { ui.tie = []; write({ 'cfg/size': +x }); } },
  tie(id) { ui.tie = ui.tie.includes(id) ? ui.tie.filter(x => x !== id) : [...ui.tie, id]; },
  qual() {
    const rows = L.ranking(room), c = L.cut(rows, sizeOf()), t = c.tied.filter(r => ui.tie.includes(r.id));
    if (room.qual || rows.some(r => r.missing) || t.length !== c.need) return;
    ui.slots = []; ui.tab = 'battle'; scrollTo(0, 0);
    write({ qual: Object.fromEntries([...c.sure, ...t].map((r, i) => ['q' + String(i).padStart(2, '0'), r.id])) });
  },
  fill(id) { const n = sizeOf(); for (let i = 0; i < n; i++) if (!ui.slots[i]) { ui.slots[i] = id; break; } },
  seed() { const q = Object.values(room.qual); ui.slots = L.seedOrder(sizeOf()).map(n => q[n - 1]); },
  take(n) { ui.slots[+n] = undefined; },
  start() {
    const q = Object.values(room.qual || {}), size = sizeOf();
    if (room.br || !q.every(id => ui.slots.includes(id))) return;
    const slots = {}; ui.slots.forEach((id, i) => { if (id) slots['s' + i] = id; }); write({ br: { size, slots } }); scrollTo(0, 0);
  },
  reset(id) { write(L.resetPaths(room, id)); },
  unqual() { ui.slots = []; ui.tie = []; write({ qual: null, br: null, v: null, rst: null }); },
  sel(id) { ui.sel = id; ui.entry = null; ui.err = ''; if (at.one) { const j = L.judges(room).find(x => room.s?.[x.id]?.[id] === undefined); if (j && ui.order === 'player') ui.j = j.id; } scrollTo(0, 0); },
  jsel(id) { ui.j = id; ui.entry = null; ui.err = ''; }, order(k) { ui.order = k; },
  saveOne() {
    const v = parseFloat(ui.entry); if (!Number.isFinite(v) || room.qual) return;
    const path = `s/${ui.j}/${ui.sel}`, after = L.setPath(room, path, v), cells = [];
    const js = L.judges(room), ps = L.players(room);
    if (ui.order === 'player') ps.forEach(p => js.forEach(j => cells.push([j.id, p.id]))); else js.forEach(j => ps.forEach(p => cells.push([j.id, p.id])));
    const i = cells.findIndex(c => c[0] === ui.j && c[1] === ui.sel);
    const next = [...cells.slice(i + 1), ...cells.slice(0, i)].find(([j, p]) => after.s?.[j]?.[p] === undefined);
    ui.entry = null; ui.err = ''; if (next) [ui.j, ui.sel] = next;
    write({ [path]: v });
  },
  mark(x) { const [j, id] = x.split('/'); ui.votes = { ...ui.votes, [j]: id }; },
  decide() {
    const m = L.bracket(room)?.current, js = L.judges(room);
    if (!m || m.id + '/' + m.k !== ui.mkey || !js.every(j => [m.a, m.b].includes(ui.votes[j.id]))) return;
    write(Object.fromEntries(js.map(j => [`v/${m.id}/r${m.k}/${j.id}`, ui.votes[j.id]]))); scrollTo(0, 0);
  },
  key(k) {
    const max = maxOf(); let e = ui.entry ?? ''; ui.err = '';
    if (k === 'x') { e = ui.entry === null ? '' : e.slice(0, -1); ui.entry = e; return; }
    if (k === '.') { if (e.includes('.')) return; e = (e || '0') + '.'; } else e = (e === '0' ? '' : e) + k;
    if (/\.\d{3}/.test(e)) { ui.err = '最多2位小數。'; return; }
    if (parseFloat(e) > max) { ui.err = `最高${max}分。`; return; }
    ui.entry = e;
  },
  save() {
    const v = parseFloat(ui.entry); if (!Number.isFinite(v) || room.qual) return;
    const id = ui.sel, ps = L.players(room), i = ps.findIndex(p => p.id === id), mine = { ...room.s?.[at.me], [id]: v };
    const next = [...ps.slice(i + 1), ...ps.slice(0, i)].find(p => mine[p.id] === undefined);
    ui.entry = null; if (next) ui.sel = next.id;
    write({ [`s/${at.me}/${id}`]: v });
  },
  // A tap just after the match changes was meant for the previous one, so ignore it.
  pick(id) { if (Date.now() - ui.since > 600) ui.pick = id; },
  vote() {
    const m = L.bracket(room)?.current; if (!m || m.id + '/' + m.k !== ui.mkey || m.votes[at.me] || ![m.a, m.b].includes(ui.pick)) return;
    write({ [`v/${m.id}/r${m.k}/${at.me}`]: ui.pick });
  }
};
let armTimer = 0;
app.addEventListener('click', async e => {
  const b = e.target.closest('button[data-act]'); if (!b || b.disabled) return;
  held = false; awake();
  const { act: a, arg, do: go } = b.dataset;
  if (a === 'arm') {
    clearTimeout(armTimer);
    if (ui.arm === go + arg) { ui.arm = ''; act[go](arg); }
    else { ui.arm = go + arg; armTimer = setTimeout(() => { ui.arm = ''; draw(); }, 4000); }
  } else { ui.arm = ''; await act[a](arg); }
  if (at && ['fill', 'take', 'seed', 'start', 'qual'].includes(a)) store.set('slots/' + at.r, ui.slots);
  draw(true);
});

/* ---------- start ---------- */
function route() {
  if (es) { es.close(); es = null; }
  if (unsub) { unsub(); unsub = null; }
  let where = ''; try { where = decodeURIComponent((inClaude ? store.get('last', '') : location.hash).slice(1)); } catch { /* broken link: show the start page */ }
  const [h, r, me] = where.split('/');
  at = null; shown = '';
  if (okHost(h || '') && /^[A-Za-z0-9]{20,}$/.test(r || '') && /^(h|j\d+)$/.test(me || '')) open_(h, r, me);
  else {
    ui = { draft: { db: store.get('db', ''), ...store.get('draft', {}) } };
    cloud().then(db => db?.collection('rooms').get()).then(q => { if (q && !at) { ui.cloudRooms = q.docs.map(d => ({ name: d.data().cfg?.name || '未命名', hash: `#local/${d.id}/h` })); draw(); } }).catch(() => {});
  }
  draw(true);
}
addEventListener('hashchange', route);
if (!inClaude && 'serviceWorker' in navigator && isSecureContext) {
  // Save every file once, so the very next visit already works without signal.
  navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready).then(() => caches.open('battle'))
    .then(c => c.addAll(['./', 'style.css', 'logic.js', 'qrcode.js', 'app.js', 'heavy.woff2', 'serif.woff2'].map(f => new URL(f, location.href.split('#')[0]).href))).catch(() => {});
}
route(); awake();

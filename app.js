'use strict';
// Frontend for one organiser phone and one phone per judge, however many judges there are. The backend is a Firebase Realtime Database.
// Link shape: #<database host, empty for the built-in one>/<id>/<h | v | judge id>. "h" is the organiser, "v" the audience.
// The audience id opens a separate copy without scores, so that link can be shared freely: see database.rules.json.
const app = document.getElementById('app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const memory = {};   // used when the browser refuses to save, so the page still works while open
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k) ?? memory[k] ?? 'null') ?? d; } catch { return JSON.parse(memory[k] ?? 'null') ?? d; } },
  set(k, v) { const t = JSON.stringify(v); try { localStorage.setItem(k, t); delete memory[k]; } catch { memory[k] = t; } }
};
const okHost = h => /^[a-z0-9-]+(\.[a-z0-9-]+)?\.firebasedatabase\.app$|^[a-z0-9-]+\.firebaseio\.com$|^127\.0\.0\.1:\d+$/.test(h);
const toHost = url => url.trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '').toLowerCase();
const local = h => h.startsWith('127.0.0.1');
const dbUrl = (h, path) => `${local(h) ? 'http' : 'https'}://${h}/${path}.json${local(h) ? '?ns=demo-battle' : ''}`;
const backend = () => okHost(toHost(window.BACKEND || '')) ? toHost(window.BACKEND) : '';

let at = null, base = null, room = {}, pending = {}, loaded = false;
let es = null, live = false, beat = 0, sending = false, sendErr = '', retry = 0;
let ui = {}, pub = {}, poll = 0;

/* ---------- backend connection ---------- */
function open_(h, r, me) {
  at = { h, r, me, key: `room/${r}/${me}` };
  const saved = store.get(at.key, {});
  base = saved.base || null; pending = saved.pending || {}; loaded = false; sendErr = '';
  ui = { tab: 'setup', cat: store.get('cat/' + r + me, ''), entry: null, sel: null, tie: [], draft: {} };
  pub = { done: '', err: '', busy: false };
  merge(); connect(); flush();
}
function merge() { room = Object.entries(pending).reduce((o, [p, v]) => L.setPath(o, p, v), base || {}); }
function keep() { store.set(at.key, { base, pending }); }
function connect() {
  if (at.me === 'v') return look();
  if (es) es.close();
  live = false; beat = Date.now();
  const mine = es = new EventSource(dbUrl(at.h, 'rooms/' + at.r));
  const on = e => {
    if (mine !== es) return;
    const { path, data } = JSON.parse(e.data);
    if (e.type === 'put') base = L.setPath(base, path, data);
    else for (const [k, v] of Object.entries(data || {})) base = L.setPath(base, path + '/' + k, v);
    if (e.type === 'put' && path === '/' && data === null) base = null;
    live = loaded = true; beat = Date.now(); merge(); keep(); draw(); flush();
    if (at.me === 'h' && room.cfg && !room.c) write(L.migrate(room));
    if (at.me === 'h' && room.c && !room.cfg.per) write(Object.fromEntries([['cfg/per', true], ...cats().flatMap(c => Object.keys(c.cfg.judges).map(j => [`c/${c.id}/on/${j}`, true]))]));
    publish();
  };
  mine.addEventListener('put', on); mine.addEventListener('patch', on);
  mine.addEventListener('keep-alive', () => { beat = Date.now(); });
  mine.onerror = () => { if (mine !== es) return; live = false; draw(); if (mine.readyState === 2) setTimeout(() => mine === es && connect(), 2500); };
}
// The audience asks every 10 seconds instead of holding a connection open: the free database allows only 100 of those,
// and they belong to the organiser and judges.
async function look() {
  clearTimeout(poll); const here = at, stop = new AbortController(), timer = setTimeout(() => stop.abort(), 9000);
  try {
    const res = await fetch(dbUrl(at.h, 'views/' + at.r), { signal: stop.signal }); if (!res.ok) throw 0;
    const got = await res.json(); if (here !== at) return;
    base = got; live = loaded = true; merge(); keep();
  } catch { if (here === at) live = false; } finally { clearTimeout(timer); }
  if (here !== at) return;
  draw(); clearTimeout(poll); if (!document.hidden) poll = setTimeout(look, 10000);
}
// The organiser's phone keeps the audience copy up to date.
async function publish() {
  if (at?.me !== 'h' || !loaded || !room.c || pub.busy || Object.keys(pending).length) return;
  if (!room.view) return write({ view: newId24() });
  const here = at, mine = pub, data = L.publicView(room), text = JSON.stringify(data), v = room.view;
  if (text === mine.done) return;
  mine.busy = true; clearTimeout(mine.timer);
  try { await send(here.h, '', { ['own/' + v]: here.r, [`proof/${v}/${here.r}`]: { '.sv': 'timestamp' }, ['views/' + v]: data }); mine.done = text; mine.err = ''; }
  catch (e) { mine.err = e.status ? 'rules' : 'net'; }
  mine.busy = false; if (here !== at) return;
  draw(); if (mine.err) mine.timer = setTimeout(publish, 10000); else publish();
}
setInterval(() => { if (at && at.me !== 'v' && Date.now() - beat > 50000) connect(); }, 5000);
addEventListener('online', () => { if (at) { connect(); flush(); } });
document.addEventListener('visibilitychange', () => { if (!document.hidden) { awake(); if (at) { connect(); flush(); } } });

function write(updates) { pending = L.queue(pending, updates); merge(); keep(); draw(); flush(); }
async function send(h, path, body) {
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 10000);
  try {
    const res = await fetch(dbUrl(h, path), { method: 'PATCH', body: JSON.stringify(body), signal: stop.signal });
    if (!res.ok) throw Object.assign(new Error(), { status: res.status });
  } finally { clearTimeout(timer); }
}
async function flush() {
  if (sending || !at || !Object.keys(pending).length) return;
  sending = true; clearTimeout(retry);
  const here = at, sent = { ...pending };
  try {
    await send(here.h, 'rooms/' + here.r, sent);
    if (here === at) {
      for (const [p, v] of Object.entries(sent)) { base = L.setPath(base, p, v); if (pending[p] === v) delete pending[p]; }
      sendErr = ''; merge(); keep();
    }
  } catch (e) { sendErr = e.status ? `後端拒絕(${e.status})` : '未連線'; }
  sending = false; draw(); publish();
  if (Object.keys(pending).length) retry = setTimeout(flush, sendErr ? 2000 : 0);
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
  const keepX = Object.fromEntries([...app.querySelectorAll('[data-keep]')].map(e => [e.dataset.keep, e.scrollLeft]));
  shown = html; app.innerHTML = html;
  app.querySelectorAll('[data-keep]').forEach(e => { e.scrollLeft = keepX[e.dataset.keep] || 0; });
  app.querySelectorAll('[data-draft]').forEach(e => { e.value = ui.draft[e.id] ?? e.value; });
}
addEventListener('resize', () => { if (at) draw(); });
addEventListener('pointerdown', () => { held = true; }, true);
for (const t of ['pointerup', 'pointercancel']) addEventListener(t, () => setTimeout(() => { held = false; }, 60), true);
app.addEventListener('input', e => { if (e.target.dataset.draft !== undefined) { ui.draft[e.target.id] = e.target.value; if (!at) store.set('draft', ui.draft); } });

const btn = (act, text, cls = '', arg = '', extra = '') => `<button class="${cls}" data-act="${act}" data-arg="${esc(arg)}" ${extra}>${text}</button>`;
// Risky buttons need a second tap within 4 seconds.
const risky = (act, text, arg = '', cls = '') => { const on = ui.arm === act + arg; return btn('arm', on ? '再按一次確定' : text, on ? cls + ' arm' : cls, arg, `data-do="${act}"`); };
// Shared data is only trusted after checking: anyone holding a link could write to it.
const maxOf = () => room.cfg.max === 100 ? 100 : 10;
const catName = c => c.name || '對戰';
// Each category lists its own judges in "on". Events from before that let every judge in unless switched off.
const judgesIn = (c, j) => room.cfg.per ? c.on?.[j] === true : !c.off?.[j];
// One category, shaped so the rules in logic.js can work on it.
function cats() {
  return Object.entries(room.c || {}).map(([id, c]) => {
    const n = Object.keys(c.p || {}).length;
    return { ...c, id, size: c.size === 16 || c.size === 8 ? c.size : n >= 32 ? 16 : 8, cfg: { judges: Object.fromEntries(Object.entries(room.cfg.judges || {}).filter(([j]) => judgesIn(c, j))) } };
  }).sort((a, b) => L.num(a.id) - L.num(b.id));
}
const myCats = () => cats().filter(c => !/^j/.test(at.me) || c.cfg.judges[at.me]);
const C = () => { const all = myCats(); return all.find(c => c.id === ui.cat) || all[0] || { id: '', cfg: { judges: {} }, size: 8 }; };
const cw = up => { const id = C().id; if (id) write(Object.fromEntries(Object.entries(up).map(([k, v]) => [`c/${id}/${k}`, v]))); };
const catBar = (extra = () => '') => { const all = myCats(), on = C().id; return all.length < 2 ? '' : `<div class="cats" data-keep="cats">${all.map(c => btn('cat', esc(catName(c)) + extra(c), '', c.id, `aria-pressed="${c.id === on}"`)).join('')}</div>`; };
const P = id => C().p?.[id] || { no: '', name: '(已刪除)' };
const tag = id => { const p = P(id); return `${esc(p.no)} ${esc(p.name)}`; };
function top_(sub) {
  if (at.me === 'v') return `<header><b>${esc(room.cfg?.name)}<small>對戰表</small></b><span class="net ${live ? '' : 'bad'}" role="status">${live ? '自動更新' : '重新連線中'}</span></header>`;
  const n = Object.keys(pending).length;
  const s = n ? (sendErr || !live ? [`未送出${n}項`, 'bad'] : ['傳送中', '']) : live ? ['已同步', ''] : ['重新連線中', 'bad'];
  return `<header>${at.me === 'h' ? btn('home', '主頁') : ''}<b>${esc(room.cfg?.name)}<small>${esc(sub)}</small></b><span class="net ${s[1]}" role="status">${s[0]}</span></header>` +
    (n && sendErr ? `<p class="pad warn">${esc(sendErr)}，資料已存在手機，會自動重送。請勿清除瀏覽器資料。</p>` : '');
}
function view() {
  if (!at) return create();
  if (!room.cfg) return `<div class="pad"><h1>${loaded ? '找不到這場比賽' : '連線中…'}</h1><p>${loaded ? '請向主辦重新拿連結。' : '如果等很久，請檢查網絡。'}</p>${btn('home', '主頁')}</div>`;
  if (at.me === 'h') return host();
  if (at.me === 'v') return `<div class="bar">${top_()}${catBar()}</div><div class="pad">${watch(C())}</div>`;
  if (!room.cfg.judges?.[at.me]) return `<div class="pad"><h1>這條評審連結已停用</h1><p>請向主辦拿新連結。</p></div>`;
  return judge();
}

const RULES = "{\"rules\":{\"rooms\":{\"$r\":{\".read\":\"$r.length >= 20\",\".write\":\"$r.length >= 20\",\"c\":{\"$c\":{\"s\":{\"$j\":{\"$p\":{\".validate\":\"newData.isNumber() && newData.val() >= 0 && newData.val() <= 100\"}}}}}}},\"views\":{\"$v\":{\".read\":\"$v.length >= 20\",\".write\":\"newData.parent().parent().child('proof/' + $v + '/' + newData.parent().parent().child('own/' + $v).val()).val() === now\"}},\"own\":{\"$v\":{\".write\":\"newData.isString() && newData.val().length >= 20 && (!data.exists() || data.val() === newData.val())\"}},\"proof\":{\"$v\":{\"$r\":{\".write\":\"newData.val() === now && newData.parent().parent().parent().child('own/' + $v).val() === $r\"}}}}}";
const dbHelp = `<details><summary>怎樣拿到這條網址(免費，只做一次)</summary><ol>
<li>用Google帳號打開 <a href="https://console.firebase.google.com" target="_blank" rel="noopener">console.firebase.google.com</a>，建立一個專案。</li>
<li>左邊選Databases &amp; Storage，再選Realtime Database，按Create database。地區選新加坡，再選Locked mode。</li>
<li>打開Rules分頁，全部換成下面這段，按Publish。<textarea readonly id="rules" rows="4">${esc(RULES)}</textarea></li>
<li>回到Data分頁，複製最上面的https網址，貼到上面那一格。</li></ol></details>`;
const rows = () => Math.min(20, Math.max(1, +ui.draft.n || 1));
function create() {
  const old = store.get('mine', []).filter(o => okHost(o.hash.slice(1).split('/')[0] || backend()));
  const f = (id, label, hint, tagName = 'input', ph = '') => `<label for="${id}">${label}<small>${hint}</small></label>` +
    (tagName === 'input' ? `<input id="${id}" data-draft placeholder="${ph}" autocomplete="off">` : `<textarea id="${id}" data-draft placeholder="${ph}"></textarea>`);
  return `<div class="top"><h1>舞蹈比賽<em>即時計分</em></h1><p>評審各自打分 對戰表即時更新</p></div><div class="foot">@chilinng.select</div><div class="pad">
    ${old.length ? `<h2>繼續之前的比賽</h2>${old.map(o => btn('goto', esc(o.name), 'wide', o.hash)).join('')}<h2>建立新比賽</h2>` : ''}
    ${f('name', '活動名稱', '會顯示在對戰表中間')}
    ${backend() ? '' : f('db', '後端網址(Firebase)', '主辦和所有評審的手機靠它連在一起，填一次就會記住') + dbHelp}
    ${Array.from({ length: rows() }, (_, i) => `<h2>項目${i + 1}</h2>` + f('cn' + (i + 1), '項目名稱', rows() > 1 ? '' : '只有一個項目可以不填', 'input', ['18歲以下', 'Dancehall Battle', 'All Style Battle'][i] || '') +
      f('cj' + (i + 1), '這個項目的評審', i ? '每行一位。跟別的項目填同一個名字，就是同一位評審' : '每行一位，每位會有自己的連結', 'textarea', '評審A&#10;評審B&#10;評審C')).join('')}
    <p></p>${btn('row', '再加一個項目')}
    <label>滿分</label><div class="seg">${[10, 100].map(x => btn('max', x + '分', '', x, `aria-pressed="${(ui.max || 10) === x}"`)).join('')}</div>
    ${ui.err ? `<p class="warn" role="alert">${esc(ui.err)}</p>` : ''}<p></p>
    ${btn('create', ui.busy ? '建立中…' : '建立比賽', 'go', '', ui.busy ? 'disabled' : '')}</div>`;
}

/* ---------- organiser ---------- */
function host() {
  const tabs = [['setup', '設定'], ['people', '選手'], ['rank', '海選'], ['battle', '對戰表']];
  return `<div class="bar">${top_('主辦')}<nav class="seg">${tabs.map(([k, t]) => btn('tab', t, '', k, `aria-pressed="${ui.tab === k}"`)).join('')}</nav>${ui.tab === 'setup' ? '' : catBar()}</div><div class="pad">` +
    ({ setup: hostSetup, people: hostPeople, rank: hostRank, battle: hostBattle }[ui.tab])() + '</div>';
}
const link = me => location.href.split('#')[0] + `#${at.h === backend() ? '' : at.h}/${me === 'v' ? room.view : at.r}/${me}`;
function qr(text) { const q = qrcode(0, 'M'); q.addData(text); q.make(); return `<div class="qr">${q.createSvgTag({ cellSize: 4, margin: 2, scalable: true })}</div>`; }
const renameRow = (id, name) => `<div class="row"><span class="f"><input id="rn" value="${esc(name)}" aria-label="新名字" autocomplete="off"></span>${btn('rename', '儲存', '', id)}${btn('ren', '取消', '', '')}</div>`;
// How many contestants each judge has scored in one category.
const progress = c => { const rows = L.ranking(c); return L.judges(c).map((j, i) => ({ ...j, done: rows.filter(r => r.scores[i] !== undefined).length, all: rows.length })); };
const linkRow = (id, name, note, extra, where = '') => `<div class="judge"><div class="row"><span class="f">${name}<small>${note}</small></span>${btn('copy', ui.copied === id ? '已複製' : '複製連結', 'main', id)}${btn('qr', 'QR', '', where + id)}</div>
  <div class="more"><a href="${esc(link(id))}" target="_blank" rel="noopener">打開看看</a>${extra}</div></div>` + (ui.qr === where + id ? qr(link(id)) : '');
function hostSetup() {
  const all = cats();
  return all.map(c => {
    const box = 'nj-' + c.id;
    return (ui.ren === c.id ? '<h2>項目名稱</h2>' + renameRow(c.id, c.name || '') : `<h2>${esc(catName(c))}</h2><div class="more"><span>${Object.keys(c.p || {}).length}位選手</span>${btn('ren', '改名', 'txt', c.id)}${all.length > 1 ? risky('delCat', '刪除項目', c.id, 'txt') : ''}</div>`) +
      progress(c).map(j => ui.ren === c.id + j.id ? renameRow(j.id, j.name) : linkRow(j.id, esc(j.name), `已評${j.done}/${j.all}`, btn('ren', '改名', 'txt', c.id + j.id) + (c.qual ? '' : risky('delJudge', '刪除', c.id + '/' + j.id, 'txt')), c.id)).join('') +
      (c.qual ? `<p class="dim">${c.size}強已確定，評審已鎖定。</p>` : `<label for="${box}">加評審</label><div class="add"><input id="${box}" data-draft autocomplete="off">${btn('addJudge', '加入', '', c.id)}</div>`);
  }).join('') + `<p class="dim">評審連結每人一條，不可共用。跟別的項目填同一個名字，就是同一位評審，共用一條連結。</p>` +
    (ui.copyText ? `<p>無法自動複製，請長按選取：</p><textarea readonly>${esc(ui.copyText)}</textarea>` : '') +
    `<h2>加項目</h2><div class="add"><input id="nc" data-draft autocomplete="off" aria-label="項目名稱">${btn('addCat', '加入')}</div>` +
    `<h2>觀眾連結</h2>` + (pub.err === 'rules' ? `<p class="warn">觀眾連結還未開通，要更新一次Firebase規則：打開Rules分頁，全部換成下面這段，按Publish。這裡會自動恢復。</p><textarea readonly id="rules" rows="4">${esc(RULES)}</textarea>` :
      room.view ? linkRow('v', '給觀眾和選手', '只看到晉級名單和對戰表，不能修改', '') + '<p class="dim">可以公開分享，也可以投影到大螢幕。</p>' : '<p>準備中…</p>') +
    `<h2>主辦連結</h2><p class="dim">存一條給自己，換手機也能接手。不要傳給別人。</p>${btn('copy', ui.copied === 'h' ? '已複製' : '複製主辦連結', '', 'h')}`;
}
function hostPeople() {
  const c = C(), ps = L.players(c), locked = !!c.qual, box = 'np-' + c.id;
  return `<h2>${esc(catName(c))}，${ps.length}位選手</h2>` +
    (locked ? '<p class="dim">晉級名單已確定，選手已鎖定。要改的話，先到「對戰表」退回海選。</p>' :
      `<label for="${box}">加選手<small>每行一位。名字前面可以加號碼，不加就自動編號</small></label><textarea id="${box}" data-draft placeholder="小明&#10;阿花&#10;或者：12 小明"></textarea>${ui.err ? `<p class="warn" role="alert">${esc(ui.err)}</p>` : ''}<p></p>${btn('addPlayers', '加入選手', 'main')}`) +
    (ps.length || locked ? '' : `<p>想先試一次流程？填入18位假選手和大部分分數，每位評審只剩2位要評。</p>${btn('demo', '填入示範資料')}`) +
    (c.demo ? `<p class="dim">這些是示範資料，正式比賽前請清除。</p>${risky('undemo', '清除示範資料')}` : '') +
    ps.map(p => ui.ren === p.id ? renameRow(p.id, p.name) : `<div class="row"><span class="n">${esc(p.no)}</span><span class="f">${esc(p.name)}</span>${btn('ren', '改名', '', p.id)}${locked ? '' : risky('delPlayer', '刪除', p.id)}</div>`).join('');
}
function hostRank() {
  const k = C(), rows = L.ranking(k), js = progress(k), size = k.size, c = L.cut(rows, size), miss = js.filter(j => j.done < j.all), locked = !!k.qual;
  let out = `<div class="seg">${[8, 16].map(x => btn('size', x + '強', '', x, `aria-pressed="${size === x}" ${locked ? 'disabled' : ''}`)).join('')}</div>`;
  if (locked) out += '<p><b>晉級名單已確定。</b></p>';
  else if (!js.length || rows.length < 2) out += '<p class="warn">至少要有1位評審和2位選手，請先到「設定」加評審，到「選手」加選手。</p>';
  else if (miss.length) out += (rows.length <= size ? `<p>只有${rows.length}位選手，可以不用海選。</p>${risky('direct', '全部直接晉級，抽對戰表')}` : '') + `<p><b>評審進度：</b>${js.map(j => `${esc(j.name)} ${j.done}/${j.all}`).join('、')}</p><p class="dim">全部評完就可以確定名單。有選手缺席的話，到「選手」刪除那個名字，就不用等。</p>`;
  else {
    if (rows.length <= size) out += `<p>只有${rows.length}位選手，全部晉級，空位當輪空。</p>`;
    if (c.tied.length) out += `<h2>同分，要選${c.need}位</h2><p>這${c.tied.length}位同樣是${c.tied[0].total}分。加賽後按晉級者的名字。</p><div class="chips">${c.tied.map(r => btn('tie', tag(r.id), ui.tie.includes(r.id) ? 'on' : '', r.id, `aria-pressed="${ui.tie.includes(r.id)}"`)).join('')}</div>`;
    const ok = ui.tie.filter(id => c.tied.some(t => t.id === id)).length === c.need;
    out += `<p></p>${btn('qual', `確定${size}強名單，抽對戰表`, 'go', '', ok ? '' : 'disabled')}`;
  }
  out += rows.map((r, i) => (i === size ? `<div class="line">${size}強界線</div>` : '') +
    `<div class="row"><span class="n">${r.missing ? '…' : r.rank}</span><span class="f">${tag(r.id)}<small>${r.scores.map(s => s ?? '未評').join(' + ')}</small></span><strong>${r.total}</strong></div>`).join('');
  return out + `<p></p>${btn('copyAll', ui.copied === 'all' ? '已複製' : '複製全部結果')}`;
}
function hostBattle() {
  const c = C(); if (!c.qual) return '<p>先在「海選」確定晉級名單，這裡就會隨機排好對戰表。</p>';
  const back = `<h2>退回</h2><p class="dim">會清除這個項目的對戰表和賽果，海選分數保留。有晉級者臨時退出時：退回海選，到「選手」刪除那個名字，再重新確定名單，後一名會自動補上。</p>${risky('unqual', '退回海選')}`;
  if (!c.br?.on) return `<p><b>${ui.swap === undefined ? '已隨機排好。按兩個名字就會互換。' : '再按一個名字，跟它互換。'}</b></p><p class="dim">公布之前，評審和觀眾都看不到。</p>` + tree(c, 'swap') +
    `<p></p>${btn('start', '公布對戰表', 'go')}<p></p>${risky('redraw', '重新抽籤')}` + back;
  return panel(c) + tree(c, 'pick') + '<p></p>' + (Object.keys(c.w || {}).length ? '' : risky('edit', '收回，修改對戰表') + ' ') + btn('copyAll', ui.copied === 'all' ? '已複製' : '複製全部結果') + back;
}
// The match being decided: the next one, or whichever was tapped in the bracket.
function panel(c) {
  const b = L.bracket(c), m = b.all.find(x => x.id === ui.match) || b.current;
  const champ = b.champion ? `<div class="champ"><span>冠軍</span><b>${tag(b.champion)}</b></div>` : '';
  if (!m) return champ + '<p class="dim">按錯了？按對戰表裡的那一場，就可以更正。</p>';
  const body = m.state === 'open' ? `<p>按贏家的名字：</p><div class="two">${btn('win', tag(m.a), 'a', m.id + '/' + m.a)}${btn('win', tag(m.b), 'b', m.id + '/' + m.b)}</div>` :
    m.state === 'done' ? `<p>贏家：<b>${tag(m.winner)}</b></p>${risky('undo', '更正這場', m.id)}<p class="dim">會連同之後受影響的場次一起清除。</p>` :
    `<p>${m.state === 'bye' ? '輪空，自動晉級。' : '要等前面的場次打完。'}</p>`;
  return champ + `<div class="m now"><div class="t"><span>${m.title}</span>${ui.match ? btn('match', '回到下一場', '', '') : ''}</div>${body}</div><p class="dim">要先打別的場次，就按對戰表裡的名字。</p>`;
}
// The bracket: both sides narrow towards the event name and champion in the middle.
function tree(c, mode) {
  const b = L.bracket(c), g = L.layout(c.br.size), wide = document.documentElement.clientWidth - 24, fit = wide / g.W;
  const u = fit >= 1 ? Math.min(fit, Math.max(0.75, (innerHeight - 160) / g.H)) : fit > 0.75 || ui.whole ? fit : 1;
  const who = (r, k) => r === b.rounds.length ? b.champion : b.rounds[r].matches[k >> 1][k % 2 ? 'b' : 'a'], pos = (x, y, w, h) => `left:calc(var(--u)*${x});top:calc(var(--u)*${y - h / 2});width:calc(var(--u)*${w});height:calc(var(--u)*${h})`;
  const show = id => { const n = String(P(id).name), len = [...n].reduce((t, ch) => t + (ch.charCodeAt(0) > 255 ? 1 : 0.58), 0); return `<span class="${len > 13 ? 'xs' : len > 7 ? 'sm' : ''}">${esc(n)}</span>`; };
  const now = mode === 'pick' && (b.all.find(x => x.id === ui.match) || b.current)?.id;
  const boxes = g.boxes.map(x => {
    const id = who(x.r, x.k), m = b.rounds[x.r].matches[x.k >> 1], cls = ['bx', id ? '' : 'none', m.state === 'done' ? (m.winner === id ? 'won' : 'lost') : '', now === m.id ? 'now' : '', mode === 'swap' && !x.r && ui.swap === x.k ? 'now' : ''].join(' ');
    const text = id ? show(id) : id === null && !x.r ? '<span class="sm">輪空</span>' : '', at_ = `style="${pos(x.x, x.y, x.w, g.BH)}"`;
    const label = `aria-label="${esc(`${m.title}：${id ? P(id).name : id === null ? '輪空' : '待定'}`)}"`;
    return mode === 'swap' && !x.r ? btn('swap', text, cls, x.k, at_ + label) : mode === 'pick' ? btn('match', text, cls, m.id, at_ + label) : `<div class="${cls}" ${at_}>${text}</div>`;
  }).join('');
  const won = l => Boolean(who(l.r, l.k)) && who(l.r + 1, l.k >> 1) === who(l.r, l.k);
  const lines = [...g.lines].sort((x, y) => won(x) - won(y)).map(l => `<path d="${l.d}"${won(l) ? ' class="on"' : ''}/>`).join('');
  const mid = g.W / 2 - g.CW / 2, name = String(room.cfg.name);
  return (fit < 1 && fit <= 0.75 ? `<div class="hint"><span>左右滑動，或者手機打橫看</span>${btn('whole', ui.whole ? '放大' : '看整張')}</div>` : '') +
    `<div class="tree" data-keep="tree-${c.id}"><div class="map" style="--u:${u.toFixed(3)}px;width:calc(var(--u)*${g.W});height:calc(var(--u)*${g.H})"><svg viewBox="0 0 ${g.W} ${g.H}" aria-hidden="true">${lines}</svg>${boxes}
    <div class="ev" style="${pos(mid - 10, g.H / 2 - 50, g.CW + 20, 84)}"><svg viewBox="0 0 40 24" aria-hidden="true"><path d="M4 21 2 5l10 8 8-11 8 11 10-8-2 16z"/></svg><b class="${name.length > 12 ? 'sm' : ''}">${esc(name)}</b></div>
    <div class="bx top1 ${b.champion ? '' : 'none'}" style="${pos(mid, g.H / 2 + 26, g.CW, 56)}">${b.champion ? show(b.champion) : '<span class="sm">冠軍</span>'}</div></div></div>`;
}
// What judges see after scoring, and all the audience ever sees.
function watch(c) {
  if (c.br?.on) return tree(c);
  if (c.qual || (at.me === 'v' && c.p)) return `<h1>晉級名單</h1><p>對戰表公布後，這裡會自動更新。</p>${L.players(at.me === 'v' ? c : { p: Object.fromEntries(Object.values(c.qual).map(id => [id, P(id)])) }).map(p => `<div class="row"><span class="n">${esc(p.no)}</span><span class="f">${esc(p.name)}</span></div>`).join('')}`;
  return '<h1>海選進行中</h1><p>晉級名單和對戰表公布後，這裡會自動更新，不用重新打開。</p>';
}
function resultText() {
  const c = C(), js = L.judges(c), b = c.br?.on ? L.bracket(c) : null, t = id => id ? `${P(id).no} ${P(id).name}` : id === null ? '輪空' : '待定';
  let s = `${room.cfg.name}${c.name ? '，' + c.name : ''}\n\n海選(${js.map(j => j.name).join(' + ')})\n` + L.ranking(c).map(r => `${r.rank}. ${t(r.id)}：${r.scores.map(x => x ?? '未評').join(' + ')} = ${r.total}`).join('\n');
  if (b) s += '\n' + b.rounds.map(r => `\n${r.name}\n` + r.matches.map(m => `${t(m.a)} 對 ${t(m.b)}${m.state === 'done' ? `，勝：${t(m.winner)}` : ''}`).join('\n')).join('\n') + (b.champion ? `\n\n冠軍：${t(b.champion)}` : '');
  return s;
}

/* ---------- judge ---------- */
function judge() {
  const c = C(), head = `<div class="bar">${top_('評審：' + room.cfg.judges[at.me] + (myCats().length === 1 && c.name ? '，' + c.name : ''))}${catBar(x => { const me = progress(x).find(j => j.id === at.me); return x.qual ? '' : `<small>${me.done}/${me.all}</small>`; })}</div>`;
  if (!c.id) return head + '<div class="pad"><h1>準備中</h1><p>主辦還沒有安排你評分的項目。</p></div>';
  if (c.qual) return head + `<div class="pad">${watch(c)}</div>`;
  const ps = L.players(c), mine = Object.fromEntries(Object.entries(c.s?.[at.me] || {}).filter(e => typeof e[1] === 'number')), done = ps.filter(p => mine[p.id] !== undefined).length, max = maxOf();
  if (!ps.length) return head + '<div class="pad"><h1>準備中</h1><p>主辦還沒有加入選手。加好後這裡會自動出現，不用重新打開。</p></div>';
  if (!ps.some(p => p.id === ui.sel)) { ui.sel = (ps.find(p => mine[p.id] === undefined) || ps[0]).id; ui.entry = null; }
  const p = P(ui.sel), has = mine[ui.sel], all = done === ps.length;
  return head + `<div class="who"><i>${esc(p.no)}</i><span>${esc(p.name)}</span><output>${esc(ui.entry ?? has ?? '–')}</output></div>
    <div class="keys">${[1, 2, 3, 4, 5, 6, 7, 8, 9, '.', 0].map(k => btn('key', k, '', k, k === '.' ? 'aria-label="小數點"' : '')).join('')}${btn('key', '⌫', '', 'x', 'aria-label="刪除"')}</div>
    <div class="pad">${btn('save', all && ui.entry === null ? '全部評完了' : '儲存，下一位', 'go', '', ui.entry === null || !/\d/.test(ui.entry) ? 'disabled' : '')}
    <p class="${ui.err ? 'warn' : 'dim'}" role="status">${ui.err ? esc(ui.err) : all ? '這個項目全部評完了。名單確定前仍可以按名字改分。' : `已評${done}/${ps.length}位，滿分${max}。按下面的名字可以改分。`}</p>
    <div class="list">${ps.map(q => btn('sel', `<span class="n">${esc(q.no)}</span><span class="f">${esc(q.name)}</span><strong>${mine[q.id] ?? '未評'}</strong>`, q.id === ui.sel ? 'on' : '', q.id)).join('')}</div></div>`;
}

/* ---------- buttons ---------- */
const val = id => (document.getElementById(id)?.value || '').trim();
const unlocked = () => !C().qual;
async function copy(text, mark) {
  try { await navigator.clipboard.writeText(text); ui.copied = mark; ui.copyText = ''; } catch { ui.copyText = text; ui.tab = 'setup'; }
  draw(true); setTimeout(() => { ui.copied = ''; draw(); }, 2000);
}
const newId = ids => Math.max(0, ...ids.map(i => parseInt(i.slice(1), 10))) + 1;
function newId24() {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  return [...crypto.getRandomValues(new Uint8Array(24))].map(x => abc[x % abc.length]).join('');
}
const act = {
  goto(h) { location.hash = h; }, home() { location.hash = ''; },
  max(x) { ui.max = +x; }, row() { ui.draft.n = rows() + 1; store.set('draft', ui.draft); },
  async create() {
    if (ui.busy) return;
    const h = backend() || toHost(val('db')), name = val('name').slice(0, 60), judges = {}, c = {}, lines = id => val(id).split(/\r?\n/).map(x => x.trim().slice(0, 30)).filter(Boolean);
    const list = Array.from({ length: rows() }, (_, i) => ({ name: val('cn' + (i + 1)).slice(0, 40), js: lines('cj' + (i + 1)) })).filter(x => x.name || x.js.length);
    const unnamed = list.length > 1 && list.some(x => !x.name), empty = list.find(x => !x.js.length);
    ui.err = !name ? '請填活動名稱。' : !h ? '請先填後端網址。未有的話，按「怎樣拿到這條網址」。' : !okHost(h) ? '後端網址不對，應該以firebasedatabase.app或firebaseio.com結尾。' : !list.length ? '至少填1位評審。' : unnamed ? '有項目還未填名稱。' : empty ? `「${empty.name}」至少填1位評審。` : '';
    if (ui.err) return;
    list.forEach((x, i) => {
      const on = {}; x.js.forEach(n => { const id = Object.keys(judges).find(k => judges[k] === n) || 'j' + (Object.keys(judges).length + 1); judges[id] = n; on[id] = true; });
      c['c' + (i + 1)] = { name: x.name, on };
    });
    const r = newId24(), cfg = { name, max: ui.max || 10, per: true, judges };
    ui.busy = true; draw(true);
    try {
      await send(h, 'rooms/' + r, { cfg, c, view: newId24() });
      store.set('db', 'https://' + h); store.set('draft', {});
      store.set('mine', [{ name, hash: `#${h}/${r}/h` }, ...store.get('mine', [])].slice(0, 10));
      location.hash = `#${h}/${r}/h`;
    } catch (e) { ui.err = e.status === 401 || e.status === 403 ? '後端拒絕寫入。請檢查Rules分頁有沒有貼好並按Publish。' : '連不上後端，請檢查網址和網絡。'; }
    ui.busy = false;
  },
  // Made-up contestants with two left for each judge, so the real flow can be tried on every phone.
  demo() {
    const c = C(); if (c.qual || L.players(c).length) return;
    const names = ['小明', '阿花', '小傑', '阿樂', '小雨', '阿豪', '小美', '阿力', '小天', '阿晴', 'Kiki', 'B-Boy Max', '小龍', 'Mia', '阿傑', 'Leo', '小文', 'Jojo'], k = maxOf() / 10, up = { demo: true, size: 16 };
    names.forEach((name, i) => { up['p/p' + (i + 1)] = { no: i + 1, name }; });
    L.judges(c).forEach((j, n) => names.slice(0, -2).forEach((_, i) => { up[`s/${j.id}/p${i + 1}`] = (9.5 - (i * 5 % 16) * 0.25 - (n % 3) * 0.25) * k; }));
    cw(up); scrollTo(0, 0);
  },
  undemo() { ui.tie = []; cw({ demo: null, p: null, s: null, qual: null, br: null, w: null, size: null }); },
  cat(id) { if (id === C().id) return; ui.cat = id; store.set('cat/' + at.r + at.me, id); Object.assign(ui, { sel: null, entry: null, tie: [], match: '', swap: undefined, err: '', ren: '' }); scrollTo(0, 0); },
  whole() { ui.whole = !ui.whole; },
  tab(t) { ui.tab = t; ui.err = ''; ui.ren = ''; ui.match = ''; ui.swap = undefined; scrollTo(0, 0); },
  qr(id) { ui.qr = ui.qr === id ? '' : id; },
  copy(id) { copy(link(id), id); }, copyAll() { copy(resultText(), 'all'); },
  ren(id) { ui.ren = id; }, rename(id) {
    const n = val('rn').slice(0, id[0] === 'j' ? 30 : 40), k = id[0]; ui.ren = ''; if (!n) return;
    if (k === 'j' && room.cfg.judges?.[id]) write({ ['cfg/judges/' + id]: n });
    if (k === 'c' && room.c[id]) write({ [`c/${id}/name`]: n });
    if (k === 'p' && C().p?.[id]) cw({ [`p/${id}/name`]: n });
  },
  // The same name in two categories is one judge with one link.
  addJudge(cid) {
    const box = 'nj-' + cid, n = val(box).slice(0, 30), all = cats(), c = all.find(x => x.id === cid); if (!n || !c || c.qual) return; ui.draft[box] = '';
    const same = L.judges(room).find(j => j.name === n), id = same?.id || 'j' + newId([...Object.keys(room.cfg.judges || {}), ...all.flatMap(x => Object.keys(x.s || {}))]);
    write({ ['cfg/judges/' + id]: n, [`c/${cid}/on/${id}`]: true });
  },
  delJudge(x) {
    const [cid, id] = x.split('/'); if (room.c[cid].qual) return; const up = { [`c/${cid}/on/${id}`]: null };
    if (!cats().some(c => c.id !== cid && c.cfg.judges[id])) up['cfg/judges/' + id] = null; write(up);
  },
  addCat() { const n = val('nc').slice(0, 40); if (!n) return; ui.draft.nc = ''; write({ [`c/c${newId(Object.keys(room.c))}`]: { name: n } }); },
  delCat(id) {
    const rest = cats().filter(c => c.id !== id); if (!rest.length) return; const up = { ['c/' + id]: null };
    L.judges(room).forEach(j => { if (!rest.some(c => c.cfg.judges[j.id])) up['cfg/judges/' + j.id] = null; }); write(up);
  },
  addPlayers() {
    const c = C(), box = 'np-' + c.id; if (c.qual) return;
    const { players, clash } = L.parsePlayers(val(box), L.players(c));
    ui.err = clash.length ? `這些號碼已有人用，沒有加入：${clash.join('、')}` : '';
    ui.draft[box] = ''; const up = {};
    for (const [id, p] of Object.entries(players)) up['p/' + id] = p;
    if (Object.keys(up).length) cw(up);
  },
  delPlayer(id) {
    const c = C(); if (c.qual) return; const up = { ['p/' + id]: null };
    Object.keys(c.s || {}).forEach(j => { if (c.s[j][id] !== undefined) up[`s/${j}/${id}`] = null; }); cw(up);
  },
  size(x) { if (unlocked()) { ui.tie = []; cw({ size: +x }); } },
  tie(id) { ui.tie = ui.tie.includes(id) ? ui.tie.filter(x => x !== id) : [...ui.tie, id]; },
  qual() {
    const k = C(), rows = L.ranking(k), c = L.cut(rows, k.size), t = c.tied.filter(r => ui.tie.includes(r.id));
    if (k.qual || rows.length < 2 || !L.judges(k).length || rows.some(r => r.missing) || t.length !== c.need) return;
    act.settle([...c.sure, ...t].map(r => r.id));
  },
  direct() { const k = C(), ps = L.players(k); if (!k.qual && ps.length > 1 && ps.length <= k.size) act.settle(ps.map(p => p.id)); },
  settle(ids) {
    const size = C().size; ui.tie = []; ui.tab = 'battle'; ui.match = ''; ui.swap = undefined; scrollTo(0, 0);
    cw({ size, qual: Object.fromEntries(ids.map((id, i) => ['q' + String(i).padStart(2, '0'), id])), br: { size, slots: L.draw(ids, size) }, w: null });
  },
  redraw() { const c = C(); ui.swap = undefined; if (c.qual && !c.br?.on) cw({ 'br/slots': L.draw(Object.values(c.qual), c.br.size) }); },
  swap(k) {
    const c = C(), a = ui.swap, b = +k; if (c.br?.on) return;
    if (a === undefined) { ui.swap = b; return; } ui.swap = undefined;
    if (a !== b) cw({ ['br/slots/s' + a]: c.br.slots['s' + b] ?? null, ['br/slots/s' + b]: c.br.slots['s' + a] ?? null });
  },
  start() { ui.swap = undefined; ui.match = ''; if (C().br) cw({ 'br/on': true }); scrollTo(0, 0); },
  edit() { const c = C(); if (c.br?.on && !Object.keys(c.w || {}).length) cw({ 'br/on': null }); scrollTo(0, 0); },
  match(id) { ui.match = id; if (id) scrollTo(0, 0); },
  win(x) { const [id, who] = x.split('/'), m = L.bracket(C())?.all.find(y => y.id === id); if (m?.state === 'open' && [m.a, m.b].includes(who)) { ui.match = ''; cw({ ['w/' + id]: who }); } },
  undo(id) { cw(L.undoPaths(C(), id)); },
  unqual() { ui.tie = []; ui.match = ''; ui.swap = undefined; cw({ qual: null, br: null, w: null }); },
  sel(id) { ui.sel = id; ui.entry = null; ui.err = ''; scrollTo(0, 0); },
  key(k) {
    const max = maxOf(); let e = ui.entry ?? ''; ui.err = '';
    if (k === 'x') { e = ui.entry === null ? '' : e.slice(0, -1); ui.entry = e; return; }
    if (k === '.') { if (e.includes('.')) return; e = (e || '0') + '.'; } else e = (e === '0' ? '' : e) + k;
    if (/\.\d{3}/.test(e)) { ui.err = '最多2位小數。'; return; }
    if (parseFloat(e) > max) { ui.err = `最高${max}分。`; return; }
    ui.entry = e;
  },
  save() {
    const v = parseFloat(ui.entry); if (!Number.isFinite(v) || C().qual) return;
    const c = C(), id = ui.sel, ps = L.players(c), i = ps.findIndex(p => p.id === id), mine = { ...c.s?.[at.me], [id]: v };
    const next = [...ps.slice(i + 1), ...ps.slice(0, i)].find(p => mine[p.id] === undefined);
    ui.entry = null; if (next) ui.sel = next.id;
    cw({ [`s/${at.me}/${id}`]: v });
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
  draw(true);
});

/* ---------- start ---------- */
function route() {
  if (es) { es.close(); es = null; } clearTimeout(poll);
  let where = ''; try { where = decodeURIComponent(location.hash.slice(1)); } catch { /* broken link: show the start page */ }
  const [h0, r, me] = where.split('/'), h = h0 || backend();
  at = null; shown = '';
  if (okHost(h || '') && /^[A-Za-z0-9]{20,}$/.test(r || '') && /^(h|v|j\d+)$/.test(me || '')) open_(h, r, me);
  else ui = { draft: { db: store.get('db', ''), ...store.get('draft', {}) } };
  scrollTo(0, 0); draw(true);
}
addEventListener('hashchange', route);
if ('serviceWorker' in navigator && isSecureContext) {
  // Save every file once, so the very next visit already works without signal.
  navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready).then(() => caches.open('battle'))
    .then(c => c.addAll(['./', 'config.js', 'style.css', 'logic.js', 'qrcode.js', 'app.js', 'heavy.woff2', 'serif.woff2'].map(f => new URL(f, location.href.split('#')[0]).href))).catch(() => {});
}
route(); awake();

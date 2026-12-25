'use strict';
// Frontend for one organiser phone and one phone per judge, however many judges there are. The backend is a Firebase Realtime Database.
// Link shape: #<database host>/<room>/<h | judge id>. "h" is the organiser.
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
const roomUrl = (h, r) => `${local(h) ? 'http' : 'https'}://${h}/rooms/${r}.json${local(h) ? '?ns=demo-battle' : ''}`;
const backend = () => okHost(toHost(window.BACKEND || '')) ? toHost(window.BACKEND) : '';

let at = null, base = null, room = {}, pending = {}, loaded = false;
let es = null, live = false, beat = 0, sending = false, sendErr = '', retry = 0;
let ui = {};

/* ---------- backend connection ---------- */
function open_(h, r, me) {
  at = { h, r, me, key: `room/${r}/${me}` };
  const saved = store.get(at.key, {});
  base = saved.base || null; pending = saved.pending || {}; loaded = false; sendErr = '';
  ui = { tab: 'setup', entry: null, sel: null, slots: store.get('slots/' + r, []), tie: [], draft: {} };
  merge(); connect(); flush();
}
function merge() { room = Object.entries(pending).reduce((o, [p, v]) => L.setPath(o, p, v), base || {}); }
function keep() { store.set(at.key, { base, pending }); }
function connect() {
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
setInterval(() => { if (at && Date.now() - beat > 50000) connect(); }, 5000);
addEventListener('online', () => { if (at) { connect(); flush(); } });
document.addEventListener('visibilitychange', () => { if (!document.hidden) { awake(); if (at) { connect(); flush(); } } });

function write(updates) { pending = L.queue(pending, updates); merge(); keep(); draw(); flush(); }
async function send(h, r, body) {
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 10000);
  try {
    const res = await fetch(roomUrl(h, r), { method: 'PATCH', body: JSON.stringify(body), signal: stop.signal });
    if (!res.ok) throw Object.assign(new Error(), { status: res.status });
  } finally { clearTimeout(timer); }
}
async function flush() {
  if (sending || !at || !Object.keys(pending).length) return;
  sending = true; clearTimeout(retry);
  const here = at, sent = { ...pending };
  try {
    await send(here.h, here.r, sent);
    if (here === at) {
      for (const [p, v] of Object.entries(sent)) { base = L.setPath(base, p, v); if (pending[p] === v) delete pending[p]; }
      sendErr = ''; merge(); keep();
    }
  } catch (e) { sendErr = e.status ? `後端拒絕(${e.status})` : '未連線'; }
  sending = false; draw();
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
const maxOf = () => room.cfg.max === 100 ? 100 : 10, sizeOf = () => room.cfg.size === 16 ? 16 : 8;
const P = id => room.p?.[id] || { no: '', name: '(已刪除)' };
const tag = id => { const p = P(id); return `${esc(p.no)} ${esc(p.name)}`; };
function top_(sub) {
  const n = Object.keys(pending).length;
  const s = n ? (sendErr || !live ? [`未送出${n}項`, 'bad'] : ['傳送中', '']) : live ? ['已同步', ''] : ['重新連線中', 'bad'];
  return `<header>${at.me === 'h' ? btn('home', '主頁') : ''}<b>${esc(room.cfg?.name)}<small>${esc(sub)}</small></b><span class="net ${s[1]}" role="status">${s[0]}</span></header>` +
    (n && sendErr ? `<p class="pad warn">${esc(sendErr)}，資料已存在手機，會自動重送。請勿清除瀏覽器資料。</p>` : '');
}
function view() {
  if (!at) return create();
  if (!room.cfg) return `<div class="pad"><h1>${loaded ? '找不到這場比賽' : '連線中…'}</h1><p>${loaded ? '請向主辦重新拿連結。' : '如果等很久，請檢查網絡。'}</p>${btn('home', '主頁')}</div>`;
  if (at.me === 'h') return host();
  if (!room.cfg.judges?.[at.me]) return `<div class="pad"><h1>這條評審連結已停用</h1><p>請向主辦拿新連結。</p></div>`;
  return judge();
}

const RULES = '{"rules":{"rooms":{"$room":{".read":"$room.length >= 20",".write":"$room.length >= 20","s":{"$j":{"$p":{".validate":"newData.isNumber() && newData.val() >= 0 && newData.val() <= 100"}}}}}}}';
const dbHelp = `<details><summary>怎樣拿到這條網址(免費，只做一次)</summary><ol>
<li>用Google帳號打開 <a href="https://console.firebase.google.com" target="_blank" rel="noopener">console.firebase.google.com</a>，建立一個專案。</li>
<li>左邊選Databases &amp; Storage，再選Realtime Database，按Create database。地區選新加坡，再選Locked mode。</li>
<li>打開Rules分頁，全部換成下面這段，按Publish。<textarea readonly id="rules" rows="4">${esc(RULES)}</textarea></li>
<li>回到Data分頁，複製最上面的https網址，貼到上面那一格。</li></ol></details>`;
function create() {
  const old = store.get('mine', []).filter(o => okHost(o.hash.slice(1).split('/')[0]));
  const f = (id, label, hint, tagName = 'input', ph = '') => `<label for="${id}">${label}<small>${hint}</small></label>` +
    (tagName === 'input' ? `<input id="${id}" data-draft placeholder="${ph}" autocomplete="off">` : `<textarea id="${id}" data-draft placeholder="${ph}"></textarea>`);
  return `<div class="top"><h1>舞蹈比賽<em>即時計分</em></h1><p>評審各自打分 排名和對戰表即時更新</p></div><div class="foot">@chilinng.select</div><div class="pad">
    ${old.length ? `<h2>繼續之前的比賽</h2>${old.map(o => btn('goto', esc(o.name), 'wide', o.hash)).join('')}<h2>建立新比賽</h2>` : ''}
    ${f('name', '比賽名稱', '評審會在手機頂部看到')}
    ${backend() ? '' : f('db', '後端網址(Firebase)', '主辦和所有評審的手機靠它連在一起，填一次就會記住') + dbHelp}
    ${f('js', '評審', '每行一位，每位會有自己的連結', 'textarea', '評審A&#10;評審B&#10;評審C')}
    ${f('ps', '選手(可以稍後才加)', '每行一位。名字前面可以加號碼，不加就自動編號', 'textarea', '小明&#10;阿花&#10;或者：12 小明')}
    <label>滿分</label><div class="seg">${[10, 100].map(x => btn('max', x + '分', '', x, `aria-pressed="${(ui.max || 10) === x}"`)).join('')}</div>
    ${ui.err ? `<p class="warn" role="alert">${esc(ui.err)}</p>` : ''}<p></p>
    ${btn('create', ui.busy ? '建立中…' : '建立比賽', 'go', '', ui.busy ? 'disabled' : '')}</div>`;
}

/* ---------- organiser ---------- */
function host() {
  const tabs = [['setup', '設定'], ['rank', '海選'], ['battle', '對戰表']];
  return `<div class="bar">${top_('主辦')}<nav class="seg">${tabs.map(([k, t]) => btn('tab', t, '', k, `aria-pressed="${ui.tab === k}"`)).join('')}</nav></div><div class="pad">` +
    ({ setup: hostSetup, rank: hostRank, battle: hostBattle }[ui.tab])() + '</div>';
}
const link = me => location.href.split('#')[0] + `#${at.h}/${at.r}/${me}`;
function qr(text) { const q = qrcode(0, 'M'); q.addData(text); q.make(); return `<div class="qr">${q.createSvgTag({ cellSize: 4, margin: 2, scalable: true })}</div>`; }
const renameRow = (id, name) => `<div class="row"><span class="f"><input id="rn" value="${esc(name)}" aria-label="新名字" autocomplete="off"></span>${btn('rename', '儲存', '', id)}${btn('ren', '取消', '', '')}</div>`;
// How many contestants each judge has scored.
const progress = () => { const rows = L.ranking(room); return L.judges(room).map((j, i) => ({ ...j, done: rows.filter(r => r.scores[i] !== undefined).length, all: rows.length })); };
function hostSetup() {
  const js = progress(), ps = L.players(room), locked = !!room.qual;
  return `<h2>評審連結</h2><p class="dim">每人一條，不可共用。評審打開連結就可以輸入海選分數。</p>` +
    js.map(j => (ui.ren === j.id ? renameRow(j.id, j.name) :
      `<div class="judge"><div class="row"><span class="f">${esc(j.name)}<small>已評${j.done}/${j.all}</small></span>${btn('copy', ui.copied === j.id ? '已複製' : '複製連結', 'main', j.id)}${btn('qr', 'QR', '', j.id)}</div>
      <div class="more"><a href="${esc(link(j.id))}" target="_blank" rel="noopener">打開看看</a>${btn('ren', '改名', 'txt', j.id)}${locked ? '' : risky('delJudge', '刪除', j.id, 'txt')}</div></div>`) +
      (ui.qr === j.id ? qr(link(j.id)) : '')).join('') +
    (ui.copyText ? `<p>無法自動複製，請長按選取：</p><textarea readonly>${esc(ui.copyText)}</textarea>` : '') +
    (locked ? '<p class="dim">晉級名單已確定，評審和選手已鎖定。要改的話，先到「對戰表」退回海選。</p>' :
      `<label for="nj">加評審</label><div class="add"><input id="nj" data-draft autocomplete="off">${btn('addJudge', '加入')}</div>`) +
    `<h2>選手(${ps.length}位)</h2>` +
    (ps.length || locked ? '' : `<p>想先試一次流程？填入10位假選手和大部分分數，每位評審只剩2位要評。</p>${btn('demo', '填入示範資料')}`) +
    (room.demo ? `<p class="dim">這些是示範資料，正式比賽前請清除。</p>${risky('undemo', '清除示範資料')}` : '') +
    (locked ? '' : `<label for="np">加選手<small>每行一位</small></label><textarea id="np" data-draft></textarea>${ui.err ? `<p class="warn" role="alert">${esc(ui.err)}</p>` : ''}<p></p>${btn('addPlayers', '加入選手')}`) +
    ps.map(p => ui.ren === p.id ? renameRow(p.id, p.name) : `<div class="row"><span class="n">${esc(p.no)}</span><span class="f">${esc(p.name)}</span>${btn('ren', '改名', '', p.id)}${locked ? '' : risky('delPlayer', '刪除', p.id)}</div>`).join('') +
    `<h2>主辦連結</h2><p class="dim">存一條給自己，換手機也能接手。不要傳給評審。</p>${btn('copy', ui.copied === 'h' ? '已複製' : '複製主辦連結', '', 'h')}`;
}
function hostRank() {
  const rows = L.ranking(room), js = progress(), size = sizeOf(), c = L.cut(rows, size), miss = js.filter(j => j.done < j.all), locked = !!room.qual;
  let out = `<div class="seg">${[8, 16].map(x => btn('size', x + '強', '', x, `aria-pressed="${size === x}" ${locked ? 'disabled' : ''}`)).join('')}</div>`;
  if (locked) out += '<p><b>晉級名單已確定。</b></p>';
  else if (!js.length || rows.length < 2) out += '<p class="warn">至少要有1位評審和2位選手，請先到「設定」加入。</p>';
  else if (miss.length) out += `<p><b>評審進度：</b>${js.map(j => `${esc(j.name)} ${j.done}/${j.all}`).join('、')}</p><p class="dim">全部評完就可以確定名單。有選手缺席的話，到「設定」刪除那個名字，就不用等。</p>`;
  else {
    if (rows.length <= size) out += `<p>只有${rows.length}位選手，全部晉級，空位當輪空。</p>`;
    if (c.tied.length) out += `<h2>同分，要選${c.need}位</h2><p>這${c.tied.length}位同樣是${c.tied[0].total}分。加賽後按晉級者的名字。</p><div class="chips">${c.tied.map(r => btn('tie', tag(r.id), ui.tie.includes(r.id) ? 'on' : '', r.id, `aria-pressed="${ui.tie.includes(r.id)}"`)).join('')}</div>`;
    const ok = ui.tie.filter(id => c.tied.some(t => t.id === id)).length === c.need;
    out += `<p></p>${btn('qual', `確定${size}強名單`, 'go', '', ok ? '' : 'disabled')}`;
  }
  out += rows.map((r, i) => (i === size ? `<div class="line">${size}強界線</div>` : '') +
    `<div class="row"><span class="n">${r.missing ? '…' : r.rank}</span><span class="f">${tag(r.id)}<small>${r.scores.map(s => s ?? '未評').join(' + ')}</small></span><strong>${r.total}</strong></div>`).join('');
  return out + `<p></p>${btn('copyAll', ui.copied === 'all' ? '已複製' : '複製全部結果')}`;
}
function hostBattle() {
  if (!room.qual) return '<p>先在「海選」確定晉級名單，這裡就可以排對戰表。</p>';
  const q = Object.values(room.qual), size = sizeOf();
  const back = `<h2>退回</h2><p class="dim">會清除對戰表和所有賽果，海選分數保留。有晉級者臨時退出時：退回海選，到「設定」刪除那個名字，再重新確定名單，後一名會自動補上。</p>${risky('unqual', '退回海選')}`;
  if (!room.br) {
    const s = ui.slots, left = q.filter(id => !s.includes(id));
    return `<h2>排對戰表</h2><p>按名字，會依次填入下一個空位。按已填的位置可以取走。</p><div class="chips">${left.map(id => btn('fill', tag(id), '', id)).join('') || '全部排好了。'}</div><p></p>${btn('seed', '先按名次填好(第1對第' + size + ')')}` +
      Array.from({ length: size / 2 }, (_, i) => `<div class="pair"><b>第${i + 1}場</b>${[0, 1].map(k => { const n = 2 * i + k, id = s[n]; return btn('take', id ? tag(id) : '空位', id ? 'ab'[k] : 'empty', n); }).join('')}</div>`).join('') +
      (left.length ? '' : q.length < size ? '<p class="dim">空位當輪空，對手自動晉級。</p>' : '') +
      btn('start', '公布對戰表', 'go', '', left.length ? 'disabled' : '') + back;
  }
  return '<p>每場打完，按贏家的名字。評審的手機會即時看到。</p>' + bracketView(true) + btn('copyAll', ui.copied === 'all' ? '已複製' : '複製全部結果') + back;
}
// The same bracket for everyone; only the organiser gets buttons.
function bracketView(edit) {
  const b = L.bracket(room), name = id => id ? tag(id) : id === null ? '輪空' : '待定';
  return (b.champion ? `<div class="champ"><span>冠軍</span><b>${tag(b.champion)}</b></div>` : '') +
    b.rounds.map(r => `<h2>${r.name}</h2>` + r.matches.map(m => {
      const head = `<div class="t"><span>${m.title}${b.current?.id === m.id ? '，下一場' : ''}</span>${edit && m.state === 'done' ? risky('undo', '更正', m.id) : ''}</div>`;
      const body = edit && m.state === 'open' ? `<div class="two">${btn('win', tag(m.a), 'a', m.id + '/' + m.a)}${btn('win', tag(m.b), 'b', m.id + '/' + m.b)}</div>` :
        [m.a, m.b].map(id => `<div class="s ${m.winner && id ? (m.winner === id ? 'win' : 'lose') : ''}"><span>${name(id)}</span>${m.state === 'done' && m.winner === id ? '勝' : ''}</div>`).join('');
      return `<div class="m ${b.current?.id === m.id ? 'now' : ''}">${head}${body}</div>`;
    }).join('')).join('');
}
function resultText() {
  const js = L.judges(room), b = L.bracket(room), t = id => id ? `${P(id).no} ${P(id).name}` : id === null ? '輪空' : '待定';
  let s = `${room.cfg.name}\n\n海選(${js.map(j => j.name).join(' + ')})\n` + L.ranking(room).map(r => `${r.rank}. ${t(r.id)}：${r.scores.map(x => x ?? '未評').join(' + ')} = ${r.total}`).join('\n');
  if (b) s += '\n' + b.rounds.map(r => `\n${r.name}\n` + r.matches.map(m => `${t(m.a)} 對 ${t(m.b)}${m.state === 'done' ? `，勝：${t(m.winner)}` : ''}`).join('\n')).join('\n') + (b.champion ? `\n\n冠軍：${t(b.champion)}` : '');
  return s;
}

/* ---------- judge ---------- */
function judge() {
  const head = top_('評審：' + room.cfg.judges[at.me]);
  if (room.br) return head + `<div class="pad">${bracketView(false)}</div>`;
  if (room.qual) return head + `<div class="pad"><h1>${sizeOf()}強名單</h1><p>評分已完成，謝謝。主辦排好對戰表後，這裡會自動更新。</p>${Object.values(room.qual).map(id => `<div class="row">${tag(id)}</div>`).join('')}</div>`;
  const ps = L.players(room), mine = Object.fromEntries(Object.entries(room.s?.[at.me] || {}).filter(e => typeof e[1] === 'number')), done = ps.filter(p => mine[p.id] !== undefined).length, max = maxOf();
  if (!ps.length) return head + '<div class="pad"><h1>準備中</h1><p>主辦還沒有加入選手。加好後這裡會自動出現，不用重新打開。</p></div>';
  if (!ps.some(p => p.id === ui.sel)) { ui.sel = (ps.find(p => mine[p.id] === undefined) || ps[0]).id; ui.entry = null; }
  const p = P(ui.sel), has = mine[ui.sel], all = done === ps.length;
  return head + `<div class="who"><i>${esc(p.no)}</i><span>${esc(p.name)}</span><output>${esc(ui.entry ?? has ?? '–')}</output></div>
    <div class="keys">${[1, 2, 3, 4, 5, 6, 7, 8, 9, '.', 0].map(k => btn('key', k, '', k, k === '.' ? 'aria-label="小數點"' : '')).join('')}${btn('key', '⌫', '', 'x', 'aria-label="刪除"')}</div>
    <div class="pad">${btn('save', all && ui.entry === null ? '全部評完了' : '儲存，下一位', 'go', '', ui.entry === null || !/\d/.test(ui.entry) ? 'disabled' : '')}
    <p class="${ui.err ? 'warn' : 'dim'}" role="status">${ui.err ? esc(ui.err) : all ? '全部評完了，主辦已收到。名單確定前仍可以按名字改分。' : `已評${done}/${ps.length}位，滿分${max}。按下面的名字可以改分。`}</p>
    <div class="list">${ps.map(q => btn('sel', `<span class="n">${esc(q.no)}</span><span class="f">${esc(q.name)}</span><strong>${mine[q.id] ?? '未評'}</strong>`, q.id === ui.sel ? 'on' : '', q.id)).join('')}</div></div>`;
}

/* ---------- buttons ---------- */
const val = id => (document.getElementById(id)?.value || '').trim();
const unlocked = () => !room.qual;
async function copy(text, mark) {
  try { await navigator.clipboard.writeText(text); ui.copied = mark; ui.copyText = ''; } catch { ui.copyText = text; ui.tab = 'setup'; }
  draw(true); setTimeout(() => { ui.copied = ''; draw(); }, 2000);
}
const newId = ids => Math.max(0, ...ids.map(i => parseInt(i.slice(1), 10))) + 1;
function newRoom() {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  return [...crypto.getRandomValues(new Uint8Array(24))].map(x => abc[x % abc.length]).join('');
}
const act = {
  goto(h) { location.hash = h; }, home() { location.hash = ''; },
  max(x) { ui.max = +x; },
  async create() {
    if (ui.busy) return;
    const h = backend() || toHost(val('db')), names = val('js').split(/\r?\n/).map(x => x.trim().slice(0, 30)).filter(Boolean);
    const { players, clash } = L.parsePlayers(val('ps'), []), name = val('name').slice(0, 60);
    ui.err = !name ? '請填比賽名稱。' : !h ? '請先填後端網址。未有的話，按「怎樣拿到這條網址」。' : !okHost(h) ? '後端網址不對，應該以firebasedatabase.app或firebaseio.com結尾。' : !names.length ? '至少填1位評審。' : clash.length ? `選手號碼重複：${clash.join('、')}` : '';
    if (ui.err) return;
    const r = newRoom(), cfg = { name, size: Object.keys(players).length >= 32 ? 16 : 8, max: ui.max || 10, judges: Object.fromEntries(names.map((n, i) => ['j' + (i + 1), n])) };
    ui.busy = true; draw(true);
    try {
      await send(h, r, { cfg, p: players });
      store.set('db', 'https://' + h); store.set('draft', {});
      store.set('mine', [{ name, hash: `#${h}/${r}/h` }, ...store.get('mine', [])].slice(0, 10));
      location.hash = `#${h}/${r}/h`;
    } catch (e) { ui.err = e.status === 401 || e.status === 403 ? '後端拒絕寫入。請檢查Rules分頁有沒有貼好並按Publish。' : '連不上後端，請檢查網址和網絡。'; }
    ui.busy = false;
  },
  // Made-up contestants with two left for each judge, so the real flow can be tried on every phone.
  demo() {
    if (!unlocked() || L.players(room).length) return;
    const names = ['小明', '阿花', '小傑', '阿樂', '小雨', '阿豪', '小美', '阿力', '小天', '阿晴'], base10 = [8.5, 9, 7.5, 8, 6.5, 9.5, 7, 8], k = maxOf() / 10, up = { demo: true };
    names.forEach((name, i) => { up['p/p' + (i + 1)] = { no: i + 1, name }; });
    L.judges(room).forEach((j, n) => base10.forEach((v, i) => { up[`s/${j.id}/p${i + 1}`] = (v + [0, 0.5, -0.5][n % 3]) * k; }));
    write(up); scrollTo(0, 0);
  },
  undemo() { ui.slots = []; ui.tie = []; store.set('slots/' + at.r, []); write({ demo: null, p: null, s: null, qual: null, br: null, w: null }); },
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
  win(x) { const [id, who] = x.split('/'), m = L.bracket(room)?.all.find(y => y.id === id); if (m?.state === 'open' && [m.a, m.b].includes(who)) write({ ['w/' + id]: who }); },
  undo(id) { write(L.undoPaths(room, id)); },
  unqual() { ui.slots = []; ui.tie = []; write({ qual: null, br: null, w: null }); },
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
    const v = parseFloat(ui.entry); if (!Number.isFinite(v) || room.qual) return;
    const id = ui.sel, ps = L.players(room), i = ps.findIndex(p => p.id === id), mine = { ...room.s?.[at.me], [id]: v };
    const next = [...ps.slice(i + 1), ...ps.slice(0, i)].find(p => mine[p.id] === undefined);
    ui.entry = null; if (next) ui.sel = next.id;
    write({ [`s/${at.me}/${id}`]: v });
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
  let where = ''; try { where = decodeURIComponent(location.hash.slice(1)); } catch { /* broken link: show the start page */ }
  const [h, r, me] = where.split('/');
  at = null; shown = '';
  if (okHost(h || '') && /^[A-Za-z0-9]{20,}$/.test(r || '') && /^(h|j\d+)$/.test(me || '')) open_(h, r, me);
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

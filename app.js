/* Joseph Decuis wine pull: tablet app.
   Demo mode works on its own. Once a manager connects it, every pull, return and undo
   changes the "Current Inventory" cell in the restaurant's Google Sheet through the sheet's
   own script (Code.gs). Changes made while offline wait on the tablet and save later. */
(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const KEY = 'jdwine.';
  const load = (k, d) => { try { const v = localStorage.getItem(KEY + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } };
  const save = (k, v) => { try { localStorage.setItem(KEY + k, JSON.stringify(v)); } catch (e) { /* storage full or blocked */ } };
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  const IN_SHEETS = !!(window.google && window.google.script && window.google.script.run);
  const IDLE_CLEAR_MS = 45000;
  const UPDATE_CHECK_MS = 30 * 60 * 1000;
  const APP_VERSION = '12 · Dec 1';
  const REFRESH_MS = 60000;

  // Made-up demo list in the same shape as the restaurant sheet: number, wine, earlier counts, current count.
  // Shown only until a manager connects the tablet to the sheet.
  const H = (a, b) => [['Spring count', String(a)], ['Fall count', String(b)]];
  const DEMO_WINES = [
    { bin: '101', name: 'Demo Cabernet Sauvignon 2021', onHand: 6, par: '', history: H(8, 6) },
    { bin: '102', name: 'Demo Chardonnay 2022', onHand: 4, par: '', history: H(5, 4) },
    { bin: '103', name: 'Demo Pinot Noir 2020', onHand: 2, par: '', history: H(3, 2) },
    { bin: '104', name: 'Demo Bordeaux Blend 2016', onHand: 1, par: '', history: H(2, 1) },
    { bin: '105', name: 'Demo Barolo 2015', onHand: 0, par: '', history: H(1, 0) },
    { bin: '106', name: 'Demo Sauvignon Blanc 2023', onHand: 9, par: '', history: H(6, 9) }
  ];

  const DEFAULTS = { key: '', scriptUrl: '', linked: false, theme: 'auto', device: 'Bar tablet', pinHash: '' };

  const S = {
    settings: Object.assign({}, DEFAULTS, load('settings', {})),
    wines: load('wines', null),
    queue: load('queue', []),
    meta: load('meta', null),
    tab: 'wine',
    recent: load('recent', []),
    demoLog: load('demoLog', []),
    problem: load('problem', ''),
    bin: '',
    last: null,
    sync: { state: 'demo', text: '' },
    lastTouch: Date.now(),
    pullLockUntil: 0
  };
  const connected = () => !!(S.settings.linked && S.settings.key && (IN_SHEETS || S.settings.scriptUrl || window.__FAKE_SERVER__));

  // Setup link from the guide: …/#exec=<the script's web app address>. Fills in the address once,
  // so nobody has to type it on the tablet. It never replaces the address of a connected tablet.
  const EXEC_RE = /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/;
  let setupFromLink = false;
  (function readSetupLink() {
    const m = /[#&]exec=([^&]+)/.exec(location.hash || '');
    if (!m) return;
    let url = '';
    try { url = decodeURIComponent(m[1]).trim(); } catch (e) { url = ''; }
    if (EXEC_RE.test(url) && !S.settings.linked) { S.settings.scriptUrl = url; save('settings', S.settings); setupFromLink = true; }
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* ignore */ }
  })();
  if (!Array.isArray(S.wines)) S.wines = connected() ? [] : DEMO_WINES.map((w) => Object.assign({}, w));
  if (!connected() && load('demoVer', 0) !== 4) { S.wines = DEMO_WINES.map((w) => Object.assign({}, w)); save('wines', S.wines); save('demoVer', 4); }

  /* ---------- Scale the 1340×800 stage to the screen ---------- */
  const stage = $('stage');
  let frozenScale = false;
  function fit() {
    if (frozenScale) return;
    // Scale the 1340 x 800 design to the screen, then stretch it to fill the rest of the
    // screen exactly, so the red bar and backgrounds always run edge to edge.
    const w = window.innerWidth; const h = window.innerHeight;
    const s = Math.min(w / 1340, h / 800);
    stage.style.setProperty('--s', String(s));
    stage.style.width = (w / s) + 'px';
    stage.style.height = (h / s) + 'px';
  }
  window.addEventListener('resize', fit);
  fit();

  /* ---------- Theme ---------- */
  function applyTheme() {
    let t = S.settings.theme;
    if (t === 'auto') { const h = new Date().getHours(); t = (h >= 17 || h < 6) ? 'night' : 'house'; }
    document.documentElement.dataset.theme = t;
    const meta = document.querySelector('meta[name=theme-color]');
    if (meta) meta.setAttribute('content', t === 'night' ? '#0e0d0c' : '#f8f7f2');
  }

  /* ---------- Wine lookups ---------- */
  // The count shown = the sheet's count with this tablet's waiting changes applied in order.
  function countOf(w) {
    let v = Number(w.onHand) || 0;
    if (!connected()) return v;
    for (const op of S.queue) {
      if (op.bin !== w.bin) continue;
      if (op.type === 'set' || op.type === 'add') v = Number(op.value) || 0;
      else if (!op.type || op.type === 'delta') v += Number(op.delta) || 0;
    }
    return v;
  }
  // Waiting new wines and name or room changes show at once, before the sheet has them.
  function overlayPending() {
    for (const op of S.queue) {
      if (op.type === 'add' && !findWine(op.bin)) {
        S.wines.push({ bin: op.bin, name: op.name, room: op.room || '', onHand: 0, par: '', history: [], pending: true });
      } else if (op.type === 'edit') {
        const w = findWine(op.bin);
        if (!w) continue;
        if (op.name != null) w.name = op.name;
        if (op.room != null) w.room = op.room;
      } else if (op.type === 'remove') {
        S.wines = S.wines.filter((w) => w.bin !== op.bin);
      } else if (op.type === 'restore' && !findWine(op.bin)) {
        S.wines.push({ bin: op.bin, name: op.name, room: op.room || '', onHand: Number(op.onHand) || 0, par: '', history: op.history || [], pending: true });
      }
    }
  }
  const binSort = (a, b) => (Number(a.bin) - Number(b.bin)) || a.bin.localeCompare(b.bin);
  function totals() {
    const t = { bottles: 0, wines: 0, out: 0, low: 0, all: S.wines.length };
    for (const w of S.wines) {
      const c = countOf(w);
      if (c > 0) { t.bottles += c; t.wines++; } else t.out++;
      if (c <= 1) t.low++;
    }
    return t;
  }
  const findWine = (bin) => S.wines.find((w) => w.bin === bin) || null;
  const timeNow = () => new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const metaLine = (w) => [w.grape, w.region || w.country, w.vintage].filter(Boolean).join(' · ');

  /* ---------- Render ---------- */
  function render() {
    const w = S.bin ? findWine(S.bin) : null;
    $('binValue').textContent = S.bin;
    $('binValue').hidden = !S.bin;
    $('binPlaceholder').hidden = !!S.bin;
    $('viewEmpty').hidden = !!S.bin;
    $('viewMissing').hidden = !(S.bin && !w);
    $('viewFound').hidden = !w;
    if (S.bin && !w) {
      $('missingTitle').textContent = connected() ? 'No wine with bottle number ' + S.bin : 'Bottle ' + S.bin + ' is not in the demo';
      $('missingText').textContent = connected()
        ? 'Check the number, or ask a manager to add it to the sheet.'
        : 'The demo holds ' + S.wines.length + ' wines from your list. Once the tablet is connected, every number in the sheet works.';
    }

    if (w) {
      const c = countOf(w);
      const par = Number(w.par);
      const hasPar = w.par !== '' && w.par != null && !isNaN(par);
      const kind = c <= 0 ? 'out' : c === 1 ? 'last' : (hasPar && c <= par) ? 'low' : 'ok';
      const tone = kind === 'out' ? 'last' : kind;
      $('binChip').textContent = 'Bottle ' + w.bin;
      $('roomChip').textContent = w.room || '';
      $('roomChip').hidden = !w.room;
      $('wineName').textContent = w.name;
      $('wineMeta').textContent = metaLine(w);
      $('wineMeta').hidden = !metaLine(w);
      $('count').textContent = String(c);
      $('count').className = 'count tone-' + tone;
      $('leftLabel').textContent = c === 1 ? 'bottle left' : 'bottles left';
      $('parLabel').textContent = hasPar ? 'Par ' + par : '';
      const texts = {
        ok: 'In stock',
        low: 'Running low: ' + c + ' left, par is ' + par + '. Flag it for reorder.',
        last: 'Last bottle. Tell the server before it is offered again.',
        out: 'Count shows ' + c + '. If you have the bottle, pull it and tell a manager.'
      };
      $('strip').className = 'strip tone-' + tone;
      $('stripText').textContent = texts[kind];
      const pull = $('pullBtn');
      pull.textContent = kind === 'out' ? 'Pull anyway' : 'Pull 1 bottle';
      pull.classList.toggle('anyway', kind === 'out');
    }

    const last = S.last;
    $('lastBox').hidden = !last;
    if (last) $('lastText').textContent = last.verb + ' 1 · Bottle ' + last.bin + ' · ' + last.time;
    $('missingAdd').hidden = !(S.bin && !w);

    renderTotals();
    renderSync();
    refreshPanels();
  }

  // The red bar across the top, like the restaurant website's "Current news" bar.
  const fmt = (n) => Number(n).toLocaleString('en-US');
  function renderTotals() {
    const box = $('totals'); box.textContent = '';
    const strong = (t) => Object.assign(document.createElement('strong'), { textContent: t });
    if (S.tab === 'bar') {
      $('newsLabel').textContent = 'BAR INVENTORY:';
      box.append('coming soon, on its own tab in the Google Sheet');
      $('newsLow').textContent = '';
      return;
    }
    const t = totals();
    $('newsLabel').textContent = 'CURRENT INVENTORY:';
    box.append(strong(fmt(t.bottles)), t.bottles === 1 ? ' bottle of ' : ' bottles of ', strong(fmt(t.wines)), t.wines === 1 ? ' wine in stock' : ' wines in stock');
    if (!connected()) box.append(' (demo)');
    box.title = t.bottles + ' bottles on hand across ' + t.wines + ' wines in stock';
    $('newsLow').textContent = t.low ? fmt(t.low) + (t.low === 1 ? ' wine' : ' wines') + ' at 1 bottle or less \u203a' : '';
  }

  /* ---------- Wine Inventory / Bar Inventory tabs ---------- */
  function switchTab(tab) {
    S.tab = tab === 'bar' ? 'bar' : 'wine';
    $('tabWine').setAttribute('aria-selected', String(S.tab === 'wine'));
    $('tabBar').setAttribute('aria-selected', String(S.tab === 'bar'));
    $('wineWork').hidden = S.tab !== 'wine';
    $('barWork').hidden = S.tab !== 'bar';
    renderTotals();
  }
  $('tabWine').addEventListener('click', () => switchTab('wine'));
  $('tabBar').addEventListener('click', () => switchTab('bar'));
  $('barBack').addEventListener('click', () => switchTab('wine'));
  $('newsLow').addEventListener('click', () => { if (S.tab === 'wine') openLow(); });

  function renderSync() {
    const btn = $('syncBtn');
    const txt = $('syncText');
    btn.className = 'sync';
    const n = S.queue.length;
    const file = (S.meta && S.meta.name) || 'the sheet';
    if (S.problem && S.sync.state === 'ok') { btn.classList.add('is-bad'); txt.textContent = S.problem + ' · tap'; return; }
    switch (S.sync.state) {
      case 'demo': btn.classList.add('is-warn'); txt.textContent = 'Demo mode · not connected to the sheet'; break;
      case 'ok': txt.innerHTML = ''; txt.append('Saved to ', Object.assign(document.createElement('b'), { textContent: file }), ' · ' + (S.sync.at || timeNow())); break;
      case 'busy': btn.classList.add('is-busy'); txt.textContent = n ? 'Saving ' + n + (n === 1 ? ' change…' : ' changes…') : 'Checking the sheet…'; break;
      case 'offline': btn.classList.add('is-warn'); txt.textContent = n ? 'Offline · ' + n + (n === 1 ? ' change' : ' changes') + ' will save when Wi-Fi is back' : 'Offline · showing the last saved counts'; break;
      case 'retry': btn.classList.add('is-warn'); txt.textContent = (S.sync.text || 'Google is busy') + (n ? ' · ' + n + ' waiting' : '') + ' · retrying'; break;
      case 'key': btn.classList.add('is-bad'); txt.textContent = 'Tablet key not accepted' + (n ? ' · ' + n + ' waiting' : '') + ' · tap'; break;
      default: btn.classList.add('is-bad'); txt.textContent = (S.sync.text || 'Sheet problem') + ' · tap';
    }
  }

  function clearProblem() { S.problem = ''; save('problem', ''); renderSync(); }
  function setSync(state, text) {
    S.sync = { state, text: text || '', at: state === 'ok' ? timeNow() : S.sync.at };
    renderSync();
    const st = $('settingsStatus');
    if (st) st.textContent = statusLine();
  }

  function sheetNotes(meta) {
    let out = '';
    if (meta.retired) out += ' · ' + meta.retired + ' marked OLD are skipped';
    if (meta.dupes && meta.dupes.length) out += ' · Number used twice, first row wins: ' + meta.dupes.slice(0, 5).join(', ');
    return out;
  }
  function statusLine() {
    const n = S.queue.length;
    if (!connected()) return 'Demo mode. Sample wines only; nothing is sent to the sheet.';
    const base = 'Connected to ' + ((S.meta && S.meta.name) || 'the sheet') + ' · ' + S.wines.length + ' wines' + (S.meta ? sheetNotes(S.meta) : '');
    const wait = n ? ' · ' + n + ' change' + (n === 1 ? '' : 's') + ' waiting' : '';
    const prob = S.sync.state === 'error' ? ' · Last problem: ' + S.sync.text : '';
    return base + wait + prob + (S.sync.at ? ' · Last saved ' + S.sync.at : '');
  }

  /* ---------- Bin keypad ---------- */
  $('keypad').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-k]');
    if (!b) return;
    touch();
    const k = b.dataset.k;
    if (k === 'clear') S.bin = '';
    else if (k === 'back') S.bin = S.bin.slice(0, -1);
    else if (S.bin.length < 5) S.bin += k;
    render();
  });

  /* ---------- Pull / Return / Undo ---------- */
  function act(bin, delta, verb) {
    const w = findWine(bin);
    if (!w) return;
    if (connected()) {
      S.queue.push({ id: uid(), bin: w.bin, name: w.name, delta, verb, at: Date.now() });
      save('queue', S.queue);
      scheduleSync(250);
    } else {
      w.onHand = (Number(w.onHand) || 0) + delta;
      save('wines', S.wines);
      S.demoLog.push({ at: Date.now(), bin: w.bin, name: w.name, delta, verb, device: S.settings.device });
      S.demoLog = S.demoLog.slice(-200); save('demoLog', S.demoLog);
    }
  }

  $('pullBtn').addEventListener('click', () => {
    touch();
    if (Date.now() < S.pullLockUntil) return; // stops an accidental double tap
    S.pullLockUntil = Date.now() + 700;
    const w = findWine(S.bin);
    if (!w) return;
    act(w.bin, -1, 'Pulled');
    S.last = { bin: w.bin, delta: -1, verb: 'Pulled', time: timeNow() };
    render();
  });

  $('returnBtn').addEventListener('click', () => {
    touch();
    const w = findWine(S.bin);
    if (!w) return;
    act(w.bin, 1, 'Returned');
    S.last = { bin: w.bin, delta: 1, verb: 'Returned', time: timeNow() };
    render();
  });

  $('undoBtn').addEventListener('click', () => {
    touch();
    const l = S.last;
    if (!l) return;
    act(l.bin, -l.delta, l.delta < 0 ? 'Undo pull' : 'Undo return');
    S.last = null;
    render();
  });

  /* ---------- Idle reset so the next person never pulls from the last wine ---------- */
  function touch() { S.lastTouch = Date.now(); }
  document.addEventListener('pointerdown', touch, true);
  setInterval(() => {
    applyTheme();
    const idle = Date.now() - S.lastTouch;
    if (!$('searchOverlay').hidden && idle > IDLE_CLEAR_MS * 2) closeOverlay('searchOverlay');
    if (!$('aboutOverlay').hidden && idle > IDLE_CLEAR_MS * 2) closeOverlay('aboutOverlay');
    ['menuOverlay', 'lowOverlay', 'soldOverlay'].forEach((id) => { if (!$(id).hidden && idle > IDLE_CLEAR_MS * 2) closeOverlay(id); });
    if (!$('invOverlay').hidden && idle > IDLE_CLEAR_MS * 4) { closeOverlay('countOverlay'); closeOverlay('invOverlay'); }
    if (anyOverlay()) return;
    if ((S.bin || S.last) && idle > IDLE_CLEAR_MS) { S.bin = ''; S.last = null; render(); }
    if (S.tab !== 'wine' && idle > IDLE_CLEAR_MS) switchTab('wine');
    if (S.updateReady && idle > IDLE_CLEAR_MS && !S.bin && S.tab === 'wine' && !anyOverlay()) { S.updateReady = false; location.reload(); }
  }, 5000);

  /* ---------- Overlays ---------- */
  const OVERLAYS = ['searchOverlay', 'aboutOverlay', 'pinOverlay', 'settingsOverlay', 'menuOverlay', 'lowOverlay', 'soldOverlay', 'invOverlay', 'countOverlay'];
  const anyOverlay = () => OVERLAYS.some((id) => !$(id).hidden);
  function openOverlay(id) { $(id).hidden = false; }
  function closeOverlay(id) {
    $(id).hidden = true;
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    frozenScale = false; fit();
  }
  document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => closeOverlay(b.dataset.close)));
  OVERLAYS.forEach((id) => $(id).addEventListener('click', (e) => { if (e.target === $(id)) closeOverlay(id); }));
  // Keep the layout still while the on-screen keyboard is up.
  document.addEventListener('focusin', (e) => { if (e.target.matches('input,select')) frozenScale = true; });
  document.addEventListener('focusout', () => { setTimeout(() => { if (!document.activeElement || !document.activeElement.matches('input,select')) { frozenScale = false; fit(); } }, 300); });

  /* Find by name */
  $('findBtn').addEventListener('click', () => {
    $('searchInput').value = '';
    renderResults('');
    openOverlay('searchOverlay');
    setTimeout(() => $('searchInput').focus(), 50);
  });
  $('searchInput').addEventListener('input', (e) => renderResults(e.target.value));
  function renderResults(q) {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    const list = S.wines.filter((w) => {
      const hay = [w.bin, w.name, w.producer, w.grape, w.region, w.country, w.vintage, w.room].join(' ').toLowerCase();
      return terms.every((t) => hay.includes(t));
    }).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 40);
    const box = $('searchList');
    box.textContent = '';
    if (!list.length) {
      const p = document.createElement('div'); p.className = 'noresult';
      p.textContent = S.wines.length ? 'No wine matches that. Try fewer letters.' : 'No wines loaded yet.';
      box.append(p); return;
    }
    for (const w of list) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'result'; b.setAttribute('role', 'listitem');
      const bin = document.createElement('span'); bin.className = 'rbin'; bin.textContent = w.bin;
      const name = document.createElement('span'); name.className = 'rname'; name.textContent = w.name;
      const sm = document.createElement('small'); sm.textContent = [metaLine(w), w.room].filter(Boolean).join(' · '); name.append(sm);
      const cnt = document.createElement('span'); cnt.className = 'rcount'; cnt.textContent = countOf(w) + ' left';
      b.append(bin, name, cnt);
      b.addEventListener('click', () => { S.bin = w.bin; S.last = null; closeOverlay('searchOverlay'); render(); });
      box.append(b);
    }
  }

  /* About this wine */
  function openAbout() {
    const w = findWine(S.bin);
    if (!w) return;
    touch();
    $('aboutKicker').textContent = 'Bottle ' + w.bin + (w.room ? ' · ' + w.room : '');
    $('aboutName').textContent = [w.name, w.vintage].filter(Boolean).join(' ');
    const facts = [['Bottle number', w.bin], ['Producer', w.producer], ['Grape', w.grape], ['Region', w.region], ['Country', w.country], ['Vintage', w.vintage], ['Room', w.room], ['Serve at', w.serve], ['Decant', w.decant], ['Current count', countOf(w) + (countOf(w) === 1 ? ' bottle' : ' bottles')]];
    const dl = $('aboutFacts'); dl.textContent = '';
    for (const [k, v] of facts) {
      if (v === '' || v == null) continue;
      const dt = document.createElement('dt'); dt.textContent = k;
      const dd = document.createElement('dd'); dd.textContent = String(v);
      dl.append(dt, dd);
    }
    $('aboutNotes').textContent = w.notes || ''; $('aboutNotesWrap').hidden = !w.notes;
    $('aboutPairs').textContent = w.pairs || ''; $('aboutPairsWrap').hidden = !w.pairs;
    const hist = (w.history || []);
    const hl = $('aboutHist'); hl.textContent = '';
    for (const [label, v] of hist) {
      const dt = document.createElement('dt'); dt.textContent = label;
      const dd = document.createElement('dd'); dd.textContent = v;
      hl.append(dt, dd);
    }
    $('aboutHistWrap').hidden = !hist.length;
    $('aboutNone').hidden = !!(w.notes || w.pairs || hist.length);
    openOverlay('aboutOverlay');
  }
  $('aboutBtn').addEventListener('click', openAbout);
  $('wineName').addEventListener('click', openAbout);

  /* ---------- Menu: Inventory management, Low inventory, Recently sold ---------- */
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const dayKey = (t) => { const d = new Date(t); return d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate(); };
  const clock = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  function dayLabel(t) {
    const y = new Date(); y.setDate(y.getDate() - 1);
    if (dayKey(t) === dayKey(Date.now())) return 'Today';
    if (dayKey(t) === dayKey(y)) return 'Yesterday';
    return new Date(t).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
  }
  const roomsOf = () => [...new Set(S.wines.map((w) => w.room).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  function chips(box, list, current, onPick) {
    box.textContent = '';
    for (const [key, label] of list) {
      const c = el('button', 'fchip', label); c.type = 'button'; c.setAttribute('aria-pressed', String(key === current));
      c.addEventListener('click', () => { touch(); onPick(key); });
      box.append(c);
    }
  }
  function countBadge(c, short) {
    const kind = c <= 0 ? 'out' : c === 1 ? 'last' : 'ok';
    const text = short ? String(c) : c < 0 ? 'Out (' + c + ')' : c === 0 ? 'Out' : c === 1 ? 'Last bottle' : c + ' left';
    return el('span', 'badge ' + kind, text);
  }
  function wineRow(w, opts) {
    const b = el('button', 'result'); b.type = 'button'; b.setAttribute('role', 'listitem');
    const nm = el('span', 'rname', w.name);
    const sub = [w.room || opts.noRoom || '', opts.meta ? metaLine(w) : '', w.pending ? 'waiting to save' : ''].filter(Boolean).join(' · ');
    if (sub) nm.append(el('small', '', sub));
    b.append(el('span', 'rbin', w.bin), nm, countBadge(countOf(w), opts.short));
    return b;
  }
  function showOnMain(bin, from) { S.bin = bin; S.last = null; closeOverlay(from); render(); }
  function refreshPanels() {
    if (!$('lowOverlay').hidden) renderLow();
    if (!$('soldOverlay').hidden) renderSold();
    if (!$('invOverlay').hidden) { renderInvList(); refreshInvForm(); }
  }
  // After a save reaches the sheet: update the open wine's label, and its count if nobody is changing it.
  function refreshInvForm() {
    if (INV.mode !== 'edit') return;
    const w = findWine(INV.sel);
    if (!w) return;
    $('invKicker').textContent = 'Bottle ' + w.bin + (w.pending ? ' · waiting to save' : '');
    const c = countOf(w);
    if (INV.count === INV.base && c !== INV.base) { INV.base = c; INV.count = c; drawCount(); }
  }

  function openMenu() {
    const t = totals();
    $('menuLowCount').textContent = t.low ? String(t.low) : '';
    $('menuLowCount').classList.toggle('hot', t.low > 0);
    const today = soldEntries().filter((e) => e.verb === 'Pulled' && dayKey(e.at) === dayKey(Date.now())).length;
    $('menuSoldCount').textContent = today ? today + ' today' : '';
    $('menuInvLock').hidden = !S.settings.pinHash;
    setMenuTab(S.tab);
    const foot = $('menuFoot'); foot.textContent = '';
    foot.append(el('b', '', String(t.bottles)), ' bottles of ', el('b', '', String(t.wines)), ' wines in stock', el('br'),
      (t.out ? t.out + (t.out === 1 ? ' wine is out · ' : ' wines are out · ') : '') + (connected() ? 'Counts from ' + ((S.meta && S.meta.name) || 'the sheet') : 'Demo wines, not your sheet'),
      el('br'), 'App version ' + APP_VERSION);
    openOverlay('menuOverlay');
  }
  $('menuBtn').addEventListener('click', openMenu);
  function setMenuTab(tab) {
    const bar = tab === 'bar';
    $('menuTabWine').setAttribute('aria-selected', String(!bar));
    $('menuTabBar').setAttribute('aria-selected', String(bar));
    $('menuWine').hidden = bar; $('menuBar').hidden = !bar;
  }
  $('menuTabWine').addEventListener('click', () => setMenuTab('wine'));
  $('menuTabBar').addEventListener('click', () => setMenuTab('bar'));
  $('menuLow').addEventListener('click', () => { closeOverlay('menuOverlay'); openLow(); });
  $('menuSold').addEventListener('click', () => { closeOverlay('menuOverlay'); openSold(); });
  $('menuInv').addEventListener('click', () => { closeOverlay('menuOverlay'); gateInv(); });
  $('missingAdd').addEventListener('click', () => gateInv({ add: S.bin }));
  function gateInv(then) {
    const go = () => openInventory(then);
    if (S.settings.pinHash) openPin('unlock', go, 'manage inventory'); else go();
  }

  /* Low inventory: 1 bottle or less */
  let lowFilter = 'all';
  function openLow() { lowFilter = 'all'; renderLow(); openOverlay('lowOverlay'); $('lowList').scrollTop = 0; }
  function renderLow() {
    const low = S.wines.filter((w) => countOf(w) <= 1);
    const lastN = low.filter((w) => countOf(w) === 1).length;
    const rooms = [...new Set(low.map((w) => w.room).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const opts = [['all', 'All ' + low.length], ['last', 'Last bottle ' + lastN], ['out', 'Out ' + (low.length - lastN)]].concat(rooms.map((r) => ['room:' + r, r]));
    if (!opts.some(([k]) => k === lowFilter)) lowFilter = 'all';
    chips($('lowFilters'), opts, lowFilter, (k) => { lowFilter = k; renderLow(); });
    $('lowSub').textContent = low.length
      ? low.length + (low.length === 1 ? ' wine has' : ' wines have') + ' 1 bottle or less. Tap one to open it.' + (connected() ? '' : ' (demo)')
      : 'Every wine has 2 or more bottles.';
    const list = low.filter((w) => {
      const c = countOf(w);
      if (lowFilter === 'last') return c === 1;
      if (lowFilter === 'out') return c <= 0;
      if (lowFilter.startsWith('room:')) return w.room === lowFilter.slice(5);
      return true;
    }).sort((a, b) => (countOf(a) - countOf(b)) || binSort(a, b));
    const box = $('lowList'); box.textContent = '';
    if (!list.length) { box.append(el('div', 'noresult', low.length ? 'None in this group.' : 'Nothing is low right now.')); return; }
    for (const w of list) { const r = wineRow(w, { meta: true }); r.addEventListener('click', () => showOnMain(w.bin, 'lowOverlay')); box.append(r); }
  }

  /* Recently sold: pulls from the sheet's Log (plus this tablet's waiting ones), undone pulls removed */
  function soldEntries() {
    const ev = (connected() ? S.recent : S.demoLog).filter((e) => e && e.at > 0).map((e) => Object.assign({}, e, { pending: false }));
    if (connected()) {
      for (const op of S.queue) {
        if (op.type && op.type !== 'delta') continue;
        ev.push({ at: op.at, bin: op.bin, name: op.name || ((findWine(op.bin) || {}).name) || '', delta: op.delta, verb: op.verb, device: S.settings.device, pending: true });
      }
    }
    ev.sort((a, b) => a.at - b.at);
    const out = [];
    for (const e of ev) {
      if (e.verb === 'Pulled' || e.verb === 'Returned') out.push(e);
      else if (e.verb === 'Undo pull' || e.verb === 'Undo return') {
        const want = e.verb === 'Undo pull' ? 'Pulled' : 'Returned';
        for (let i = out.length - 1; i >= 0; i--) if (out[i].bin === e.bin && out[i].verb === want) { out.splice(i, 1); break; }
      }
    }
    return out.reverse();
  }
  function openSold() { renderSold(); openOverlay('soldOverlay'); $('soldList').scrollTop = 0; }
  function renderSold() {
    const list = soldEntries();
    const y = new Date(); y.setDate(y.getDate() - 1);
    const tk = dayKey(Date.now()); const yk = dayKey(y); const weekAgo = Date.now() - 7 * 864e5;
    const pulls = list.filter((e) => e.verb === 'Pulled');
    const stats = [
      [pulls.filter((e) => dayKey(e.at) === tk).length, 'pulled today'],
      [pulls.filter((e) => dayKey(e.at) === yk).length, 'pulled yesterday'],
      [pulls.filter((e) => e.at >= weekAgo).length, 'in the last 7 days'],
      [list.filter((e) => e.verb === 'Returned' && dayKey(e.at) === tk).length, 'returned today']
    ];
    const sb = $('soldStats'); sb.textContent = '';
    for (const [n, label] of stats) { const d = el('div', 'stat'); d.append(el('b', '', String(n)), el('span', '', label)); sb.append(d); }
    $('soldSub').textContent = connected() ? 'From the sheet\'s Log, newest first. Undone pulls are left out.' : 'Demo: pulls made on this tablet, newest first.';
    const box = $('soldList'); box.textContent = '';
    if (!list.length) { box.append(el('div', 'noresult', 'Nothing pulled yet. Pulls show here as soon as they are made.')); return; }
    let day = '';
    for (const e of list) {
      const k = dayKey(e.at);
      if (k !== day) {
        day = k;
        const n = list.filter((x) => x.verb === 'Pulled' && dayKey(x.at) === k).length;
        box.append(el('div', 'day', dayLabel(e.at) + ' · ' + n + (n === 1 ? ' bottle' : ' bottles')));
      }
      const w = findWine(e.bin);
      const r = el('button', 'result'); r.type = 'button'; r.setAttribute('role', 'listitem');
      const nm = el('span', 'rname', e.name || (w && w.name) || 'Bottle ' + e.bin);
      const sub = [w && w.room, e.device].filter(Boolean).join(' · ');
      if (sub) nm.append(el('small', '', sub));
      r.append(el('span', 'rtime', clock(e.at)), el('span', 'rbin', e.bin), nm);
      if (e.verb === 'Returned') r.append(el('span', 'tag ret', 'Returned'));
      if (e.pending) r.append(el('span', 'tag wait', 'Waiting to save'));
      if (w) r.addEventListener('click', () => showOnMain(w.bin, 'soldOverlay'));
      box.append(r);
    }
  }

  /* Inventory management: add wines, set counts, names and rooms */
  const INV = { filter: 'all', q: '', sel: null, mode: 'none', count: 0, base: 0, num: '', msg: '', bad: false };
  const INV_EMPTY_TEXT = $('invEmpty').querySelector('p').textContent;
  function openInventory(then) {
    INV.filter = 'all'; INV.q = ''; $('invSearch').value = '';
    INV.mode = 'none'; INV.sel = null; INV.msg = ''; INV.removed = null; showRemoved();
    $('invEmpty').querySelector('p').textContent = INV_EMPTY_TEXT;
    openOverlay('invOverlay');
    if (then && then.add != null) startAdd(String(then.add)); else { showForm(); renderInvList(); }
    if (S.problem) { invNotice(S.problem, true); clearProblem(); }
    $('invItems').scrollTop = 0;
  }
  function renderInvList() {
    const t = totals();
    $('invSub').textContent = t.all + ' wines · ' + t.bottles + ' bottles on hand · ' + t.out + ' out of stock' +
      (connected() ? '' : ' · Demo') + (S.settings.pinHash ? '' : ' · Tip: set a manager PIN so only managers open this');
    const rooms = roomsOf();
    const opts = [['all', 'All'], ['in', 'In stock'], ['low', '1 or less']].concat(rooms.map((r) => ['room:' + r, r]));
    if (rooms.length) opts.push(['noroom', 'No room']);
    if (!opts.some(([k]) => k === INV.filter)) INV.filter = 'all';
    chips($('invFilters'), opts, INV.filter, (k) => { INV.filter = k; renderInvList(); });
    const terms = INV.q.toLowerCase().split(/\s+/).filter(Boolean);
    const list = S.wines.filter((w) => {
      const c = countOf(w);
      if (INV.filter === 'in' && c <= 0) return false;
      if (INV.filter === 'low' && c > 1) return false;
      if (INV.filter === 'noroom' && w.room) return false;
      if (INV.filter.startsWith('room:') && w.room !== INV.filter.slice(5)) return false;
      const hay = (w.bin + ' ' + w.name + ' ' + (w.room || '')).toLowerCase();
      return terms.every((x) => hay.includes(x));
    }).sort(binSort);
    const box = $('invItems'); box.textContent = '';
    if (!list.length) { box.append(el('div', 'noresult', S.wines.length ? 'No wine matches.' : 'No wines loaded yet.')); return; }
    for (const w of list) {
      const r = wineRow(w, { short: true, noRoom: rooms.length ? 'No room' : '' });
      if (INV.mode === 'edit' && INV.sel === w.bin) r.classList.add('sel');
      r.addEventListener('click', () => selectWine(w.bin));
      box.append(r);
    }
  }
  function setInvMsg(t, bad) { const m = $('invMsg'); m.textContent = t || ''; m.classList.toggle('bad', !!bad); }
  function invNotice(t, bad) {
    if ($('invOverlay').hidden) return;
    if (INV.mode === 'edit' && !findWine(INV.sel)) { INV.mode = 'none'; INV.sel = null; showForm(); }
    if (!$('invForm').hidden) setInvMsg(t, bad); else $('invEmpty').querySelector('p').textContent = t;
  }
  function showForm() {
    const adding = INV.mode === 'add';
    const w = INV.mode === 'edit' ? findWine(INV.sel) : null;
    if (INV.mode === 'edit' && !w) INV.mode = 'none';
    $('invEmpty').hidden = INV.mode !== 'none';
    $('invForm').hidden = INV.mode === 'none';
    if (INV.mode === 'none') return;
    $('invNumRow').hidden = !adding;
    $('invKicker').textContent = adding ? 'New wine' : 'Bottle ' + w.bin + (w.pending ? ' · waiting to save' : '');
    $('invHeading').textContent = adding ? 'Add a wine' : w.name;
    $('invName').value = adding ? '' : w.name;
    $('invRoom').value = adding ? '' : (w.room || '');
    INV.base = adding ? 0 : countOf(w);
    INV.count = adding ? 1 : INV.base;
    $('invSave').textContent = adding ? 'Add wine' : 'Save changes';
    $('invShow').hidden = adding;
    $('invRemove').hidden = adding;
    $('invConfirm').hidden = true; $('invActions').hidden = false;
    if (adding) { $('invNum').value = INV.num || ''; checkNum(); }
    drawRooms(); drawCount();
    setInvMsg(INV.msg, INV.bad); INV.msg = ''; INV.bad = false;
  }
  function drawCount() {
    const out = $('invCount'); out.textContent = String(INV.count);
    const changed = INV.mode === 'edit' && INV.count !== INV.base;
    out.classList.toggle('changed', changed);
    $('invCountNote').textContent = INV.mode === 'add' ? 'How many bottles are going on the rack now.'
      : changed ? 'Was ' + INV.base + '. Saving makes Current Inventory ' + INV.count + '.'
      : 'For after a count or a delivery. Pulls and returns stay on the main screen.';
  }
  function drawRooms() {
    const box = $('invRooms'); box.textContent = '';
    const cur = $('invRoom').value.trim();
    for (const r of roomsOf()) {
      const c = el('button', 'fchip', r); c.type = 'button'; c.setAttribute('aria-pressed', String(r === cur));
      c.addEventListener('click', () => { touch(); $('invRoom').value = r === cur ? '' : r; drawRooms(); });
      box.append(c);
    }
  }
  function checkNum() {
    const inp = $('invNum');
    const v = inp.value.replace(/\D/g, '').slice(0, 5);
    if (v !== inp.value) inp.value = v;
    INV.num = v;
    const msg = $('invNumMsg'); msg.className = 'hint';
    if (!v) { msg.textContent = 'The number for the rack label and wine list.'; return false; }
    if (v[0] === '0') { msg.textContent = 'Bottle numbers do not start with 0.'; msg.classList.add('bad'); return false; }
    const w = findWine(v);
    if (w) { msg.textContent = 'Bottle ' + v + ' is already ' + w.name + '.'; msg.classList.add('bad'); return false; }
    msg.textContent = 'Bottle ' + v + ' is free.'; msg.classList.add('good'); return true;
  }
  function selectWine(bin) { touch(); INV.mode = 'edit'; INV.sel = bin; INV.removed = null; showRemoved(); showForm(); renderInvList(); }
  function startAdd(num) {
    INV.mode = 'add'; INV.sel = null; INV.num = (num || '').replace(/\D/g, '').slice(0, 5); INV.removed = null; showRemoved();
    showForm(); renderInvList();
    setTimeout(() => { const f = $(INV.num && !findWine(INV.num) ? 'invName' : 'invNum'); if (f) f.focus(); }, 60);
  }
  $('invAddBtn').addEventListener('click', () => startAdd(''));
  $('invCancel').addEventListener('click', () => { INV.mode = 'none'; INV.sel = null; showForm(); renderInvList(); });
  $('invShow').addEventListener('click', () => { if (INV.sel) showOnMain(INV.sel, 'invOverlay'); });
  $('invSearch').addEventListener('input', (e) => { touch(); INV.q = e.target.value; renderInvList(); });
  $('invNum').addEventListener('input', checkNum);
  $('invRoom').addEventListener('input', drawRooms);
  $('invForm').querySelector('.stepper').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-step]');
    if (!b) return;
    INV.count = b.dataset.step === 'zero' ? 0 : Math.max(0, Math.min(9999, INV.count + Number(b.dataset.step)));
    drawCount();
  });
  /* Number pad for the bottle count */
  let padBuf = '0'; let padFresh = true;
  function openCountPad() {
    touch();
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    padBuf = String(INV.count); padFresh = true;
    const w = INV.mode === 'edit' ? findWine(INV.sel) : null;
    $('padSub').textContent = w ? 'Bottle ' + w.bin + ' · ' + w.name : (INV.num ? 'New wine · bottle ' + INV.num : 'New wine');
    drawPad(); openOverlay('countOverlay');
  }
  function drawPad() {
    $('padValue').textContent = padBuf;
    $('padValue').classList.toggle('fresh', padFresh);
    const n = Number(padBuf);
    $('padSet').textContent = 'Set to ' + n + (n === 1 ? ' bottle' : ' bottles');
    $('padHint').textContent = INV.mode === 'edit' ? (padFresh ? 'Type the number you counted. ' : '') + 'It was ' + INV.base + '.' : 'Bottles going on the rack now.';
  }
  $('countPad').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-c]');
    if (!b) return;
    touch();
    const c = b.dataset.c;
    if (c === 'clear') { padBuf = '0'; padFresh = false; }
    else if (c === 'back') { padBuf = padFresh ? '0' : padBuf.slice(0, -1) || '0'; padFresh = false; }
    else if (padFresh || padBuf === '0') { padBuf = c; padFresh = false; }
    else if (padBuf.length < 4) padBuf += c;
    drawPad();
  });
  $('padSet').addEventListener('click', () => {
    touch();
    INV.count = Math.min(9999, Number(padBuf) || 0);
    closeOverlay('countOverlay'); drawCount();
  });
  $('invCount').addEventListener('click', openCountPad);
  $('invCountPad').addEventListener('click', openCountPad);

  /* Remove a wine from the list: OLD goes in front of its number in the sheet; the row stays */
  function showRemoved() {
    const r = INV.removed;
    $('invRemoved').hidden = !r;
    if (r) $('invRemovedText').textContent = 'Removed ' + r.name + ' (bottle ' + r.bin + '). ' + savedWhere();
  }
  $('invRemove').addEventListener('click', () => {
    touch();
    const w = findWine(INV.sel);
    if (!w) return;
    const c = countOf(w);
    $('invConfirmText').textContent = 'Remove ' + w.name + ' (bottle ' + w.bin + ') from the list? Its row stays in the sheet with OLD in front of the number, so ' +
      w.bin + ' can be used for another wine.' + (c > 0 ? ' The count still shows ' + c + (c === 1 ? ' bottle.' : ' bottles.') : '');
    $('invActions').hidden = true; $('invConfirm').hidden = false; setInvMsg('');
  });
  $('invRemoveNo').addEventListener('click', () => { touch(); $('invConfirm').hidden = true; $('invActions').hidden = false; });
  $('invRemoveYes').addEventListener('click', () => {
    touch();
    const w = findWine(INV.sel);
    if (!w) return;
    const snap = { bin: w.bin, name: w.name, room: w.room || '', onHand: countOf(w), history: w.history || [] };
    queueOrApply({ type: 'remove', bin: w.bin, verb: 'Removed' });
    INV.mode = 'none'; INV.sel = null; INV.removed = snap;
    showForm(); renderInvList(); showRemoved();
  });
  $('invUndoRemove').addEventListener('click', () => {
    touch();
    const r = INV.removed;
    if (!r) return;
    const other = findWine(r.bin);
    if (other) { $('invRemovedText').textContent = 'Bottle ' + r.bin + ' is now ' + other.name + ', so the old wine cannot come back.'; return; }
    queueOrApply(Object.assign({ type: 'restore', verb: 'Brought back' }, r));
    INV.removed = null; showRemoved();
    INV.mode = 'edit'; INV.sel = r.bin; INV.msg = 'Brought back ' + r.name + '. ' + savedWhere();
    showForm(); renderInvList();
  });

  const savedWhere = () => !connected() ? 'Demo only: nothing goes to the sheet.' : navigator.onLine === false ? 'It goes to the sheet when Wi-Fi is back.' : 'Sending it to the sheet now.';
  const roomBlocked = () => connected() && S.meta && S.meta.canRoom === false;
  function queueOrApply(op) {
    if (connected()) {
      S.queue.push(Object.assign({ id: uid(), at: Date.now() }, op));
      overlayPending(); save('queue', S.queue); save('wines', S.wines);
      scheduleSync(250);
    } else if (op.type === 'add') {
      S.wines.push({ bin: op.bin, name: op.name, room: op.room || '', onHand: op.value, par: '', history: [] });
      save('wines', S.wines);
    } else if (op.type === 'remove') {
      S.wines = S.wines.filter((w) => w.bin !== op.bin);
      save('wines', S.wines);
    } else if (op.type === 'restore') {
      if (!findWine(op.bin)) S.wines.push({ bin: op.bin, name: op.name, room: op.room || '', onHand: Number(op.onHand) || 0, par: '', history: op.history || [] });
      save('wines', S.wines);
    } else {
      const w = findWine(op.bin);
      if (!w) return;
      if (op.type === 'set') w.onHand = op.value;
      if (op.name != null) w.name = op.name;
      if (op.room != null) w.room = op.room;
      save('wines', S.wines);
    }
    render();
  }
  $('invForm').addEventListener('submit', (e) => {
    e.preventDefault(); touch();
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    const name = $('invName').value.replace(/\s+/g, ' ').trim();
    const room = $('invRoom').value.replace(/\s+/g, ' ').trim();
    if (INV.mode === 'add') {
      if (!checkNum()) { setInvMsg(INV.num ? 'Pick a bottle number that is not in use.' : 'Type the bottle number.', true); return; }
      if (!name) { setInvMsg('Type the wine\'s name.', true); return; }
      if (room && roomBlocked()) { setInvMsg('The sheet has no column headed Room, so rooms cannot be saved yet. Clear the room or add that column.', true); return; }
      const bin = INV.num;
      queueOrApply({ type: 'add', bin, name, room, value: INV.count, verb: 'Added' });
      INV.mode = 'edit'; INV.sel = bin; INV.msg = 'Added ' + name + ' as bottle ' + bin + '. ' + savedWhere();
      showForm(); renderInvList();
      return;
    }
    const w = findWine(INV.sel);
    if (!w) return;
    if (!name) { setInvMsg('The wine needs a name.', true); return; }
    const edit = {};
    if (name !== w.name) edit.name = name;
    if (room !== (w.room || '')) {
      if (roomBlocked()) { setInvMsg('The sheet has no column headed Room, so rooms cannot be saved yet. Add one next to the wine names.', true); return; }
      edit.room = room;
    }
    const countChanged = INV.count !== countOf(w);
    if (!Object.keys(edit).length && !countChanged) { setInvMsg('Nothing changed.', false); return; }
    if (Object.keys(edit).length) queueOrApply(Object.assign({ type: 'edit', bin: w.bin, verb: 'Changed' }, edit));
    if (countChanged) queueOrApply({ type: 'set', bin: w.bin, value: INV.count, verb: 'Count set' });
    INV.msg = 'Saved. ' + savedWhere();
    showForm(); renderInvList();
  });

  /* ---------- Manager PIN ---------- */
  async function hash(s) {
    try {
      const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('jdwine:' + s));
      return Array.from(new Uint8Array(d)).map((x) => x.toString(16).padStart(2, '0')).join('');
    } catch (e) { return 'plain:' + s; }
  }
  let pinMode = 'unlock'; let pinBuf = ''; let pinFirst = ''; let pinNext = null;
  function openPin(mode, next, why) {
    pinMode = mode; pinBuf = ''; pinFirst = ''; pinNext = next || null;
    $('pinTitle').textContent = mode === 'unlock' ? 'Manager PIN' : 'Set a manager PIN';
    $('pinMsg').textContent = mode === 'unlock' ? 'Enter the 4-digit PIN to ' + (why || 'open settings') + '.' : 'Choose 4 digits. Staff will not see settings or inventory management without it.';
    drawPin(); openOverlay('pinOverlay');
  }
  function drawPin() { [...$('pinDots').children].forEach((d, i) => d.classList.toggle('on', i < pinBuf.length)); }
  $('pinpad').addEventListener('click', async (e) => {
    const b = e.target.closest('button[data-p]'); if (!b) return;
    const p = b.dataset.p;
    if (p === 'back') { pinBuf = pinBuf.slice(0, -1); drawPin(); return; }
    if (pinBuf.length >= 4) return;
    pinBuf += p; drawPin();
    if (pinBuf.length < 4) return;
    const entered = pinBuf;
    setTimeout(async () => {
      if (pinMode === 'unlock') {
        if (await hash(entered) === S.settings.pinHash) { closeOverlay('pinOverlay'); (pinNext || openSettings)(); }
        else { pinBuf = ''; drawPin(); $('pinMsg').textContent = 'That PIN is not right. Try again.'; }
      } else if (!pinFirst) {
        pinFirst = entered; pinBuf = ''; drawPin(); $('pinMsg').textContent = 'Enter the same 4 digits again.';
      } else if (pinFirst === entered) {
        S.settings.pinHash = await hash(entered); save('settings', S.settings);
        closeOverlay('pinOverlay'); openSettings(); $('settingsStatus').textContent = 'Manager PIN saved.';
      } else {
        pinFirst = ''; pinBuf = ''; drawPin(); $('pinMsg').textContent = 'Those did not match. Choose 4 digits again.';
      }
    }, 120);
  });

  function gate() { if (S.settings.pinHash) openPin('unlock'); else openSettings(); }
  $('gearBtn').addEventListener('click', gate);
  $('syncBtn').addEventListener('click', () => {
    if ((S.sync.state === 'ok' && !S.problem) || S.sync.state === 'busy') { syncNow(); return; }
    gate();
  });

  /* ---------- Settings ---------- */
  function openSettings() {
    const st = S.settings;
    $('setUrl').value = st.scriptUrl; $('setKey').value = st.key;
    $('urlRow').hidden = IN_SHEETS;
    $('setDevice').value = st.device; $('setTheme').value = st.theme;
    $('fileText').textContent = connected() && S.meta ? 'Connected to ' + S.meta.name : '';
    $('pinSetBtn').textContent = st.pinHash ? 'Change manager PIN' : 'Set manager PIN';
    $('demoBtn').hidden = !connected();
    $('settingsStatus').textContent = (setupFromLink && !connected())
      ? 'The sheet\'s address came from the setup link. Type the tablet key and tap Connect.' + (st.pinHash ? '' : ' Set a manager PIN too, so staff cannot change these settings.')
      : (st.pinHash ? '' : 'Tip: set a manager PIN so staff cannot change these settings. ') + statusLine();
    if (S.problem) { $('settingsStatus').textContent = S.problem + ' ' + statusLine(); clearProblem(); }
    if (window.__PREVIEW__) {
      $('connectBtn').disabled = true;
      $('settingsStatus').textContent = 'This is a preview inside Claude, so it cannot reach Google. The working version opens from the Google Sheet script\'s own link (see the setup guide).';
    }
    openOverlay('settingsOverlay');
  }
  function readSettingsForm() {
    const st = S.settings;
    st.scriptUrl = $('setUrl').value.trim(); st.key = $('setKey').value.trim();
    st.device = $('setDevice').value.trim() || 'Bar tablet';
    save('settings', st);
  }
  $('setDevice').addEventListener('change', readSettingsForm);
  $('setTheme').addEventListener('change', (e) => { S.settings.theme = e.target.value; save('settings', S.settings); applyTheme(); });
  $('pinSetBtn').addEventListener('click', () => { closeOverlay('settingsOverlay'); openPin('set'); });
  $('syncNowBtn').addEventListener('click', () => syncNow());
  $('demoBtn').addEventListener('click', () => {
    if (S.queue.length && $('demoBtn').dataset.armed !== '1') {
      $('demoBtn').dataset.armed = '1';
      $('settingsStatus').textContent = S.queue.length + ' changes have not reached the sheet yet. Tap again to discard them and disconnect.';
      return;
    }
    $('demoBtn').dataset.armed = '';
    S.settings.linked = false; save('settings', S.settings);
    S.queue = []; save('queue', S.queue);
    S.wines = DEMO_WINES.map((w) => Object.assign({}, w)); save('wines', S.wines);
    S.meta = null; save('meta', null);
    S.recent = []; save('recent', S.recent);
    S.bin = ''; S.last = null;
    setSync('demo'); render(); openSettings();
  });

  $('connectBtn').addEventListener('click', async () => {
    readSettingsForm();
    if (!IN_SHEETS && !S.settings.scriptUrl) { $('settingsStatus').textContent = 'Paste the script\'s web app address first.'; return; }
    if (!S.settings.key) { $('settingsStatus').textContent = 'Enter the tablet key from the top of the script.'; return; }
    $('settingsStatus').textContent = 'Connecting to the sheet…';
    try {
      const res = await server('list');
      S.settings.linked = true; save('settings', S.settings);
      S.wines = res.wines; S.meta = metaFrom(res); S.queue = []; S.recent = res.recent || [];
      save('wines', S.wines); save('meta', S.meta); save('queue', S.queue); save('recent', S.recent);
      S.bin = ''; S.last = null;
      setSync('ok'); render();
      $('fileText').textContent = 'Connected to ' + S.meta.name;
      $('demoBtn').hidden = false;
      $('settingsStatus').textContent = 'Connected. Found ' + res.wines.length + ' wines on "' + res.sheet + '"; the tablet changes column ' + res.column + ' (Current Inventory) only.' + sheetNotes(S.meta);
    } catch (e) {
      S.settings.linked = false; save('settings', S.settings);
      $('settingsStatus').textContent = 'Could not connect: ' + explain(e);
    }
  });

  /* ---------- Google Sheet connection ---------- */
  // Inside the Google Sheet's own web app the tablet calls the script directly (google.script.run).
  // Hosted anywhere else it posts to the script's web app address instead.
  function server(fn, extra) {
    const body = Object.assign({ fn, key: S.settings.key }, extra || {});
    if (window.__FAKE_SERVER__) return window.__FAKE_SERVER__(body).then(checkRes);
    if (IN_SHEETS) {
      return new Promise((resolve, reject) => {
        window.google.script.run
          .withSuccessHandler(resolve)
          .withFailureHandler((err) => { const e = new Error((err && err.message) || String(err)); e.transport = true; reject(e); })[fn === 'apply' ? 'apiApply' : 'apiList'](body);
      }).then(checkRes);
    }
    return fetch(S.settings.scriptUrl, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) })
      .catch(() => { const e = new Error('No connection'); e.transport = true; throw e; })
      .then((r) => { if (!r.ok) { const e = new Error('HTTP ' + r.status); e.status = r.status; throw e; } return r.json(); })
      .then(checkRes);
  }
  function checkRes(res) {
    if (res && res.ok) return res;
    const msg = String((res && res.error) || 'No answer from the sheet');
    const m = /^([A-Z]+):\s*/.exec(msg);
    const e = new Error(m ? msg.slice(m[0].length) : msg); e.code = m ? m[1] : ''; throw e;
  }
  const metaFrom = (res) => ({ name: res.name || 'the sheet', sheet: res.sheet, column: res.column, retired: res.retired || 0, dupes: res.dupes || [], canRoom: res.canRoom !== false });
  // What goes to the script for each waiting change.
  function wireOp(o) {
    const out = { id: o.id, bin: o.bin, verb: o.verb, at: o.at, device: S.settings.device };
    if (o.type === 'set') Object.assign(out, { type: 'set', value: o.value });
    else if (o.type === 'add') Object.assign(out, { type: 'add', name: o.name, room: o.room || '', value: o.value });
    else if (o.type === 'edit') { out.type = 'edit'; if (o.name != null) out.name = o.name; if (o.room != null) out.room = o.room; }
    else if (o.type === 'remove') out.type = 'remove';
    else if (o.type === 'restore') Object.assign(out, { type: 'restore', name: o.name });
    else out.delta = o.delta;
    return out;
  }

  let syncing = false; let syncTimer = null;
  function scheduleSync(ms) { clearTimeout(syncTimer); syncTimer = setTimeout(syncNow, ms); }

  async function syncNow() {
    if (!connected()) { setSync('demo'); return; }
    if (syncing) { scheduleSync(1500); return; }
    if (navigator.onLine === false) { setSync('offline'); scheduleSync(15000); return; }
    syncing = true;
    setSync('busy');
    try {
      const batch = S.queue.slice(0, 40);
      const res = batch.length
        ? await server('apply', { ops: batch.map(wireOp) })
        : await server('list');
      const applied = res.applied || []; const lostIds = res.lost || [];
      const rejected = res.rejected || []; const rejIds = rejected.map((r) => r.id);
      const lost = S.queue.filter((o) => lostIds.includes(o.id));
      S.queue = S.queue.filter((o) => !applied.includes(o.id) && !lostIds.includes(o.id) && !rejIds.includes(o.id));
      S.wines = res.wines || S.wines; S.meta = metaFrom(res);
      if (Array.isArray(res.recent)) S.recent = res.recent;
      overlayPending();
      save('queue', S.queue); save('wines', S.wines); save('meta', S.meta); save('recent', S.recent);
      // A change the sheet refused stays on screen until a manager sees it (settings or inventory management).
      const refused = rejected.map((r) => r.why).concat(lost.length ? ['Bottle ' + [...new Set(lost.map((o) => o.bin))].join(', ') + ' is no longer in the sheet.'] : []);
      if (refused.length) { S.problem = 'Not saved: ' + refused.join(' '); save('problem', S.problem); invNotice(S.problem, true); }
      setSync('ok');
      render();
      if (S.queue.length) scheduleSync(400);
    } catch (e) {
      if (e.code === 'KEY' || e.code === 'SETUP') setSync('key', e.message);
      else if (navigator.onLine === false) { setSync('offline'); scheduleSync(15000); }
      else if (e.transport || [429, 500, 502, 503, 504].includes(e.status)) { setSync('retry', 'Google is not answering'); scheduleSync(15000); }
      else { setSync('error', e.message); scheduleSync(30000); }
      render();
    } finally {
      syncing = false;
    }
  }

  function explain(e) {
    if (!e) return 'unknown problem';
    if (e.code === 'KEY') return 'the tablet key does not match the one at the top of the script.';
    if (e.code === 'SETUP') return 'the script still has TABLET_KEY set to CHANGE-ME. Change it and deploy a new version.';
    if (e.code === 'COLUMNS') return e.message;
    if (e.transport) return navigator.onLine === false ? 'no internet connection' : 'the script did not answer. Check the address and that it is deployed for "Anyone".';
    return e.message || String(e);
  }

  /* ---------- Keep the screen on, keep data fresh ---------- */
  let wakeLock = null;
  async function keepAwake() {
    try { if ('wakeLock' in navigator && !wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => { wakeLock = null; }); } } catch (e) { /* not allowed here */ }
  }
  document.addEventListener('pointerdown', keepAwake, { once: true });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { keepAwake(); applyTheme(); syncNow(); if (window.__checkUpdate) window.__checkUpdate(); } });
  window.addEventListener('online', () => syncNow());
  window.addEventListener('offline', () => { if (connected()) setSync('offline'); });
  setInterval(() => { if (connected() && !anyOverlay()) syncNow(); }, REFRESH_MS);

  // Updates: the installed app looks for a new version every 30 minutes. When one has been
  // downloaded, it reloads itself the next time it sits idle on the main screen. Waiting
  // changes are kept on the tablet, so nothing is lost.
  if (!IN_SHEETS && !window.__PREVIEW__ && 'serviceWorker' in navigator) {
    try {
      const hadController = !!navigator.serviceWorker.controller;
      navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadController) S.updateReady = true; });
      navigator.serviceWorker.register('sw.js').then((reg) => {
        const check = () => { if (navigator.onLine !== false) reg.update().catch(() => {}); };
        window.__checkUpdate = check;
        setInterval(check, UPDATE_CHECK_MS);
        window.addEventListener('online', check);
      }).catch(() => {});
    } catch (e) { /* not available in previews */ }
  }

  /* ---------- Start ---------- */
  applyTheme();
  render();
  if (connected()) syncNow(); else setSync('demo');
  if (setupFromLink) gate();

  // Small hook for automated tests only.
  window.__wine = { S, syncNow, connected };
})();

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
    const s = Math.min(window.innerWidth / 1340, window.innerHeight / 800);
    stage.style.setProperty('--s', String(s));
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
  const pendingFor = (bin) => S.queue.reduce((a, op) => (op.bin === bin ? a + op.delta : a), 0);
  const countOf = (w) => (Number(w.onHand) || 0) + (connected() ? pendingFor(w.bin) : 0);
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

    renderSync();
  }

  function renderSync() {
    const btn = $('syncBtn');
    const txt = $('syncText');
    btn.className = 'sync';
    const n = S.queue.length;
    const file = (S.meta && S.meta.name) || 'the sheet';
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
    if (anyOverlay()) return;
    if ((S.bin || S.last) && idle > IDLE_CLEAR_MS) { S.bin = ''; S.last = null; render(); }
  }, 5000);

  /* ---------- Overlays ---------- */
  const OVERLAYS = ['searchOverlay', 'aboutOverlay', 'pinOverlay', 'settingsOverlay'];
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

  /* ---------- Manager PIN ---------- */
  async function hash(s) {
    try {
      const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('jdwine:' + s));
      return Array.from(new Uint8Array(d)).map((x) => x.toString(16).padStart(2, '0')).join('');
    } catch (e) { return 'plain:' + s; }
  }
  let pinMode = 'unlock'; let pinBuf = ''; let pinFirst = '';
  function openPin(mode) {
    pinMode = mode; pinBuf = ''; pinFirst = '';
    $('pinTitle').textContent = mode === 'unlock' ? 'Manager PIN' : 'Set a manager PIN';
    $('pinMsg').textContent = mode === 'unlock' ? 'Enter the 4-digit PIN to open settings.' : 'Choose 4 digits. Staff will not see settings without it.';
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
        if (await hash(entered) === S.settings.pinHash) { closeOverlay('pinOverlay'); openSettings(); }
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
    if (S.sync.state === 'ok' || S.sync.state === 'busy') { syncNow(); return; }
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
      S.wines = res.wines; S.meta = metaFrom(res); S.queue = [];
      save('wines', S.wines); save('meta', S.meta); save('queue', S.queue);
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
  const metaFrom = (res) => ({ name: res.name || 'the sheet', sheet: res.sheet, column: res.column, retired: res.retired || 0, dupes: res.dupes || [] });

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
        ? await server('apply', { ops: batch.map((o) => ({ id: o.id, bin: o.bin, delta: o.delta, verb: o.verb, at: o.at, device: S.settings.device })) })
        : await server('list');
      const applied = res.applied || []; const lostIds = res.lost || [];
      const lost = S.queue.filter((o) => lostIds.includes(o.id));
      S.queue = S.queue.filter((o) => !applied.includes(o.id) && !lostIds.includes(o.id));
      S.wines = res.wines || S.wines; S.meta = metaFrom(res);
      save('queue', S.queue); save('wines', S.wines); save('meta', S.meta);
      if (lost.length) setSync('error', 'Bottle ' + [...new Set(lost.map((o) => o.bin))].join(', ') + ' is no longer in the sheet');
      else setSync('ok');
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
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { keepAwake(); applyTheme(); syncNow(); } });
  window.addEventListener('online', () => syncNow());
  window.addEventListener('offline', () => { if (connected()) setSync('offline'); });
  setInterval(() => { if (connected() && !anyOverlay()) syncNow(); }, REFRESH_MS);

  if (!IN_SHEETS && !window.__PREVIEW__ && 'serviceWorker' in navigator) {
    try { navigator.serviceWorker.register('sw.js').catch(() => {}); } catch (e) { /* not available in previews */ }
  }

  /* ---------- Start ---------- */
  applyTheme();
  render();
  if (connected()) syncNow(); else setSync('demo');
  if (setupFromLink) gate();

  // Small hook for automated tests only.
  window.__wine = { S, syncNow, connected };
})();

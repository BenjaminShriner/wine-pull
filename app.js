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
  const APP_VERSION = '27 · Dec 27';
  const REFRESH_MS = 60000;

  // The countries offered in Inventory management. A country typed in the sheet joins the list by itself.
  const COUNTRIES = ['Argentina', 'Australia', 'Austria', 'Canada', 'Chile', 'France', 'Germany', 'Greece', 'Israel', 'Italy', 'New Zealand', 'Portugal', 'South Africa', 'Spain', 'United States'];

  // Made-up demo list in the same shape as the restaurant sheet: number, wine, earlier counts, current count.
  // The prices are made up too: this code is public, so real prices only ever come from the sheet.
  // Shown only until a manager connects the tablet to the sheet.
  const H = (a, b) => [['Spring count', String(a)], ['Fall count', String(b)]];
  const DEMO_WINES = [
    { bin: '101', name: 'Demo Cabernet Sauvignon 2021', country: 'United States', region: 'Napa Valley', section: 'California', price: 68, onHand: 6, par: '', history: H(8, 6) },
    { bin: '102', name: 'Demo Chardonnay 2022', country: 'France', region: 'Burgundy', section: 'White > France', price: 54, onHand: 4, par: '', history: H(5, 4), notes: 'Two bottles are in the walk-in for the Saturday party.' },
    { bin: '103', name: 'Demo Pinot Noir 2020', country: 'United States', region: 'Willamette Valley', section: 'Oregon', price: 72, onHand: 2, par: '', history: H(3, 2) },
    { bin: '104', name: 'Demo Bordeaux Blend 2016', country: 'France', region: 'Bordeaux', section: 'Red > France', price: 140, onHand: 1, par: '', history: H(2, 1) },
    { bin: '105', name: 'Demo Barolo 2015', country: 'Italy', price: 125, onHand: 0, par: '', history: H(1, 0), notes: 'On order. Due back in January.' },
    { bin: '106', name: 'Demo Sauvignon Blanc 2023', country: 'New Zealand', region: 'Marlborough', section: 'White > New Zealand', price: 42, onHand: 9, par: '', history: H(6, 9) },
    { bin: '107', vin: '2019', name: 'Demo Rioja Reserva 2019', country: 'Spain', region: 'Rioja', section: 'Red > Spain', price: 85, onHand: 2, par: '', history: H(3, 2) },
    { bin: '107', vin: '2021', name: 'Demo Rioja Reserva 2021', country: 'Spain', region: 'Rioja', section: 'Red > Spain', price: 74, onHand: 6, par: '', history: H(0, 6) }
  ];

  // Made-up menu sections for the demo: [kind of wine, place, section, country]. The real ones come from the sheet's script.
  const DEMO_SECTIONS = [['Sparkling', 'France', 'Sparkling > France', 'France'], ['Sparkling', 'Italy', 'Sparkling > Italy', 'Italy'],
    ['White', 'France', 'White > France', 'France'], ['White', 'New Zealand', 'White > New Zealand', 'New Zealand'],
    ['Red', 'France', 'Red > France', 'France'], ['Red', 'Spain', 'Red > Spain', 'Spain'], ['Red', 'California', 'California', 'United States'], ['Red', 'Oregon', 'Oregon', 'United States'],
    ['Dessert', '', 'Dessert', '']];

  const demoWines = () => DEMO_WINES.map((w) => Object.assign({ vin: vintageOf(w.name) }, w));

  // Made-up bar items for the demo, counted in tenths of a bottle.
  // name, count, year or variety, type, location, price, note
  const DEMO_BAR = [
    ['Demo Aperitivo', 1.5, '', 'Liqueur', 'Bar', 11], ['Demo Bourbon', 3.2, 'Small Batch', 'Whiskey', 'Bar', 14],
    ['Demo Bourbon', 0.7, 'Single Barrel', 'Whiskey', 'Bar', 22, 'Ask a manager before opening a new one.'],
    ['Demo Bourbon', 1, 'Rye Finish', 'Whiskey', 'Bar', 18], ['Demo Bitter', 0.4, '', 'Liqueur', 'Bar', 10],
    ['Demo Dry Gin', 2, '', 'Gin', 'Bar', 12], ['Demo Mezcal', 0, '', 'Tequila & Mezcal', 'Bar', 16],
    ['Demo Scotch', 1.6, '12 Year', 'Whiskey', 'Bar', 18], ['Demo Scotch', 0.3, '18 Year', 'Whiskey', 'Bar', 45, 'One pour per guest.'],
    ['Demo Silver Tequila', 4.6, '', 'Tequila & Mezcal', 'Bar', 12], ['Demo Sweet Vermouth', 0.8, '', 'Vermouth', 'Bar', 9, 'Keep cold once open.'],
    ['Demo Vintage Port', 1, '2007', 'Port & Sherry', 'Storage', 28], ['Demo Vintage Port', 2, '2011', 'Port & Sherry', 'Storage', 24],
    ['Demo Vodka', 5.7, '', 'Vodka', 'Bar', 11]
  ];
  const demoBar = () => ({ live: true, demo: true, low: 0.5, items: DEMO_BAR.map(([name, count, ver, type, room, price, notes]) => ({ name, count, ver, type, room, price, notes: notes || '' })), recent: [] });
  // The usual kinds of bar item. Any other can be typed.
  const BAR_TYPES = ['Whiskey', 'Vodka', 'Gin', 'Rum', 'Tequila & Mezcal', 'Brandy & Cognac', 'Liqueur', 'Vermouth', 'Port & Sherry', 'Bitters', 'Beer', 'Mixer'];
  const NO_TYPE = 'No type';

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
    bar: load('bar', null),
    barDemoLog: load('barDemoLog', []),
    barSel: '',
    barVer: null, barPlace: null,
    barLast: null,
    barQ: '',
    barType: '',
    barLock: 0,
    bin: '',
    vin: null,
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
  if (!Array.isArray(S.wines)) S.wines = connected() ? [] : demoWines();
  if (!S.bar || typeof S.bar !== 'object') S.bar = connected() ? { live: false } : demoBar();
  if (!connected() && load('demoVer', 0) !== 10) {
    S.wines = demoWines(); save('wines', S.wines);
    S.bar = demoBar(); save('bar', S.bar); save('demoVer', 10);
  }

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
  // Each row of the sheet is one wine: a bottle number and a year (vin, '' for no year).
  // One number can have a row for each year; the year comes from the name ('22, 2019).
  const vinOf = (w) => (w && w.vin) || '';
  const rowKey = (w) => w.bin + '|' + vinOf(w);
  const yearLabel = (vin) => vin || 'No year';
  function vintageOf(name) {
    const t = String(name == null ? '' : name);
    let best = null; let m;
    const four = /(^|[^0-9])((?:19|20)[0-9]{2})(?![0-9])/g;
    while ((m = four.exec(t))) best = { at: m.index + m[1].length, y: m[2] };
    const two = /['\u2018\u2019`]([0-9]{2})(?![0-9])/g;
    const soon = new Date().getFullYear() % 100 + 1;
    while ((m = two.exec(t))) if (!best || m.index > best.at) { const yy = Number(m[1]); best = { at: m.index, y: String(yy <= soon ? 2000 + yy : 1900 + yy) }; }
    return best ? best.y : '';
  }
  // A waiting change names its number and year. Changes saved before version 14 have no year:
  // they belong to the number's first row, as the sheet's script treats them.
  // The year in a name can be corrected on the menu or in the sheet while a change waits here. If the
  // number had one row then (op.only) and has one now, the change still belongs to it.
  function sameRow(op, w) {
    if (op.bin !== w.bin) return false;
    if (op.vin == null) return rowsFor(op.bin)[0] === w;
    if (op.vin === vinOf(w)) return true;
    return !!op.only && op.type !== 'add' && op.type !== 'restore' && rowsFor(op.bin).length === 1 &&
      !S.queue.some((o) => o.bin === op.bin && (o.type === 'add' || o.type === 'remove'));
  }
  const onlyRow = (bin) => (rowsFor(bin).length === 1 ? { only: true } : {});
  // The count shown = the sheet's count with this tablet's waiting changes applied in order.
  function countOf(w) {
    let v = Number(w.onHand) || 0;
    if (!connected()) return v;
    for (const op of S.queue) {
      if (op.list === 'bar' || !sameRow(op, w)) continue;
      if (op.type === 'set' || op.type === 'add') v = Number(op.value) || 0;
      else if (!op.type || op.type === 'delta') v += Number(op.delta) || 0;
    }
    return v;
  }
  // Waiting new wines and name or room changes show at once, before the sheet has them.
  function overlayPending() {
    for (const op of S.queue) {
      if (op.list === 'bar') continue;
      if (op.type === 'add' && !findWine(op.bin, op.vin)) {
        S.wines.push({ bin: op.bin, vin: op.vin || '', name: op.name, room: op.room || '', country: op.country || '', region: op.region || '', section: op.section || '', price: op.price || '', notes: op.note || '', onHand: 0, par: '', history: [], pending: true });
      } else if (op.type === 'edit') {
        const w = S.wines.find((x) => sameRow(op, x));
        if (!w) continue;
        if (op.name != null) { w.name = op.name; if (op.newVin != null) w.vin = op.newVin; }
        if (op.room != null) w.room = op.room;
        if (op.country != null) w.country = op.country;
        if (op.region != null) w.region = op.region;
        if (op.section != null) w.section = op.section;
        if (op.price != null) { w.price = op.price; w.priceCheck = false; }
        if (op.priceOk) w.priceCheck = false;
        if (op.note != null) w.notes = op.note;
      } else if (op.type === 'remove') {
        S.wines = S.wines.filter((w) => !sameRow(op, w));
      } else if (op.type === 'restore' && !findWine(op.bin, op.vin)) {
        S.wines.push({ bin: op.bin, vin: op.vin || '', name: op.name, room: op.room || '', country: op.country || '', region: op.region || '', section: op.section || '', price: op.price || '', notes: op.notes || '', onHand: Number(op.onHand) || 0, par: '', history: op.history || [], pending: true });
      }
    }
  }
  // A note keeps its line breaks (at most one blank line in a row), up to 500 characters: the same rule as the sheet's script.
  const cleanNote = (v) => String(v == null ? '' : v).replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n').trim().slice(0, 500);
  // $95, $1,250 or $62.50; nothing when the sheet has no price for the wine.
  const priceText = (w) => { const n = Number(w && w.price); return n > 0 ? '$' + n.toLocaleString('en-US', n % 1 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : {}) : ''; };
  // A typed price as a number: 95, $95 and 1,250.50 all work. '' = no price; null = not a price.
  function readPrice(t) {
    const v = String(t == null ? '' : t).replace(/[$,\s]/g, '');
    if (!v) return '';
    return /^\d{1,5}(\.\d{0,2})?$/.test(v) && Number(v) > 0 ? Number(v) : null;
  }
  const priceField = (w) => priceText(w).slice(1);
  const oneLine = (t) => String(t || '').split('\n').filter(Boolean).join(' · ');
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
  function rowsFor(bin) { return S.wines.filter((w) => w.bin === bin); }
  // The row for a number and year; with no year given, the number's first row.
  const findWine = (bin, vin) => { const rows = rowsFor(bin); return (vin == null ? rows[0] : rows.find((w) => vinOf(w) === vin)) || null; };
  const findKey = (k) => S.wines.find((w) => rowKey(w) === k) || null;
  // The wine on the main screen. With several years of one number: the year staff tapped, or the
  // only year with bottles. Otherwise none, until staff tap the year on the label.
  function current() {
    const rows = rowsFor(S.bin);
    if (rows.length < 2) return { rows, w: rows[0] || null };
    if (S.vin != null) { const w = rows.find((r) => vinOf(r) === S.vin); if (w) return { rows, w }; }
    const stocked = rows.filter((r) => countOf(r) > 0);
    return { rows, w: stocked.length === 1 ? stocked[0] : null, stocked: stocked.length };
  }
  const byYear = (a, b) => (Number(vinOf(b)) || 0) - (Number(vinOf(a)) || 0);
  const timeNow = () => new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const metaLine = (w) => [w.grape, w.region, w.country, w.vintage].filter(Boolean).join(' · ');

  /* ---------- Render ---------- */
  function render() {
    const cur = S.bin ? current() : { rows: [], w: null };
    const w = cur.w;
    const many = cur.rows.length > 1;
    const pickYear = many && !w;
    $('binValue').textContent = S.bin;
    $('binValue').hidden = !S.bin;
    $('binPlaceholder').hidden = !!S.bin;
    $('viewEmpty').hidden = !!S.bin;
    $('viewMissing').hidden = !(S.bin && !cur.rows.length);
    $('viewFound').hidden = !cur.rows.length;
    $('viewFound').classList.toggle('many', many);
    renderYears(cur);
    if (pickYear) {
      const rooms = [...new Set(cur.rows.map((r) => r.room).filter(Boolean))];
      $('binChip').textContent = 'Bottle ' + S.bin;
      $('roomChip').textContent = rooms.length === 1 ? rooms[0] : ''; $('roomChip').hidden = rooms.length !== 1;
      $('aboutBtn').hidden = true;
      $('wineName').textContent = 'Pick the year';
      $('wineMeta').textContent = 'Bottle ' + S.bin + ' has ' + cur.rows.length + ' years. Tap the year on the label.';
      $('wineMeta').hidden = false;
      $('winePrice').hidden = true;
      $('count').textContent = '';
      $('leftLabel').textContent = ''; $('parLabel').textContent = '';
      $('strip').className = 'strip tone-low';
      $('stripText').textContent = cur.stocked ? cur.stocked + ' years are in stock. Tap the year on the label before you pull.'
        : 'No year shows any bottles. Tap the year on the label to pull it anyway.';
      $('pullBtn').textContent = 'Pick the year first';
      $('pullBtn').classList.remove('anyway');
    }
    $('pullBtn').disabled = pickYear; $('returnBtn').disabled = pickYear;
    $('removeYearBtn').hidden = !(many && w);
    if (S.bin && !cur.rows.length) {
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
      $('aboutBtn').hidden = false;
      $('binChip').textContent = 'Bottle ' + w.bin + (many ? ' · ' + yearLabel(vinOf(w)) : '');
      $('roomChip').textContent = w.room || '';
      $('roomChip').hidden = !w.room;
      $('wineName').textContent = w.name;
      $('wineMeta').textContent = metaLine(w);
      $('wineMeta').hidden = !metaLine(w);
      $('winePrice').textContent = priceText(w);
      $('winePrice').hidden = !priceText(w);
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
    if (last) $('lastText').textContent = last.kind === 'remove' ? 'Removed ' + yearLabel(last.vin) + ' · Bottle ' + last.bin + ' · ' + last.time
      : last.verb + ' 1 · Bottle ' + last.bin + (rowsFor(last.bin).length > 1 ? ' (' + yearLabel(last.vin) + ')' : '') + ' · ' + last.time;
    $('missingAdd').hidden = !(S.bin && !cur.rows.length);

    renderTotals();
    renderSync();
    renderBar();
    refreshPanels();
  }

  // Year buttons under the name, when one bottle number has more than one year.
  function renderYears(cur) {
    const box = $('vinRow'); box.textContent = '';
    const many = cur.rows.length > 1;
    box.hidden = !many;
    if (!many) return;
    box.classList.toggle('need', !cur.w);
    for (const r of cur.rows.slice().sort(byYear)) {
      const c = countOf(r);
      const b = el('button', 'vin'); b.type = 'button';
      b.setAttribute('aria-pressed', String(cur.w === r));
      b.append(el('b', '', yearLabel(vinOf(r))), el('small', '', c <= 0 ? 'out' : c === 1 ? 'last bottle' : c + ' left'));
      if (priceText(r)) b.lastChild.append(' · ', el('b', 'vin-price', priceText(r)));
      b.addEventListener('click', () => { touch(); if (S.vin !== vinOf(r)) S.last = null; S.vin = vinOf(r); render(); });
      box.append(b);
    }
  }

  // The red bar across the top, like the restaurant website's "Current news" bar.
  const fmt = (n) => Number(n).toLocaleString('en-US');
  function renderTotals() {
    const box = $('totals'); box.textContent = '';
    const strong = (t) => Object.assign(document.createElement('strong'), { textContent: t });
    if (S.tab === 'bar') {
      $('newsLabel').textContent = 'BAR INVENTORY:';
      $('newsLow').textContent = '';
      if (!barLive()) { box.append('the count is under way'); return; }
      if (S.bar.error) { box.append('the Bar Inventory tab could not be read'); return; }
      const b = barTotals();
      box.append(strong(bfmt(b.bottles)), ' bottles of ', strong(fmt(b.inStock)), b.inStock === 1 ? ' item in stock' : ' items in stock');
      if (!connected()) box.append(' (demo)');
      $('newsLow').textContent = b.low ? fmt(b.low) + (b.low === 1 ? ' item' : ' items') + ' under half a bottle \u203a' : '';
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
    save('tab', S.tab);
    $('tabWine').setAttribute('aria-selected', String(S.tab === 'wine'));
    $('tabBar').setAttribute('aria-selected', String(S.tab === 'bar'));
    $('wineWork').hidden = S.tab !== 'wine';
    $('barWork').hidden = S.tab !== 'bar';
    renderTotals();
    renderBar();
  }
  $('tabWine').addEventListener('click', () => switchTab('wine'));
  $('tabBar').addEventListener('click', () => switchTab('bar'));
  $('barBack').addEventListener('click', () => switchTab('wine'));
  $('newsLow').addEventListener('click', () => { if (S.tab === 'wine') openLow(); else if (barLive()) openBarLow(); });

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
    if (meta.dupes && meta.dupes.length) out += ' · Same number and year twice, first row wins: ' + meta.dupes.slice(0, 5).join(', ');
    return out;
  }
  function statusLine() {
    const n = S.queue.length;
    if (!connected()) return 'Demo mode. Sample wines only; nothing is sent to the sheet.';
    const base = 'Connected to ' + ((S.meta && S.meta.name) || 'the sheet') + ' · ' + S.wines.length + ' wines' + (S.meta ? sheetNotes(S.meta) : '') +
      ' · Bar: ' + (!barLive() ? 'not switched on yet' : S.bar.error ? S.bar.error : barTotals().all + ' items' + (S.bar.dupes && S.bar.dupes.length ? ' (name used twice, first row wins: ' + S.bar.dupes.slice(0, 5).join(', ') + ')' : ''));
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
    S.vin = null;
    render();
  });

  /* ---------- Pull / Return / Undo ---------- */
  function act(w, delta, verb) {
    if (!w) return;
    if (connected()) {
      S.queue.push(Object.assign({ id: uid(), bin: w.bin, vin: vinOf(w), name: w.name, delta, verb, at: Date.now() }, onlyRow(w.bin)));
      save('queue', S.queue);
      scheduleSync(250);
    } else {
      w.onHand = (Number(w.onHand) || 0) + delta;
      save('wines', S.wines);
      S.demoLog.push({ at: Date.now(), bin: w.bin, vin: vinOf(w), name: w.name, delta, verb, device: S.settings.device });
      S.demoLog = S.demoLog.slice(-200); save('demoLog', S.demoLog);
    }
  }

  $('pullBtn').addEventListener('click', () => {
    touch();
    if (Date.now() < S.pullLockUntil) return; // stops an accidental double tap
    S.pullLockUntil = Date.now() + 700;
    const w = current().w;
    if (!w) return;
    act(w, -1, 'Pulled');
    S.vin = vinOf(w); // stays on this year, even when another year is the only one left
    S.last = { bin: w.bin, vin: vinOf(w), delta: -1, verb: 'Pulled', time: timeNow() };
    render();
  });

  $('returnBtn').addEventListener('click', () => {
    touch();
    const w = current().w;
    if (!w) return;
    act(w, 1, 'Returned');
    S.vin = vinOf(w);
    S.last = { bin: w.bin, vin: vinOf(w), delta: 1, verb: 'Returned', time: timeNow() };
    render();
  });

  $('undoBtn').addEventListener('click', () => {
    touch();
    const l = S.last;
    if (!l) return;
    if (l.kind === 'remove') {
      // Bring the removed year back, unless that year is on the list again already.
      if (!findWine(l.bin, l.vin)) { queueOrApply(Object.assign({ type: 'restore', verb: 'Brought back' }, l.snap)); S.vin = l.vin; }
      S.last = null; render(); return;
    }
    act(findWine(l.bin, l.vin == null ? null : l.vin) || (rowsFor(l.bin).length === 1 ? findWine(l.bin) : null), -l.delta, l.delta < 0 ? 'Undo pull' : 'Undo return');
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
    ['menuOverlay', 'lowOverlay', 'soldOverlay', 'barLowOverlay', 'barSoldOverlay', 'yearOverlay'].forEach((id) => { if (!$(id).hidden && idle > IDLE_CLEAR_MS * 2) closeOverlay(id); });
    if ((!$('invOverlay').hidden || !$('barInvOverlay').hidden) && idle > IDLE_CLEAR_MS * 4) ['countOverlay', 'countryOverlay', 'sectionOverlay', 'newOverlay', 'barPadOverlay', 'invOverlay', 'barInvOverlay'].forEach(closeOverlay);
    if (!$('barPadOverlay').hidden && $('barInvOverlay').hidden && idle > IDLE_CLEAR_MS * 2) closeOverlay('barPadOverlay');
    if (anyOverlay()) return;
    if ((S.bin || S.last) && idle > IDLE_CLEAR_MS) { S.bin = ''; S.vin = null; S.last = null; render(); }
    if ((S.barSel || S.barLast || S.barQ || S.barType) && idle > IDLE_CLEAR_MS) {
      S.barSel = ''; S.barVer = null; S.barPlace = null; S.barLast = null; S.barQ = ''; S.barType = ''; $('barSearch').value = '';
      if (document.activeElement === $('barSearch')) $('barSearch').blur();
      $('barList').scrollTop = 0; render();
    }
    if (S.tab !== 'wine' && !barLive() && idle > IDLE_CLEAR_MS) switchTab('wine');
    if (S.updateReady && idle > IDLE_CLEAR_MS && !S.bin && !S.barSel && !anyOverlay()) { S.updateReady = false; location.reload(); }
  }, 5000);

  /* ---------- Overlays ---------- */
  const OVERLAYS = ['searchOverlay', 'aboutOverlay', 'pinOverlay', 'settingsOverlay', 'menuOverlay', 'lowOverlay', 'soldOverlay', 'invOverlay', 'countOverlay', 'countryOverlay', 'sectionOverlay', 'newOverlay', 'yearOverlay',
    'barLowOverlay', 'barSoldOverlay', 'barInvOverlay', 'barPadOverlay'];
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

  /* A tap outside the box being typed in puts the on-screen keyboard away. What was typed stays. */
  const TYPED = 'input:not([type=checkbox]):not([type=radio]),textarea';
  let typingIn = null; let tapAt = null; // the box being typed in when the finger went down, and where it went down
  document.addEventListener('pointerdown', (e) => {
    const a = document.activeElement;
    typingIn = a && a.matches(TYPED) && !e.target.closest(TYPED) ? a : null;
    tapAt = [e.clientX, e.clientY];
  }, true);
  document.addEventListener('pointerup', (e) => { // a slide is not a tap
    if (typingIn && Math.hypot(e.clientX - tapAt[0], e.clientY - tapAt[1]) < 12) typingIn.blur();
  }, true);
  document.addEventListener('click', (e) => {
    const from = typingIn; typingIn = null;
    if (!from || !e.detail) return; // Enter on the keyboard also comes as a click, without a tap
    from.blur();
    if (e.target.closest('label')) { e.preventDefault(); return; } // its box would bring the keyboard right back
    // This tap would also leave the screen or drop what is half typed: it only puts the keyboard away.
    const side = Object.keys(SIDES).find((s) => $(SIDES[s].form).contains(from));
    const drops = side && unsaved(side) && !e.target.closest('.inv-tab') && (!$(SIDES[side].form).contains(e.target) || e.target.closest('.inv-more,#invCancel,#biCancel'));
    if (drops || e.target.matches('.overlay')) { e.preventDefault(); e.stopPropagation(); }
  }, true);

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
      const price = document.createElement('span'); price.className = 'rprice'; price.textContent = priceText(w);
      b.append(bin, name, price, cnt);
      b.addEventListener('click', () => { S.bin = w.bin; S.vin = vinOf(w); S.last = null; closeOverlay('searchOverlay'); render(); });
      box.append(b);
    }
  }

  /* About this wine */
  function openAbout() {
    const w = current().w;
    if (!w) return;
    touch();
    $('aboutKicker').textContent = 'Bottle ' + w.bin + (rowsFor(w.bin).length > 1 ? ' · ' + yearLabel(vinOf(w)) : '') + (w.room ? ' · ' + w.room : '');
    $('aboutName').textContent = [w.name, w.vintage].filter(Boolean).join(' ');
    const facts = [['Bottle number', w.bin], ['Price', priceText(w)], ['Producer', w.producer], ['Grape', w.grape], ['Region', w.region], ['Country', w.country], ['Vintage', w.vintage], ['Room', w.room], ['Serve at', w.serve], ['Decant', w.decant], ['Current count', countOf(w) + (countOf(w) === 1 ? ' bottle' : ' bottles')]];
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
    $('aboutNone').textContent = 'Nothing else is recorded for this wine in the sheet.';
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
    const sub = [w.room || opts.noRoom || '', opts.country ? w.country : '', opts.meta ? metaLine(w) : '', w.pending ? 'waiting to save' : ''].filter(Boolean).join(' · ');
    if (sub) nm.append(el('small', '', sub));
    if (opts.note && w.notes) { const n = el('small', 'rnote', oneLine(w.notes)); n.title = w.notes; nm.append(n); }
    b.append(el('span', 'rbin', w.bin), nm, countBadge(countOf(w), opts.short));
    return b;
  }
  function showOnMain(bin, from, vin) { S.bin = bin; S.vin = vin == null ? null : vin; S.last = null; closeOverlay(from); switchTab('wine'); render(); }
  function refreshPanels() {
    if (!$('lowOverlay').hidden) renderLow();
    if (!$('soldOverlay').hidden) renderSold();
    if (!$('invOverlay').hidden) { reselect(); renderInvList(); keepClean('wine', refreshInvForm); }
    if (!$('barLowOverlay').hidden) renderBarLow();
    if (!$('barSoldOverlay').hidden) renderBarSold();
    if (!$('barInvOverlay').hidden) { renderBiList(); keepClean('bar', refreshBiForm); }
    drawInvTabs();
  }
  // After a save reaches the sheet: update the open wine's label, and its count if nobody is changing it.
  function refreshInvForm() {
    if (INV.mode !== 'edit') return;
    const w = findKey(INV.sel);
    if (!w) return;
    $('invKicker').textContent = kickerOf(w);
    const c = countOf(w);
    if (INV.count === INV.base && c !== INV.base) { INV.base = c; INV.count = c; drawCount(); }
    // What was changed elsewhere (on the menu, in the sheet, on another tablet) shows here, box by box,
    // unless someone is changing that box right now.
    for (const [id, f] of [['invName', 'name'], ['invRoom', 'room'], ['invRegion', 'region']]) {
      const now = w[f] || '';
      if (now !== INV.was[f] && $(id).value === INV.was[f]) { $(id).value = now; INV.was[f] = now; if (f === 'room') drawRooms(); }
    }
    if ((w.section || '') !== INV.was.section && INV.section === INV.was.section) INV.section = INV.was.section = w.section || '';
    if ((w.country || '') !== INV.pickBase && INV.pick === INV.pickBase) INV.pick = INV.pickBase = w.country || '';
    drawCountry();
    // And a price, unless someone is typing one.
    if (priceField(w) !== INV.priceBase && $('invPrice').value === INV.priceBase) $('invPrice').value = INV.priceBase = priceField(w);
    $('invPrice').disabled = priceBlocked();
    drawSection();
    const n = w.notes || '';
    if (n !== INV.noteBase && cleanNote($('invNote').value) === cleanNote(INV.noteBase)) { INV.noteBase = n; $('invNote').value = n; }
  }

  function openMenu() {
    const t = totals();
    $('menuLowCount').textContent = t.low ? String(t.low) : '';
    $('menuLowCount').classList.toggle('hot', t.low > 0);
    const today = soldEntries().filter((e) => e.verb === 'Pulled' && dayKey(e.at) === dayKey(Date.now())).length;
    $('menuSoldCount').textContent = today ? today + ' today' : '';
    $('menuInvLock').hidden = !S.settings.pinHash;
    setMenuTab(S.tab);
    openOverlay('menuOverlay');
  }
  $('menuBtn').addEventListener('click', openMenu);
  function setMenuTab(tab) {
    const bar = tab === 'bar';
    $('menuTabWine').setAttribute('aria-selected', String(!bar));
    $('menuTabBar').setAttribute('aria-selected', String(bar));
    $('menuWine').hidden = bar; $('menuBar').hidden = !bar;
    const live = barLive() && !S.bar.error;
    $('menuBarLive').hidden = !live; $('menuBarSoon').hidden = live;
    if (barLive() && S.bar.error) $('menuBarNote').textContent = 'The Bar Inventory tab could not be read: ' + S.bar.error;
    const foot = $('menuFoot'); foot.textContent = '';
    const from = connected() ? 'Counts from ' + ((S.meta && S.meta.name) || 'the sheet') : bar ? 'Demo bar items, not your sheet' : 'Demo wines, not your sheet';
    if (bar && live) {
      const b = barTotals();
      $('menuBarLowCount').textContent = b.low ? String(b.low) : '';
      $('menuBarLowCount').classList.toggle('hot', b.low > 0);
      const today = barEntries().filter((e) => e.verb === 'Bottle finished' && dayKey(e.at) === dayKey(Date.now())).length;
      $('menuBarSoldCount').textContent = today ? today + ' today' : '';
      $('menuBarInvLock').hidden = !S.settings.pinHash;
      foot.append(el('b', '', bfmt(b.bottles)), ' bottles of ', el('b', '', String(b.inStock)), ' bar items in stock', el('br'),
        (b.out ? b.out + (b.out === 1 ? ' item is out · ' : ' items are out · ') : '') + from);
    } else {
      const t = totals();
      foot.append(el('b', '', String(t.bottles)), ' bottles of ', el('b', '', String(t.wines)), ' wines in stock', el('br'),
        (t.out ? t.out + (t.out === 1 ? ' wine is out · ' : ' wines are out · ') : '') + from);
    }
    foot.append(el('br'), 'App version ' + APP_VERSION);
  }
  $('menuTabWine').addEventListener('click', () => setMenuTab('wine'));
  $('menuTabBar').addEventListener('click', () => setMenuTab('bar'));
  $('menuLow').addEventListener('click', () => { closeOverlay('menuOverlay'); openLow(); });
  $('menuSold').addEventListener('click', () => { closeOverlay('menuOverlay'); openSold(); });
  $('menuInv').addEventListener('click', () => { closeOverlay('menuOverlay'); gateInv(); });
  $('menuBarInv').addEventListener('click', () => { closeOverlay('menuOverlay'); if (S.settings.pinHash) openPin('unlock', () => startInv('bar'), 'manage bar inventory'); else startInv('bar'); });
  $('menuBarLow').addEventListener('click', () => { closeOverlay('menuOverlay'); openBarLow(); });
  $('menuBarSold').addEventListener('click', () => { closeOverlay('menuOverlay'); openBarSold(); });
  $('missingAdd').addEventListener('click', () => gateInv({ add: S.bin }));
  function gateInv(then) {
    const go = () => startInv('wine', then);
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
    for (const w of list) { const r = wineRow(w, { meta: true }); r.addEventListener('click', () => showOnMain(w.bin, 'lowOverlay', vinOf(w))); box.append(r); }
  }

  /* Recently sold: pulls from the sheet's Log (plus this tablet's waiting ones), undone pulls removed */
  function soldEntries() {
    const ev = (connected() ? S.recent : S.demoLog).filter((e) => e && e.at > 0).map((e) => Object.assign({}, e, { pending: false }));
    if (connected()) {
      for (const op of S.queue) {
        if (op.list === 'bar' || (op.type && op.type !== 'delta')) continue;
        ev.push({ at: op.at, bin: op.bin, name: op.name || ((findWine(op.bin, op.vin) || {}).name) || '', delta: op.delta, verb: op.verb, device: S.settings.device, pending: true });
      }
    }
    ev.sort((a, b) => a.at - b.at);
    const out = [];
    for (const e of ev) {
      if (e.verb === 'Pulled' || e.verb === 'Returned') out.push(e);
      else if (e.verb === 'Undo pull' || e.verb === 'Undo return') {
        const want = e.verb === 'Undo pull' ? 'Pulled' : 'Returned';
        for (let i = out.length - 1; i >= 0; i--) if (out[i].bin === e.bin && out[i].verb === want && vintageOf(out[i].name) === vintageOf(e.name)) { out.splice(i, 1); break; }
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
      const w = findWine(e.bin, vintageOf(e.name)) || findWine(e.bin);
      const r = el('button', 'result'); r.type = 'button'; r.setAttribute('role', 'listitem');
      const nm = el('span', 'rname', e.name || (w && w.name) || 'Bottle ' + e.bin);
      const sub = [w && w.room, e.device].filter(Boolean).join(' · ');
      if (sub) nm.append(el('small', '', sub));
      r.append(el('span', 'rtime', clock(e.at)), el('span', 'rbin', e.bin), nm);
      if (e.verb === 'Returned') r.append(el('span', 'tag ret', 'Returned'));
      if (e.pending) r.append(el('span', 'tag wait', 'Waiting to save'));
      if (w) r.addEventListener('click', () => showOnMain(w.bin, 'soldOverlay', vinOf(w)));
      box.append(r);
    }
  }

  /* Inventory management: add wines, set counts, names and rooms */
  const INV = { added: '', filter: 'all', country: '', q: '', sel: null, mode: 'none', count: 0, base: 0, num: '', msg: '', bad: false };
  const INV_EMPTY_TEXT = $('invEmpty').querySelector('p').textContent;
  function openInventory(then) {
    INV.filter = 'all'; INV.country = ''; INV.q = ''; $('invSearch').value = '';
    INV.mode = 'none'; INV.sel = null; INV.yearOf = null; INV.msg = ''; INV.removed = null; showRemoved();
    $('invEmpty').querySelector('p').textContent = INV_EMPTY_TEXT;
    openOverlay('invOverlay');
    if (then && then.add != null) startAdd(String(then.add)); else { showForm(); renderInvList(); }
    if (S.problem) { invNotice(S.problem, true); clearProblem(); }
    $('invItems').scrollTop = 0;
  }
  // In stock, but without the price or section the menu needs.
  const notOnMenu = (w) => countOf(w) > 0 && !!menuMissing(w.price, w.section);
  function renderInvList() {
    const t = totals();
    $('invSub').textContent = t.all + ' wines · ' + t.bottles + ' bottles on hand · ' + t.out + ' out of stock' +
      (connected() ? '' : ' · Demo') + (S.settings.pinHash ? '' : ' · Tip: set a manager PIN');
    const rooms = roomsOf();
    const opts = [['all', 'All'], ['in', 'In stock'], ['low', '1 or less']];
    if (S.wines.some((w) => w.notes)) opts.push(['notes', 'Has a note']);
    if (!sectionBlocked() && S.wines.some(notOnMenu)) opts.push(['menu', 'Missing for menu']);
    if (S.wines.some((w) => w.priceCheck)) opts.push(['check', 'Check price']);
    opts.push(...rooms.map((r) => ['room:' + r, r]));
    if (rooms.length) opts.push(['noroom', 'No room']);
    if (!opts.some(([k]) => k === INV.filter)) INV.filter = 'all';
    chips($('invFilters'), opts, INV.filter, (k) => { INV.filter = k; renderInvList(); });
    if (INV.country && INV.country !== NO_COUNTRY && !S.wines.some((w) => w.country === INV.country)) INV.country = '';
    if (S.wines.some((w) => w.country)) {
      const c = el('button', 'fchip', INV.country || 'Country…'); c.type = 'button'; c.id = 'invCountryFilter'; c.setAttribute('aria-pressed', String(!!INV.country));
      c.addEventListener('click', () => openCountries('filter'));
      $('invFilters').append(c);
    } else INV.country = '';
    const terms = INV.q.toLowerCase().split(/\s+/).filter(Boolean);
    const list = S.wines.filter((w) => {
      const c = countOf(w);
      if (INV.filter === 'in' && c <= 0) return false;
      if (INV.filter === 'low' && c > 1) return false;
      if (INV.filter === 'noroom' && w.room) return false;
      if (INV.filter === 'notes' && !w.notes) return false;
      if (INV.filter === 'check' && !w.priceCheck) return false;
      if (INV.filter === 'menu' && !notOnMenu(w)) return false;
      if (INV.country && (w.country || NO_COUNTRY) !== INV.country) return false;
      if (INV.filter.startsWith('room:') && w.room !== INV.filter.slice(5)) return false;
      const hay = (w.bin + ' ' + w.name + ' ' + (w.room || '') + ' ' + (w.country || '') + ' ' + (w.notes || '')).toLowerCase();
      return terms.every((x) => hay.includes(x));
    }).sort(binSort);
    const box = $('invItems'); box.textContent = '';
    if (!list.length) { box.append(el('div', 'noresult', S.wines.length ? 'No wine matches.' : 'No wines loaded yet.')); return; }
    for (const w of list) {
      const r = wineRow(w, { short: true, noRoom: rooms.length ? 'No room' : '', country: true, note: true });
      if (INV.mode === 'edit' && INV.sel === rowKey(w)) r.classList.add('sel');
      r.addEventListener('click', () => selectWine(rowKey(w)));
      box.append(r);
    }
  }
  // The open wine's year was corrected on the menu or in the sheet: stay on the same wine.
  function reselect() {
    if (INV.mode !== 'edit' || !INV.sel || findKey(INV.sel) || !INV.only) return;
    const rows = rowsFor(INV.sel.split('|')[0]);
    if (rows.length === 1) INV.sel = rowKey(rows[0]);
  }
  function setInvMsg(t, bad) { const m = $('invMsg'); m.textContent = t || ''; m.classList.toggle('bad', !!bad); }
  function invNotice(t, bad) {
    if ($('invOverlay').hidden) return;
    reselect();
    if (INV.mode === 'edit' && !findKey(INV.sel)) { INV.mode = 'none'; INV.sel = null; showForm(); }
    if (!$('invForm').hidden) setInvMsg(t, bad); else $('invEmpty').querySelector('p').textContent = t;
  }
  const kickerOf = (w) => 'Bottle ' + w.bin + (rowsFor(w.bin).length > 1 ? ' · ' + yearLabel(vinOf(w)) : '') + (w.pending ? ' · waiting to save' : '');
  function showForm() {
    const adding = INV.mode === 'add';
    const w = INV.mode === 'edit' ? findKey(INV.sel) : null;
    if (INV.mode === 'edit' && !w) INV.mode = 'none';
    $('invEmpty').hidden = INV.mode !== 'none';
    $('invForm').hidden = INV.mode === 'none';
    if (INV.mode === 'none') return;
    $('invNumRow').hidden = !adding;
    const yearOf = adding && INV.yearOf ? findKey(INV.yearOf) : null;
    // One short line on top: the bottle being changed, or what is being added (the Wine box shows the name).
    $('invKicker').textContent = adding ? (yearOf ? 'Add another year of bottle ' + yearOf.bin : 'Add a new wine') : kickerOf(w);
    $('invHeading').textContent = ''; $('invHeading').hidden = true;
    $('invNumMsg').hidden = !adding;
    $('invMore').hidden = adding;
    $('invAdded').textContent = adding ? INV.added : ''; $('invAdded').hidden = !$('invAdded').textContent;
    $('invName').value = adding ? (yearOf ? yearOf.name : '') : w.name;
    $('invRoom').value = adding ? (yearOf ? yearOf.room || '' : '') : (w.room || '');
    INV.only = !adding && rowsFor(w.bin).length === 1;
    $('invRegion').value = adding ? (yearOf ? yearOf.region || '' : '') : (w.region || '');
    $('invRegion').disabled = regionBlocked();
    INV.section = adding ? (yearOf ? yearOf.section || '' : '') : (w.section || '');
    INV.was = adding ? {} : { name: w.name, room: w.room || '', region: w.region || '', section: INV.section };
    drawRegions();
    INV.priceBase = adding ? '' : priceField(w);
    $('invPrice').value = INV.priceBase;
    $('invPrice').disabled = priceBlocked();
    $('invPrice').placeholder = priceBlocked() ? '' : 'None';
    INV.pick = adding ? (yearOf ? yearOf.country || '' : '') : (w.country || '');
    INV.pickBase = adding ? '' : INV.pick;
    drawCountry();
    INV.noteBase = adding ? '' : (w.notes || '');
    $('invNote').value = INV.noteBase;
    $('invNote').disabled = notesBlocked();
    $('invNoteHint').textContent = notesBlocked() ? 'To keep notes, add a column headed Notes to the sheet.' : '';
    $('invNoteHint').hidden = !notesBlocked();
    INV.base = adding ? 0 : countOf(w);
    INV.count = adding ? 1 : INV.base;
    $('invSave').textContent = adding ? (yearOf ? 'Add this year' : 'Add wine') : 'Save changes';
    $('invShow').hidden = adding;
    $('invAddYear').hidden = adding;
    $('invRemove').hidden = adding;
    $('invConfirm').hidden = true; $('invActions').hidden = false;
    if (adding) { $('invNum').value = INV.num || ''; checkNum(); }
    drawRooms(); drawCount(); drawSection();
    setInvMsg(INV.msg, INV.bad); INV.msg = ''; INV.bad = false;
    markClean('wine');
  }
  function drawCount() {
    const out = $('invCount'); out.textContent = String(INV.count);
    const changed = INV.mode === 'edit' && INV.count !== INV.base;
    out.classList.toggle('changed', changed);
    $('invCountNote').textContent = changed ? 'Was ' + INV.base + '. Saving makes Current Inventory ' + INV.count + '.' : '';
    $('invCountNote').hidden = !changed;
    drawMenuNote();
  }
  function drawRooms() {
    const box = $('invRooms'); box.textContent = '';
    const cur = $('invRoom').value.trim();
    for (const r of roomsOf()) {
      const c = el('button', 'fchip', r); c.type = 'button'; c.setAttribute('aria-pressed', String(r === cur));
      c.addEventListener('click', () => { touch(); $('invRoom').value = r === cur ? '' : r; drawRooms(); });
      box.append(c);
    }
    const on = box.querySelector('[aria-pressed=true]'); // many rooms slide sideways: keep the picked one in view
    if (on && on.offsetLeft + on.offsetWidth > box.offsetLeft + box.clientWidth) box.scrollLeft = on.offsetLeft - box.offsetLeft;
  }
  /* Country: picked from a list, for the open wine or to filter the wines on the left */
  const NO_COUNTRY = 'No country';
  let countryFor = 'wine';
  // Countries save only once the sheet has a Country column and its script knows about it.
  const priceBlocked = () => connected() && !(S.meta && S.meta.canPrice);
  const countryBlocked = () => connected() && !(S.meta && S.meta.canCountry);
  function drawCountry() {
    const b = $('invCountry');
    b.textContent = INV.pick || 'Pick a country';
    b.classList.toggle('none', !INV.pick);
    b.disabled = countryBlocked();
    $('invCountryHint').hidden = !countryBlocked();
  }
  function openCountries(what) {
    touch(); countryFor = what;
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    const used = new Set(S.wines.map((w) => w.country).filter(Boolean));
    const filter = what === 'filter';
    const names = (filter ? [...used] : [...new Set([...COUNTRIES, ...used, ...(INV.pick ? [INV.pick] : [])])]).sort((a, b) => a.localeCompare(b));
    const w = !filter && INV.mode === 'edit' ? findKey(INV.sel) : null;
    $('countryTitle').textContent = filter ? 'Show wines from' : 'Country';
    $('countrySub').textContent = filter ? '' : w ? 'Bottle ' + w.bin + ' · ' + w.name : 'New wine';
    const now = filter ? INV.country : INV.pick || NO_COUNTRY;
    const box = $('countryList'); box.textContent = '';
    for (const [value, label] of (filter ? [['', 'All countries']] : []).concat(names.map((n) => [n, n]), [[NO_COUNTRY, NO_COUNTRY]])) {
      const c = el('button', 'country', label); c.type = 'button'; c.setAttribute('aria-pressed', String(value === now));
      c.addEventListener('click', () => {
        touch(); closeOverlay('countryOverlay');
        if (countryFor === 'filter') { INV.country = value; renderInvList(); $('invItems').scrollTop = 0; }
        else { INV.pick = value === NO_COUNTRY ? '' : value; drawCountry(); drawRegions(); }
      });
      box.append(c);
    }
    $('countryNew').hidden = filter; $('countryNew').textContent = '+ New country';
    openOverlay('countryOverlay');
  }
  /* A brand new country, menu place or kind of wine, typed by hand. A name already on the list is used as it is there. */
  const sameName = (a, b) => normName(a) === normName(b);
  const normName = (t) => String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');
  const spelled = (text, list) => list.includes(text) ? text : list.find((x) => sameName(x, text)) || text;
  let newDone = null;
  function openNew(title, sub, hint, onDone) {
    touch(); newDone = onDone;
    $('newTitle').textContent = title; $('newSub').textContent = sub; $('newInput').value = '';
    $('newMsg').textContent = hint; $('newMsg').className = 'hint';
    openOverlay('newOverlay');
    setTimeout(() => $('newInput').focus(), 50);
  }
  $('newForm').addEventListener('submit', (e) => {
    e.preventDefault(); touch();
    const v = $('newInput').value.replace(/\s+/g, ' ').trim();
    const bad = !v ? 'Type a name first.' : /[()<>]/.test(v) || !/^[A-Za-z\u00c0-\u024f0-9]/.test(v) ? 'Start with a letter or number, and leave out ( ) < >.' : '';
    if (bad) { $('newMsg').textContent = bad; $('newMsg').className = 'hint bad'; return; }
    const no = newDone(v); // a name that cannot be used comes back as the reason
    if (no) { $('newMsg').textContent = no; $('newMsg').className = 'hint bad'; return; }
    closeOverlay('newOverlay');
  });
  $('countryNew').addEventListener('click', () => countryFor === 'bar' ? barPickNew() : openNew('New country', $('countrySub').textContent, 'It joins the list once the wine is saved.', (v) => {
    const short = { usa: 'United States', us: 'United States', america: 'United States', unitedstatesofamerica: 'United States' }[normName(v)];
    INV.pick = short || spelled(v, [...COUNTRIES, ...S.wines.map((w) => w.country).filter(Boolean)]);
    closeOverlay('countryOverlay'); drawCountry(); drawRegions();
  }));
  $('invCountry').addEventListener('click', () => openCountries('wine'));

  /* Menu section: where the wine goes on the printed menu. Picked in plain words: the kind of wine, then
     the place. The sheet keeps the menu's own heading. The list comes from the sheet's script. */
  const regionBlocked = () => connected() && !(S.meta && S.meta.canRegion);
  const sectionBlocked = () => connected() && !(S.meta && S.meta.canSection);
  const listedSections = () => (connected() ? (S.meta && S.meta.sections) || [] : DEMO_SECTIONS);
  // A brand new kind is saved as "Viognier (after Merlot)": the menu script adds that heading there, then leaves plain "Viognier" in the sheet.
  const AFTER = / \(after .+\)$/;
  // The script's list, plus the sections typed as new that a wine already uses.
  function sectionList() {
    const list = listedSections().slice();
    const typed = [...new Set(S.wines.map((w) => w.section).concat(INV.section).filter(Boolean))].sort((a, b) => AFTER.test(a) - AFTER.test(b) || a.localeCompare(b));
    for (const t of typed) {
      if (list.some((s) => s[2] === t)) continue;
      const i = readSection(t);
      if (!list.some((s) => s[0] === i.kind && s[1] === i.place)) list.push([i.kind, i.place, t, COUNTRIES.includes(i.place) ? i.place : '']);
    }
    return list;
  }
  // "Pinot Noir > Italy" is not in the list yet, but the list has other "Pinot Noir > ..." sections.
  function readSection(section) {
    const list = listedSections();
    const hit = list.find((s) => s[2] === section);
    if (hit) return { kind: hit[0], place: hit[1] };
    const f = section.split(' > ');
    const kin = f.length === 2 && list.find((s) => s[2].startsWith(f[0] + ' > '));
    return kin ? { kind: kin[0], place: f[1] } : { kind: section.replace(AFTER, ''), place: '' };
  }
  function drawSection() {
    const b = $('invSection'); const i = INV.section ? readSection(INV.section) : null;
    b.textContent = i ? [i.kind, i.place].filter(Boolean).join(' · ') : 'Pick a section';
    b.classList.toggle('none', !i);
    b.disabled = sectionBlocked();
    drawMenuNote();
  }
  // What the menu still needs: a wine goes on when it is in stock and has a price and a section.
  const menuMissing = (price, section) => [price ? '' : 'a price', section ? '' : 'a section'].filter(Boolean).join(' and ');
  function drawMenuNote() {
    const m = $('invMenuNote');
    if (INV.mode === 'none') return;
    const w = INV.mode === 'edit' ? findKey(INV.sel) : null;
    $('invPriceCheck').hidden = !(w && w.priceCheck && !priceBlocked());
    const need = menuMissing(readPrice($('invPrice').value), INV.section);
    m.classList.toggle('need', !sectionBlocked() && !!need);
    m.textContent = sectionBlocked() ? 'Needs a Menu Section column in the sheet.' : need ? 'The menu needs ' + need + '.'
      : INV.count > 0 ? 'Ready for the menu.' : 'Off the menu while it is out.';
  }
  function sectionButtons(list, current, onPick) {
    const box = $('sectionList'); box.textContent = '';
    for (const [value, label, cls] of list) {
      const c = el('button', 'country' + (cls ? ' ' + cls : ''), label); c.type = 'button'; c.setAttribute('aria-pressed', String(value === current));
      c.addEventListener('click', () => { touch(); onPick(value); });
      box.append(c);
    }
    box.scrollTop = 0;
  }
  const wineTitle = () => $('invName').value.trim() || 'New wine';
  function openSection() {
    touch();
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    const now = INV.section ? readSection(INV.section).kind : 'No section';
    const kinds = [...new Set(sectionList().map((s) => s[0]))];
    $('sectionTitle').textContent = 'What kind of wine is it?';
    $('sectionSub').textContent = wineTitle();
    $('sectionBack').hidden = true;
    $('sectionNew').hidden = false; $('sectionNew').textContent = '+ New kind of wine'; onNew = newKind;
    sectionButtons(kinds.map((k) => [k, k]).concat([['No section', 'Not on the menu']]), now, (kind) => (kind === 'No section' ? setSection('', '') : pickKind(kind)));
    openOverlay('sectionOverlay');
  }
  let onNew = null;
  $('sectionNew').addEventListener('click', () => onNew());
  function pickKind(kind) {
    const places = sectionList().filter((s) => s[0] === kind);
    if (places.length === 1 && !places[0][1]) return setSection(places[0][2], '');
    openPlaces(kind, places);
  }
  function openPlaces(kind, places) {
    const parent = (places.find((s) => s[2].includes(' > ')) || ['', '', ''])[2].split(' > ')[0];
    // The wine's own places first. A country this kind does not have yet gets its own heading on the menu.
    const own = places.filter((s) => INV.pick && (s[3] === INV.pick || s[1] === INV.pick));
    const rest = places.filter((s) => !own.includes(s));
    const fresh = parent && INV.pick && !own.length ? [[parent + ' > ' + INV.pick, INV.pick + ' (new heading)', INV.pick]] : [];
    const opts = own.map((s) => [s[2], s[1], s[3], 'own']).concat(fresh, rest.map((s) => [s[2], s[1], s[3]]));
    $('sectionTitle').textContent = kind + ': where from?';
    $('sectionBack').hidden = false;
    $('sectionNew').hidden = !parent; $('sectionNew').textContent = '+ New place';
    onNew = () => openNew('New place for ' + kind, wineTitle(), 'A country or region. It becomes a heading under ' + kind + ' on the menu.', (v) => {
      const place = spelled(v, places.map((s) => s[1]).concat(COUNTRIES));
      const hit = places.find((s) => s[1] === place);
      setSection(hit ? hit[2] : parent + ' > ' + place, hit ? hit[3] : COUNTRIES.includes(place) ? place : '');
    });
    sectionButtons(opts.map((o) => [o[0], o[1], o[3]]), INV.section, (section) => setSection(section, (opts.find((o) => o[0] === section) || [])[2]));
  }
  // A brand new kind of wine gets its own heading, so the tablet asks where on the menu it goes.
  function newKind() {
    openNew('New kind of wine', wineTitle(), 'It becomes a new heading on the menu. Next, pick where it goes.', (v) => {
      const list = sectionList();
      const hit = list.find((s) => sameName(s[0], v) || sameName(s[2], v) || sameName(s[2].split(' > ')[0], v));
      if (hit) { pickKind(hit[0]); return ''; }
      const place = list.map((s) => s[1]).concat(COUNTRIES).find((x) => x && sameName(x, v));
      if (place) return place + ' is a place, not a kind of wine. Pick the kind first, then the place.';
      // Each kind's last heading on the menu; one that is itself still waiting to be added cannot be the marker.
      const last = new Map(list.filter((s) => !AFTER.test(s[2])).map((s) => [s[0], s[2].split(' > ')[0]]));
      $('sectionTitle').textContent = v + ': what does it come after on the menu?';
      $('sectionBack').hidden = false; $('sectionNew').hidden = true;
      sectionButtons([...last].map(([kind, heading]) => [heading, kind]), '', (heading) => setSection(v + ' (after ' + heading + ')', ''));
      return '';
    });
  }
  function setSection(section, country) {
    INV.section = section;
    if (country && !INV.pick && !countryBlocked()) { INV.pick = country; drawCountry(); drawRegions(); }
    closeOverlay('sectionOverlay'); drawSection();
  }
  $('invSection').addEventListener('click', openSection);
  $('sectionBack').addEventListener('click', openSection);
  $('invPrice').addEventListener('input', drawMenuNote);
  // A yellow Price cell in the sheet: the price is from another year. A new price settles it, and so does this button.
  $('invPriceOk').addEventListener('click', () => {
    touch();
    const w = findKey(INV.sel);
    if (!w || !w.priceCheck) return;
    queueOrApply({ type: 'edit', bin: w.bin, vin: vinOf(w), verb: 'Changed', priceOk: Number(w.price) });
    setInvMsg('Price checked. ' + savedWhere());
  });
  // Appellations already in use, offered while typing: the picked country's first.
  function drawRegions() {
    const dl = $('regionNames'); dl.textContent = '';
    const mine = S.wines.filter((w) => w.region && (!INV.pick || w.country === INV.pick)).map((w) => w.region);
    for (const r of [...new Set(mine)].sort((a, b) => a.localeCompare(b))) dl.append(Object.assign(document.createElement('option'), { value: r }));
  }
  function checkNum() {
    const inp = $('invNum');
    const v = inp.value.replace(/\D/g, '').slice(0, 5);
    if (v !== inp.value) inp.value = v;
    INV.num = v;
    const msg = $('invNumMsg'); msg.className = 'hint';
    if (!v) { msg.textContent = 'The number for the rack label and wine list.'; return false; }
    if (v[0] === '0') { msg.textContent = 'Bottle numbers do not start with 0.'; msg.classList.add('bad'); return false; }
    // A number already in use can take another year of a wine: the name must carry the new year.
    const rows = rowsFor(v);
    if (rows.length) {
      msg.textContent = 'Bottle ' + v + ' is ' + rows.map((w) => w.name).join(' and ') + '. Adding makes another year of it: put the new year in the name.';
      return true;
    }
    msg.textContent = 'Bottle ' + v + ' is free.'; msg.classList.add('good'); return true;
  }
  function selectWine(key) { touch(); INV.mode = 'edit'; INV.sel = key; INV.removed = null; showRemoved(); showForm(); renderInvList(); }
  function startAdd(num, yearOf, added) {
    INV.mode = 'add'; INV.added = added || ''; INV.sel = null; INV.yearOf = yearOf || null; INV.num = (num || '').replace(/\D/g, '').slice(0, 5); INV.removed = null; showRemoved();
    showForm(); renderInvList();
    setTimeout(() => { const f = $(INV.num && (yearOf || !findWine(INV.num)) ? 'invName' : 'invNum'); if (f) f.focus(); }, 60);
  }
  $('invAddBtn').addEventListener('click', () => startAdd(''));
  $('invAddYear').addEventListener('click', () => { touch(); const w = findKey(INV.sel); if (w) startAdd(w.bin, rowKey(w)); });
  $('invCancel').addEventListener('click', () => { INV.mode = 'none'; INV.sel = null; showForm(); renderInvList(); });
  $('invShow').addEventListener('click', () => { const w = findKey(INV.sel); if (w) showOnMain(w.bin, 'invOverlay', vinOf(w)); });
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
    const w = INV.mode === 'edit' ? findKey(INV.sel) : null;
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
    const w = findKey(INV.sel);
    if (!w) return;
    const c = countOf(w);
    const others = rowsFor(w.bin).length - 1;
    $('invConfirmText').textContent = 'Remove ' + w.name + ' (bottle ' + w.bin + ') from the list? Its row stays in the sheet with OLD in front of the number' +
      (others ? '. The other ' + (others === 1 ? 'year' : others + ' years') + ' of bottle ' + w.bin + ' stay on the list.' : ', so ' + w.bin + ' can be used for another wine.') +
      (c > 0 ? ' The count still shows ' + c + (c === 1 ? ' bottle.' : ' bottles.') : '');
    $('invActions').hidden = true; $('invMore').hidden = true; $('invConfirm').hidden = false; setInvMsg('');
  });
  $('invRemoveNo').addEventListener('click', () => { touch(); $('invConfirm').hidden = true; $('invActions').hidden = false; $('invMore').hidden = false; });
  $('invRemoveYes').addEventListener('click', () => {
    touch();
    const w = findKey(INV.sel);
    if (!w) return;
    const snap = { bin: w.bin, vin: vinOf(w), name: w.name, room: w.room || '', country: w.country || '', region: w.region || '', section: w.section || '', price: w.price || '', notes: w.notes || '', onHand: countOf(w), history: w.history || [] };
    queueOrApply({ type: 'remove', bin: w.bin, vin: vinOf(w), verb: 'Removed' });
    INV.mode = 'none'; INV.sel = null; INV.removed = snap;
    showForm(); renderInvList(); showRemoved();
  });
  $('invUndoRemove').addEventListener('click', () => {
    touch();
    const r = INV.removed;
    if (!r) return;
    const other = findWine(r.bin, r.vin);
    if (other) { $('invRemovedText').textContent = 'Bottle ' + r.bin + ' has ' + (r.vin ? 'a ' + r.vin + ' row' : 'a row with no year') + ' again (' + other.name + '), so the old wine cannot come back.'; return; }
    queueOrApply(Object.assign({ type: 'restore', verb: 'Brought back' }, r));
    INV.removed = null; showRemoved();
    INV.mode = 'edit'; INV.sel = r.bin + '|' + (r.vin || ''); INV.msg = 'Brought back ' + r.name + '. ' + savedWhere();
    showForm(); renderInvList();
  });

  const savedWhere = () => !connected() ? 'Demo only: nothing goes to the sheet.' : navigator.onLine === false ? 'It goes to the sheet when Wi-Fi is back.' : 'Sending it to the sheet now.';
  // After Add wine or Add item comes a blank page, with a green note on top naming the one just saved.
  const addedNote = (what, count) => 'Added ' + what + ' · ' + count + (connected() && navigator.onLine === false ? ' · waiting for Wi-Fi' : '');
  // True for a double tap on Add: the page is still blank. Otherwise the green note goes, as another one is being saved.
  function doneAdding(form, side, id) {
    if (form.mode !== 'add' || !form.added) return false;
    if (!unsaved(side)) return true;
    form.added = ''; $(id).hidden = true;
    return false;
  }
  const roomBlocked = () => connected() && S.meta && S.meta.canRoom === false;
  // Notes save only once the sheet has a Notes column and its script knows about notes.
  const notesBlocked = () => connected() && !(S.meta && S.meta.canNotes);
  function queueOrApply(op) {
    if (connected()) {
      S.queue.push(Object.assign({ id: uid(), at: Date.now() }, op.type === 'edit' || op.type === 'set' || op.type === 'remove' ? onlyRow(op.bin) : {}, op));
      overlayPending(); save('queue', S.queue); save('wines', S.wines);
      scheduleSync(250);
    } else if (op.type === 'add') {
      S.wines.push({ bin: op.bin, vin: op.vin || '', name: op.name, room: op.room || '', country: op.country || '', region: op.region || '', section: op.section || '', price: op.price || '', notes: op.note || '', onHand: op.value, par: '', history: [] });
      save('wines', S.wines);
    } else if (op.type === 'remove') {
      S.wines = S.wines.filter((w) => !sameRow(op, w));
      save('wines', S.wines);
    } else if (op.type === 'restore') {
      if (!findWine(op.bin, op.vin)) S.wines.push({ bin: op.bin, vin: op.vin || '', name: op.name, room: op.room || '', country: op.country || '', region: op.region || '', section: op.section || '', price: op.price || '', notes: op.notes || '', onHand: Number(op.onHand) || 0, par: '', history: op.history || [] });
      save('wines', S.wines);
    } else {
      const w = S.wines.find((x) => sameRow(op, x));
      if (!w) return;
      if (op.type === 'set') w.onHand = op.value;
      if (op.name != null) { w.name = op.name; if (op.newVin != null) w.vin = op.newVin; }
      if (op.room != null) w.room = op.room;
      if (op.country != null) w.country = op.country;
      if (op.region != null) w.region = op.region;
      if (op.section != null) w.section = op.section;
      if (op.price != null) { w.price = op.price; w.priceCheck = false; }
      if (op.priceOk) w.priceCheck = false;
      if (op.note != null) w.notes = op.note;
      save('wines', S.wines);
    }
    render();
  }
  $('invForm').addEventListener('submit', (e) => {
    e.preventDefault(); touch();
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    if (doneAdding(INV, 'wine', 'invAdded')) return;
    const name = $('invName').value.replace(/\s+/g, ' ').trim();
    const room = spelled($('invRoom').value.replace(/\s+/g, ' ').trim(), roomsOf());
    const country = countryBlocked() ? '' : INV.pick;
    const region = regionBlocked() ? '' : $('invRegion').value.replace(/\s+/g, ' ').trim();
    const section = sectionBlocked() ? '' : INV.section;
    const price = priceBlocked() ? '' : readPrice($('invPrice').value);
    if (price === null) { setInvMsg('Type the price as a number, like 95 or 62.50.', true); return; }
    const note = notesBlocked() ? '' : cleanNote($('invNote').value);
    if (INV.mode === 'add') {
      if (!checkNum()) { setInvMsg(INV.num ? 'Pick a bottle number that is not in use.' : 'Type the bottle number.', true); return; }
      if (!name) { setInvMsg('Type the wine\'s name.', true); return; }
      if (room && roomBlocked()) { setInvMsg('The sheet has no column headed Room, so rooms cannot be saved yet. Clear the room or add that column.', true); return; }
      const bin = INV.num; const vin = vintageOf(name);
      const same = findWine(bin, vin);
      if (same) { setInvMsg('Bottle ' + bin + ' already has ' + (vin ? 'a ' + vin + ' row' : 'a row with no year') + ': ' + same.name + '. Put the new year in the name.', true); return; }
      const sibs = rowsFor(bin).length;
      queueOrApply(Object.assign({ type: 'add', bin, vin, name, room, value: INV.count, verb: 'Added' }, country ? { country } : {}, region ? { region } : {}, section ? { section } : {}, price ? { price } : {}, note ? { note } : {}));
      if (!INV.yearOf) { startAdd('', null, addedNote(bin + ' ' + name, INV.count)); return; } // on to the next wine
      INV.mode = 'edit'; INV.sel = bin + '|' + vin; INV.yearOf = null;
      INV.msg = (sibs ? 'Added ' + yearLabel(vin) + ' of bottle ' + bin + ': staff now pick the year when they pull it. ' : 'Added ' + name + ' as bottle ' + bin + '. ') + savedWhere();
      showForm(); renderInvList();
      return;
    }
    const w = findKey(INV.sel);
    if (!w) return;
    if (!name) { setInvMsg('The wine needs a name.', true); return; }
    const edit = {};
    // A new name can change the year; it must not match another year of the same number.
    const newVin = S.meta && S.meta.vinCol ? vinOf(w) : vintageOf(name);
    if (name !== w.name) {
      const clash = rowsFor(w.bin).find((x) => x !== w && vinOf(x) === newVin);
      if (clash) { setInvMsg('Bottle ' + w.bin + ' already has ' + (newVin ? 'a ' + newVin + ' row' : 'a row with no year') + ': ' + clash.name + '.', true); return; }
      edit.name = name; edit.newVin = newVin;
    }
    if (room !== (w.room || '')) {
      if (roomBlocked()) { setInvMsg('The sheet has no column headed Room, so rooms cannot be saved yet. Add one next to the wine names.', true); return; }
      edit.room = room;
    }
    if (!countryBlocked() && country !== (w.country || '')) edit.country = country;
    if (!regionBlocked() && region !== (w.region || '')) edit.region = region;
    if (!sectionBlocked() && section !== (w.section || '')) edit.section = section;
    if (!priceBlocked() && price !== (Number(w.price) || '')) edit.price = price;
    if (!notesBlocked() && note !== cleanNote(w.notes)) edit.note = note;
    const countChanged = INV.count !== countOf(w);
    if (!Object.keys(edit).length && !countChanged) { setInvMsg('Nothing changed.', false); return; }
    const oldVin = vinOf(w); const nowVin = edit.newVin != null ? edit.newVin : oldVin;
    // What each changed box said before: the script keeps the sheet's value if it changed in the meantime.
    const from = {};
    for (const [k, f] of [['name', 'name'], ['room', 'room'], ['country', 'country'], ['region', 'region'], ['section', 'section'], ['price', 'price'], ['note', 'notes']]) if (edit[k] != null) from[k] = w[f] == null ? '' : w[f];
    if (Object.keys(edit).length) queueOrApply(Object.assign({ from, type: 'edit', bin: w.bin, vin: oldVin, verb: 'Changed' }, edit));
    if (countChanged) queueOrApply({ type: 'set', bin: w.bin, vin: nowVin, value: INV.count, verb: 'Count set' });
    INV.sel = w.bin + '|' + nowVin;
    INV.msg = 'Saved. ' + savedWhere();
    showForm(); renderInvList();
  });

  /* Remove one year of a bottle number from the main screen: a manager's job (PIN, if one is set).
     The row stays in the sheet with OLD in front of the number; Undo brings it back. */
  let yearToRemove = null;
  $('removeYearBtn').addEventListener('click', () => {
    touch();
    const w = current().w;
    if (!w || rowsFor(w.bin).length < 2) return;
    const go = () => openRemoveYear(rowKey(w));
    if (S.settings.pinHash) openPin('unlock', go, 'remove a year'); else go();
  });
  function openRemoveYear(key) {
    const w = findKey(key);
    if (!w) return;
    yearToRemove = key;
    const others = rowsFor(w.bin).filter((x) => x !== w).map((x) => yearLabel(vinOf(x)));
    const c = countOf(w);
    $('yrTitle').textContent = 'Remove ' + yearLabel(vinOf(w)) + '?';
    $('yrSub').textContent = 'Bottle ' + w.bin + ' · ' + w.name;
    $('yrText').textContent = w.name + ' comes off the list. Its row stays in the sheet with OLD in front of the number, and ' +
      others.join(' and ') + (others.length === 1 ? ' stays' : ' stay') + ' on the list.' + (c > 0 ? ' The count still shows ' + c + (c === 1 ? ' bottle.' : ' bottles.') : '');
    $('yrYes').textContent = 'Remove ' + yearLabel(vinOf(w));
    openOverlay('yearOverlay');
  }
  $('yrNo').addEventListener('click', () => { touch(); closeOverlay('yearOverlay'); });
  $('yrYes').addEventListener('click', () => {
    touch();
    const w = findKey(yearToRemove);
    closeOverlay('yearOverlay');
    if (!w) return;
    const snap = { bin: w.bin, vin: vinOf(w), name: w.name, room: w.room || '', country: w.country || '', region: w.region || '', section: w.section || '', price: w.price || '', notes: w.notes || '', onHand: countOf(w), history: w.history || [] };
    S.vin = null;
    S.last = { kind: 'remove', bin: w.bin, vin: vinOf(w), snap, time: timeNow() };
    queueOrApply({ type: 'remove', bin: w.bin, vin: vinOf(w), verb: 'Removed' });
  });

  /* ---------- Bar Inventory ---------- */
  // Bar stock is counted in tenths of a bottle (1.5 = one full bottle and one half full).
  // The tab stays "coming soon" until the sheet's script switches it on (barGoLive).
  const r1 = (n) => Math.round((Number(n) || 0) * 10) / 10;
  const clampB = (n) => Math.min(9999, Math.max(0, r1(n)));
  const bfmt = (n) => r1(n).toFixed(1);
  const bkey = (t) => String(t == null ? '' : t).toLowerCase().replace(/\s+/g, ' ').trim();
  // Bottle finished: the open bottle comes off (2.3 to 2.0); with no open bottle, a whole one (2.0 to 1.0).
  const finishTo = (c) => { const t = Math.round(c * 10); return (t % 10 ? t - (t % 10) : Math.max(0, t - 10)) / 10; };
  function barLive() { return !!(S.bar && S.bar.live); }
  const barLow = () => Number(S.bar && S.bar.low) || 0.5;
  const barKind = (c) => c <= 0 ? 'out' : c < barLow() ? 'low' : 'ok';

  // One item can have a row for each year or variety. A row is known by its name and its year or variety.
  const barVer = (i) => i.ver || '';
  const barTitle = (i) => i.name + (barVer(i) ? ' ' + barVer(i) : '');
  const verLabel = (i) => barVer(i) || 'Regular';
  const isBarRow = (i, name, ver) => bkey(i.name) === bkey(name) && (ver == null || bkey(barVer(i)) === bkey(ver));
  // A row's places: its Location and Count, then any in "more".
  const spotsOf = (row) => [row, ...(row.more || [])];
  const spotAt = (row, place) => !(row.more || []).length || place == null ? row : spotsOf(row).find((p) => bkey(p.room) === bkey(place));
  const BAR_PLACE = 'Bar'; // where bottles are sold: every bottle kept elsewhere gets a button that moves it here
  const atBar = (p) => bkey(p.room) === bkey(BAR_PLACE);
  const spotSum = (list) => r1(list.reduce((n, p) => n + p.count, 0));
  // The places after a manager's change, worked out the same way the script does.
  function newSpots(row, op) {
    const had = spotsOf(row); const used = [];
    const list = op.places.map((p) => {
      const src = p.was == null ? null : had.find((x) => bkey(x.room) === bkey(p.was));
      if (src) used.push(src);
      return { room: p.room, count: src ? src.count : clampB(p.value) };
    });
    return list.concat(had.filter((x) => !used.includes(x) && !(op.drop || []).some((d) => bkey(d) === bkey(x.room))).map((x) => ({ room: x.room, count: x.count })));
  }
  // Applies one change to a bar list. Gives back the row it changed.
  function barChange(list, op) {
    const it = op.type === 'add' ? null : list.find((i) => isBarRow(i, op.item, op.ver));
    if (op.type === 'add') {
      if (list.some((i) => isBarRow(i, op.name, op.ver || ''))) return null;
      const made = { name: op.name, ver: op.ver || '', count: clampB(op.value), type: op.kind || '', room: op.room || '', price: op.price || '', notes: op.note || '', more: (op.more || []).map((p) => Object.assign({}, p)) };
      list.push(made); return made;
    }
    if (!it) return null;
    if (op.type === 'edit') {
      for (const [k, f] of [['name', 'name'], ['newVer', 'ver'], ['kind', 'type'], ['room', 'room'], ['price', 'price'], ['note', 'notes']]) if (op[k] != null) it[f] = op[k];
      if (op.places) { const [first, ...more] = newSpots(it, op); Object.assign(it, first, { more }); }
      return it;
    }
    if (op.type === 'remove') { list.splice(list.indexOf(it), 1); return it; }
    if (op.type === 'move') {
      const named = (place) => spotsOf(it).find((x) => bkey(x.room) === bkey(place));
      const a = named(op.from); let b = named(op.place);
      if (!a || a === b || (!b && !op.fresh)) return null;
      if (!b) { b = { room: op.place, count: 0 }; it.more = [...(it.more || []), b]; }
      const n = Math.min(clampB(op.value), a.count); a.count = r1(a.count - n); b.count = r1(b.count + n);
      return it;
    }
    const p = spotAt(it, op.place);
    if (!p) return null;
    if (op.type === 'finish') p.count = finishTo(p.count);
    else if (op.type === 'set') p.count = clampB(op.value);
    else p.count = clampB(p.count + (Number(op.delta) || 0));
    return it;
  }
  // The bar list as this tablet sees it: the sheet's list with this tablet's waiting changes applied.
  // Here an item's count is its total, and "places" has the count at each location, the bar first.
  function barView() {
    const list = ((S.bar && S.bar.items) || []).map((i) => Object.assign({}, i, { count: clampB(i.count), more: (i.more || []).map((p) => ({ room: p.room, count: clampB(p.count) })) }));
    if (connected()) for (const op of S.queue) if (op.list === 'bar') { const it = barChange(list, op); if (it) it.pending = true; }
    for (const i of list) { i.places = spotsOf(i).map((p) => ({ room: p.room || '', count: p.count })); i.places.sort((a, b) => atBar(b) - atBar(a)); i.count = spotSum(i.places); }
    return list;
  }
  const verSort = (a, b) => barVer(a).localeCompare(barVer(b), undefined, { sensitivity: 'base', numeric: true });
  const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }) || verSort(a, b);
  // The row for a name and year or variety; with none given, the name's first row.
  const findBar = (name, ver, list) => (list || barView()).find((i) => isBarRow(i, name, ver)) || null;
  // The item on the bar screen. With several years or varieties: the one staff tapped, or the only
  // one with anything left. Otherwise none, until staff tap one.
  function barCurrent(list) {
    const rows = S.barSel ? list.filter((i) => isBarRow(i, S.barSel)) : [];
    if (rows.length < 2) return { rows, it: rows[0] || null };
    if (S.barVer != null) { const it = rows.find((i) => isBarRow(i, S.barSel, S.barVer)); if (it) return { rows, it }; }
    const stocked = rows.filter((i) => i.count > 0);
    return { rows, it: stocked.length === 1 ? stocked[0] : null };
  }
  const barHay = (i) => [i.name, i.ver, i.type, ...i.places.map((p) => p.room), i.notes].filter(Boolean).join(' ').toLowerCase();
  const barUsed = (f) => [...new Set(barView().flatMap((i) => f === 'room' ? i.places.map((p) => p.room) : i[f]).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  // Details save only once the sheet's script knows about them.
  const placesBlocked = () => connected() && !(S.bar && S.bar.places);
  const spotName = (p) => p.room || 'No location';
  const spotText = (it) => it.places.length > 1 ? it.places.map((p) => spotName(p) + ' ' + bfmt(p.count)).join(', ') : it.places[0].room;
  const detailsBlocked = () => connected() && !(S.bar && S.bar.details);
  function barTotals() {
    const t = { bottles: 0, inStock: 0, out: 0, low: 0, all: 0 };
    for (const i of barView()) { t.all++; t.bottles += i.count; if (i.count > 0) t.inStock++; else t.out++; if (i.count < barLow()) t.low++; }
    t.bottles = r1(t.bottles);
    return t;
  }
  function barBadge(c) {
    const k = barKind(c);
    return el('span', 'badge ' + (k === 'out' ? 'out' : k === 'low' ? 'last' : 'ok'), k === 'out' ? 'Out' : bfmt(c));
  }
  function barRow(it, opts) {
    const o = opts || {};
    const b = el('button', 'result'); b.type = 'button'; b.setAttribute('role', 'listitem');
    const nm = el('span', 'rname', barTitle(it));
    const small = [it.type, o.room || it.places.length > 1 ? spotText(it) : '', priceText(it), it.pending ? 'waiting to save' : ''].filter(Boolean).join(' · ');
    if (small) nm.append(el('small', '', small));
    if (o.note && it.notes) { const n = el('small', 'rnote', oneLine(it.notes)); n.title = it.notes; nm.append(n); }
    b.append(nm, barBadge(it.count));
    return b;
  }

  // One bar change. Connected: it waits in the queue and goes to the sheet; demo: changes the demo list.
  // op.change and op.after are what this tablet expects, for the screen and the lists.
  function barApply(op) {
    if (connected()) {
      S.queue.push(Object.assign({ id: uid(), list: 'bar', at: Date.now() }, op));
      save('queue', S.queue);
      scheduleSync(op.verb === 'Down 0.1' || op.verb === 'Up 0.1' ? 1200 : 250); // quick 0.1 taps go together
      return;
    }
    if (!barChange(S.bar.items, op)) return;
    save('bar', S.bar);
    S.barDemoLog.push(Object.assign(barEntry(op), { at: Date.now() }));
    S.barDemoLog = S.barDemoLog.slice(-200); save('barDemoLog', S.barDemoLog);
  }
  // A change as a line for Recently used, under the name it has afterwards.
  const barEntry = (op) => ({ at: op.at, item: op.name != null ? op.name : op.item, ver: (op.newVer != null ? op.newVer : op.ver) || '', place: op.place || '', delta: op.change || 0, after: op.after, verb: op.verb, device: S.settings.device });

  /* The Bar tab */
  function renderBar() {
    const live = barLive() && !S.bar.error;
    $('barSoon').hidden = live;
    $('barLeft').hidden = !live;
    $('barPanel').hidden = !live;
    if (!live) {
      $('barSoonText').textContent = barLive()
        ? 'The Bar Inventory tab could not be read: ' + S.bar.error + ' Wine pulls still work.'
        : 'The bar count is under way. This tab opens once the count is finished and switched on.';
      return;
    }
    const list = barView().sort(byName);
    renderBarList(list);
    const { rows, it } = barCurrent(list);
    if (S.barSel && !rows.length) { S.barSel = ''; S.barVer = null; }
    $('barEmpty').hidden = !!rows.length;
    $('barFound').hidden = !rows.length;
    renderVers(rows, it);
    renderPlaces(it);
    $('barChip').hidden = !$('barPlaces').hidden; // the location buttons say where it is
    $('barFound').classList.toggle('many', rows.length > 1 || !$('barPlaces').hidden);
    $('barFound').classList.toggle('full', rows.length > 6 && !$('barPlaces').hidden); // many years and locations: the big buttons keep their size
    const pickFirst = rows.length > 1 && !it;
    ['barPlus', 'barPadBtn'].forEach((id) => { $(id).disabled = pickFirst; });
    $('barAbout').hidden = pickFirst;
    if (rows.length) {
      const chip = (id, f) => { const v = it ? it[f] : rows.every((r) => r[f] === rows[0][f]) ? rows[0][f] : ''; $(id).textContent = v || ''; $(id).hidden = !v; };
      chip('barTypeChip', 'type'); chip('barRoomChip', 'room');
      if (!$('barPlaces').hidden) $('barRoomChip').hidden = true; // its places have buttons
    }
    if (pickFirst) {
      $('barWait').hidden = true;
      $('barName').textContent = rows[0].name;
      $('barPrice').hidden = true;
      $('barMeta').textContent = 'Pick the year or variety on the label.';
      $('barCount').textContent = ''; $('barUnit').textContent = '';
      $('barStrip').className = 'strip tone-low';
      $('barStripText').textContent = 'There are ' + rows.length + ' of these. Tap the one on the bottle first.';
      ['barFinish', 'barTenth', 'barWhole'].forEach((id) => { $(id).disabled = true; $(id + 'To').textContent = ''; });
    }
    if (it) {
      const c = it.count; const k = barKind(c); const many = it.places.length > 1; const p = barSpot(it);
      $('barWait').hidden = !it.pending;
      $('barName').textContent = barTitle(it);
      $('barPrice').textContent = priceText(it); $('barPrice').hidden = !priceText(it);
      $('barMeta').textContent = !$('barPlaces').hidden ? 'Taking from ' + spotName(p) : rows.length > 1 ? '' : 'Counted in tenths of a bottle';
      $('barCount').textContent = bfmt(c);
      $('barCount').className = 'count tone-' + (k === 'out' ? 'last' : k === 'low' ? 'low' : 'ok');
      $('barUnit').textContent = (c === 1 ? 'bottle' : 'bottles') + (many ? ' in all' : '');
      $('barStrip').className = 'strip tone-' + (k === 'out' ? 'last' : k === 'low' ? 'low' : 'ok');
      $('barStripText').textContent = k === 'out' ? 'Out. If there is still a bottle, tap Type a count and tell a manager.'
        : k === 'low' ? 'Under half a bottle left. Flag it for reorder.' : many && p.count <= 0 ? spotName(p) + ' is out. There is more in ' + it.places.filter((x) => x.count > 0).map(spotName).join(' and ') + '.'
          : it.places.some((x) => atBar(x) || !x.room) ? 'In stock' : 'None at the bar yet. It is in ' + it.places.filter((x) => x.count > 0).map(spotName).join(' and ') + '.';
      const h = p.count; const to = (n) => bfmt(h) + ' → ' + bfmt(n); // the big buttons take from the place that is picked
      $('barFinish').disabled = h <= 0; $('barFinishTo').textContent = h > 0 ? to(finishTo(h)) : 'Nothing to finish';
      $('barTenth').disabled = h <= 0; $('barTenthTo').textContent = h > 0 ? to(clampB(h - 0.1)) : '';
      $('barWhole').disabled = h <= 0; $('barWholeTo').textContent = h > 0 ? to(clampB(h - 1)) : '';
    }
    const l = S.barLast;
    $('barLastBox').hidden = !l;
    if (l) $('barLastText').textContent = l.verb + ' · ' + (l.move ? '' : (l.place || l.ver || l.item) + ' · ' + bfmt(l.from) + ' → ' + bfmt(l.to) + ' · ') + l.time;
  }

  // The place staff are taking from: the bar, or the first one when none is there, unless they tapped another for this item.
  const spotKey = (it) => bkey(it.name) + '|' + bkey(barVer(it));
  const barSpot = (it) => (S.barPlace && S.barPlace.of === spotKey(it) && it.places.find((p) => bkey(p.room) === bkey(S.barPlace.room))) || it.places[0];
  // What a change needs to say which place it is for. An item in one place needs nothing.
  const atPlace = (it, p) => it.places.length > 1 ? { place: p.room } : {};
  // The next bottle to carry to the bar: from the tapped place, or else from the one with the most.
  // "fresh" when this item has no place at the bar yet. With no location at all, the bar becomes its location.
  function barCarry(it) {
    const p = barSpot(it); const bar = it.places.find(atBar);
    const from = !atBar(p) && p.count > 0 ? p : it.places.filter((x) => !atBar(x)).sort((a, b) => b.count - a.count)[0];
    if (!from || from.count <= 0) return null;
    if (!bar && (from.room ? !(S.bar.fresh || !connected()) || it.places.length >= 6 : detailsBlocked())) return null;
    return { from, to: bar || { room: BAR_PLACE, count: 0 }, n: Math.min(1, from.count), fresh: !bar, name: !bar && !from.room };
  }
  // Location buttons, for a bottle kept in more than one place or somewhere other than the bar.
  function renderPlaces(it) {
    const box = $('barPlaces'); box.textContent = '';
    const c = it && barCarry(it);
    box.hidden = !it || (it.places.length < 2 && !c);
    if (box.hidden) return;
    box.classList.toggle('dense', it.places.length > 4); // small buttons, so all of them show
    const now = barSpot(it);
    for (const p of it.places) {
      const b = el('button', 'vin'); b.type = 'button'; b.setAttribute('aria-pressed', String(p === now));
      b.append(el('b', '', spotName(p)), el('small', '', p.count <= 0 ? 'out' : bfmt(p.count) + ' here'));
      b.addEventListener('click', () => { touch(); S.barPlace = { of: spotKey(it), room: p.room }; renderBar(); });
      box.append(b);
    }
    if (!c) return;
    const look = (c.to.count <= 0 ? 'solid' : 'ghost') + ' bar-move'; const to = spotName(c.to);
    const from = it.places.filter((p) => !atBar(p)).length > 1 ? ' from ' + spotName(c.from) : '';
    const open = c.name || c.from.count < 1 ? 0 : r1(c.from.count % 1); // full bottles and an opened one: staff pick which to carry
    const wrap = el('span', 'bar-moves');
    const add = (id, n) => { const b = el('button', look); b.type = 'button'; b.id = id; b.addEventListener('click', () => c.name ? barName(it, c.to.room) : barMove(it, c.from.room, c.to.room, n, c.fresh)); wrap.append(b); return b; };
    if (open) {
      add('barMove', 1).append(el('b', '', 'Move full to ' + to), el('small', '', '1.0 from ' + spotName(c.from)));
      add('barMoveOpen', open).append(el('b', '', 'Move opened to ' + to), el('small', '', bfmt(open) + ' from ' + spotName(c.from)));
    } else add('barMove', c.n).textContent = 'Move ' + (c.name ? '' : (c.n === 1 ? '1' : bfmt(c.n)) + ' ') + 'to ' + to + from;
    box.append(wrap);
  }
  // A bottle with no location: the bar becomes its location, with the whole count.
  function barName(it, room, undo) {
    touch();
    if (!undo) { if (Date.now() < S.barLock) return; S.barLock = Date.now() + 700; }
    const verb = undo ? 'Location cleared' : 'Moved to ' + room;
    barApply({ type: 'edit', item: it.name, ver: barVer(it), room, verb, change: 0, after: it.count });
    S.barVer = barVer(it); S.barPlace = null;
    S.barLast = undo ? null : { item: it.name, ver: barVer(it), verb, move: { name: true }, time: timeNow() };
    render();
  }
  function barMove(it, from, to, n, fresh, undo) {
    touch();
    if (!undo) { if (Date.now() < S.barLock) return; S.barLock = Date.now() + 700; } // stops an accidental double tap
    const verb = 'Moved ' + r1(n) + ' from ' + (from || 'no location') + ' to ' + (to || 'no location');
    barApply(Object.assign({ type: 'move', item: it.name, ver: barVer(it), from, place: to, value: n, verb, change: 0, after: it.count }, fresh ? { fresh: true } : {}));
    S.barVer = barVer(it); S.barPlace = null; // the next one is taken from the bar
    S.barLast = undo ? null : { item: it.name, ver: barVer(it), verb: 'Moved ' + r1(n) + ' to ' + (to || 'no location'), move: { from, to, n }, time: timeNow() };
    render();
  }

  // Year or variety buttons under the name, when one item has more than one.
  function renderVers(rows, it) {
    const box = $('barVers'); box.textContent = '';
    const many = rows.length > 1;
    box.hidden = !many;
    if (!many) return;
    box.classList.toggle('need', !it);
    const dense = rows.length > 6; // small buttons, so all of them show; the price shows once one is tapped
    box.classList.toggle('dense', dense);
    for (const r of rows) {
      const b = el('button', 'vin'); b.type = 'button';
      b.setAttribute('aria-pressed', String(r === it));
      b.append(el('b', '', verLabel(r)), el('small', '', r.count <= 0 ? 'out' : bfmt(r.count) + ' left'));
      if (priceText(r) && !dense) b.lastChild.append(' · ', el('b', 'vin-price', priceText(r)));
      b.addEventListener('click', () => { touch(); if (!it || r !== it) { S.barLast = null; S.barPlace = null; } S.barVer = barVer(r); renderBar(); });
      box.append(b);
    }
  }
  // One line per item. An item with several years or varieties names them and shows their total.
  function barGroupRow(rows) {
    if (rows.length === 1) return barRow(rows[0]);
    const b = el('button', 'result'); b.type = 'button'; b.setAttribute('role', 'listitem');
    const nm = el('span', 'rname', rows[0].name);
    nm.append(el('small', 'vers', rows.map(verLabel).join(' · ') + (rows.some((r) => r.pending) ? ' · waiting to save' : '')));
    b.append(nm, barBadge(r1(rows.reduce((n, r) => n + r.count, 0))));
    return b;
  }

  function renderBarList(list) {
    const box = $('barList'); const keep = box.scrollTop;
    const terms = S.barQ.toLowerCase().split(/\s+/).filter(Boolean);
    const groups = new Map();
    for (const i of list) { const k = bkey(i.name); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(i); }
    // By name (or anything else written about it) and by type; both together narrow it down.
    const types = [...new Set(list.map((i) => i.type).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    if (S.barType && S.barType !== NO_TYPE && !types.includes(S.barType)) S.barType = '';
    $('barType').hidden = !types.length; $('barType').textContent = S.barType || 'All types'; $('barType').classList.toggle('on', !!S.barType);
    const fits = (i) => (!S.barType || (i.type || NO_TYPE) === S.barType) && terms.every((t) => barHay(i).includes(t));
    const shown = [...groups.values()].filter((rows) => rows.some(fits));
    $('barSearchClear').hidden = !S.barQ;
    box.textContent = '';
    const letters = $('barLetters'); letters.textContent = '';
    if (!shown.length) {
      box.append(el('div', 'noresult', list.length ? 'No bar item matches that. Try fewer letters' + (S.barType ? ' or all types.' : '.') : 'No bar items on the sheet yet.'));
      return;
    }
    const firstOf = {};
    for (const rows of shown) {
      const name = rows[0].name;
      const r = barGroupRow(rows);
      if (bkey(name) === bkey(S.barSel)) r.classList.add('sel');
      // A search that fits only one year or variety opens that one.
      const hits = terms.length || S.barType ? rows.filter(fits) : [];
      r.addEventListener('click', () => pickBar(name, rows.length > 1 && hits.length === 1 ? barVer(hits[0]) : null));
      const ch = /[a-z]/i.test(name[0]) ? name[0].toUpperCase() : '#';
      if (!(ch in firstOf)) firstOf[ch] = r;
      box.append(r);
    }
    box.scrollTop = keep;
    const keys = Object.keys(firstOf);
    letters.hidden = keys.length < 2;
    for (const ch of keys) {
      const b = el('button', '', ch); b.type = 'button'; b.setAttribute('aria-label', 'Jump to ' + ch);
      b.addEventListener('click', () => { touch(); box.scrollTop = firstOf[ch].offsetTop - box.offsetTop; });
      letters.append(b);
    }
  }

  function pickBar(name, ver) {
    touch();
    if (bkey(name) !== bkey(S.barSel) || ver != null) { S.barLast = null; S.barPlace = null; S.barVer = ver; }
    S.barSel = name;
    if (document.activeElement === $('barSearch')) $('barSearch').blur();
    renderBar();
  }
  $('barType').addEventListener('click', () => openBarPick({ title: 'Show', sub: '', names: barUsed('type'), none: NO_TYPE, all: 'All types', now: S.barType, pick: (v) => { S.barType = v; $('barList').scrollTop = 0; renderBar(); } }));
  $('barSearch').addEventListener('input', (e) => { touch(); S.barQ = e.target.value; $('barList').scrollTop = 0; renderBar(); });
  $('barSearch').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });
  $('barSearchClear').addEventListener('click', () => { touch(); S.barQ = ''; $('barSearch').value = ''; renderBar(); });

  function barAct(kind) {
    touch();
    const it = barCurrent(barView()).it;
    if (!it) return;
    S.barVer = barVer(it); // it stays on this one even when it runs out
    const p = barSpot(it); const c = p.count; const at = atPlace(it, p);
    if (kind === 'finish' || kind === 'whole') {
      if (Date.now() < S.barLock) return; // stops an accidental double tap
      S.barLock = Date.now() + 700;
    }
    const ops = {
      finish: { type: 'finish', verb: 'Bottle finished', after: finishTo(c) },
      whole: { type: 'step', delta: -1, verb: 'Took 1 bottle', after: clampB(c - 1) },
      tenth: { type: 'step', delta: -0.1, verb: 'Down 0.1', after: clampB(c - 0.1) },
      plus: { type: 'step', delta: 0.1, verb: 'Up 0.1', after: clampB(c + 0.1) }
    };
    const op = ops[kind];
    if (op.after === c) return;
    op.item = it.name; op.ver = barVer(it); op.change = r1(op.after - c); Object.assign(op, at);
    barApply(op);
    S.barLast = { item: it.name, ver: barVer(it), place: at.place, verb: op.verb, change: op.change, from: c, to: op.after, time: timeNow(), set: false };
    render();
  }
  $('barFinish').addEventListener('click', () => barAct('finish'));
  $('barWhole').addEventListener('click', () => barAct('whole'));
  $('barTenth').addEventListener('click', () => barAct('tenth'));
  $('barPlus').addEventListener('click', () => barAct('plus'));
  $('barPadBtn').addEventListener('click', () => {
    const it = barCurrent(barView()).it;
    if (!it) return;
    S.barVer = barVer(it);
    const p = barSpot(it); const at = atPlace(it, p);
    openBarPad(p.count, barTitle(it) + (at.place ? ' · ' + spotName(p) : ''), (v) => {
      const row = findBar(it.name, barVer(it));
      const now = row && (at.place == null ? row.places[0] : row.places.find((x) => bkey(x.room) === bkey(at.place)));
      if (!now || v === now.count) return;
      barApply(Object.assign({ type: 'set', item: row.name, ver: barVer(row), value: v, verb: 'Count set', change: r1(v - now.count), after: v }, at));
      S.barLast = { item: row.name, ver: barVer(row), place: at.place, verb: 'Count set', change: r1(v - now.count), from: now.count, to: v, time: timeNow(), set: true };
      render();
    });
  });
  $('barUndo').addEventListener('click', () => {
    touch();
    const l = S.barLast;
    if (!l) return;
    const it = findBar(l.item, l.ver);
    if (it && l.move) { if (l.move.name) barName(it, '', true); else barMove(it, l.move.to, l.move.from, l.move.n, false, true); return; }
    const p = it && (l.place == null ? it.places[0] : it.places.find((x) => bkey(x.room) === bkey(l.place)));
    if (p) {
      const at = l.place == null ? {} : { place: p.room };
      if (l.set) barApply(Object.assign({ type: 'set', item: it.name, ver: barVer(it), value: l.from, verb: 'Undo', change: r1(l.from - p.count), after: l.from }, at));
      else barApply(Object.assign({ type: 'step', item: it.name, ver: barVer(it), delta: -l.change, verb: 'Undo', change: -l.change, after: clampB(p.count - l.change) }, at));
    }
    S.barLast = null;
    render();
  });
  function showBarOnMain(it, from) {
    S.barSel = it.name; S.barVer = barVer(it); S.barPlace = null; S.barLast = null;
    closeOverlay(from);
    switchTab('bar');
    render();
    const row = [...$('barList').children].find((r) => r.classList.contains('sel'));
    if (row) $('barList').scrollTop = row.offsetTop - $('barList').offsetTop - 120;
  }

  /* About this item: the same screen as About this wine */
  function openBarAbout() {
    const it = barCurrent(barView()).it;
    if (!it) return;
    touch();
    $('aboutKicker').textContent = ['Bar', it.places.length > 1 ? '' : it.room].filter(Boolean).join(' · ');
    $('aboutName').textContent = barTitle(it);
    const dl = $('aboutFacts'); dl.textContent = '';
    for (const [k, v] of [['Price', priceText(it)], ['Year or variety', it.ver], ['Type', it.type], [it.places.length > 1 ? 'Locations' : 'Location', spotText(it)], ['Current count', bfmt(it.count) + (it.count === 1 ? ' bottle' : ' bottles')]]) if (v) dl.append(el('dt', '', k), el('dd', '', v));
    $('aboutNotes').textContent = it.notes || ''; $('aboutNotesWrap').hidden = !it.notes;
    $('aboutPairsWrap').hidden = true; $('aboutHistWrap').hidden = true;
    $('aboutNone').textContent = 'No note for this item yet. A manager can add one in Inventory management.';
    $('aboutNone').hidden = !!it.notes;
    openOverlay('aboutOverlay');
  }
  $('barAbout').addEventListener('click', openBarAbout);
  $('barName').addEventListener('click', openBarAbout);

  /* Number pad for a bar count, in tenths */
  let bpBuf = '0'; let bpFresh = true; let bpWas = 0; let bpDone = null;
  function openBarPad(value, sub, done) {
    touch();
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    bpBuf = bfmt(value); bpFresh = true; bpWas = value; bpDone = done;
    $('bpSub').textContent = sub || '';
    drawBp(); openOverlay('barPadOverlay');
  }
  function drawBp() {
    $('bpValue').textContent = bpBuf;
    $('bpValue').classList.toggle('fresh', bpFresh);
    const n = clampB(parseFloat(bpBuf));
    $('bpSet').textContent = 'Set to ' + bfmt(n) + (n === 1 ? ' bottle' : ' bottles');
    $('bpHint').textContent = (bpFresh ? 'Type the count, like 1.5. ' : '') + 'It was ' + bfmt(bpWas) + '.';
  }
  $('bpKeys').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-b]');
    if (!b) return;
    touch();
    const k = b.dataset.b;
    if (k === 'back') bpBuf = bpFresh ? '0' : (bpBuf.slice(0, -1) || '0');
    else if (k === '.') { if (bpFresh) bpBuf = '0.'; else if (!bpBuf.includes('.')) bpBuf += '.'; }
    else if (bpFresh || bpBuf === '0') bpBuf = k;
    else if (bpBuf.includes('.')) { if (bpBuf.split('.')[1].length < 1) bpBuf += k; }
    else if (bpBuf.length < 4) bpBuf += k;
    bpFresh = false;
    drawBp();
  });
  $('bpSet').addEventListener('click', () => {
    touch();
    const v = clampB(parseFloat(bpBuf));
    closeOverlay('barPadOverlay');
    if (bpDone) bpDone(v);
  });

  /* Bar: low inventory (under half a bottle) */
  let blFilter = 'all';
  function openBarLow() { blFilter = 'all'; renderBarLow(); openOverlay('barLowOverlay'); $('blList').scrollTop = 0; }
  function renderBarLow() {
    const low = barView().filter((i) => i.count < barLow());
    const out = low.filter((i) => i.count <= 0).length;
    const types = [...new Set(low.map((i) => i.type).filter(Boolean))].sort((a, b) => a.localeCompare(b));
    const opts = [['all', 'All ' + low.length], ['under', 'Under half ' + (low.length - out)], ['out', 'Out ' + out]].concat(types.map((t) => ['type:' + t, t]));
    if (!opts.some(([k]) => k === blFilter)) blFilter = 'all';
    chips($('blFilters'), opts, blFilter, (k) => { blFilter = k; renderBarLow(); });
    $('blSub').textContent = low.length
      ? low.length + (low.length === 1 ? ' item is' : ' items are') + ' under half a bottle. Tap one to open it.' + (connected() ? '' : ' (demo)')
      : 'Every bar item has half a bottle or more.';
    const list = low.filter((i) => blFilter === 'under' ? i.count > 0 : blFilter === 'out' ? i.count <= 0 : blFilter.startsWith('type:') ? i.type === blFilter.slice(5) : true)
      .sort((a, b) => (a.count - b.count) || byName(a, b));
    const box = $('blList'); box.textContent = '';
    if (!list.length) { box.append(el('div', 'noresult', low.length ? 'None in this group.' : 'Nothing is low right now.')); return; }
    for (const it of list) { const r = barRow(it, { room: true }); r.addEventListener('click', () => showBarOnMain(it, 'barLowOverlay')); box.append(r); }
  }

  /* Bar: recently used, from the sheet's Bar Log plus this tablet's waiting changes. Undone changes are left out. */
  const STAFF_VERBS = ['Bottle finished', 'Took 1 bottle', 'Down 0.1', 'Up 0.1'];
  function barEntries() {
    const src = connected() ? ((S.bar && S.bar.recent) || []) : S.barDemoLog;
    const ev = src.filter((e) => e && e.at > 0).map((e) => Object.assign({}, e, { pending: false }));
    if (connected()) {
      for (const op of S.queue) {
        if (op.list !== 'bar') continue;
        ev.push(Object.assign(barEntry(op), { pending: true }));
      }
    }
    ev.sort((a, b) => a.at - b.at);
    const out = [];
    for (const e of ev) {
      if (e.verb === 'Undo') {
        for (let i = out.length - 1; i >= 0; i--) if (bkey(out[i].item) === bkey(e.item) && bkey(out[i].ver) === bkey(e.ver) && bkey(out[i].place) === bkey(e.place) && Math.abs(out[i].delta + e.delta) < 0.05) { out.splice(i, 1); break; }
        continue;
      }
      out.push(e);
    }
    return out.reverse();
  }
  function openBarSold() { renderBarSold(); openOverlay('barSoldOverlay'); $('bsList').scrollTop = 0; }
  function renderBarSold() {
    const list = barEntries();
    const tk = dayKey(Date.now()); const weekAgo = Date.now() - 7 * 864e5;
    const used = (f) => r1(-list.filter((e) => STAFF_VERBS.includes(e.verb) && f(e)).reduce((n, e) => n + (Number(e.delta) || 0), 0));
    const stats = [
      [String(list.filter((e) => e.verb === 'Bottle finished' && dayKey(e.at) === tk).length), 'bottles finished today'],
      [bfmt(Math.max(0, used((e) => dayKey(e.at) === tk))), 'bottles used today'],
      [bfmt(Math.max(0, used((e) => e.at >= weekAgo))), 'used in the last 7 days'],
      [String(list.filter((e) => e.verb === 'Count set' && dayKey(e.at) === tk).length), 'counts set today']
    ];
    const sb = $('bsStats'); sb.textContent = '';
    for (const [n, label] of stats) { const d = el('div', 'stat'); d.append(el('b', '', n), el('span', '', label)); sb.append(d); }
    $('bsSub').textContent = connected() ? 'From the sheet\'s Bar Log, newest first. Undone changes are left out.' : 'Demo: changes made on this tablet, newest first.';
    const box = $('bsList'); box.textContent = '';
    if (!list.length) { box.append(el('div', 'noresult', 'Nothing used yet. Changes show here as soon as they are made.')); return; }
    let day = '';
    const view = barView();
    for (const e of list) {
      const k = dayKey(e.at);
      if (k !== day) { day = k; box.append(el('div', 'day', dayLabel(e.at))); }
      const it = findBar(e.item, e.ver || '', view);
      const r = el('button', 'result'); r.type = 'button'; r.setAttribute('role', 'listitem');
      const nm = el('span', 'rname', barTitle({ name: e.item, ver: e.ver }));
      nm.append(el('small', '', [e.verb, /^Moved /.test(e.verb) ? '' : e.place, e.device].filter(Boolean).join(' · ')));
      const d = Number(e.delta) || 0;
      const change = d ? (d > 0 ? '+' : '−') + bfmt(Math.abs(d)) : '';
      r.append(el('span', 'rtime', clock(e.at)), nm, el('span', 'rcount', [change, e.after != null && e.after !== '' ? 'now ' + bfmt(e.after) : ''].filter(Boolean).join(' · ')));
      if (e.pending) r.append(el('span', 'tag wait', 'Waiting to save'));
      if (it) r.addEventListener('click', () => showBarOnMain(it, 'barSoldOverlay'));
      box.append(r);
    }
  }

  /* Bar: inventory management. Add items, set counts and details, add a year or variety, remove (the row is deleted). */
  const BI = { filter: 'all', type: '', q: '', sel: '', ver: '', of: null, added: '', mode: 'none', places: [{ room: '', count: 0, base: 0, was: null }], at: 0, drop: [], kind: '', was: {}, msg: '', bad: false, removed: null };
  const BI_EMPTY_TEXT = $('biEmpty').querySelector('p').textContent;
  const biItem = () => (BI.mode === 'edit' ? findBar(BI.sel, BI.ver) : null);
  const oneSpace = (t) => t.replace(/\s+/g, ' ').trim();
  function openBarInv() {
    BI.filter = 'all'; BI.type = ''; BI.q = ''; $('biSearch').value = '';
    BI.mode = 'none'; BI.sel = ''; BI.msg = ''; BI.removed = null; showBiRemoved();
    $('biEmpty').querySelector('p').textContent = BI_EMPTY_TEXT;
    openOverlay('barInvOverlay');
    showBiForm(); renderBiList();
    if (S.problem) { biNotice(S.problem, true); clearProblem(); }
    $('biItems').scrollTop = 0;
  }
  function renderBiList() {
    const t = barTotals(); const all = barView(); const types = barUsed('type');
    $('biSub').textContent = t.all + ' items · ' + bfmt(t.bottles) + ' bottles on hand · ' + t.out + ' out' + (connected() ? '' : ' · Demo') +
      (S.settings.pinHash ? '' : ' · Tip: set a manager PIN');
    const opts = [['all', 'All'], ['in', 'In stock'], ['low', 'Under half'], ['out', 'Out']];
    if (all.some((i) => i.notes)) opts.push(['notes', 'Has a note']);
    if (all.some((i) => i.price) && all.some((i) => !i.price)) opts.push(['noprice', 'No price']);
    if (!opts.some(([k]) => k === BI.filter)) BI.filter = 'all';
    chips($('biFilters'), opts, BI.filter, (k) => { BI.filter = k; renderBiList(); });
    if (BI.type && BI.type !== NO_TYPE && !types.includes(BI.type)) BI.type = '';
    if (types.length) {
      const c = el('button', 'fchip', BI.type || 'Type…'); c.type = 'button'; c.id = 'biTypeFilter'; c.setAttribute('aria-pressed', String(!!BI.type));
      c.addEventListener('click', () => openBarPick({ title: 'Show bar items by type', sub: '', names: types, none: NO_TYPE, all: 'All types', now: BI.type, pick: (v) => { BI.type = v; renderBiList(); $('biItems').scrollTop = 0; } }));
      $('biFilters').append(c);
    } else BI.type = '';
    const terms = BI.q.toLowerCase().split(/\s+/).filter(Boolean);
    const list = all.filter((i) => {
      if (BI.filter === 'in' && i.count <= 0) return false;
      if (BI.filter === 'low' && !(i.count > 0 && i.count < barLow())) return false;
      if (BI.filter === 'out' && i.count > 0) return false;
      if (BI.filter === 'notes' && !i.notes) return false;
      if (BI.filter === 'noprice' && i.price) return false;
      if (BI.type && (i.type || NO_TYPE) !== BI.type) return false;
      return terms.every((x) => barHay(i).includes(x));
    }).sort(byName);
    const box = $('biItems'); const keep = box.scrollTop; box.textContent = '';
    if (!list.length) { box.append(el('div', 'noresult', all.length ? 'No bar item matches.' : 'No bar items yet. Tap Add an item.')); return; }
    for (const it of list) {
      const r = barRow(it, { room: true, note: true });
      if (BI.mode === 'edit' && isBarRow(it, BI.sel, BI.ver)) r.classList.add('sel');
      r.addEventListener('click', () => selectBi(it));
      box.append(r);
    }
    box.scrollTop = keep;
  }
  function setBiMsg(t, bad) { const m = $('biMsg'); m.textContent = t || ''; m.classList.toggle('bad', !!bad); }
  function biNotice(t, bad) {
    if ($('barInvOverlay').hidden) return;
    if (BI.mode === 'edit' && !biItem()) { BI.mode = 'none'; BI.sel = ''; showBiForm(); }
    if (!$('biForm').hidden) setBiMsg(t, bad); else $('biEmpty').querySelector('p').textContent = t;
  }
  const biKicker = (it) => 'Bar item' + (barVer(it) ? ' · ' + it.ver : '') + (it.pending ? ' · waiting to save' : '');
  // The places being edited: "was" is the name in the sheet (null for a new one), "base" the count it had. BI.at is the open one.
  const biSpot = () => BI.places[BI.at];
  const spotRows = (it) => it.places.map((p) => ({ room: p.room, was: p.room, count: p.count, base: p.count }));
  function showBiForm(at) {
    const adding = BI.mode === 'add';
    const it = biItem();
    if (BI.mode === 'edit' && !it) BI.mode = 'none';
    $('biEmpty').hidden = BI.mode !== 'none';
    $('biForm').hidden = BI.mode === 'none';
    if (BI.mode === 'none') return;
    const of = adding && BI.of ? BI.of : null; // another year or variety of this item: the shared details are filled in
    const src = it || of || {};
    $('biKicker').textContent = adding ? (of ? 'Add a year or variety of ' + of.name : 'Add a new bar item') : biKicker(it);
    $('biAdded').textContent = adding ? BI.added : ''; $('biAdded').hidden = !$('biAdded').textContent;
    $('biName').value = src.name || '';
    $('biVer').value = it ? barVer(it) : '';
    $('biPrice').value = it ? priceField(it) : '';
    $('biNote').value = it ? it.notes || '' : '';
    BI.kind = src.type || '';
    BI.was = it ? { name: it.name, ver: barVer(it), price: priceField(it), notes: it.notes || '', type: BI.kind } : {};
    BI.places = it ? spotRows(it) : [{ room: src.room || '', was: null, count: 1, base: 0 }];
    BI.at = Math.min(at || 0, BI.places.length - 1); BI.drop = [];
    $('biSave').textContent = adding ? (of ? 'Add this one' : 'Add item') : 'Save changes';
    $('biMore').hidden = adding;
    $('biConfirm').hidden = true; $('biActions').hidden = false;
    ['biVer', 'biType', 'biRoom', 'biPrice', 'biNote', 'biAddVer'].forEach((id) => { $(id).disabled = detailsBlocked(); });
    drawBiPicks(); drawBiPlace();
    setBiMsg(BI.msg, BI.bad); BI.msg = ''; BI.bad = false;
    markClean('bar');
  }
  // After a save, or a change made on another tablet or in the sheet: each box follows, unless someone is changing it.
  function refreshBiForm() {
    const it = biItem();
    if (!it) return;
    $('biKicker').textContent = biKicker(it);
    const fresh = spotRows(it);
    if (!BI.drop.length && BI.places.every((p) => p.was != null && p.room === p.was) && fresh.map((p) => p.room).join('|') !== BI.places.map((p) => p.was).join('|')) {
      // Its locations were changed elsewhere, and nobody is changing them here. A count being typed stays.
      const open = biSpot().was;
      for (const p of fresh) { const o = BI.places.find((x) => bkey(x.was) === bkey(p.was)); if (o && o.count !== o.base) p.count = o.count; }
      BI.places = fresh; BI.at = Math.max(0, fresh.findIndex((p) => bkey(p.was) === bkey(open)));
    } else {
      for (const p of BI.places) { const now = fresh.find((x) => p.was != null && bkey(x.was) === bkey(p.was)); if (now && now.count !== p.base) { if (p.count === p.base) p.count = now.count; p.base = now.count; } }
    }
    for (const [id, f, now] of [['biPrice', 'price', priceField(it)], ['biNote', 'notes', it.notes || '']]) {
      if (now !== BI.was[f] && cleanNote($(id).value) === cleanNote(BI.was[f])) { $(id).value = now; BI.was[f] = now; }
    }
    if ((it.type || '') !== BI.was.type && BI.kind === BI.was.type) BI.kind = BI.was.type = it.type || '';
    ['biVer', 'biType', 'biRoom', 'biPrice', 'biNote', 'biAddVer'].forEach((id) => { $(id).disabled = detailsBlocked(); });
    drawBiPicks(); drawBiPlace();
  }
  // The open place: its name in the Location box and its count.
  function drawBiPlace() {
    if (oneSpace($('biRoom').value) !== biSpot().room || BI.at !== drawBiPlace.at) $('biRoom').value = biSpot().room;
    drawBiPlace.at = BI.at;
    drawBiRooms(); drawBiCount();
  }
  function drawBiCount() {
    const p = biSpot(); const many = BI.places.length > 1;
    $('biCount').textContent = bfmt(p.count);
    const changed = BI.mode === 'edit' && p.count !== p.base;
    $('biCount').classList.toggle('changed', changed);
    $('biCountLabel').textContent = many ? 'Bottles at ' + (p.room || 'the new location') : 'Bottles on hand';
    const gone = BI.drop.length ? ' Saving takes ' + BI.drop.map((d) => (d.was || 'the first location') + ' (' + bfmt(d.base) + ')').join(' and ') + ' off.' : '';
    $('biCountNote').textContent = many || gone ? BI.places.map((x) => (x.room || 'New') + ' ' + bfmt(x.count)).join(' + ') + (many ? ' = ' + bfmt(spotSum(BI.places)) + ' in all.' : '.') + gone
      : BI.mode === 'add' ? 'Bottles going on the shelf now, in tenths: 1.5 is one full and one half full.'
        : changed ? 'Was ' + bfmt(p.base) + '. Saving makes the Count ' + bfmt(p.count) + '.' : '';
    $('biCountNote').hidden = !$('biCountNote').textContent;
  }
  $('biName').addEventListener('input', touch);
  function drawBiPicks() {
    $('biType').textContent = BI.kind || 'Pick a type'; $('biType').classList.toggle('none', !BI.kind);
  }
  const biPlaceAdd = $('biPlaceAdd');
  function drawBiRooms() {
    const box = $('biRooms'); const keep = box.scrollLeft; box.textContent = '';
    const cur = biSpot().room; const many = BI.places.length > 1;
    const others = BI.places.filter((p, i) => i !== BI.at).map((p) => bkey(p.room));
    // In more than one place: a button for each, on a line of their own. The box and the count below go with the picked one.
    const line = $('biPlaces'); line.hidden = !many;
    chips(line, many ? BI.places.map((p, i) => [i, (p.room || 'New location') + ' ' + bfmt(p.count)]) : [], BI.at, (i) => { BI.at = i; drawBiPlace(); });
    (many ? line : box.parentNode).append(biPlaceAdd);
    chips(box, barUsed('room').filter((r) => !others.includes(bkey(r))).map((r) => [r, r]), cur, (r) => { biSpot().room = r === cur ? '' : r; drawBiPlace(); });
    biPlaceAdd.hidden = placesBlocked() || detailsBlocked() || BI.places.length >= 6;
    $('biPlaceDrop').hidden = !many;
    box.querySelectorAll('button').forEach((b) => { b.disabled = detailsBlocked(); });
    box.scrollLeft = keep;
    const on = box.querySelector('[aria-pressed=true]'); // keep the picked one in view
    if (on && on.offsetLeft + on.offsetWidth > box.offsetLeft + box.clientWidth + box.scrollLeft) box.scrollLeft = on.offsetLeft + on.offsetWidth - box.offsetLeft - box.clientWidth;
  }
  $('biRoom').addEventListener('input', () => { touch(); biSpot().room = oneSpace($('biRoom').value); drawBiRooms(); drawBiCount(); });
  biPlaceAdd.addEventListener('click', () => { touch(); BI.places.push({ room: '', was: null, count: 1, base: 0 }); BI.at = BI.places.length - 1; drawBiPlace(); setBiMsg(''); });
  $('biPlaceDrop').addEventListener('click', () => {
    touch();
    const [p] = BI.places.splice(BI.at, 1);
    if (p.was != null) BI.drop.push(p);
    BI.at = 0; drawBiPlace(); setBiMsg('');
  });

  /* Type: picked from a list, or typed new. Uses the wine's country screen. */
  let barPick = null;
  function openBarPick(p) {
    touch(); countryFor = 'bar'; barPick = p;
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    $('countryTitle').textContent = p.title; $('countrySub').textContent = p.sub;
    const box = $('countryList'); box.textContent = '';
    const now = p.now || (p.all ? '' : p.none);
    for (const [value, label] of (p.all ? [['', p.all]] : []).concat(p.names.map((n) => [n, n]), [[p.none, p.none]])) {
      const c = el('button', 'country', label); c.type = 'button'; c.setAttribute('aria-pressed', String(value === now));
      c.addEventListener('click', () => { touch(); closeOverlay('countryOverlay'); p.pick(value === p.none && !p.all ? '' : value); });
      box.append(c);
    }
    $('countryNew').hidden = !p.fresh; $('countryNew').textContent = '+ ' + (p.fresh || '');
    openOverlay('countryOverlay'); box.scrollTop = 0;
  }
  function barPickNew() {
    const p = barPick;
    openNew(p.fresh, p.sub, 'It joins the list once the item is saved.', (v) => { p.pick(spelled(v, p.names)); closeOverlay('countryOverlay'); });
  }
  const biTitle = () => [oneSpace($('biName').value) || 'New bar item', oneSpace($('biVer').value)].filter(Boolean).join(' ');
  const listed = (base, field, now) => [...new Set([...base, ...barUsed(field), ...(now ? [now] : [])])].sort((a, b) => a.localeCompare(b));
  $('biType').addEventListener('click', () => openBarPick({ title: 'Type', sub: biTitle(), names: listed(BAR_TYPES, 'type', BI.kind), none: NO_TYPE, now: BI.kind, fresh: 'New type', pick: (v) => { BI.kind = v; drawBiPicks(); } }));

  function selectBi(it) { touch(); BI.mode = 'edit'; BI.sel = it.name; BI.ver = barVer(it); BI.removed = null; showBiRemoved(); showBiForm(); renderBiList(); }
  function startBiAdd(of, added) {
    touch(); BI.mode = 'add'; BI.added = added || ''; BI.sel = ''; BI.of = of; BI.removed = null; showBiRemoved(); showBiForm(); renderBiList();
    setTimeout(() => $(of ? 'biVer' : 'biName').focus(), 60);
  }
  $('biAddBtn').addEventListener('click', () => startBiAdd(null));
  $('biAddVer').addEventListener('click', () => { const it = biItem(); if (it) startBiAdd(it); });
  $('biCancel').addEventListener('click', () => { BI.mode = 'none'; BI.sel = ''; showBiForm(); renderBiList(); });
  $('biShow').addEventListener('click', () => { const it = biItem(); if (it) showBarOnMain(it, 'barInvOverlay'); });
  $('biSearch').addEventListener('input', (e) => { touch(); BI.q = e.target.value; renderBiList(); });
  $('biStepper').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-bstep]');
    if (!b) return;
    touch();
    biSpot().count = clampB(biSpot().count + Number(b.dataset.bstep));
    drawBiPlace();
  });
  const biPad = () => openBarPad(biSpot().count, biTitle() + (BI.places.length > 1 ? ' · ' + (biSpot().room || 'New location') : ''), (v) => { biSpot().count = v; drawBiPlace(); });
  $('biCount').addEventListener('click', biPad);
  $('biCountPad').addEventListener('click', biPad);
  function showBiRemoved() {
    const r = BI.removed;
    $('biRemoved').hidden = !r;
    if (r) $('biRemovedText').textContent = 'Removed ' + barTitle(r) + '. ' + savedWhere();
  }
  $('biRemove').addEventListener('click', () => {
    touch();
    const it = biItem();
    if (!it) return;
    $('biConfirmText').textContent = 'Remove ' + barTitle(it) + ' from the bar list? Its row is deleted from the Bar Inventory tab.' +
      (it.count > 0 ? ' The count still shows ' + bfmt(it.count) + (it.count === 1 ? ' bottle.' : ' bottles.') : '');
    $('biActions').hidden = true; $('biConfirm').hidden = false; setBiMsg('');
    $('biConfirm').scrollIntoView({ block: 'nearest' });
  });
  $('biRemoveNo').addEventListener('click', () => { touch(); $('biConfirm').hidden = true; $('biActions').hidden = false; });
  $('biRemoveYes').addEventListener('click', () => {
    touch();
    const it = biItem();
    if (!it) return;
    BI.removed = it;
    barApply({ type: 'remove', item: it.name, ver: barVer(it), verb: 'Removed', change: 0, after: it.count });
    if (bkey(S.barSel) === bkey(it.name)) { S.barSel = ''; S.barVer = null; S.barLast = null; }
    BI.mode = 'none'; BI.sel = '';
    showBiForm(); renderBiList(); showBiRemoved(); render();
  });
  // Every detail that is filled in, as the script takes it for a new item.
  const barDetails = (d) => { const out = {}; for (const [k, v] of Object.entries(d)) if (v) out[k] = v; return out; };
  $('biUndoRemove').addEventListener('click', () => {
    touch();
    const r = BI.removed;
    if (!r) return;
    if (findBar(r.name, barVer(r))) { $('biRemovedText').textContent = barTitle(r) + ' is on the list again already.'; return; }
    barApply(Object.assign({ type: 'add', name: r.name, value: r.places[0].count, verb: 'Added', change: r.count, after: r.count }, r.places.length > 1 ? { more: r.places.slice(1) } : {},
      barDetails({ ver: r.ver, kind: r.type, room: r.room, price: r.price, note: r.notes })));
    BI.removed = null; showBiRemoved();
    BI.mode = 'edit'; BI.sel = r.name; BI.ver = barVer(r); BI.msg = 'Brought back ' + barTitle(r) + '. ' + savedWhere();
    showBiForm(); renderBiList(); render();
  });
  $('biForm').addEventListener('submit', (e) => {
    e.preventDefault(); touch();
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    if (doneAdding(BI, 'bar', 'biAdded')) return;
    const name = oneSpace($('biName').value); const ver = oneSpace($('biVer').value);
    const rooms = barUsed('room');
    const spots = BI.places.map((p) => Object.assign({}, p, { room: spelled(p.room, p.was ? [p.was, ...rooms] : rooms) })); const room = spots[0].room;
    const price = readPrice($('biPrice').value); const note = cleanNote($('biNote').value);
    if (!name) { setBiMsg(BI.mode === 'add' ? 'Type the item\'s name.' : 'The item needs a name.', true); return; }
    if (price === null) { setBiMsg('Type the price as a number, like 12 or 14.50.', true); return; }
    const odd = spots.length > 1 ? spots.findIndex((p, i) => !p.room || spots.some((q, k) => k < i && bkey(q.room) === bkey(p.room))) : -1;
    if (odd >= 0) { BI.at = odd; drawBiPlace(); setBiMsg(spots[odd].room ? spots[odd].room + ' is on this item twice.' : 'Tap or type the location\'s name.', true); return; }
    const view = barView();
    if (BI.mode === 'add') {
      const other = findBar(name, ver, view);
      if (other) { setBiMsg(barTitle(other) + ' is already on the bar list.' + (placesBlocked() ? '' : ' Kept in another place too? Open it and tap + Location.') + (ver ? '' : ' Or type a year or variety to add another one.'), true); return; }
      const kin = findBar(name, null, view); // another year or variety takes the item's spelling
      const as = kin ? kin.name : name;
      barApply(Object.assign({ type: 'add', name: as, value: spots[0].count, verb: 'Added', change: spotSum(spots), after: spotSum(spots) },
        spots.length > 1 ? { more: spots.slice(1).map((p) => ({ room: p.room, count: p.count })) } : {},
        barDetails({ ver, kind: BI.kind, room, price, note })));
      if (!BI.of) { // on to the next item: a blank page, with the one just saved named on top
        render();
        startBiAdd(null, addedNote(barTitle({ name: as, ver }), bfmt(spotSum(spots))));
        return;
      }
      BI.mode = 'edit'; BI.sel = as; BI.ver = ver; BI.of = null;
      BI.msg = 'Added ' + barTitle({ name: as, ver }) + '. ' + (kin ? 'Staff now pick which one they use. ' : '') + savedWhere();
      showBiForm(); renderBiList(); render();
      return;
    }
    const it = biItem();
    if (!it) return;
    const edit = {};
    if (name !== it.name) edit.name = name;
    if (!detailsBlocked()) {
      if (ver !== barVer(it)) edit.newVer = ver;
      if (BI.kind !== (it.type || '')) edit.kind = BI.kind;
      if (spots.length === 1 && it.places.length === 1 && !BI.drop.length) { if (room !== (it.room || '')) edit.room = room; }
      else if (BI.drop.length || spots.some((p) => p.was == null || p.room !== p.was)) {
        edit.places = spots.map((p) => ({ was: p.was, room: p.room, value: p.count }));
        if (BI.drop.length) edit.drop = BI.drop.map((p) => p.was);
      }
      if (price !== (Number(it.price) || '')) edit.price = price;
      if (note !== cleanNote(it.notes)) edit.note = note;
    } else if (edit.name) { setBiMsg('The Google script needs its update before names can change here.', true); return; }
    if ((edit.name != null || edit.newVer != null) && view.some((i) => isBarRow(i, name, ver) && !isBarRow(i, it.name, barVer(it)))) {
      setBiMsg(barTitle({ name, ver }) + ' is already on the bar list.', true); return;
    }
    // Counts of the places the sheet has already. A new place carries its own count.
    const counts = spots.map((p) => ({ p, now: p.was == null ? null : it.places.find((x) => bkey(x.room) === bkey(p.was)) })).filter((x) => x.now && x.now.count !== x.p.count);
    if (!Object.keys(edit).length && !counts.length) { setBiMsg('Nothing changed.', false); return; }
    const oldVer = barVer(it);
    if (Object.keys(edit).length) {
      barApply(Object.assign({ type: 'edit', item: it.name, ver: oldVer, verb: 'Changed details', change: 0, after: it.count }, edit));
      // The bar screen stays on this row, and its Undo too. Another year or variety keeps its own name.
      const wasIt = (n, v) => isBarRow({ name: n, ver: v }, it.name, oldVer);
      if (S.barVer == null ? bkey(S.barSel) === bkey(it.name) && !findBar(it.name) : wasIt(S.barSel, S.barVer)) { S.barSel = name; if (S.barVer != null) S.barVer = ver; }
      if (S.barLast && wasIt(S.barLast.item, S.barLast.ver)) { S.barLast.item = name; S.barLast.ver = ver; }
    }
    for (const { p, now } of counts) barApply(Object.assign({ type: 'set', item: name, ver, value: p.count, verb: 'Count set', change: r1(p.count - now.count), after: p.count }, spots.length > 1 ? { place: p.room } : {}));
    BI.sel = name; BI.ver = ver;
    BI.msg = 'Saved. ' + savedWhere();
    showBiForm(BI.at); renderBiList(); render();
  });

  /* Inventory management: one screen with a Wine side and a Bar side. Each side keeps its place, and
     anything half typed, until the screen is closed. */
  const SIDES = {
    wine: { overlay: 'invOverlay', form: 'invForm', open: openInventory, notice: invNotice, state: () => [INV.mode, INV.count, INV.pick, INV.section], clean: '' },
    bar: { overlay: 'barInvOverlay', form: 'biForm', open: openBarInv, notice: biNotice, state: () => [BI.mode, BI.places.map((p) => [p.room, p.count]), BI.kind], clean: '' }
  };
  const visited = new Set(); // the sides opened since the screen was opened
  const formNow = (side) => JSON.stringify([SIDES[side].state(), [...$(SIDES[side].form).querySelectorAll('input,textarea')].filter((x) => x.id !== 'biRoom').map((x) => x.value)]); // biRoom shows one of the places above
  function markClean(side) { SIDES[side].clean = formNow(side); }
  const unsaved = (side) => visited.has(side) && !$(SIDES[side].form).hidden && formNow(side) !== SIDES[side].clean;
  // Fresh details from the sheet are not something a manager typed.
  function keepClean(side, refresh) { const typed = unsaved(side); refresh(); if (!typed) markClean(side); }
  function drawInvTabs() {
    const onBar = !$('barInvOverlay').hidden;
    if (!onBar && $('invOverlay').hidden) return;
    const show = onBar || (barLive() && !S.bar.error);
    document.querySelectorAll('.inv-switch').forEach((box) => { box.hidden = !show; });
    document.querySelectorAll('.inv-tab').forEach((b) => {
      const on = (b.dataset.side === 'bar') === onBar;
      b.setAttribute('aria-selected', String(on));
      b.querySelector('small').hidden = on || !unsaved(b.dataset.side);
    });
  }
  function startInv(side, then) { visited.clear(); visited.add(side); SIDES[side].open(then); drawInvTabs(); }
  function switchInv(side) {
    touch();
    if (!$(SIDES[side].overlay).hidden) return;
    closeOverlay(SIDES[side === 'bar' ? 'wine' : 'bar'].overlay);
    if (!visited.has(side)) { visited.add(side); SIDES[side].open(); drawInvTabs(); return; }
    openOverlay(SIDES[side].overlay);
    refreshPanels();
    if (S.problem) { SIDES[side].notice(S.problem, true); clearProblem(); }
  }
  document.querySelectorAll('.inv-tab').forEach((b) => b.addEventListener('click', () => switchInv(b.dataset.side)));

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
    S.wines = demoWines(); save('wines', S.wines);
    S.meta = null; save('meta', null);
    S.recent = []; save('recent', S.recent);
    S.bar = demoBar(); save('bar', S.bar);
    S.bin = ''; S.last = null; S.barSel = ''; S.barVer = null; S.barLast = null;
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
      S.bar = res.bar || { live: false };
      save('wines', S.wines); save('meta', S.meta); save('queue', S.queue); save('recent', S.recent); save('bar', S.bar);
      S.bin = ''; S.last = null; S.barSel = ''; S.barVer = null; S.barLast = null;
      setSync('ok'); render();
      $('fileText').textContent = 'Connected to ' + S.meta.name;
      $('demoBtn').hidden = false;
      $('settingsStatus').textContent = 'Connected. Found ' + res.wines.length + ' wines on "' + res.sheet + '"; the tablet changes column ' + res.column + ' (Current Inventory) only.' + sheetNotes(S.meta) +
        (barLive() ? (S.bar.error ? ' Bar: ' + S.bar.error : ' Bar: ' + S.bar.items.length + ' items on "' + S.bar.sheet + '", column ' + S.bar.column + '.') : ' The Bar tab is not switched on yet.');
    } catch (e) {
      S.settings.linked = false; save('settings', S.settings);
      $('settingsStatus').textContent = 'Could not connect: ' + explain(e);
    }
  });

  /* ---------- Google Sheet connection ---------- */
  // Inside the Google Sheet's own web app the tablet calls the script directly (google.script.run).
  // Hosted anywhere else it posts to the script's web app address instead.
  // A sync that gets no answer is given up after this long, so a stuck connection can't block every later sync.
  // It is well above the 20 seconds the script may wait for its lock.
  const SYNC_TIMEOUT_MS = 45000;
  function timedOutError() { const e = new Error('The sheet did not answer in time'); e.transport = true; return e; }
  function server(fn, extra) {
    const body = Object.assign({ fn, key: S.settings.key }, extra || {});
    if (window.__FAKE_SERVER__) return window.__FAKE_SERVER__(body).then(checkRes);
    if (IN_SHEETS) {
      // google.script.run can't be stopped, so a timer gives up instead, and an answer that comes after it is ignored.
      return new Promise((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => { settled = true; reject(timedOutError()); }, SYNC_TIMEOUT_MS);
        const late = () => { if (settled) return true; settled = true; clearTimeout(timer); return false; };
        try {
          window.google.script.run
            .withSuccessHandler((res) => { if (!late()) resolve(res); })
            .withFailureHandler((err) => { if (late()) return; const e = new Error((err && err.message) || String(err)); e.transport = true; reject(e); })[fn === 'apply' ? 'apiApply' : 'apiList'](body);
        } catch (err) { if (!late()) reject(err); }
      }).then(checkRes);
    }
    // The time limit covers both the request and reading the reply's body.
    const ctl = typeof AbortController === 'function' ? new AbortController() : null;
    let timedOut = false; let timer = null;
    const giveUp = new Promise((_, reject) => {
      timer = setTimeout(() => { timedOut = true; if (ctl) ctl.abort(); reject(timedOutError()); }, SYNC_TIMEOUT_MS);
    });
    const opts = { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) };
    if (ctl) opts.signal = ctl.signal;
    const call = fetch(S.settings.scriptUrl, opts)
      .catch(() => { const e = new Error(timedOut ? 'The sheet did not answer in time' : 'No connection'); e.transport = true; throw e; })
      .then((r) => {
        if (!r.ok) { const e = new Error('HTTP ' + r.status); e.status = r.status; throw e; }
        return r.json().catch((err) => {
          if (!timedOut && !(err && err.name === 'AbortError')) throw err;
          const e = new Error('The sheet did not answer in time'); e.transport = true; throw e;
        });
      });
    call.catch(() => {}); // a reply that fails after the time limit is already given up on
    return Promise.race([call, giveUp]).then(checkRes).finally(() => { clearTimeout(timer); });
  }
  function checkRes(res) {
    if (res && res.ok) return res;
    const msg = String((res && res.error) || 'No answer from the sheet');
    const m = /^([A-Z]+):\s*/.exec(msg);
    const e = new Error(m ? msg.slice(m[0].length) : msg); e.code = m ? m[1] : ''; throw e;
  }
  const metaFrom = (res) => ({ name: res.name || 'the sheet', sheet: res.sheet, column: res.column, retired: res.retired || 0, dupes: res.dupes || [], canRoom: res.canRoom !== false, canNotes: !!res.canNotes, canCountry: !!res.canCountry, canPrice: !!res.canPrice, canRegion: !!res.canRegion, canSection: !!res.canSection, sections: Array.isArray(res.sections) ? res.sections : [], vinCol: !!res.vinCol });
  // What goes to the script for each waiting change.
  function wireOp(o) {
    if (o.list === 'bar') {
      const b = { id: o.id, list: 'bar', type: o.type, verb: o.verb, at: o.at, device: S.settings.device };
      ['item', 'ver', 'name', 'newVer', 'kind', 'room', 'price', 'note', 'delta', 'value', 'place', 'from', 'fresh', 'places', 'drop', 'more'].forEach((k) => { if (o[k] != null) b[k] = o[k]; });
      return b;
    }
    const out = { id: o.id, bin: o.bin, verb: o.verb, at: o.at, device: S.settings.device };
    if (o.vin != null && o.type !== 'add') out.vin = o.vin;
    if (o.only) out.only = true;
    if (o.type === 'set') Object.assign(out, { type: 'set', value: o.value });
    else if (o.type === 'add') Object.assign(out, { type: 'add', name: o.name, room: o.room || '', value: o.value }, o.country ? { country: o.country } : {}, o.region ? { region: o.region } : {}, o.section ? { section: o.section } : {}, o.price ? { price: o.price } : {}, o.note ? { note: o.note } : {});
    else if (o.type === 'edit') { out.type = 'edit'; if (o.name != null) out.name = o.name; if (o.room != null) out.room = o.room; if (o.from) out.from = o.from; if (o.priceOk) out.priceOk = o.priceOk; if (o.country != null) out.country = o.country; if (o.region != null) out.region = o.region; if (o.section != null) out.section = o.section; if (o.price != null) out.price = o.price; if (o.note != null) out.note = o.note; }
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
      if (res.bar) S.bar = res.bar;
      overlayPending();
      save('queue', S.queue); save('wines', S.wines); save('meta', S.meta); save('recent', S.recent); save('bar', S.bar);
      // A change the sheet refused stays on screen until a manager sees it (settings or inventory management).
      const lostWine = lost.filter((o) => o.list !== 'bar'); const lostBar = lost.filter((o) => o.list === 'bar');
      const refused = rejected.map((r) => r.why)
        .concat(lostWine.length ? ['Bottle ' + [...new Set(lostWine.map((o) => o.bin))].join(', ') + ' is no longer in the sheet.'] : [])
        .concat(lostBar.length ? [[...new Set(lostBar.map((o) => barTitle({ name: o.item, ver: o.ver })))].join(', ') + ' is no longer on the Bar Inventory tab.'] : []);
      if (refused.length) { S.problem = 'Not saved: ' + refused.join(' '); save('problem', S.problem); invNotice(S.problem, true); biNotice(S.problem, true); }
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
  if (load('tab', 'wine') === 'bar' && barLive()) switchTab('bar');
  render();
  if (connected()) syncNow(); else setSync('demo');
  if (setupFromLink) gate();

  // Small hook for automated tests only.
  window.__wine = { S, syncNow, connected, barView };
})();

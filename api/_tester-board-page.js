/**
 * The tester board HTML.
 *
 * A leading underscore keeps Vercel from exposing this file as its own
 * endpoint; it is only imported by api/tester-board.js. Nothing here is in
 * src/ or public/, so Vite never bundles it and dist/ never contains it.
 *
 * The page ships zero data and zero secrets: it renders a passcode box and
 * fetches /api/tester-progress with the passcode held in sessionStorage only.
 */

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex, nofollow, noarchive, nosnippet, noimageindex" />
<meta name="referrer" content="no-referrer" />
<meta name="theme-color" content="#0b0f14" />
<title>Tester Board</title>
<style>
  :root {
    --bg: #0b0f14;
    --card: #121821;
    --card-2: #161e29;
    --line: #223041;
    --text: #e6edf3;
    --muted: #8b98a9;
    --ok: #2ea043;
    --ok-soft: #1b3a26;
    --warn: #d29922;
    --bad: #f85149;
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body {
    background: var(--bg);
    color: var(--text);
    font: 14px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
    -webkit-text-size-adjust: 100%;
    padding: 16px 12px 40px;
  }
  .wrap { max-width: 1100px; margin: 0 auto; }
  header.head { margin-bottom: 14px; }
  h1 { font-size: 19px; margin: 0 0 4px; letter-spacing: .2px; }
  .sub { margin: 0; color: var(--muted); font-size: 12.5px; }
  .gate {
    background: var(--card);
    border: 1px solid var(--line);
    border-radius: 14px;
    padding: 16px;
    margin-top: 12px;
  }
  .gate label { display: block; font-size: 12.5px; color: var(--muted); margin-bottom: 6px; }
  .gate input {
    width: 100%;
    padding: 12px 12px;
    font-size: 16px;
    color: var(--text);
    background: var(--card-2);
    border: 1px solid var(--line);
    border-radius: 10px;
    outline: none;
  }
  .gate input:focus { border-color: #3b82f6; }
  .gate button {
    width: 100%;
    margin-top: 10px;
    padding: 12px;
    font-size: 15px;
    font-weight: 600;
    color: #04120a;
    background: var(--ok);
    border: 0;
    border-radius: 10px;
  }
  .gate button:disabled { opacity: .6; }
  .err { color: var(--bad); font-size: 12.5px; margin: 10px 0 0; }
  .summary { display: flex; flex-wrap: wrap; gap: 8px; margin: 4px 0 12px; }
  .chip {
    background: var(--card);
    border: 1px solid var(--line);
    border-radius: 12px;
    padding: 8px 12px;
    min-width: 92px;
  }
  .chip .k { display: block; color: var(--muted); font-size: 11px; text-transform: uppercase; letter-spacing: .6px; }
  .chip .v { display: block; font-size: 18px; font-weight: 700; margin-top: 2px; }
  .chip.today { border-color: #2f6f3f; background: var(--ok-soft); }
  .toolbar { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; flex-wrap: wrap; }
  .toolbar button {
    font-size: 13px;
    padding: 9px 14px;
    border-radius: 9px;
    border: 1px solid var(--line);
    background: var(--card);
    color: var(--text);
  }
  .toolbar button.primary { background: var(--ok); border-color: var(--ok); color: #04120a; font-weight: 600; }
  .toolbar button:disabled { opacity: .5; }
  .stamp { color: var(--muted); font-size: 12px; }
  .legend { color: var(--muted); font-size: 12px; margin: 0 0 10px; }
  .legend .dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; margin: 0 4px 0 0; vertical-align: -1px; }
  .tablewrap {
    overflow-x: auto;
    border: 1px solid var(--line);
    border-radius: 12px;
    background: var(--card);
    -webkit-overflow-scrolling: touch;
  }
  table { border-collapse: separate; border-spacing: 0; width: 100%; font-size: 13px; }
  thead th {
    position: sticky;
    top: 0;
    z-index: 3;
    background: #0e141c;
    border-bottom: 1px solid var(--line);
    padding: 8px 6px;
    font-weight: 600;
    text-align: center;
    white-space: nowrap;
    font-size: 11.5px;
    color: var(--muted);
  }
  thead th .dnum { display: block; font-size: 14px; color: var(--text); }
  thead th.is-today { color: #7ee2a8; }
  thead th.is-today .dnum { color: #7ee2a8; }
  tbody th.email, thead th.first {
    position: sticky;
    left: 0;
    z-index: 2;
    background: var(--card);
    text-align: left;
    padding: 9px 10px;
    border-bottom: 1px solid var(--line);
    border-right: 1px solid var(--line);
    font-weight: 500;
    font-size: 12.5px;
    max-width: 210px;
    min-width: 130px;
    overflow-wrap: anywhere;
  }
  thead th.first { z-index: 4; background: #0e141c; }
  tbody td {
    border-bottom: 1px solid var(--line);
    padding: 6px 5px;
    text-align: center;
    vertical-align: middle;
    white-space: nowrap;
  }
  tbody tr:last-child th.email, tbody tr:last-child td { border-bottom: 0; }
  td.cell { min-width: 58px; }
  td.cell.is-today, th.email.is-today { background: rgba(46, 160, 67, .09); }
  .pills { display: flex; flex-direction: column; gap: 2px; align-items: center; }
  .pill {
    display: inline-block;
    min-width: 34px;
    padding: 1px 5px;
    border-radius: 6px;
    font-size: 11px;
    font-weight: 700;
    line-height: 16px;
    border: 1px solid var(--line);
    color: var(--muted);
  }
  .pill.ok { background: var(--ok); border-color: var(--ok); color: #04120a; }
  .pill.warn { border-color: #5a4718; color: var(--warn); }
  .mins { color: var(--muted); font-size: 10.5px; margin-top: 2px; }
  td.tot { font-size: 12.5px; color: var(--muted); min-width: 54px; }
  td.tot b { color: var(--text); font-size: 13.5px; }
  td.none { text-align: left; color: var(--warn); font-size: 12px; padding-left: 10px; }
  .status { color: var(--muted); font-size: 12.5px; margin-top: 12px; }
  .status.bad { color: var(--bad); }
  .empty { padding: 18px; color: var(--muted); font-size: 13px; }
  @media (max-width: 560px) {
    body { padding: 12px 8px 32px; }
    tbody th.email, thead th.first { max-width: 128px; min-width: 108px; font-size: 11.5px; }
    td.cell { min-width: 52px; }
    .chip { min-width: 78px; padding: 7px 10px; }
    .chip .v { font-size: 16px; }
  }
</style>
</head>
<body>
<div class="wrap">
  <header class="head">
    <h1>Tester Board</h1>
    <p class="sub" id="range">Passcode daal kar board kholo</p>
  </header>

  <section class="gate" id="gate">
    <form id="gate-form" autocomplete="off">
      <label for="passcode">Passcode</label>
      <input id="passcode" type="password" name="passcode" inputmode="text" autocomplete="off" autocapitalize="off" spellcheck="false" required />
      <button type="submit" id="gate-btn">Open board</button>
    </form>
    <p class="err" id="gate-error" hidden></p>
  </section>

  <main id="board" hidden>
    <div class="summary" id="summary"></div>
    <div class="toolbar">
      <button type="button" id="refresh" class="primary">Refresh</button>
      <span class="stamp" id="updated"></span>
      <button type="button" id="lock">Lock</button>
    </div>
    <p class="legend">
      <span class="dot" style="background:#2ea043"></span>5 / 10 hit
      &nbsp;&nbsp;<span class="dot" style="background:#2a3646"></span>pending
      &nbsp;&nbsp;|&nbsp;&nbsp;din IST (Asia/Kolkata) ke hisaab se, session ke start din par
    </p>
    <div class="tablewrap" id="tablewrap">
      <div class="empty" id="empty">Loading…</div>
      <table id="table" hidden></table>
    </div>
    <p class="status" id="status"></p>
  </main>
</div>
<script>
(function () {
  'use strict';

  var PASS_KEY = 'testerBoardPasscode';
  var gate = document.getElementById('gate');
  var gateForm = document.getElementById('gate-form');
  var gateInput = document.getElementById('passcode');
  var gateBtn = document.getElementById('gate-btn');
  var gateError = document.getElementById('gate-error');
  var board = document.getElementById('board');
  var summaryEl = document.getElementById('summary');
  var rangeEl = document.getElementById('range');
  var updatedEl = document.getElementById('updated');
  var refreshBtn = document.getElementById('refresh');
  var lockBtn = document.getElementById('lock');
  var tableEl = document.getElementById('table');
  var emptyEl = document.getElementById('empty');
  var statusEl = document.getElementById('status');

  var busy = false;

  function readPass() {
    try { return sessionStorage.getItem(PASS_KEY) || ''; } catch (e) { return ''; }
  }
  function writePass(value) {
    try {
      if (value) sessionStorage.setItem(PASS_KEY, value);
      else sessionStorage.removeItem(PASS_KEY);
    } catch (e) { /* storage blocked */ }
  }
  function showGate(message) {
    board.hidden = true;
    gate.hidden = false;
    gateInput.value = '';
    gateError.hidden = !message;
    gateError.textContent = message || '';
    try { gateInput.focus(); } catch (e) { /* ignore */ }
  }
  function showBoard() {
    gate.hidden = true;
    board.hidden = false;
  }
  function setStatus(text, bad) {
    statusEl.textContent = text || '';
    statusEl.className = bad ? 'status bad' : 'status';
  }
  function setBusy(value) {
    busy = value;
    refreshBtn.disabled = value;
    gateBtn.disabled = value;
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  var IST = 'Asia/Kolkata';
  function dayDate(key) { return new Date(key + 'T12:00:00+05:30'); }
  function dayNumber(key) {
    try {
      return new Intl.DateTimeFormat('en-GB', { timeZone: IST, day: '2-digit' }).format(dayDate(key));
    } catch (e) { return key.slice(8, 10); }
  }
  function dayWeekday(key) {
    try {
      return new Intl.DateTimeFormat('en-GB', { timeZone: IST, weekday: 'short' }).format(dayDate(key));
    } catch (e) { return ''; }
  }
  function dayMonth(key) {
    try {
      return new Intl.DateTimeFormat('en-GB', { timeZone: IST, month: 'short' }).format(dayDate(key));
    } catch (e) { return ''; }
  }
  function longDate(key) {
    return dayNumber(key) + ' ' + dayMonth(key);
  }
  function clock(iso) {
    try {
      return new Intl.DateTimeFormat('en-GB', {
        timeZone: IST, hour: '2-digit', minute: '2-digit', hour12: false
      }).format(new Date(iso)) + ' IST';
    } catch (e) { return ''; }
  }

  function chip(label, value, tone) {
    var el = document.createElement('div');
    el.className = 'chip' + (tone ? ' ' + tone : '');
    var k = document.createElement('span');
    k.className = 'k';
    k.textContent = label;
    var v = document.createElement('span');
    v.className = 'v';
    v.textContent = String(value);
    el.appendChild(k);
    el.appendChild(v);
    return el;
  }

  function renderSummary(data) {
    var s = data.summary || {};
    var today = (s.today || {});
    summaryEl.innerHTML = '';
    summaryEl.appendChild(chip('Testers', s.testers || 0));
    summaryEl.appendChild(chip('Signed up', (s.signedUp || 0) + ' / ' + (s.testers || 0)));
    summaryEl.appendChild(chip('Aaj 5+ min', (today.five || 0) + ' / ' + (s.signedUp || 0), 'today'));
    summaryEl.appendChild(chip('Aaj 10+ min', (today.ten || 0) + ' / ' + (s.signedUp || 0), 'today'));
    summaryEl.appendChild(chip('Koi din 5+ min', (s.fiveDays && s.fiveDays.atLeast1) || 0));
    summaryEl.appendChild(chip('Koi din 10+ min', (s.tenDays && s.tenDays.atLeast1) || 0));
  }

  function renderTable(data) {
    var days = data.days || [];
    var rows = data.rows || [];
    var todayKey = data.endDate;
    var total = days.length;
    var html = '';

    html += '<thead><tr>';
    html += '<th class="first" scope="col">Tester</th>';
    for (var i = 0; i < total; i += 1) {
      var key = days[i].key;
      var isToday = Boolean(days[i].isToday);
      html += '<th scope="col"' + (isToday ? ' class="is-today"' : '') + ' title="' + escapeHtml(longDate(key)) + '">' +
        '<span class="wd">' + escapeHtml(dayWeekday(key)) + '</span>' +
        '<span class="dnum">' + escapeHtml(dayNumber(key)) + '</span>' +
        (dayNumber(key) === '01' ? '<span class="wd">' + escapeHtml(dayMonth(key)) + '</span>' : '') +
        '</th>';
    }
    html += '<th scope="col">5+ din</th>';
    html += '<th scope="col">10+ din</th>';
    html += '</tr></thead><tbody>';

    for (var r = 0; r < rows.length; r += 1) {
      var row = rows[r];
      html += '<tr>';
      html += '<th class="email' + (days.length && days[0].key === todayKey ? '' : '') + '" scope="row">' + escapeHtml(row.email) + '</th>';
      if (!row.signedUp) {
        html += '<td class="none" colspan="' + total + '">Sign-up nahi kiya</td>';
        html += '<td class="tot">—</td><td class="tot">—</td>';
        html += '</tr>';
        continue;
      }
      for (var d = 0; d < total; d += 1) {
        var dayKey = days[d].key;
        var cell = (row.days && row.days[dayKey]) || { minutes: 0, five: false, ten: false };
        var isT = Boolean(days[d].isToday);
        var minutes = Number(cell.minutes || 0);
        html += '<td class="cell' + (isT ? ' is-today' : '') + '" title="' + escapeHtml(row.email + ' · ' + longDate(dayKey) + ' · ' + minutes + ' min') + '">' +
          '<div class="pills">' +
          '<span class="pill ' + (cell.five ? 'ok' : 'warn') + '">5</span>' +
          '<span class="pill ' + (cell.ten ? 'ok' : 'warn') + '">10</span>' +
          '</div>' +
          '<div class="mins">' + minutes + 'm</div>' +
          '</td>';
      }
      var totals = row.totals || { fiveDays: 0, tenDays: 0 };
      html += '<td class="tot"><b>' + (totals.fiveDays || 0) + '</b>/' + total + '</td>';
      html += '<td class="tot"><b>' + (totals.tenDays || 0) + '</b>/' + total + '</td>';
      html += '</tr>';
    }

    html += '</tbody>';
    tableEl.innerHTML = html;
    tableEl.hidden = rows.length === 0;
    emptyEl.hidden = rows.length > 0;
    if (rows.length === 0) emptyEl.textContent = 'Koi tester email configured nahi hai.';
  }

  function render(data) {
    renderSummary(data);
    renderTable(data);
    rangeEl.textContent = longDate(data.startDate) + ' – ' + longDate(data.endDate) + ' · ' +
      (data.days || []).length + ' din · IST (Asia/Kolkata)';
    updatedEl.textContent = data.generatedAt ? 'Updated ' + clock(data.generatedAt) : '';
    setStatus('');
  }

  function load(pass, silent) {
    if (busy) return;
    setBusy(true);
    if (!silent) setStatus('Loading…');
    fetch('/api/tester-progress', {
      method: 'GET',
      headers: { 'x-tester-passcode': pass },
      cache: 'no-store',
      credentials: 'omit'
    }).then(function (response) {
      if (response.status === 401 || response.status === 403) {
        writePass('');
        showGate('Passcode galat hai. Dobara try karo.');
        setBusy(false);
        return null;
      }
      if (!response.ok) {
        throw new Error('HTTP ' + response.status);
      }
      return response.json();
    }).then(function (data) {
      if (!data) return;
      writePass(pass);
      showBoard();
      render(data);
      setBusy(false);
    }).catch(function () {
      setBusy(false);
      setStatus('Data nahi mila. Thodi der baad Refresh dabao.', true);
    });
  }

  gateForm.addEventListener('submit', function (event) {
    event.preventDefault();
    var pass = String(gateInput.value || '').trim();
    if (!pass) {
      gateError.hidden = false;
      gateError.textContent = 'Passcode daalo.';
      return;
    }
    gateError.hidden = true;
    load(pass, false);
  });

  refreshBtn.addEventListener('click', function () {
    var pass = readPass();
    if (!pass) {
      showGate('');
      return;
    }
    load(pass, true);
  });

  lockBtn.addEventListener('click', function () {
    writePass('');
    tableEl.innerHTML = '';
    summaryEl.innerHTML = '';
    updatedEl.textContent = '';
    setStatus('');
    showGate('');
  });

  var saved = readPass();
  if (saved) load(saved, true);
  else showGate('');
})();
</script>
</body>
</html>
`;

export default PAGE;

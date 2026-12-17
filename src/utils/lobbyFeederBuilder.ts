import { createZipBuffer } from './zipBuilder.ts';

export interface ScraperScriptOptions {
  mode: 'embedded' | 'extension' | 'bookmarklet';
  apiBase?: string;
}

/**
 * Shared DOM scraper derived from the user's SA Gaming / labglobalplus.com lobby script.
 * Parses table names, statuses, countdown bars, and bead-road SVG sprites.
 */
export function buildCoreScraperFunctionsJs(): string {
  return `
  var TABLE_NAME_RE = new RegExp('(\\u0e1a\\u0e32\\u0e04\\u0e32\\u0e23\\u0e48\\u0e32|Baccarat|\\u0e2a\\u0e1b\\u0e35\\u0e14\\u0e1a\\u0e32\\u0e04\\u0e32\\u0e23\\u0e48\\u0e32|SPEED\\\\s*BACCARAT)\\\\s*[A-Z]?\\\\d{0,2}', 'i');
  var STATUS_RE = new RegExp('(\\u0e2a\\u0e31\\u0e1a\\u0e44\\u0e1e\\u0e48|\\u0e01\\u0e33\\u0e25\\u0e31\\u0e07\\u0e41\\u0e08\\u0e01\\u0e44\\u0e1e\\u0e48|\\u0e23\\u0e31\\u0e1a\\u0e40\\u0e14\\u0e34\\u0e21\\u0e1e\\u0e31\\u0e19|\\u0e1b\\u0e34\\u0e14\\u0e23\\u0e31\\u0e1a|\\u0e08\\u0e1a\\u0e40\\u0e01\\u0e21|\\u0e42\\u0e1b\\u0e23\\u0e14\\u0e23\\u0e2d|DEAL|SHUFFLE|BET|RESULT)', 'i');

  function spriteToResult(id) {
    if (!id) return null;
    var s = id.toLowerCase();
    if (s.indexOf('lucky-six') !== -1) return 'B6';
    if (s.indexOf('lucky-seven') !== -1 || s.indexOf('super-lucky') !== -1) return 'P7';
    if (s.indexOf('bead-road-green') !== -1) return 'T';
    if (s.indexOf('bead-road-red') !== -1) return s.indexOf('b-pair') !== -1 ? 'BP' : 'B';
    if (s.indexOf('bead-road-blue') !== -1) return s.indexOf('p-pair') !== -1 ? 'PP' : 'P';
    return null;
  }

  function parseBeadRoad(svg) {
    var uses = svg.querySelectorAll('use');
    var cells = [];
    for (var i = 0; i < uses.length; i++) {
      var u = uses[i];
      var href = u.getAttribute('xlink:href') || u.getAttribute('href') || '';
      var frag = href.split('#')[1] || '';
      if (frag.indexOf('bead-road') === -1) continue;
      var code = spriteToResult(frag);
      if (!code) continue;
      cells.push({
        x: parseFloat(u.getAttribute('x') || '0'),
        y: parseFloat(u.getAttribute('y') || '0'),
        code: code
      });
    }
    cells.sort(function (a, b) { return a.x - b.x || a.y - b.y; });
    return cells.map(function (c) { return c.code; });
  }

  function findTableName(root) {
    var candidates = root.querySelectorAll('[class*="name"], [class*="title"], [class*="table"], p, span, div');
    for (var i = 0; i < candidates.length; i++) {
      var el = candidates[i];
      if (el.children.length > 3) continue;
      var t = (el.textContent || '').trim();
      var m = t.match(TABLE_NAME_RE);
      if (m && t.length < 60 && /\\d/.test(t)) return t.replace(/\\s+/g, ' ');
    }
    var full = (root.textContent || '');
    var nameOnly = full.match(TABLE_NAME_RE);
    if (nameOnly) {
      var idx = full.indexOf(nameOnly[0]);
      var slice = full.slice(Math.max(0, idx - 15), idx + nameOnly[0].length + 5);
      var words = slice.match(/[\\u0e00-\\u0e7fA-Za-z]+\\s*[A-Z]?\\d{0,2}/g);
      if (words && words.length) {
        for (var w = words.length - 1; w >= 0; w--) {
          if (TABLE_NAME_RE.test(words[w]) && /\\d/.test(words[w])) {
            return words[w].replace(/\\s+/g, ' ').trim();
          }
        }
      }
      return nameOnly[0].replace(/\\s+/g, ' ');
    }
    return null;
  }

  function findStatus(root) {
    var m = (root.textContent || '').match(STATUS_RE);
    return m ? m[0] : null;
  }

  var GROUP_ORDER = { D: 0, C: 1, A: 2, M: 3 };
  function tableSortKey(name) {
    var toks = String(name).match(/[A-Za-z]\\d+/g) || [];
    var tok = toks.length ? toks[toks.length - 1] : '';
    var lm = tok.match(/([A-Za-z])(\\d+)/);
    var g = lm ? lm[1].toUpperCase() : 'Z';
    var n = lm ? parseInt(lm[2], 10) : 0;
    var gi = GROUP_ORDER[g] !== undefined ? GROUP_ORDER[g] : 9;
    return [gi, n, String(name).toLowerCase()];
  }
  function tableGroup(name) {
    var k = tableSortKey(name);
    return k[0] <= 3 ? 'DCAM'.charAt(k[0]) : '?';
  }
  function tableCompare(a, b) {
    var ka = tableSortKey(a.name), kb = tableSortKey(b.name);
    return ka[0] - kb[0] || ka[1] - kb[1] || (ka[2] < kb[2] ? -1 : ka[2] > kb[2] ? 1 : 0);
  }

  function scrapeTables() {
    var svgs = document.querySelectorAll('svg.baccarat-roadmap-container');
    var tables = [], seen = {};
    for (var i = 0; i < svgs.length; i++) {
      var svg = svgs[i];
      var root = svg.closest('[class*="table-revamp"], [class*="aspect-ratio"], [class*="MuiGrid-item"]') || svg.parentElement;
      if (!root) continue;
      var name = findTableName(root);
      if (!name) continue;
      var key = name.toLowerCase();
      if (seen[key]) continue;
      var results = parseBeadRoad(svg);
      if (!results.length) continue;
      seen[key] = true;
      var cd = null;
      var bar = root.querySelector('.countdown-bar-container [role="progressbar"] .MuiLinearProgress-bar') ||
                root.querySelector('.countdown-bar-container span[style*="translateX"]');
      if (bar) {
        var st = bar.getAttribute('style') || '';
        var tm = st.match(/translateX\\(\\s*(-?[\\d.]+)%\\s*\\)/);
        if (tm) {
          var tx = parseFloat(tm[1]);
          var pct = Math.max(0, Math.min(100, Math.round(100 + tx)));
          cd = Math.round(pct * 0.2);
        }
      }
      tables.push({ name: name, status: findStatus(root), countdown: cd, results: results });
    }
    tables.sort(tableCompare);
    return tables;
  }
`;
}

/**
 * Injected into same-origin proxied /rm/lobby HTML when embedded inside SiriAPI Monitor.
 * Scrapes lobby tables and pushes to /api/lobby/ingest + parent window postMessage.
 */
export function buildEmbeddedLobbyInjectorJs(): string {
  return `(function(){
  'use strict';
  if (window.__siriEmbeddedScraper) return;
  window.__siriEmbeddedScraper = true;

  function isLobbyRoute(p) {
    return p.indexOf('/rm/lobby') === 0 ||
           p.indexOf('/rm/featured') === 0 ||
           p.indexOf('/rm/favorite') === 0 ||
           p.indexOf('/rm/multibet') === 0;
  }

  function notifyStage(stage) {
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ __siriStage: stage, url: location.href }, '*');
      }
    } catch (e) {}
  }

  function findBackToLobbyButton() {
    return document.querySelector('[id$="_back-to-lob"]');
  }

  var backBtnFirstSeenAt = 0;

  function checkAutoReturnToLobby() {
    try {
      var p = location.pathname || '';
      if (isLobbyRoute(p)) {
        sessionStorage.setItem('bacc-entry-done', '1');
        backBtnFirstSeenAt = 0;
        notifyStage('lobby');
        return;
      }
      if (p.indexOf('/rm/game') === 0) {
        notifyStage('game');
        if (!sessionStorage.getItem('bacc-entry-done')) {
          var backBtn = findBackToLobbyButton();
          if (backBtn) {
            if (!backBtnFirstSeenAt) {
              backBtnFirstSeenAt = Date.now();
            } else if (Date.now() - backBtnFirstSeenAt >= 700) {
              sessionStorage.setItem('bacc-entry-done', '1');
              backBtn.click();
            }
          }
        }
        return;
      }
      if (p === '/rm' || p === '/rm/') {
        notifyStage('hop');
      }
    } catch (e) {}
  }

  window.addEventListener('message', function (ev) {
    try {
      if (ev.data && ev.data.__siriAction === 'goToLobby') {
        var btn = findBackToLobbyButton();
        if (btn) {
          sessionStorage.setItem('bacc-entry-done', '1');
          btn.click();
        }
      }
    } catch (e) {}
  });

  checkAutoReturnToLobby();

  ${buildCoreScraperFunctionsJs()}

  var lastPayloadSig = '';
  var lastPushAt = 0;
  var pushing = false;

  function pushToMonitor(forceHeartbeat) {
    checkAutoReturnToLobby();
    var tables = scrapeTables();
    try { window.__BACCART_DATA__ = tables; } catch (e) {}
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage({ __baccData: 'tables', tables: tables }, '*');
      }
    } catch (e) {}

    if (!tables.length) return;
    var sig = '';
    try { sig = JSON.stringify(tables); } catch (e) { return; }
    var now = Date.now();
    if (!forceHeartbeat && sig === lastPayloadSig && now - lastPushAt < 3000) {
      return;
    }
    if (pushing) return;
    pushing = true;
    lastPayloadSig = sig;
    lastPushAt = now;

    fetch('/api/lobby/ingest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceMode: 'embedded',
        sourceUrl: location.href,
        pushedAt: new Date(now).toISOString(),
        tables: tables
      }),
      keepalive: true
    }).then(function(){
      pushing = false;
    }).catch(function(){
      pushing = false;
    });
  }

  setInterval(function () { pushToMonitor(false); }, 800);
  var mutScheduled = false;
  try {
    new MutationObserver(function () {
      if (mutScheduled) return;
      mutScheduled = true;
      setTimeout(function () {
        mutScheduled = false;
        pushToMonitor(false);
      }, 450);
    }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['style'] });
  } catch (e) {}
  setTimeout(function () { pushToMonitor(true); }, 1000);
})();`;
}

/**
 * Builds standalone Bookmarklet JS (runs on sagaming.com + labglobalplus.com),
 * preserving the user's shadow-DOM panel while syncing live scraped tables to SiriAPI Monitor.
 */
export function buildBookmarkletFeederSource(apiBase: string): string {
  const cleanApiBase = apiBase.trim().replace(/\/+$/, '');
  return `/*
 * SA Gaming Baccarat Monitor + SiriAPI Feeder
 * Runs on: https://www.sagaming.com/*  and  https://*.labglobalplus.com/*
 */
(function () {
  'use strict';
  if (window.__baccaratBookmarklet) return;
  window.__baccaratBookmarklet = true;

  var API_BASE = ${JSON.stringify(cleanApiBase)};
  var host = location.hostname;

  /* ================= sagaming.com: same-tab redirect ================= */
  if (/(^|\\.)sagaming\\.com$/.test(host)) {
    function sameTabNav(rawUrl) {
      if (!rawUrl) return;
      var s = String(rawUrl).trim();
      if (!s || s === 'about:blank') return;
      try {
        var resolved = new URL(s, location.href).href;
        try { window.top.location.href = resolved; } catch (e) { location.href = resolved; }
      } catch (e) {
        location.href = s;
      }
    }
    window.open = function (url) {
      if (url && String(url).trim() && String(url) !== 'about:blank') {
        sameTabNav(url);
      }
      var locObj = {
        _h: '',
        assign: function (u) { sameTabNav(u); },
        replace: function (u) { sameTabNav(u); }
      };
      Object.defineProperty(locObj, 'href', {
        get: function () { return this._h; },
        set: function (v) { this._h = v; sameTabNav(v); }
      });
      var mockWin = { closed: false, focus: function () {}, blur: function () {}, close: function () {}, resizeTo: function () {}, moveTo: function () {}, opener: window };
      Object.defineProperty(mockWin, 'location', {
        configurable: true,
        get: function () { return locObj; },
        set: function (v) { sameTabNav(v); }
      });
      return mockWin;
    };
    document.addEventListener('click', function (e) {
      var a = e.target && e.target.closest ? e.target.closest('a[target="_blank"]') : null;
      if (a && a.href) {
        e.preventDefault(); e.stopPropagation();
        sameTabNav(a.href);
      }
    }, true);
    console.log('[BaccaratMonitor] bookmarklet active (sagaming)');
    return;
  }

  /* ================= labglobalplus.com: panel + SiriAPI sync ================= */
  if (!/(^|\\.)labglobalplus\\.com$/.test(host)) return;

  var backSeenAt = 0;
  function maybeAutoBackToLobby() {
    try {
      var p = location.pathname || '';
      if (p.indexOf('/rm/lobby') === 0 || p.indexOf('/rm/featured') === 0 || p.indexOf('/rm/favorite') === 0) {
        sessionStorage.setItem('bacc-entry-done', '1');
        backSeenAt = 0;
        return;
      }
      if (p.indexOf('/rm/game') === 0 && !sessionStorage.getItem('bacc-entry-done')) {
        var backBtn = document.querySelector('[id$="_back-to-lob"]');
        if (backBtn) {
          if (!backSeenAt) backSeenAt = Date.now();
          else if (Date.now() - backSeenAt >= 700) {
            sessionStorage.setItem('bacc-entry-done', '1');
            backBtn.click();
          }
        }
      }
    } catch (e) {}
  }
  setInterval(maybeAutoBackToLobby, 700);
  maybeAutoBackToLobby();

  var wsCount = 0;
  try {
    var wsHook = document.createElement('script');
    wsHook.textContent =
      '(function(){var O=window.WebSocket;if(!O||window.__baccWs)return;window.__baccWs=1;' +
      'function hook(ws){ws.addEventListener("message",function(){window.postMessage({__baccWs:1},location.origin);});}' +
      'window.WebSocket=function(u,p){var w=p!==undefined?new O(u,p):new O(u);hook(w);return w;};' +
      'window.WebSocket.prototype=O.prototype;window.WebSocket.CONNECTING=O.CONNECTING;window.WebSocket.OPEN=O.OPEN;window.WebSocket.CLOSING=O.CLOSING;window.WebSocket.CLOSED=O.CLOSED;})();';
    (document.head || document.documentElement).appendChild(wsHook);
    wsHook.parentNode.removeChild(wsHook);
    window.addEventListener('message', function (ev) {
      if (ev.source === window && ev.data && ev.data.__baccWs) wsCount++;
    });
  } catch (e) {}

  ${buildCoreScraperFunctionsJs()}

  var CSS =
    '.bacc-wrap{position:absolute;inset:0;pointer-events:none}' +
    '.bacc-panel{position:absolute;left:50vw;top:0;bottom:0;width:50vw;display:none;' +
    'pointer-events:auto;flex-direction:column;background:#0d1117;color:#e6edf3;' +
    'font:16px -apple-system,"Segoe UI","Noto Sans Thai",sans-serif;overflow:hidden}' +
    '.bacc-panel.on{display:flex}' +
    '.bacc-head{display:flex;align-items:center;justify-content:space-between;padding:12px 16px;' +
    'background:#161b22;border-bottom:1px solid #30363d;flex:none}' +
    '.bacc-head h1{font-size:17px;margin:0}.bacc-meta{display:flex;gap:10px;align-items:center;font-size:12px;color:#8b949e}' +
    '.bacc-sync{padding:2px 8px;border-radius:10px;background:#1f2937;color:#93c5fd;font-weight:600}' +
    '.bacc-sync.ok{background:#064e3b;color:#6ee7b7}' +
    '.bacc-sync.err{background:#7f1d1d;color:#fca5a5}' +
    '.bacc-ws{color:#58a6ff}.bacc-close{background:#21262d;color:#8b949e;border:1px solid #30363d;border-radius:6px;' +
    'width:28px;height:28px;font-size:15px;cursor:pointer}.bacc-close:hover{color:#f85149;border-color:#f85149}' +
    '.bacc-main{flex:1;overflow-y:auto;padding:12px;display:grid;grid-template-columns:repeat(auto-fill,minmax(320px,1fr));gap:12px;align-content:start}' +
    '.bacc-card{background:#161b22;border:1px solid #30363d;border-radius:10px;padding:12px 14px}' +
    '.bacc-cardhead{display:flex;justify-content:space-between;align-items:center;margin-bottom:10px}' +
    '.bacc-name{font-weight:700;font-size:15px}.bacc-badge{font-size:12px;padding:3px 8px;border-radius:12px;background:#21262d;color:#8b949e;white-space:nowrap}' +
    '.bacc-results{display:flex;flex-wrap:wrap;gap:4px;align-items:center}' +
    '.bacc-dot{width:22px;height:22px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;' +
    'font-size:11px;font-weight:700;color:#fff;flex:none}' +
    '.bacc-dot.B{background:#da3633}.bacc-dot.B6{background:#f85149}' +
    '.bacc-dot.BP{background:linear-gradient(135deg,#da3633 50%,#f0883e 50%)}' +
    '.bacc-dot.P{background:#1f6feb}.bacc-dot.P7{background:#388bfd}' +
    '.bacc-dot.PP{background:linear-gradient(135deg,#1f6feb 50%,#a371f7 50%)}' +
    '.bacc-dot.T{background:#238636}' +
    '.bacc-dot.latest{outline:2px solid #e3b341;outline-offset:1px}' +
    '.bacc-more{font-size:10px;color:#8b949e;margin-left:4px}' +
    '.bacc-empty{grid-column:1/-1;text-align:center;color:#8b949e;padding:40px 0}' +
    '.bacc-empty small{font-size:12px}' +
    '.bacc-group{grid-column:1/-1;display:flex;align-items:center;gap:10px;margin:16px 0 8px;' +
    'font-weight:700;font-size:16px;color:#e3b341;letter-spacing:1px;background:#161b22;padding:8px 12px;border-radius:8px;border:1px solid #30363d}' +
    '.bacc-group::after{content:"";flex:1;height:1px;background:#30363d}' +
    '.bacc-cd{display:flex;align-items:center;gap:8px;margin-top:8px}' +
    '.bacc-cd meter{flex:1;height:10px;width:100%;accent-color:#1f6feb;}' +
    '.bacc-cd .bacc-cd-pct{font-size:12px;color:#8b949e;min-width:40px;text-align:right}' +
    '.bacc-fab{position:absolute;right:12px;bottom:16px;width:150px;height:46px;border-radius:23px;border:none;' +
    'pointer-events:auto;background:linear-gradient(135deg,#1f6feb,#8250df);color:#fff;' +
    'font:600 15px/1 -apple-system,"Segoe UI","Noto Sans Thai",sans-serif;' +
    'letter-spacing:.5px;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.45)}' +
    '.bacc-fab:active{transform:scale(.96)}';

  var MAX_DOTS = 60;
  var ui = null;

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function isSplit() { return document.documentElement.classList.contains('bacc-split'); }
  function setSplit(on) {
    document.documentElement.classList.toggle('bacc-split', !!on);
    if (ui) {
      ui.fabEl.textContent = on ? 'BACCARAT \\u2715' : 'BACCARAT';
      ui.panelEl.classList.toggle('on', !!on);
    }
    render();
  }

  var lastBroadcast = '';
  var lastPushAt = 0;
  var pushBusy = false;

  function broadcastData(tables) {
    try { window.__BACCART_DATA__ = tables; } catch (e) {}
    var json;
    try { json = JSON.stringify(tables); } catch (e) { return; }
    var now = Date.now();
    var changed = json !== lastBroadcast;
    if (changed) {
      lastBroadcast = json;
      try {
        window.postMessage({ __baccData: 'tables', tables: tables }, '*');
      } catch (e) {}
    }

    if (API_BASE && tables.length > 0 && !pushBusy && (changed || now - lastPushAt >= 3000)) {
      pushBusy = true;
      lastPushAt = now;
      fetch(API_BASE + '/api/lobby/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceMode: 'bookmarklet',
          sourceUrl: location.href,
          pushedAt: new Date(now).toISOString(),
          tables: tables
        }),
        mode: 'cors',
        keepalive: true
      }).then(function (r) {
        pushBusy = false;
        if (ui && ui.syncEl) {
          if (r.ok) {
            ui.syncEl.className = 'bacc-sync ok';
            ui.syncEl.textContent = 'SiriAPI: ' + tables.length + ' ห้อง';
          } else {
            ui.syncEl.className = 'bacc-sync err';
            ui.syncEl.textContent = 'HTTP ' + r.status;
          }
        }
      }).catch(function () {
        pushBusy = false;
        if (ui && ui.syncEl) {
          ui.syncEl.className = 'bacc-sync err';
          ui.syncEl.textContent = 'CSP Blocked (ใช้ในเว็บ/Extension)';
        }
      });
    }
  }

  function render() {
    if (!ui) return;
    var tables = scrapeTables();
    broadcastData(tables);
    var html = '';
    if (!tables.length) {
      html = '<div class="bacc-empty">\\u0e22\\u0e31\\u0e07\\u0e44\\u0e21\\u0e48\\u0e44\\u0e14\\u0e49\\u0e23\\u0e31\\u0e1a\\u0e02\\u0e49\\u0e2d\\u0e21\\u0e39\\u0e25<br><small>\\u0e40\\u0e1b\\u0e34\\u0e14\\u0e2b\\u0e19\\u0e49\\u0e32 /rm/lobby \\u0e40\\u0e1e\\u0e37\\u0e48\\u0e2d\\u0e14\\u0e39\\u0e1c\\u0e25 baccarat</small></div>';
    } else {
      var lastGroup = null;
      for (var i = 0; i < tables.length; i++) {
        var t = tables[i], results = t.results || [];
        var grp = tableGroup(t.name);
        if (grp !== lastGroup) {
          lastGroup = grp;
          html += '<div class="bacc-group">' + esc(grp) + '</div>';
        }
        var shown = results.slice(-MAX_DOTS), dots = '';
        for (var j = 0; j < shown.length; j++) {
          var code = shown[j];
          dots += '<span class="bacc-dot ' + code + (j === shown.length - 1 ? ' latest' : '') +
                  '" title="' + esc(code) + '">' + (code === 'T' ? 'T' : code.charAt(0)) + '</span>';
        }
        var hidden = results.length - shown.length;
        var cdHtml = '';
        if (t.countdown !== null && t.countdown !== undefined) {
          cdHtml = '<div class="bacc-cd"><meter min="0" max="20" value="' + t.countdown + '"></meter>' +
                   '<span class="bacc-cd-pct">' + t.countdown + 's</span></div>';
        }
        html += '<div class="bacc-card"><div class="bacc-cardhead">' +
          '<span class="bacc-name">' + esc(t.name) + '</span>' +
          '<span class="bacc-badge">' + esc(t.status || '-') + '</span></div>' +
          cdHtml +
          '<div class="bacc-results">' + dots + (hidden > 0 ? '<span class="bacc-more">+' + hidden + '</span>' : '') + '</div></div>';
      }
    }
    ui.listEl.innerHTML = html;
    ui.updatedEl.textContent = 'updated ' + new Date().toLocaleTimeString();
    ui.wsEl.textContent = 'WS: ' + wsCount;
  }

  function buildUi() {
    if (ui) return;
    var docCss =
      '#bacc-ui-host{position:fixed;left:0;top:0;right:0;bottom:0;z-index:2147483647;pointer-events:none}' +
      'html.bacc-split body{max-width:50vw !important;margin-left:0 !important;margin-right:auto !important}' +
      'html.bacc-split #root,html.bacc-split .screen-container,html.bacc-split .lobby-outlet{max-width:50vw !important}';
    var docOk = false;
    try {
      var ds = new CSSStyleSheet();
      ds.replaceSync(docCss);
      document.adoptedStyleSheets = document.adoptedStyleSheets.concat([ds]);
      docOk = true;
    } catch (e) {
      try {
        var st = document.createElement('style');
        st.textContent = docCss;
        (document.head || document.documentElement).appendChild(st);
        docOk = !!st.sheet;
      } catch (e2) {}
    }

    var hostEl = document.createElement('div');
    hostEl.id = 'bacc-ui-host';
    if (!docOk) {
      hostEl.style.cssText = 'position:fixed;left:0;top:0;right:0;bottom:0;z-index:2147483647;pointer-events:none;';
    }
    var shadow = hostEl.attachShadow({ mode: 'open' });
    var wrap = document.createElement('div');
    wrap.className = 'bacc-wrap';
    var panel = document.createElement('div');
    panel.className = 'bacc-panel';
    panel.innerHTML =
      '<div class="bacc-head"><h1>Baccarat Monitor</h1>' +
      '<div class="bacc-meta"><span class="bacc-sync">Syncing...</span><span class="bacc-ws">WS: 0</span>' +
      '<span class="bacc-updated"></span>' +
      '<button class="bacc-close" title="close">\\u2715</button></div></div>' +
      '<div class="bacc-main"></div>';
    panel.querySelector('.bacc-close').addEventListener('click', function () { setSplit(false); });

    var fab = document.createElement('button');
    fab.className = 'bacc-fab';
    fab.textContent = 'BACCARAT';
    fab.addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation();
      setSplit(!isSplit());
    });

    wrap.appendChild(panel);
    wrap.appendChild(fab);
    shadow.appendChild(wrap);

    try {
      var us = new CSSStyleSheet();
      us.replaceSync(CSS);
      shadow.adoptedStyleSheets = [us];
    } catch (e) {
      var st2 = document.createElement('style');
      st2.textContent = CSS;
      shadow.appendChild(st2);
    }

    document.documentElement.appendChild(hostEl);

    ui = {
      hostEl: hostEl,
      panelEl: panel,
      fabEl: fab,
      listEl: panel.querySelector('.bacc-main'),
      updatedEl: panel.querySelector('.bacc-updated'),
      wsEl: panel.querySelector('.bacc-ws'),
      syncEl: panel.querySelector('.bacc-sync')
    };
  }

  buildUi();
  setInterval(render, 1500);
  var renderScheduled = false;
  new MutationObserver(function () {
    if (renderScheduled) return;
    renderScheduled = true;
    setTimeout(function () { renderScheduled = false; render(); }, 600);
  }).observe(document.documentElement, { childList: true, subtree: true });
  render();
})();`;
}

export function buildBookmarkletFeederUri(apiBase: string): string {
  const src = buildBookmarkletFeederSource(apiBase);
  return `javascript:${encodeURIComponent(src)}`;
}

/**
 * Packages a Manifest V3 Chrome Extension into a downloadable ZIP buffer.
 * Bypasses webpage CSP connect-src via background service worker.
 */
export function buildChromeExtensionZip(apiBase: string): Uint8Array {
  const cleanApiBase = apiBase.trim().replace(/\/+$/, '');

  const manifestJson = JSON.stringify(
    {
      manifest_version: 3,
      name: 'SiriAPI SA Lobby Feeder',
      version: '1.0.0',
      description: 'ดึงผลจริง เวลา และสถานะจาก ws2.labglobalplus.com/rm/lobby ส่งเข้า SiriAPI Monitor',
      permissions: ['storage'],
      host_permissions: [
        'https://www.sagaming.com/*',
        'https://*.sagaming.com/*',
        'https://*.labglobalplus.com/*',
        'https://*/*',
        'http://localhost:3000/*',
      ],
      background: {
        service_worker: 'background.js',
      },
      action: {
        default_popup: 'popup.html',
        default_title: 'SiriAPI SA Lobby Feeder',
      },
      content_scripts: [
        {
          matches: ['https://www.sagaming.com/*', 'https://*.sagaming.com/*'],
          js: ['content-sagaming.js'],
          run_at: 'document_start',
          world: 'MAIN',
        },
        {
          matches: ['https://*.labglobalplus.com/*'],
          js: ['content-lobby.js'],
          run_at: 'document_idle',
          all_frames: true,
        },
      ],
    },
    null,
    2
  );

  const backgroundJs = `
const DEFAULT_API_BASE = ${JSON.stringify(cleanApiBase)};

async function getApiBase() {
  try {
    const res = await chrome.storage.local.get(['siriApiBase']);
    if (res && typeof res.siriApiBase === 'string' && res.siriApiBase.trim()) {
      return res.siriApiBase.trim().replace(/\\/+$/, '');
    }
  } catch (e) {}
  return DEFAULT_API_BASE;
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || msg.type !== 'SA_LOBBY_INGEST') return;
  (async () => {
    try {
      const apiBase = await getApiBase();
      const res = await fetch(apiBase + '/api/lobby/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceMode: 'extension',
          sourceUrl: msg.sourceUrl || '',
          pushedAt: msg.pushedAt || new Date().toISOString(),
          tables: Array.isArray(msg.tables) ? msg.tables : [],
        }),
      });
      const data = await res.json().catch(() => ({}));
      await chrome.storage.local.set({
        lastSyncStatus: res.ok ? 'ok' : 'error',
        lastSyncAt: new Date().toISOString(),
        lastSyncCount: Array.isArray(msg.tables) ? msg.tables.length : 0,
        lastSyncError: res.ok ? null : 'HTTP ' + res.status,
      });
      sendResponse({ ok: res.ok, status: res.status, data });
    } catch (err) {
      const errMsg = err && err.message ? err.message : 'Network error';
      await chrome.storage.local.set({
        lastSyncStatus: 'error',
        lastSyncAt: new Date().toISOString(),
        lastSyncError: errMsg,
      });
      sendResponse({ ok: false, error: errMsg });
    }
  })();
  return true;
});
`.trim();

  const contentSagamingJs = `
(function () {
  'use strict';
  if (window.__saSameTabRedirect) return;
  window.__saSameTabRedirect = true;
  function sameTabNav(rawUrl) {
    if (!rawUrl) return;
    var s = String(rawUrl).trim();
    if (!s || s === 'about:blank') return;
    try {
      var resolved = new URL(s, location.href).href;
      try { window.top.location.href = resolved; } catch (e) { location.href = resolved; }
    } catch (e) {
      location.href = s;
    }
  }
  window.open = function (url) {
    if (url && String(url).trim() && String(url) !== 'about:blank') {
      sameTabNav(url);
    }
    var locObj = {
      _h: '',
      assign: function (u) { sameTabNav(u); },
      replace: function (u) { sameTabNav(u); }
    };
    Object.defineProperty(locObj, 'href', {
      get: function () { return this._h; },
      set: function (v) { this._h = v; sameTabNav(v); }
    });
    var mockWin = { closed: false, focus: function () {}, blur: function () {}, close: function () {}, resizeTo: function () {}, moveTo: function () {}, opener: window };
    Object.defineProperty(mockWin, 'location', {
      configurable: true,
      get: function () { return locObj; },
      set: function (v) { sameTabNav(v); }
    });
    return mockWin;
  };
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[target="_blank"]') : null;
    if (a && a.href && /trial|game|launch|labglobalplus/i.test(a.href)) {
      e.preventDefault(); e.stopPropagation();
      sameTabNav(a.href);
    }
  }, true);
})();
`.trim();

  const contentLobbyJs = `
(function () {
  'use strict';
  if (window.__saLobbyFeederExt) return;
  window.__saLobbyFeederExt = true;

  var backSeenAt = 0;
  function maybeAutoBackToLobby() {
    try {
      var p = location.pathname || '';
      if (p.indexOf('/rm/lobby') === 0 || p.indexOf('/rm/featured') === 0 || p.indexOf('/rm/favorite') === 0) {
        sessionStorage.setItem('bacc-entry-done', '1');
        backSeenAt = 0;
        return;
      }
      if (p.indexOf('/rm/game') === 0 && !sessionStorage.getItem('bacc-entry-done')) {
        var backBtn = document.querySelector('[id$="_back-to-lob"]');
        if (backBtn) {
          if (!backSeenAt) backSeenAt = Date.now();
          else if (Date.now() - backSeenAt >= 700) {
            sessionStorage.setItem('bacc-entry-done', '1');
            backBtn.click();
          }
        }
      }
    } catch (e) {}
  }
  setInterval(maybeAutoBackToLobby, 700);
  maybeAutoBackToLobby();

  ${buildCoreScraperFunctionsJs()}

  var lastSig = '';
  var lastSentAt = 0;

  function tick(force) {
    var tables = scrapeTables();
    if (!tables.length) return;
    var sig = '';
    try { sig = JSON.stringify(tables); } catch (e) { return; }
    var now = Date.now();
    if (!force && sig === lastSig && now - lastSentAt < 3000) return;
    lastSig = sig;
    lastSentAt = now;
    try {
      chrome.runtime.sendMessage({
        type: 'SA_LOBBY_INGEST',
        sourceUrl: location.href,
        pushedAt: new Date(now).toISOString(),
        tables: tables
      });
    } catch (e) {}
  }

  setInterval(function () { tick(false); }, 1000);
  var sched = false;
  new MutationObserver(function () {
    if (sched) return;
    sched = true;
    setTimeout(function () { sched = false; tick(false); }, 450);
  }).observe(document.documentElement, { childList: true, subtree: true });
  setTimeout(function () { tick(true); }, 1000);
})();
`.trim();

  const popupHtml = `<!doctype html>
<html lang="th">
<head>
  <meta charset="utf-8" />
  <style>
    body { width: 320px; margin: 0; padding: 14px; background: #0f172a; color: #e2e8f0; font-family: system-ui, sans-serif; font-size: 13px; }
    h2 { margin: 0 0 8px; font-size: 15px; color: #38bdf8; }
    label { display: block; font-size: 11px; color: #94a3b8; margin-bottom: 4px; }
    input { width: 100%; box-sizing: border-box; padding: 6px 8px; border-radius: 6px; border: 1px solid #334155; background: #020617; color: #f8fafc; font-size: 12px; }
    button { margin-top: 8px; width: 100%; padding: 7px; border-radius: 6px; border: none; background: #0284c7; color: #fff; font-weight: 600; cursor: pointer; }
    .status { margin-top: 10px; padding: 8px; border-radius: 6px; background: #1e293b; font-size: 12px; }
  </style>
</head>
<body>
  <h2>SiriAPI SA Lobby Feeder</h2>
  <label>SiriAPI Monitor URL</label>
  <input id="apiBase" type="text" />
  <button id="saveBtn">บันทึก URL</button>
  <div id="status" class="status">กำลังโหลดสถานะ...</div>
  <script src="popup.js"></script>
</body>
</html>`;

  const popupJs = `
const DEFAULT_URL = ${JSON.stringify(cleanApiBase)};
document.addEventListener('DOMContentLoaded', async () => {
  const input = document.getElementById('apiBase');
  const statusEl = document.getElementById('status');
  const data = await chrome.storage.local.get(['siriApiBase', 'lastSyncStatus', 'lastSyncAt', 'lastSyncCount', 'lastSyncError']);
  input.value = data.siriApiBase || DEFAULT_URL;
  if (data.lastSyncStatus === 'ok') {
    statusEl.textContent = 'ซิงค์ล่าสุด: ' + (data.lastSyncCount || 0) + ' ห้อง (' + new Date(data.lastSyncAt).toLocaleTimeString() + ')';
  } else if (data.lastSyncError) {
    statusEl.textContent = 'ผิดพลาด: ' + data.lastSyncError;
  } else {
    statusEl.textContent = 'เปิดหน้า sagaming.com/trial?game=baccarat หรือ ws2.labglobalplus.com/rm/lobby เพื่อเริ่มส่งข้อมูล';
  }
  document.getElementById('saveBtn').addEventListener('click', async () => {
    const val = input.value.trim().replace(/\\/+$/, '') || DEFAULT_URL;
    await chrome.storage.local.set({ siriApiBase: val });
    statusEl.textContent = 'บันทึก URL แล้ว';
  });
});
`.trim();

  const readmeTxt = `SiriAPI SA Lobby Feeder (Chrome Extension)
1. แตกไฟล์ ZIP นี้ลงในโฟลเดอร์
2. เปิด chrome://extensions แล้วเปิดโหมดนักพัฒนาซอฟต์แวร์ (Developer mode)
3. กด "โหลดส่วนขยายที่ไม่มีการแพ็ค" (Load unpacked) แล้วเลือกโฟลเดอร์นี้
4. เปิด https://www.sagaming.com/trial?game=baccarat กรอก Captcha แล้วกด ลองเดี๋ยวนี้ ระบบจะเปลี่ยนหน้าเป็น /rm/lobby และส่งข้อมูลเข้า ${cleanApiBase} ให้อัตโนมัติ
`;

  return createZipBuffer([
    { name: 'manifest.json', content: manifestJson },
    { name: 'background.js', content: backgroundJs },
    { name: 'content-sagaming.js', content: contentSagamingJs },
    { name: 'content-lobby.js', content: contentLobbyJs },
    { name: 'popup.html', content: popupHtml },
    { name: 'popup.js', content: popupJs },
    { name: 'README.txt', content: readmeTxt },
  ]);
}

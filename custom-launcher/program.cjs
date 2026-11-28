'use strict';
// Compile and patch the vendored Free My TV web frontend cleanly for SenseTV (VIDAA 09.60, de-DE, Bazzite + Jellyfin).
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const vm = require('node:vm');

const ROOT = '#alvidaa-web-home';
const PREFIX = 'fmtv-web-';
const DIR = path.join(__dirname, 'vendor/free-my-tv/upstream');

function replaceOnce(source, before, after) {
  if (source.split(before).length !== 2) {
    throw Error('Upstream compatibility anchor not unique or missing: ' + before.slice(0, 80));
  }
  return source.replace(before, after);
}

function readSources() {
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(DIR, 'MANIFEST.json'), 'utf8'));
  } catch {
    throw Error('Cannot read vendored upstream MANIFEST.json');
  }
  const sources = {};
  for (const [name, digest] of Object.entries(manifest.files)) {
    const bytes = fs.readFileSync(path.join(DIR, name));
    if (crypto.createHash('sha256').update(bytes).digest('hex') !== digest) {
      throw Error('Upstream integrity mismatch: ' + name);
    }
    if (/\.(js|html|css)$/.test(name)) sources[name] = bytes.toString('utf8');
  }
  return sources;
}

const CUSTOM_CSS = `
/* SenseTV 55E7NQ: dezente Anpassungen fuer MTK9603 (nur transform/opacity, kein backdrop-filter) */
body.no-quotes #quotes { display: none; }
#colorhint {
  position: absolute;
  right: 80px;
  bottom: 18px;
  height: 30px;
  line-height: 30px;
  font-size: 20px;
  font-weight: 500;
  white-space: nowrap;
  color: rgba(29, 29, 31, 0.72);
  -webkit-transition: opacity 0.2s;
  transition: opacity 0.2s;
}
.night #colorhint { color: rgba(245, 245, 247, 0.72); }
.drawer-open #colorhint { opacity: 0; }
#colorhint .ck { display: inline-block; margin-left: 26px; }
#colorhint .dot {
  display: inline-block;
  width: 13px;
  height: 13px;
  border-radius: 7px;
  margin-right: 9px;
  vertical-align: -1px;
}
#colorhint .dot.red { background: #FF453A; }
#colorhint .dot.green { background: #30D158; }
#colorhint .dot.yellow { background: #FFD60A; }
#colorhint .dot.blue { background: #0A84FF; }
/* Gaming-Kachel im Drawer */
.gaming .big { position: absolute; left: 34px; right: 34px; top: 78px; font-size: 52px; font-weight: 600; line-height: 60px; white-space: nowrap; overflow: hidden; font-feature-settings: 'tnum'; }
.gaming .line { position: absolute; left: 34px; right: 34px; font-size: 27px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.gaming .muted { font-size: 22px; color: #6E6E73; }
.night .gaming .muted { color: rgba(255, 255, 255, 0.6); }
.gaming .ok { color: #248A3D; }
.night .gaming .ok { color: #30D158; }
/* Hintergrundbild: statisches JPEG, nur Opacity-Uebergang (keine Filter/Blur -> GPU-schonend) */
#wall { background-size: cover; background-position: center; background-repeat: no-repeat; opacity: 0; -webkit-transition: opacity 0.6s; transition: opacity 0.6s; }
#wall.on { opacity: 1; }
.wallpaper #sky .veil { background: rgba(245, 245, 247, 0.38); }
.night.wallpaper #sky .veil { background: rgba(0, 0, 0, 0.2); }
.tile img.logo.fill, .cell .face img.logo.fill {
  left: 0;
  top: 0;
  width: 100%;
  height: 100%;
  max-width: none;
  max-height: none;
  -webkit-transform: none;
  transform: none;
}
`;

function scopeCSS(input) {
  let css = input.replace(/\/\*[\s\S]*?\*\//g, '').replace(/@font-face\s*\{[^}]*\}/g, '');
  if (css.includes('@')) throw Error('Unexpected CSS at-rule');
  css = css.replace(/([^{}]+)\{([^{}]*)\}/g, (_rule, selectors, body) => {
    const scoped = selectors.trim().split(',').map(value => {
      let selector = value.trim().replace(/#([\w-]+)/g, '#' + PREFIX + '$1')
        .replace(/(^|[\s>+~,(])(img|svg|canvas)(?=$|[\s.#:[>+~,])/g, (_m, boundary, tag) =>
          boundary + ({ img: '[data-fmtv-image]', svg: '[data-fmtv-vector]', canvas: '[data-fmtv-backdrop]' })[tag]);
      if (/^(html|body)\b/.test(selector)) return selector.replace(/^(html|body)\b/, ROOT);
      if (/^\.(night|drawer-open|no-picks|wallpaper)\b/.test(selector)) return ROOT + selector;
      return ROOT + ' ' + selector;
    });
    return [...new Set(scoped)].join(',') + '{' + body.replace(/'Inter'/g, "'FMTVWeb32'")
      .replace(/object-fit\s*:/g, 'background-size:').replace(/\bfill\s*:/g, 'color:')
      .replace(/border-radius\s*:\s*([^;]+);/g, (_m, radius) =>
        ['top-left', 'top-right', 'bottom-right', 'bottom-left']
          .map(corner => 'border-' + corner + '-radius:' + radius + ';').join('')) + '}';
  });
  return css;
}

function template(input) {
  const start = input.indexOf('<div id="stage">'), end = input.indexOf('<script src="config.js">');
  if (start < 0 || end < start) throw Error('Upstream body boundary changed');
  let html = input.slice(start, end).trim();
  // Hintergrundbild-Ebene direkt ueber dem grauen Verlauf (unter Schleier/Backdrop)
  html = replaceOnce(html, '    <div class="grad night"></div>',
    '    <div class="grad night"></div>\n    <div id="wall" class="grad"></div>');
  html = replaceOnce(
    html,
    '    <div id="platter"></div>\n    <div id="tiles"></div>\n  </div>',
    '    <div id="platter"></div>\n    <div id="tiles"></div>\n    <div id="colorhint"></div>\n  </div>'
  );
  return html
    .replace(/id="([\w-]+)"/g, 'id="' + PREFIX + '$1"')
    .replace(/<canvas id="([^"]+)" width="48" height="27"><\/canvas>/g, '<div id="$1" data-fmtv-backdrop="true"></div>');
}

function templateTree(html) {
  const roots = [], stack = [{ children: roots }];
  const tags = new Set(['div', 'span', 'h1', 'h2']);
  let end = 0;
  for (const match of html.matchAll(/<(\/?)([a-z0-9]+)([^>]*)>/g)) {
    if (html.slice(end, match.index).trim()) throw Error('Unexpected template text');
    end = match.index + match[0].length;
    const [, closing, tag, raw] = match;
    if (!tags.has(tag)) throw Error('Unexpected template element: ' + tag);
    if (closing) {
      if (raw.trim() || stack.length < 2 || stack.pop().tag !== tag) throw Error('Unbalanced template');
      continue;
    }
    const attrs = {};
    const remainder = raw.replace(/([a-z][a-z0-9-]*)="([^"]*)"/g, (_all, key, value) => {
      if (!['id', 'class', 'data-fmtv-backdrop'].includes(key)) throw Error('Unexpected template attribute: ' + key);
      attrs[key] = value;
      return '';
    });
    if (remainder.trim()) throw Error('Malformed template attribute');
    const node = { tag, attrs, children: [] };
    stack[stack.length - 1].children.push(node);
    stack.push(node);
  }
  if (stack.length !== 1 || html.slice(end).trim()) throw Error('Unbalanced template');
  return roots;
}

function dataSource(source) {
  let out = replaceOnce(source, "KEY.length + ':' + KEY.slice(-6) + ':' + REGION", "'native:' + REGION");
  // Standard-Theme ueber Config/Prefs steuerbar (dunkel als Vorgabe)
  out = replaceOnce(out, "    theme: function () { return pick('theme', 'auto'); },",
    "    theme: function () { return pick('theme', 'dark'); },\n" +
    "    wallpaper: function () { return pick('wallpaper', CONFIG.defaultWallpaper || 'none'); },");
  return out;
}

const HYDRATE = `
    nativeSnapshot: function (values, error, keyConfigured) {
      KEY = keyConfigured ? 'eyJ.native-worker' : '';
      function read(key) { try { return JSON.parse(values['fmtv.' + key] || 'null'); } catch (e) { return null; } }
      var w = read('weather'), p = read('prices'), r = read('recs');
      if (w && w.place === PLACE) { weather = parseWeather(w.body); weatherAt = w.at; }
      if (p && p.quote === QUOTE && parsePrices(p.body)) pricesAt = p.at;
      if (r) { picks = r.picks || []; listAt = r.listAt || 0; period = r.period; listLang = r.lang || ''; stamp = r.stamp || ''; }
      recsError = error || ''; changed();
    },
`;

function patchHome(source) {
  let home = source;

  // 1. Native compat hooks
  for (const [before, after] of [
    ['  function sym(name, parent, size) {', '  function sym(name, parent, size) {\n    if (Native) return Native.symbol(name, parent, size);'],
    ['  function coin(i, parent) {', '  function coin(i, parent) {\n    if (Native) return Native.coin(i, parent);'],
    ['  function lift(img) {', '  function lift(img) {\n    if (Native) return Native.lift(img);'],
    ['  function showSaver() {', '  function showSaver() {\n    if (document.hidden) return;'],
    ["      var canvas = $(next), ctx = canvas.getContext('2d');\n      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);",
     "      var canvas = $(next);\n      Native.backdrop(canvas, url);"],
    ["      w.id = 'weather';", "      w.id = '" + PREFIX + "weather';"],
    ["      q.id = 'prices';", "      q.id = '" + PREFIX + "prices';"],
    ['  function setClass(e, c, on) {', '  function setClass(e, c, on) {\n    if (Native) Native.invalidate();'],
    // Vorgerenderte 16:9-Kacheln (build-icons.py) fuellen die Kachel randlos
    ["  function showLogo(img, box, top, bottom, logo, own) {\n    img.className = 'logo';",
     "  function showLogo(img, box, top, bottom, logo, own) {\n    if (logo.fill) { img.className = 'logo fill'; img.src = logo.src; return; }\n    img.className = 'logo';"]
  ]) {
    home = replaceOnce(home, before, after);
  }

  // 2. Brand gradients & Shelf entries for Bazzite PC + Jellyfin + ARD/ZDF
  home = replaceOnce(
    home,
    "    ['netflix', /^netflix$/, /netflix/i, ['#0A0A0A', '#000000']],",
    "    ['bazzite', /^shortcut:bazzite$/i, /bazzite/i, ['#4B2BFF', '#0E62D8']],\n" +
    "    ['jellyfin', /^app:jellyfin$/i, /jellyfin/i, ['#AA5CC3', '#00A4DC']],\n" +
    "    ['netflix', /^netflix$/, /netflix/i, ['#0A0A0A', '#000000']],"
  );

  // 3. Deutsche Oberflaeche: Start-Titel, Tabs ("Start", "Alle Apps", "Eingänge"),
  //    Top-Buttons ("VIDAA App Store", "TV-Einstellungen", "Einstellungen") & Farbtasten-Legende
  home = replaceOnce(
    home,
    `  function renderTop() {
    $('title').textContent = tr('For You');
    var tabs = $('tabs');
    tabs.innerHTML = '';
    var names = [tr('Explore'), tr('Movies'), tr('Shows')];
    for (var i = 0; i < 3; i++) {
      var t = el('button', 'tab', tabs, names[i]);
      hover(t, Z.TOP, i);
    }
    var buttons = $('buttons');
    buttons.innerHTML = '';
    var defs = [['live_tv', tr('light|Live TV')], ['hdmi', tr('HDMI Inputs')], ['settings', tr('light|Settings')]];
    for (var b = 0; b < 3; b++) {
      var r = el('button', 'round' + (b === 2 ? ' last' : ''), buttons);
      r.style.left = (1596 + 88 * b) + 'px';
      sym(defs[b][0], r);
      el('div', 'tip', r, defs[b][1]);
      hover(r, Z.TOP, 3 + b);
    }
  }`,
    `  function findAppByQuery(q) {
    var low = String(q || '').toLowerCase();
    for (var i = 0; i < apps.length; i++) {
      if ((apps[i].id || '').toLowerCase() === low || (apps[i].title || '').toLowerCase().indexOf(low) >= 0) return apps[i];
    }
    return null;
  }

  function findStore() {
    for (var i = 0; i < apps.length; i++) if (apps[i].store) return apps[i];
    return findAppByQuery('app store') || findAppByQuery('vidaa store') || findAppByQuery('appstore');
  }

  function renderColorHint() {
    var box = $('colorhint');
    if (!box) return;
    box.innerHTML = '';
    var ck = CONFIG.colorKeys;
    if (!ck) return;
    var order = ['red', 'green', 'yellow', 'blue'];
    for (var i = 0; i < order.length; i++) {
      var k = order[i], cfg = ck[k];
      if (!cfg || !cfg.label) continue;
      var item = el('span', 'ck', box);
      el('span', 'dot ' + k, item);
      el('span', '', item, tr(cfg.label) + (cfg.long && cfg.long.label ? ' \\u00b7 2\\u00d7 ' + tr(cfg.long.label) : ''));
    }
  }

  function renderTop() {
    setClass(body, 'no-quotes', CONFIG.showQuotesInHeader === false);
    $('title').textContent = tr('Start');
    var tabs = $('tabs');
    tabs.innerHTML = '';
    var names = [tr('Start'), tr('All Apps'), tr('Inputs')];
    for (var i = 0; i < 3; i++) {
      var t = el('button', 'tab', tabs, names[i]);
      hover(t, Z.TOP, i);
    }
    var buttons = $('buttons');
    buttons.innerHTML = '';
    var defs = [['apps', tr('VIDAA App Store')], ['tv_settings', tr('TV Settings')], ['settings', tr('light|Settings')]];
    // Runde Buttons oben rechts sind redundant zu den Drawer-Verknuepfungen (config.showTopButtons)
    for (var b = 0; CONFIG.showTopButtons !== false && b < 3; b++) {
      var r = el('button', 'round' + (b === 2 ? ' last' : ''), buttons);
      r.style.left = (1596 + 88 * b) + 'px';
      sym(defs[b][0], r);
      el('div', 'tip', r, defs[b][1]);
      hover(r, Z.TOP, 3 + b);
    }
    renderColorHint();
    applyWallpaper();
  }

  function wallpapers() { return CONFIG.wallpapers || []; }
  function currentWallpaper() {
    var id = Prefs.wallpaper(), list = wallpapers();
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }
  function wallpaperName() { var w = currentWallpaper(); return w ? tr(w.name) : tr('Standard'); }
  function cycleWallpaper(d) {
    var ids = ['none'];
    for (var i = 0; i < wallpapers().length; i++) ids.push(wallpapers()[i].id);
    cycle('wallpaper', ids, currentWallpaper() ? Prefs.wallpaper() : 'none', d);
    applyWallpaper();
  }
  function applyWallpaper() {
    var node = $('wall'), w = currentWallpaper();
    if (!node) return;
    if (w) node.style.backgroundImage = 'url("' + w.src + '")';
    setClass(node, 'on', !!w);
    setClass(body, 'wallpaper', !!w);
  }`
  );

  // 3b. Einstellungen: Zeile "Hintergrund" direkt unter "Theme"
  home = replaceOnce(
    home,
    "        step: function (d) { cycle('theme', ['auto', 'light', 'dark'], theme, d); checkNight(); }},",
    "        step: function (d) { cycle('theme', ['auto', 'light', 'dark'], theme, d); checkNight(); }},\n" +
    "      {label: tr('Hintergrund'), value: wallpaperName(), step: function (d) { cycleWallpaper(d); }},"
  );

  // 4. Drawer Shortcuts erweitern um VIDAA App Store + deutsche Labels
  home = replaceOnce(
    home,
    `    drawerItems.push({label: tr('All Apps'), symbol: 'apps', run: openApps});
    drawerItems.push({label: tr('Home Settings'), symbol: 'settings', run: openSettings});
    drawerItems.push({label: tr('TV Settings'), symbol: 'tv_settings', run: tvSettings});`,
    `    drawerItems.push({label: tr('All Apps'), symbol: 'apps', run: openApps});
    drawerItems.push({label: tr('VIDAA App Store'), symbol: 'play', run: function () {
      var store = findStore();
      if (store) launcher(store.id, store.title)();
      else toast(trf("Couldn't open {app}.", {app: 'VIDAA App Store'}));
    }});
    drawerItems.push({label: tr('Settings'), symbol: 'settings', run: openSettings});
    drawerItems.push({label: tr('TV Settings'), symbol: 'tv_settings', run: tvSettings});`
  );

  // 4b. Ausgeblendete Eingaenge (hideInputs) als Untermenue "Weitere Eingänge" im Drawer
  home = replaceOnce(
    home,
    `    for (var i = 0; i < inputs.length; i++) {
      var x = inputs[i];
      drawerItems.push({label: x.label || tr('Live TV'), symbol: x.symbol, off: !x.connected, run: launcher(x.id, x.label)});
    }
    drawerInputs = drawerItems.length;`,
    `    var moreView = !!Native.showHiddenInputs, hiddenCount = 0;
    for (var i = 0; i < inputs.length; i++) {
      var x = inputs[i];
      if (x.hidden) hiddenCount++;
      if (!!x.hidden !== moreView) continue;
      drawerItems.push({label: x.label || tr('Live TV'), symbol: x.symbol, off: !x.connected, run: launcher(x.id, x.label)});
    }
    if (hiddenCount) {
      drawerItems.push({label: moreView ? tr('Zurück') : tr('Weitere Eingänge'),
        symbol: moreView ? 'chevron_down' : 'chevron_right',
        run: function () { Native.showHiddenInputs = !moreView; renderDrawer(); st.zone = Z.DRAWER; st.drawer = 0; updateFocus(); }});
    }
    drawerInputs = drawerItems.length;`
  );
  home = replaceOnce(
    home,
    "      if (k === 0 && drawerInputs) el('div', 'row-title', d, tr('Inputs')).style.left = '84px';",
    "      if (k === 0 && drawerInputs) el('div', 'row-title', d, moreView ? tr('Weitere Eingänge') : tr('Inputs')).style.left = '84px';"
  );
  home = replaceOnce(
    home,
    '  function closeDrawer() {',
    '  function closeDrawer() {\n    if (Native.showHiddenInputs) { Native.showHiddenInputs = false; renderDrawer(); }'
  );

  // 4c. Gaming-Kachel im Drawer (rechts neben dem Wetter, anstelle der ausgeschalteten Kursanzeige)
  home = replaceOnce(
    home,
    '    var wx = Prefs.weather(), coins = Data.activeCoins(), qt = coins.length > 0;',
    '    var wx = Prefs.weather(), coins = Data.activeCoins(), qt = coins.length > 0;\n' +
    '    var gm = !qt && CONFIG.gamingPanel !== false && !!TV.gaming;'
  );
  home = replaceOnce(
    home,
    "      w.style.width = ((qt ? split - 16 : 1840) - 80) + 'px';",
    "      w.style.width = ((qt || gm ? split - 16 : 1840) - 80) + 'px';"
  );
  home = replaceOnce(
    home,
    `      renderPrices(q, coins);
    }
  }`,
    `      renderPrices(q, coins);
    }
    if (gm) {
      var g = el('div', 'panel glass gaming', d), gl = wx ? split + 16 : 80;
      g.style.left = gl + 'px';
      g.style.width = (1840 - gl) + 'px';
      renderGaming(g);
    }
  }

  var GAME_MODES = {0: 'Aus', 1: 'An', 2: 'Auto'};
  var HDMI_FORMATS = {0: 'Standard', 1: 'Erweitert', 2: 'Auto', 3: 'Erweitert 144 Hz'};

  /** Aufloesung, Hz und HDR aus video.getVideoInfo() (Feldreihenfolge je Firmware verschieden). */
  function gamingSignal(info) {
    var res = '', hz = '', hdr = '';
    for (var i = 0; i < info.length; i++) {
      var s = String(info[i] || '').replace(/^\\s+|\\s+$/g, '');
      var m = /(\\d{3,4})\\s*[xX\\u00d7*]\\s*(\\d{3,4})/.exec(s);
      if (!res && m) res = m[1] + ' \\u00d7 ' + m[2];
      else if (!res && /^\\d{3,4}[pPiI]$/.test(s)) res = s;
      var h = /(\\d{2,3}(?:\\.\\d+)?)\\s*Hz/i.exec(s) || /@\\s*(\\d{2,3}(?:\\.\\d+)?)/.exec(s);
      if (!hz && h) hz = Math.round(parseFloat(h[1])) + ' Hz';
      if (!hdr && /HDR|HLG|Dolby/i.test(s)) hdr = s;
    }
    return {res: res, hz: hz, hdr: hdr};
  }

  function ago(at) {
    var min = Math.floor((Date.now() - at) / 60000);
    if (min < 1) return tr('gerade eben');
    if (min < 60) return trf('vor {n} Min.', {n: min});
    var h = Math.floor(min / 60);
    return h < 24 ? trf('vor {n} Std.', {n: h}) : trf('vor {n} Tagen', {n: Math.floor(h / 24)});
  }

  function renderGaming(card) {
    TV.gaming(function (g) {
      el('div', 'head', card, g.title + ' \\u00b7 ' + String(g.port).replace(/^HDMI(\\d)$/, 'HDMI $1'));
      el('div', 'side' + (g.connected ? ' ok' : ''), card, g.connected ? tr('Signal') : tr('Kein Signal'));
      var s = g.sample;
      if (!s) {
        el('div', 'big', card, tr('Noch keine Messung'));
        el('div', 'line', card, tr('Einmal auf den PC wechseln, dann erscheinen hier')).style.top = '152px';
        el('div', 'line', card, tr('Auflösung, Hz und VRR-Status.')).style.top = '192px';
        return;
      }
      var sig = gamingSignal(s.info);
      el('div', 'big', card, sig.res || sig.hz ? (sig.res || '?') + (sig.hz ? ' \\u00b7 ' + sig.hz : '') : tr('Kein Bildsignal'));
      var vrrOn = Number(s.vrr) > 0;
      var l1 = el('div', 'line', card, 'VRR: ' + (vrrOn ? tr('aktiv') : tr('inaktiv')) +
        (CONFIG.vrrRange ? ' \\u00b7 ' + CONFIG.vrrRange : ''));
      l1.style.top = '152px';
      if (vrrOn) setClass(l1, 'ok', true);
      el('div', 'line', card, tr('Spielmodus') + ': ' + (GAME_MODES[s.gameResponse] || '?') + ' \\u00b7 HDMI: ' +
        (HDMI_FORMATS[s.hdmiFormat] || '?') + (sig.hdr ? ' \\u00b7 ' + sig.hdr : '')).style.top = '196px';
      el('div', 'line muted', card, tr('Stand') + ': ' + ago(s.at)).style.top = '244px';
    });
  }`
  );

  // 5. Z.TOP activation: Start / Alle Apps / Eingaenge / VIDAA App Store / TV-Einstellungen / Einstellungen
  home = replaceOnce(
    home,
    `      case Z.TOP:
        if (st.top < 3) return;
        if (st.top === 3) { var live = liveTV(); if (live) launcher(live.id, tr('Live TV'))(); }
        else if (st.top === 4) { st.zone = Z.SHELF; openDrawer(); st.drawer = 1 < drawerInputs ? 1 : 0; updateFocus(); }
        else openSettings();
        return;`,
    `      case Z.TOP:
        if (st.top === 0) { st.zone = Z.SHELF; updateFocus(); }
        else if (st.top === 1) openApps();
        else if (st.top === 2) { st.zone = Z.SHELF; openDrawer(); st.drawer = 0; updateFocus(); }
        else if (st.top === 3) {
          var store = findStore();
          if (store) launcher(store.id, store.title)();
          else toast(trf("Couldn't open {app}.", {app: 'VIDAA App Store'}));
        }
        else if (st.top === 4) tvSettings();
        else openSettings();
        return;`
  );

  // 6. Keep focus on "Start" tab when moving across top tabs (Alle Apps / Eingaenge trigger on OK)
  home = replaceOnce(
    home,
    "          if (st.top < 3) selectTab(st.top);   // as on Apple TV: focusing a tab selects it",
    "          if (st.top === 0) selectTab(0);"
  );

  // 6b. Ohne Buttons oben rechts: Fokus bleibt auf den drei Tabs
  home = replaceOnce(
    home,
    '          st.top = Math.max(0, Math.min(5, st.top + dx));',
    '          st.top = Math.max(0, Math.min(CONFIG.showTopButtons === false ? 2 : 5, st.top + dx));'
  );

  // 7. Bildschirmschoner: ohne TMDB-Fotos die Hintergrundbilder im Wechsel, mit Uhr + Wetter
  home = replaceOnce(
    home,
    `  function saverPhotos() {
    return Data.showcase().filter(function (p) { return p.backdrop && Data.appFor(p.app); });
  }`,
    `  function saverPhotos() {
    var photos = Data.showcase().filter(function (p) { return p.backdrop && Data.appFor(p.app); });
    if (photos.length || (CONFIG.screensaver && CONFIG.screensaver.wallpapers === false)) return photos;
    var list = CONFIG.wallpapers || [], out = [];
    for (var i = 0; i < list.length; i++) out.push({src: list[i].src, title: list[i].name});
    return out;
  }

  function saverCaption() {
    var w = Data.weather, parts = [];
    if (Data.city) parts.push(Data.city);
    if (w) parts.push(Data.degrees(w.temp));
    return parts.join(' \\u00b7 ');
  }`
  );
  home = replaceOnce(
    home,
    "        back.style.backgroundImage = 'url(' + Data.image(p.backdrop, 'original') + ')';",
    "        back.style.backgroundImage = 'url(\"' + (p.src || Data.image(p.backdrop, 'original')) + '\")';"
  );
  home = replaceOnce(
    home,
    '        clock.lastChild.textContent = p.title;',
    '        clock.lastChild.textContent = p.src ? saverCaption() : p.title;'
  );
  home = replaceOnce(
    home,
    `      tickSaverClock(clock);
      saverTimer = setTimeout(next, 12000);`,
    `      if (!p && clock.lastChild) clock.lastChild.textContent = saverCaption();
      tickSaverClock(clock);
      saverTimer = setTimeout(next, p && p.src ? 30000 : 12000);`
  );
  home = replaceOnce(
    home,
    'var saverOn = false, idleAt = Date.now(), saverIndex = 0, saverTimer = 0, SAVER_AFTER = 5 * 60000;',
    'var saverOn = false, idleAt = Date.now(), saverIndex = Math.floor(Math.random() * 6), saverTimer = 0,\n' +
    '    SAVER_AFTER = Math.max(1, (CONFIG.screensaver && CONFIG.screensaver.minutes) || 5) * 60000;'
  );

  // 8. Farbtasten-Aktionen (Rot, Gruen, Gelb, Blau) im keydown-Handler
  home = replaceOnce(
    home,
    `    else if (k === TV.keys.back || k === 27 || k === 8) back();
    else return;`,
    `    else if (k === TV.keys.back || k === 27 || k === 8) back();
    else if (TV.keys.menu && k === TV.keys.menu) tvQuickSettings();
    else if (TV.keys.red && k === TV.keys.red) runColorKey('red');
    else if (TV.keys.green && k === TV.keys.green) runColorKey('green');
    else if (TV.keys.yellow && k === TV.keys.yellow) runColorKey('yellow');
    else if (TV.keys.blue && k === TV.keys.blue) runColorKey('blue');
    else return;`
  );

  home = replaceOnce(
    home,
    `  function poke() {`,
    `  function tvQuickSettings() {
    if (TV.quickSettings) TV.quickSettings(function (ok) {
      if (!ok) tvSettings();
    });
    else tvSettings();
  }

  var PICTURE_NAMES = {0: 'Dynamisch', 1: 'Standard', 2: 'Kino Nacht', 3: 'Kino Tag', 4: 'Spiel', 5: 'Sport',
    6: 'Kalibriert', 7: 'Art', 9: 'Filmmaker', 10: 'PC', 11: 'IMAX'};
  var colorPress = {slot: null, at: 0, timer: 0, long: false};

  // Farbtaste mit Zweitbelegung (ck.long): zweiter Druck bzw. Tastenwiederholung innerhalb 0,8 s = lang
  function runColorKey(slot) {
    var ck = CONFIG.colorKeys && CONFIG.colorKeys[slot];
    if (!ck) return;
    if (!ck.long) { runColorAction(ck); return; }
    var now = Date.now();
    if (colorPress.slot === slot && now - colorPress.at < 800) {
      colorPress.at = now;
      if (!colorPress.long) { colorPress.long = true; clearTimeout(colorPress.timer); runColorAction(ck.long); }
      return;
    }
    clearTimeout(colorPress.timer);
    colorPress = {slot: slot, at: now, timer: 0, long: false};
    colorPress.timer = setTimeout(function () {
      if (!colorPress.long && colorPress.slot === slot) { colorPress.slot = null; runColorAction(ck); }
    }, 800);
  }

  function runColorAction(ck) {
    if (sheetOpen()) closeSheets();
    if (ck.action === 'pictureMode') {
      if (!TV.pictureMode) return;
      TV.pictureMode(ck.modes || [1, 3, 9, 0], function (mode) {
        toast(mode === null ? tr('Bildmodus nicht verfügbar') : tr('Bildmodus') + ': ' + (PICTURE_NAMES[mode] || mode));
      });
    } else if (ck.action === 'drawer') {
      if (st.zone === Z.DRAWER) closeDrawer();
      else { st.zone = Z.SHELF; openDrawer(); st.drawer = 0; updateFocus(); }
    } else if (ck.action === 'tvSettings') {
      tvSettings();
    } else if (ck.action === 'apps') {
      openApps();
    } else if (ck.action === 'launch' && ck.target) {
      var target = findAppByQuery(ck.target);
      launcher(target ? target.id : ck.target, (target && target.title) || ck.label || ck.target)();
    }
  }

  function poke() {`
  );

  // 9. Native hooks & German first-run initialization fallback
  home = replaceOnce(
    home,
    '  // For the browser preview and tests.',
    `  Native.refreshMedia = function () { cards = []; renderCards(); renderShelf(); renderDrawer(); if (st.zone === Z.APPS) renderApps(); updateFocus(); };
  Native.refreshApps = function () { loadApps(function () { st.shelf = Math.min(st.shelf, Math.max(0, shelf.length - 1)); st.grid = Math.min(st.grid, Math.max(0, others.length - 1)); renderAll(); if (st.zone === Z.APPS) renderApps(); Data.refresh(); }); };
  Native.openInputs = function () { reset(); openDrawer(); st.drawer = 0; updateFocus(); };
  Native.notify = function (message) { if (!saverOn) toast(message); };
  // For the browser preview and tests.`
  );

  home = replaceOnce(
    home,
    "    loadApps(function () { renderShelf(); renderDrawer(); updateFocus(); Data.refresh(); });",
    "    if (TV.refresh) TV.refresh();\n    loadApps(function () { renderShelf(); renderDrawer(); updateFocus(); Data.refresh(); });"
  );

  return home;
}

function patchCatalogues(i18nSource) {
  // Ergaenze deutsche Schluessel fuer zusaetzliche Labels sauber im i18n-Katalog
  return replaceOnce(
    i18nSource,
    '"For You":"Für dich",',
    '"For You":"Für dich","Start":"Start","VIDAA App Store":"VIDAA App Store","Bazzite PC":"Bazzite PC","Jellyfin":"Jellyfin",'
  );
}

function buildProgram() {
  const s = readSources();
  const patchedI18n = patchCatalogues(s['i18n.js']);
  const { buildLocales, localizer } = require('./locale.cjs');
  const localeSource = 'var NativeLocale=(' + localizer.toString() + ')(' + JSON.stringify(buildLocales({ ...s, 'i18n.js': patchedI18n })) + ');';

  let strings = s['strings.js'];
  strings = replaceOnce(strings, '  function name(d, loc, options) {', '  function name(d, loc, options) { return NativeLocale.dateName(d, loc, options);');
  strings = replaceOnce(strings, '  function month(d, loc, withDay) {', '  function month(d, loc, withDay) { return NativeLocale.month(d, loc, withDay);');
  strings = replaceOnce(strings, '  function dayPeriod(d, loc) {', '  function dayPeriod(d, loc) { return NativeLocale.period(d, loc);');

  let data = dataSource(s['data.js']);
  data = replaceOnce(data, 'v.toLocaleString(I18N.locale(), {minimumFractionDigits: digits, maximumFractionDigits: digits})', 'NativeLocale.number(v, digits, I18N.locale())');
  data = replaceOnce(data, '    COINS: COINS,', HYDRATE + '    COINS: COINS,');

  const home = patchHome(s['home.js']);

  const prelude = `function(window, Native) {
    var document=window.document, navigator=window.navigator, localStorage=window.localStorage;
    var Image=window.Image, XMLHttpRequest=window.XMLHttpRequest;
    var setTimeout=window.setTimeout, clearTimeout=window.clearTimeout;
    var setInterval=window.setInterval, clearInterval=window.clearInterval;
    var TV=Native.TV;
  `;
  const wiring = `
    var nativeApps = [], originalSetApps = Data.setApps, originalRefresh = Data.refresh;
    Data.setApps = function(apps) { nativeApps=apps; originalSetApps(apps); };
    // Wetter direkt von Open-Meteo (Runtime-XHR laesst nur diese Abfrage zu; Preise/TMDB bleiben aus).
    Data.refresh = function() { try { originalRefresh(); } catch (e) {} };
    Data.settingsChanged = function() { Data.refresh(); };
    Data.image = function(path, size) { return Native.image(path, size || 'w1280'); };
    Native.attach({Data:Data, Prefs:Prefs, I18N:I18N});
  `;
  const source = prelude + [localeSource, s['coins.js'], patchedI18n, strings, s['zones.js'], 'window.ZONES=ZONES;', data, wiring, home].join('\n') +
    '\nreturn {Data:Data, Prefs:Prefs, I18N:I18N, control:window.FreeMyTV};\n}';
  new vm.Script('(' + source + ')');

  const html = template(s['index.html']);
  const css = scopeCSS(s['home.css'] + '\n' + CUSTOM_CSS);
  return { source, css, html, tree: templateTree(html) };
}

module.exports = { buildProgram, scopeCSS, template, templateTree, dataSource, patchHome, patchCatalogues, readSources, replaceOnce, CUSTOM_CSS };

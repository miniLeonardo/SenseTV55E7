'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');

function loadInto(file, sandbox) {
  sandbox = sandbox || {};
  sandbox.self = sandbox;
  if (!sandbox.setTimeout) sandbox.setTimeout = setTimeout;
  if (!sandbox.clearTimeout) sandbox.clearTimeout = clearTimeout;
  if (!sandbox.setInterval) sandbox.setInterval = setInterval;
  if (!sandbox.clearInterval) sandbox.clearInterval = clearInterval;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), sandbox, { filename: file });
  return sandbox;
}

test('config.js defines Bazzite HDMI2, Jellyfin WebApp, German defaults, blocklist and color keys', () => {
  const sb = loadInto('config.js');
  const cfg = sb.SenseLauncherConfig;
  assert.equal(cfg.language, 'de');
  assert.equal(cfg.defaultTheme, 'dark');
  assert.equal(cfg.bazzite.sourceId, 'HDMI2');
  assert.equal(cfg.bazzite.title, 'Bazzite PC');
  assert.equal(cfg.jellyfin.url, 'http://192.168.8.66:30013/web/#/home');
  assert.equal(cfg.jellyfin.storeType, 99);
  assert.ok(cfg.hideApps.includes('richtlinien'));
  assert.ok(cfg.hideApps.includes('public value'));
  assert.ok(cfg.hideApps.includes('e-manual'));
  assert.equal(cfg.colorKeys.green.target, 'shortcut:bazzite');
  assert.equal(cfg.colorKeys.yellow.target, 'app:jellyfin');
  assert.equal(cfg.colorKeys.blue.action, 'tvSettings');
});

test('tv-adapter + platform-adapter expose Bazzite HDMI2, Jellyfin StoreType 99 fallback, filtered inputs, and color keys', async () => {
  const calls = [];
  const sb = {};
  loadInto('config.js', sb);
  loadInto('platform-adapter.js', sb);
  loadInto('tv-adapter.js', sb);

  const mockApps = [
    { appId: '284', appName: 'TV Channels\u25b6', storeType: 99 },
    { appId: '1', appName: 'Netflix', storeType: 98, img: 'https://img.vidaahub.com/n.png' },
    { appId: '164', appName: 'APP STORE', storeType: 99, url: 'vidaa-store' },
    { appId: '296', appName: 'Richtlinien', storeType: 99 }
  ];
  const mockSources = [
    { sourceId: 'vidaahome', name: 'Home', sourceType: 'vidaahome', hasSignal: 1 },
    { sourceId: 'TV', name: 'TV Channels\u25b6', sourceType: 'physicalInput', hasSignal: 1 },
    { sourceId: 'AVS', name: 'AV', sourceType: 'physicalInput', hasSignal: 0 },
    { sourceId: 'HDMI1', name: 'Server', sourceType: 'physicalInput', hasSignal: 0 },
    { sourceId: 'HDMI2', name: 'PC', sourceType: 'physicalInput', hasSignal: 1 },
    { sourceId: 'HDMI3', name: 'HDMI3', sourceType: 'physicalInput', hasSignal: 0 },
    { sourceId: 'AirPlay', name: 'AirPlay', sourceType: 'AirPlay', hasSignal: 0 },
    { sourceId: 'AnyviewCast', name: 'Screen Sharing', sourceType: 'AnyviewCast', appId: '34', url: 'miracast', hasSignal: true },
    { sourceId: 'MusicSharing', name: 'Music Sharing', sourceType: 'MusicSharing', hasSignal: true }
  ];

  const events = {};
  const sdk = {
    key: { KEYMAP: { LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, ENTER: 13, BACK: 461, MENU_SRC: 409, RED: 420, GREEN: 421, YELLOW: 422, BLUE: 423 } },
    message: {
      on(ev, fn) { (events[ev] = events[ev] || []).push(fn); },
      off(ev, fn) { events[ev] = (events[ev] || []).filter(f => f !== fn); },
      emit(ev) { (events[ev] || []).forEach(fn => fn()); }
    },
    apc: {
      CMDMETHOD: { LAUNCHER_RECOMMEND: 52, SOURCE_LIST: 71 },
      start(payload) { calls.push({ type: 'apc.start', payload }); return true; }
    },
    me: {
      req(mod) {
        return {
          // VIDAA 09.60: Listen kommen verpackt als { result: [...] }
          getData(method, args) {
            if (mod === 'app-service' && method === 'getAppList') return { result: mockApps };
            if (mod === 'all-inputs' && method === 'getAllInputsData') return { result: mockSources };
            if (mod === 'app-service' && method === 'getAppInfo') {
              const found = mockApps.find(a => a.appId === args.appId);
              return found ? { result: found } : { result: null };
            }
          },
          open(target, arg) { calls.push({ type: mod + '.open', target, arg }); return true; },
          invoke(method, ...args) { calls.push({ type: mod + '.invoke', method, args }); return true; }
        };
      }
    }
  };

  const tv = sb.AlvidaaNativeWebTV(sdk, {
    back() {},
    holdScreenSaver() { return () => {}; },
    timeZone: () => 'Europe/Berlin'
  });
  assert.deepEqual([tv.keys.menu, tv.keys.red, tv.keys.green, tv.keys.yellow, tv.keys.blue], [409, 420, 421, 422, 423]);

  tv.start();
  assert.ok(events['o2n://app-service/all-apps-changed']);
  assert.ok(events['o2n://all-inputs/inputs-data-changed']);
  let gotApps, gotInputs;
  tv.apps(list => { gotApps = list; });
  tv.inputs(list => { gotInputs = list; });

  assert.equal(gotApps[0].id, 'shortcut:bazzite');
  assert.ok(gotApps.some(a => a.id === 'app:jellyfin'));
  assert.ok(gotApps.some(a => a.id === 'app:1' && a.title === 'Netflix'));
  assert.ok(gotApps.some(a => a.id === 'app:164' && a.store === true));
  assert.deepEqual(Array.from(gotInputs.filter(i => !i.hidden).map(i => i.label)), ['Bazzite PC', 'AirPlay', 'Screen Sharing', 'Music Sharing']);
  // ausgeblendete Eingaenge bleiben fuer das Untermenue "Weitere Eingänge" erhalten
  assert.deepEqual(Array.from(gotInputs.filter(i => i.hidden).map(i => i.label)), ['Live-TV', 'AV', 'Server (HDMI 1)', 'HDMI 3']);
  assert.equal(gotInputs.find(i => i.label === 'AirPlay').symbol, 'cast');
  assert.equal(gotInputs.find(i => i.label === 'Music Sharing').symbol, 'speaker');
  await new Promise(resolve => tv.launch('source:HDMI1', null, ok => { assert.equal(ok, true); resolve(); }));
  assert.equal(calls.pop().arg.sourceId, 'HDMI1');

  await new Promise(resolve => tv.launch('shortcut:bazzite', null, ok => { assert.equal(ok, true); resolve(); }));
  assert.equal(calls[0].type, 'live-tv.open');
  assert.equal(calls[0].target, 'liveTV');
  assert.equal(calls[0].arg.sourceId, 'HDMI2');
  assert.equal(calls[0].arg.changeChannelFrom, '7');

  await new Promise(resolve => tv.launch('app:jellyfin', null, ok => { assert.equal(ok, true); resolve(); }));
  assert.equal(calls[1].type, 'apc.start');
  assert.equal(calls[1].payload.storeType, 99);
  assert.equal(calls[1].payload.url, 'http://192.168.8.66:30013/web/#/home');

  await new Promise(resolve => tv.quickSettings(ok => { assert.equal(ok, true); resolve(); }));
  assert.equal(calls[2].type, 'setting.open');
  assert.equal(calls[2].arg.type, 'quickSettings');

  await new Promise(resolve => tv.launch('app:1', null, ok => { assert.equal(ok, true); resolve(); }));
  assert.equal(calls[3].type, 'apc.start');
  assert.equal(calls[3].payload.appId, '1');
  assert.equal(calls[3].payload.name, 'Netflix');

  // AirPlay / Bildschirmfreigabe / Musikfreigabe: all-inputs.changeSourceTo verzweigt selbst
  for (const [id, n] of [['source:AirPlay', 4], ['source:AnyviewCast', 5], ['source:MusicSharing', 6]]) {
    await new Promise(resolve => tv.launch(id, null, ok => { assert.equal(ok, true); resolve(); }));
    assert.equal(calls[n].type, 'all-inputs.invoke');
    assert.equal(calls[n].method, 'changeSourceTo');
    assert.deepEqual(calls[n].args, [id.slice(7), 'launcher']);
  }
  tv.stop();
});

test('config icon policy picks vector logo by name, raster tile by title, then by URL', () => {
  const T = n => 'file:///hisenseUI/var/local/artCache/free-my-tv/icons/' + n.repeat(16) + '.png';
  const sb = { SenseIconMap: {
    'match:netflix': T('a'), 'match:ardmediathek': T('b'),
    'title:chili': T('c'), 'https://img.vidaahub.com/x.png': T('d')
  } };
  loadInto('config.js', sb);
  const pick = (title, app) => (sb.AlvidaaWebAppPolicy({ title }, app) || {}).icon;
  assert.equal(pick('Netflix'), T('a'));
  assert.equal(pick('ARD Mediathek'), T('b'));
  assert.equal(pick('Chili'), T('c'));
  assert.equal(pick('Irgendwas', { img: 'https://img.vidaahub.com/x.png' }), T('d'));
  assert.equal(pick('Unbekannt', {}), undefined);
  assert.ok(pick('Bazzite PC').endsWith('/curated/bazzite.png'));
});

test('wallpaper setting, layer and scoped CSS are wired; no hiutils polling remains', () => {
  const { buildProgram } = require(path.join(ROOT, 'program.cjs'));
  const prog = buildProgram();
  assert.ok(prog.html.includes('id="fmtv-web-wall"'));
  assert.ok(prog.source.includes("tr('Hintergrund')"));
  assert.ok(prog.source.includes("pick('wallpaper', CONFIG.defaultWallpaper || 'none')"));
  assert.ok(prog.css.includes('#alvidaa-web-home.night.wallpaper #fmtv-web-sky .veil'));
  assert.ok(!prog.source.includes('Native.context('));
  const runtime = fs.readFileSync(path.join(ROOT, 'runtime.js'), 'utf8');
  assert.ok(!runtime.includes('/service/hiutils') && !runtime.includes('fileRead'));
  const sb = {};
  loadInto('config.js', sb);
  assert.ok(sb.SenseLauncherConfig.wallpapers.some(w => w.id === sb.SenseLauncherConfig.defaultWallpaper));
});

test('top buttons can be hidden, screensaver uses wallpapers with weather caption', () => {
  const { buildProgram } = require(path.join(ROOT, 'program.cjs'));
  const src = buildProgram().source;
  assert.ok(src.includes('CONFIG.showTopButtons !== false && b < 3'));
  assert.ok(src.includes('Math.min(CONFIG.showTopButtons === false ? 2 : 5, st.top + dx)'));
  assert.ok(src.includes('function saverCaption()'));
  assert.ok(src.includes("p.src || Data.image(p.backdrop, 'original')"));
  assert.ok(src.includes('CONFIG.screensaver.minutes'));
  assert.ok(src.includes('Native.notify = function (message)'));
  const sb = {};
  loadInto('config.js', sb);
  assert.equal(sb.SenseLauncherConfig.showTopButtons, false);
});

test('Bazzite hint fires once when HDMI2 gains signal', async () => {
  const sb = {};
  loadInto('config.js', sb);
  loadInto('platform-adapter.js', sb);
  loadInto('tv-adapter.js', sb);
  let signal = 0, hints = [];
  const events = {};
  const sdk = {
    key: { KEYMAP: { LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, ENTER: 13, BACK: 461 } },
    message: { on(ev, fn) { (events[ev] = events[ev] || []).push(fn); }, off() {} },
    apc: { CMDMETHOD: {}, start() { return true; } },
    me: { req(mod) { return { getData(method) {
      if (method === 'getAppList') return { result: [{ appId: '1', appName: 'Netflix' }] };
      if (method === 'getAllInputsData') return { result: [{ sourceId: 'HDMI2', name: 'PC', sourceType: 'physicalInput', hasSignal: signal }] };
    } }; } }
  };
  const tv = sb.AlvidaaNativeWebTV(sdk, { back() {}, holdScreenSaver() { return () => {}; },
    onBazziteReady: title => hints.push(title) });
  tv.start();
  assert.equal(hints.length, 0);
  signal = 1;
  events['o2n://all-inputs/inputs-data-changed'][0]();
  await new Promise(r => setTimeout(r, 500));
  assert.deepEqual(hints, ['Bazzite PC']);
  events['o2n://all-inputs/inputs-data-changed'][0]();
  await new Promise(r => setTimeout(r, 500));
  assert.equal(hints.length, 1);
  tv.stop();
});

test('CEC switches are ensured via modelJs and picture mode cycles', () => {
  const values = {
    'kilby.sl2.i32.cec.functionality': 1, 'kilby.sl2.i32.cec.device.autoon': 0,
    'kilby.sl2.i32.cec.remote.tv': 0, 'kilby.sl2.i32.cec.tv.standby': 1,
    'kilby.sl2.i32.video.enum.picture.adjustment': 3
  };
  const invoked = [];
  const sb = { _V_SDK_: { biz: { modelJs: {
    getIntValue: (k, d) => (k in values ? values[k] : d),
    setIntValue: (k, v) => { values[k] = v; },
    getStringVectorValue: () => ['', 'Bazzite PC'], getIntVectorValue: () => [0, 4],
    invoke: (k, args) => { invoked.push([k, args]); values['kilby.sl2.i32.video.enum.picture.adjustment'] = Number(args[0]); }
  } } } };
  loadInto('platform-adapter.js', sb);
  const sdk = { key: { KEYMAP: {} }, message: { on() {}, off() {} }, apc: {}, me: { req() { return { getData() { return { result: [] }; } }; } } };
  const p = sb.AlvidaaNativePlatform(sdk, () => {});
  const changed = p.ensureCec({ functionality: true, deviceAutoOn: true, tvAutoOn: true, deviceStandby: true });
  assert.deepEqual(Array.from(changed), ['deviceAutoOn=1', 'tvAutoOn=1']);
  const s = p.cecStatus();
  assert.equal(s.tvAutoOn, 1);
  assert.deepEqual(Array.from(s.devices), ['', 'Bazzite PC']);
  assert.equal(p.pictureMode([1, 3, 9, 0]), 9);
  assert.equal(JSON.stringify(invoked[0]), JSON.stringify(['kilby.sl2.action.video.set.picture.adjustment', ['9', '1', '1']]));
  assert.equal(p.pictureMode([1, 3, 9, 0]), 0);
  assert.equal(p.pictureMode([1, 3, 9, 0]), 1);
});

test('VRR: FreeSync/ALLM ensured when supported, HDMI format only on active HDMI2', () => {
  const values = {
    'kilby.sl2.i32.video.freesync.mode.enable': 0, 'kilby.sl2.i32.video.freesync.mode.supported': 1,
    'kilby.sl2.i32.video.allm.mode.enable': 1, 'kilby.sl2.i32.video.allm.mode.supported': 1,
    'kilby.sl2.i32.video.enum.hdmi.signal.format': 0, 'kilby.sl2.i32.video.vrr.status.value': 0
  };
  let path = 'launcher';
  const sb = { _V_SDK_: { biz: {
    source: { getCurrentPath: () => path },
    modelJs: {
      getIntValue: (k, d) => (k in values ? values[k] : d), setIntValue: (k, v) => { values[k] = v; },
      getStringVectorValue: () => [], getIntVectorValue: () => [1, 1, 1, 0, 0], invoke() {}
    }
  } } };
  loadInto('platform-adapter.js', sb);
  const sdk = { key: { KEYMAP: {} }, message: { on() {}, off() {} }, apc: {}, me: { req() { return { getData() { return { result: [] }; } }; } } };
  const p = sb.AlvidaaNativePlatform(sdk, () => {});
  assert.deepEqual(Array.from(p.ensureVideo({ freesync: true, allm: true })), ['freesync=1']);
  values['kilby.sl2.i32.video.instant.game.response.supported'] = 1;
  values['kilby.sl2.i32.video.enum.instant.game.response'] = 1;   // bewusst "An"
  assert.deepEqual(Array.from(p.ensureVideo({ gameResponse: 2 })), []);
  values['kilby.sl2.i32.video.enum.instant.game.response'] = 0;   // "Aus" -> Auto
  assert.deepEqual(Array.from(p.ensureVideo({ gameResponse: 2 })), ['gameResponse=2']);
  assert.equal(p.videoStatus().freesync, 1);
  assert.match(p.hdmiFormat('HDMI2', 1), /^skip/);
  path = 'rec://plain/hdmi?id=0';                       // HDMI1 aktiv -> nicht anfassen
  assert.match(p.hdmiFormat('HDMI2', 1), /^skip/);
  path = 'rec://plain/hdmi?id=1';                       // HDMI2 aktiv
  assert.equal(p.hdmiFormat('HDMI2', 1), '0 -> 1');
  assert.equal(values['kilby.sl2.i32.video.enum.hdmi.signal.format'], 1);
  assert.equal(p.hdmiFormat('HDMI2', 1), 'unchanged 1');
  const cfg = {};
  loadInto('config.js', cfg);
  assert.equal(cfg.SenseLauncherConfig.video.bazziteHdmiFormat, 1);
});

test('gaming panel: signal parsing and HDMI2 sampling', () => {
  const { buildProgram } = require(path.join(ROOT, 'program.cjs'));
  const src = buildProgram().source;
  assert.ok(src.includes('function renderGaming(card)'));
  assert.ok(src.includes("var gm = !qt && CONFIG.gamingPanel !== false && !!TV.gaming;"));
  const fn = src.match(/  function gamingSignal\(info\) \{[\s\S]*?\n  \}\n/)[0];
  const gamingSignal = new Function(fn + 'return gamingSignal;')();
  assert.deepEqual({ ...gamingSignal(['HDMI 2', '3840x2160', '60Hz', '16:9', 'HDR10']) },
    { res: '3840 × 2160', hz: '60 Hz', hdr: 'HDR10' });
  assert.deepEqual({ ...gamingSignal(['1080p', '119.88 Hz']) }, { res: '1080p', hz: '120 Hz', hdr: '' });
  assert.deepEqual({ ...gamingSignal(['3840x2160@60']) }, { res: '3840 × 2160', hz: '60 Hz', hdr: '' });

  let cur = 'dmp';
  const intervals = [];
  const values = { 'kilby.sl2.i32.video.vrr.status.value': 1, 'kilby.sl2.i32.video.enum.hdmi.signal.format': 1,
    'kilby.sl2.i32.video.enum.instant.game.response': 2 };
  const sb = { setInterval: fn => { intervals.push(fn); return 1; }, _V_SDK_: { biz: {
    source: { getCurrentPath: () => cur },
    video: { getVideoInfo: () => ['HDMI 2', '3840x2160', '60Hz', '16:9', 'SDR'] },
    modelJs: { getIntValue: (k, d) => (k in values ? values[k] : (d == null ? 0 : d)), setIntValue() {},
      getStringVectorValue: () => ['', '8'], getIntVectorValue: () => [], invoke() {} }
  } } };
  loadInto('config.js', sb);
  loadInto('platform-adapter.js', sb);
  loadInto('tv-adapter.js', sb);
  const sdk = { key: { KEYMAP: {} }, message: { on() {}, off() {} }, apc: {},
    me: { req(mod) { return { getData(m) {
      if (m === 'getAllInputsData') return { result: [{ sourceId: 'HDMI2', name: 'PC', sourceType: 'physicalInput', hasSignal: 1 }] };
      return { result: [] };
    } }; } } };
  const tv = sb.AlvidaaNativeWebTV(sdk, { back() {}, holdScreenSaver() { return () => {}; } });
  tv.start();
  let g;
  tv.gaming(x => { g = x; });
  assert.equal(g.sample, null);
  assert.equal(g.connected, true);
  intervals[0]();                       // Home aktiv -> keine Messung
  tv.gaming(x => { g = x; });
  assert.equal(g.sample, null);
  cur = 'HDMI2';                       // Bazzite-Eingang aktiv -> Messung
  intervals[0]();
  tv.gaming(x => { g = x; });
  assert.equal(g.sample.vrr, 1);
  assert.equal(g.sample.gameResponse, 2);
  assert.equal(g.sample.info[1], '3840x2160');
  assert.equal(g.title, 'Bazzite PC');
  tv.stop();
});

test('blue key has picture-mode second function (double/long press) and CEC config', () => {
  const { buildProgram } = require(path.join(ROOT, 'program.cjs'));
  const src = buildProgram().source;
  assert.ok(src.includes('function runColorAction(ck)'));
  assert.ok(src.includes("ck.action === 'pictureMode'"));
  assert.ok(src.includes('now - colorPress.at < 800'));
  const sb = {};
  loadInto('config.js', sb);
  const c = sb.SenseLauncherConfig;
  assert.equal(c.colorKeys.blue.long.action, 'pictureMode');
  assert.equal(c.cec.ensure.tvAutoOn, true);
  assert.equal(c.bazzite.wakeUrl, '');
});

test('AdGuard blocklist targets ad/ACR hosts but not app/DRM infrastructure', () => {
  const list = fs.readFileSync(path.join(ROOT, 'adguard/vidaa-blocklist.txt'), 'utf8');
  const active = list.split('\n').filter(l => l.startsWith('||'));
  for (const host of ['rsc-mntz.vidaahub.com', 'unruly.co', 'rpt-mntz.vidaahub.com']) {
    assert.ok(active.some(l => l.includes(host)), host);
  }
  for (const keep of ['img.vidaahub', 'layout-ui', 'drm-vss', 'tvmodules-vidaa', 'appstore-vidaa', 'file-dl']) {
    assert.ok(!active.some(l => l.includes(keep)), keep);
  }
  assert.ok(active.every(l => l.endsWith('$client=192.168.8.202')));
});

test('compat picks nearest built optical size and nearest symbol color', () => {
  const sb = {};
  loadInto('compat.js', sb);
  const src = fs.readFileSync(path.join(ROOT, 'compat.js'), 'utf8');
  assert.ok(src.includes('opticalFor(size)'));
  assert.ok(!src.includes("throw Error('Unbuilt symbol color"));
});

test('drawer offers hidden inputs as "Weitere Eingänge" submenu', () => {
  const { buildProgram } = require(path.join(ROOT, 'program.cjs'));
  const src = buildProgram().source;
  assert.ok(src.includes("tr('Weitere Eingänge')"));
  assert.ok(src.includes('Native.showHiddenInputs = !moreView'));
});

test('compat lift serves prebuilt 16:9 tiles from SenseIconMap', () => {
  const sb = { SenseIconMap: {
    'https://img.vidaahub.com/vidaa/a.png': 'file:///hisenseUI/var/local/artCache/free-my-tv/icons/0123456789abcdef.png',
    'https://img.vidaahub.com/vidaa/bad.png': 'https://evil.example/x.png'
  } };
  loadInto('compat.js', sb);
  const native = sb.AlvidaaNativeWebCompat(sb, {}, { assetBase: '', assets: { colors: [], symbols: [] } });
  assert.deepEqual({ ...native.lift({ src: 'https://img.vidaahub.com/vidaa/a.png' }) },
    { src: 'file:///hisenseUI/var/local/artCache/free-my-tv/icons/0123456789abcdef.png', fill: true });
  assert.deepEqual({ ...native.lift({ src: 'https://img.vidaahub.com/vidaa/bad.png' }) }, { src: 'https://img.vidaahub.com/vidaa/bad.png' });
  const { buildProgram } = require(path.join(ROOT, 'program.cjs'));
  const prog = buildProgram();
  assert.ok(prog.source.includes("img.className = 'logo fill'"));
  assert.ok(prog.css.includes('.logo.fill'));
});

test('Bazzite shortcut works before inputs load and falls back to changeSourceTo', async () => {
  const sb = {};
  loadInto('config.js', sb);
  loadInto('platform-adapter.js', sb);
  const calls = [];
  const sdk = {
    key: { KEYMAP: {} },
    message: { on() {}, off() {} },
    apc: { CMDMETHOD: { LAUNCHER_RECOMMEND: 52 }, start() { return true; } },
    me: {
      req(mod) {
        return {
          getData() { return { result: null }; },   // Dienst noch nicht bereit
          open() { throw new Error('live-tv unavailable'); },
          invoke(method, ...args) { calls.push({ mod, method, args }); return true; }
        };
      }
    }
  };
  const platform = sb.AlvidaaNativePlatform(sdk, () => {});
  platform.start();
  assert.throws(() => platform.changeSource('HDMI2'), /not in the current native input list/);
  assert.equal(platform.changeSource('HDMI2', true), true);
  assert.deepEqual(calls[0], { mod: 'all-inputs', method: 'changeSourceTo', args: ['HDMI2', 'launcher'] });
  platform.stop();
});

test('shelf migration drops a shortcut-only shelf but keeps real custom orders', () => {
  const { storage } = require(path.join(ROOT, 'runtime.js'));
  function run(shelf) {
    const map = { 'alvidaa.freeMyTV.web.fmtv.prefs': JSON.stringify({ theme: 'dark', shelf }) };
    const sdk = { storage: { get: k => (k in map ? map[k] : null), set: (k, v) => { map[k] = v; } } };
    storage(sdk);
    return JSON.parse(map['alvidaa.freeMyTV.web.fmtv.prefs']).shelf;
  }
  assert.equal(run(['app:jellyfin', 'shortcut:bazzite']), null);
  assert.deepEqual(run(['app:1', 'shortcut:bazzite']), ['app:1', 'shortcut:bazzite']);
});

test('runtime passes Solingen weather location and only allows Open-Meteo XHR', async () => {
  const sb = {};
  loadInto('config.js', sb);
  assert.equal(sb.SenseLauncherConfig.weather.city, 'Solingen');
  const src = fs.readFileSync(path.join(ROOT, 'runtime.js'), 'utf8');
  const fn = new Function(src.match(/var WEATHER_URL = [^\n]+\n/)[0] +
    src.match(/function weatherOnlyXHR[\s\S]*?\n  }\n/)[0] + 'return weatherOnlyXHR;')();
  const opened = [];
  class FakeXHR {
    open(method, url) { opened.push([method, url]); }
    send() { opened.push(['send']); }
  }
  const host = { XMLHttpRequest: FakeXHR, setTimeout };
  const XHR = fn(host);
  const ok = new XHR();
  ok.open('GET', 'https://api.open-meteo.com/v1/forecast?latitude=51.1714&longitude=7.0838&current=temperature_2m&timezone=auto');
  ok.send();
  assert.equal(opened.length, 2);
  const bad = new XHR();
  const failed = new Promise(resolve => { bad.onerror = resolve; });
  bad.open('GET', 'https://api.binance.com/api/v3/ticker/24hr');
  bad.send();
  await failed;
  assert.equal(opened.length, 2);
});

test('program.cjs compiles valid ES5 program with German labels, quickSettings, and trf formatting', () => {
  const { buildProgram } = require(path.join(ROOT, 'program.cjs'));
  const prog = buildProgram();
  assert.ok(prog.css.includes('#fmtv-web-colorhint'));
  assert.ok(!prog.css.includes('backdrop-filter'));
  assert.ok(prog.source.includes('runColorKey'));
  assert.ok(prog.source.includes('tvQuickSettings'));
  assert.ok(!prog.source.includes('toast(tr("Couldn\'t open {app}."'));
  assert.ok(prog.html.includes('fmtv-web-colorhint'));
});

/* VIDAA Web-TV-Adapter mit Config-gesteuerter Eingangsfilterung/Umbenennung,
 * nativem Bazzite-HDMI-Shortcut, Jellyfin-Vollbild-WebApp und Farbtasten-Mapping.
 */
(function (root) {
  "use strict";
  function createWebTV(sdk, options) {
    options = options || {};
    var createPlatform = options.createPlatform || root.AlvidaaNativePlatform;
    if (typeof createPlatform !== "function") throw new Error("Native SDK platform is required");
    if (typeof options.back !== "function" || typeof options.holdScreenSaver !== "function") {
      throw new Error("Native Back and screensaver lifecycle adapters are required");
    }
    var apps = [], inputs = [], appIds = {}, sourceIds = {}, shortcutSources = {}, customWebApps = {};
    var running = false, releaseSaver = null, signature = "", bazziteLive = null;
    var keys = sdk.key.KEYMAP;

    function cfg() { return root.SenseLauncherConfig || {}; }
    function validId(value) {
      return (typeof value === "string" && value.trim() !== "") ||
        (typeof value === "number" && isFinite(value));
    }
    function icon(app) {
      var values = [app.img, app.presetImg, app.icon, app.appIcon];
      for (var i = 0; i < values.length; i++) {
        var value = values[i];
        if (typeof value !== "string" || /[\x00-\x1f\\]/.test(value)) continue;
        if (/(^|\/)\.\.(\/|$)/.test(value) || /%2e|%2f|%5c/i.test(value)) continue;
        if (/^var\/local\/storeAppIcon\//.test(value)) return "file:///hisenseUI/" + value;
        if (/^file:\/\/\//.test(value) || /^\/(?!\/)/.test(value)) return value;
        if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value) && value.length <= 1048576) return value;
      }
      var policy = root.AlvidaaWebIconPolicy;
      if (typeof policy === "function") {
        try { var vendor = policy(app); if (typeof vendor === "string" && vendor) return vendor; }
        catch (_) {}
      }
      return "";
    }
    function sourceName(input, renames) {
      var sid = String(input.sourceId);
      if (renames && Object.prototype.hasOwnProperty.call(renames, sid) && renames[sid]) {
        return String(renames[sid]);
      }
      var name = (typeof input.rename === "string" && input.rename.trim() && input.rename) ||
        (typeof input.name === "string" && input.name.trim() && input.name) || sid;
      if (/^[A-Z]{2,4}[0-9]{4,}$/.test(name) && sdk.i18n && sdk.i18n.t) {
        try { var translated = sdk.i18n.t(name); return translated && translated !== name ? translated : input.name || name; }
        catch { return input.name || name; }
      }
      return name;
    }
    function update(data) {
      if (!running) return;
      var conf = cfg();
      var hideInputs = Array.isArray(conf.hideInputs) ? conf.hideInputs.map(function (s) { return String(s).toLowerCase(); }) : [];
      var renames = conf.renameInputs || {};

      appIds = Object.create(null);
      sourceIds = Object.create(null);
      shortcutSources = Object.create(null);
      customWebApps = Object.create(null);
      apps = [];

      // 1. Optionaler Direkt-Shortcut fuer Bazzite PC (HDMI2), prominent als Kachel #1
      var bazzite = conf.bazzite;
      if (bazzite && bazzite.id && bazzite.sourceId) {
        shortcutSources[bazzite.id] = bazzite.sourceId;
        apps.push({
          id: bazzite.id,
          title: bazzite.title || "Bazzite PC",
          icon: bazzite.icon || "",
          color: (bazzite.colors && bazzite.colors[0]) || "#4B2BFF"
        });
      }

      // 2. Native Apps aus app-service einlesen
      var hasNativeJellyfin = false;
      data.apps.forEach(function (app) {
        if (!app || !validId(app.appId) || typeof app.appName !== "string" || !app.appName.trim()) return;
        var nativeId = String(app.appId), id = "app:" + nativeId;
        if (!nativeId || nativeId === "206" || nativeId === "vidaa-home" || id in appIds) return;
        appIds[id] = nativeId;
        if (nativeId === "jellyfin" || app.appName.toLowerCase() === "jellyfin") hasNativeJellyfin = true;
        var entry = { id: id, title: app.appName, icon: icon(app),
          color: /^#[0-9a-f]{6}$/i.test(app.bgColor || "") ? app.bgColor : "" };
        // VIDAA App Store (Stock-Kachel "APP STORE", url "vidaa-store") fuer Top-Button/Drawer markieren
        if (app.url === "vidaa-store" || /^(vidaa[ -]?)?app ?store$|^vidaa ?store$/i.test(app.appName.trim())) {
          entry.store = true;
        }
        var curate = root.AlvidaaWebAppPolicy;
        if (typeof curate === "function") {
          try {
            var curated = curate(entry, app);
            if (curated && typeof curated === "object") {
              if (typeof curated.icon === "string" && curated.icon) entry.icon = curated.icon;
              if (typeof curated.color === "string" && /^#[0-9a-f]{6}$/i.test(curated.color)) entry.color = curated.color;
            }
          } catch (_) {}
        }
        apps.push(entry);
      });

      // 3. Jellyfin als eigenstaendige Vollbild-WebApp einhaengen (oder direkten WebApp-Fallback registrieren)
      var jf = conf.jellyfin;
      if (jf && jf.url) {
        var jfId = jf.id || "app:jellyfin";
        customWebApps[jfId] = jf;
        if (!hasNativeJellyfin) {
          apps.push({
            id: jfId,
            title: jf.title || "Jellyfin",
            icon: jf.icon || "",
            color: (jf.colors && jf.colors[0]) || "#AA5CC3"
          });
        }
      }

      // 4. Eingaenge verarbeiten: interne sourceIds behalten, in UI nach hideInputs filtern
      inputs = [];
      data.sources.forEach(function (input) {
        if (!input || !validId(input.sourceId)) return;
        var nativeId = input.sourceId, id = "source:" + nativeId;
        if (nativeId === "vidaahome" || id in sourceIds) return;
        sourceIds[id] = nativeId;
        var lowId = String(nativeId).toLowerCase();
        var label = sourceName(input, renames);
        // Ausgeblendete Eingaenge bleiben ueber das Drawer-Untermenue "Weitere Eingänge" erreichbar
        var hidden = hideInputs.indexOf(lowId) >= 0 || hideInputs.indexOf(label.toLowerCase()) >= 0;
        if (input.visible === false || input.visible === 0 || input.visible === "0") hidden = true;
        var live = nativeId === "TV", hdmi = /^HDMI\d+$/i.test(String(nativeId));
        var isBazzite = bazzite && bazzite.sourceId === nativeId;
        var type = String(input.sourceType || nativeId);
        var symbol = live ? "live_tv" : isBazzite ? "gamepad" : hdmi ? "hdmi" :
          /^(AirPlay|AnyviewCast)$/.test(type) ? "cast" : type === "MusicSharing" ? "speaker" :
          type === "Media" ? "play" : "tv";
        inputs.push({
          id: id,
          key: live ? "live" : lowId,
          label: label,
          symbol: symbol,
          hidden: hidden,
          connected: input.hasSignal !== false && input.hasSignal !== 0
        });
      });

      // Bazzite-Hinweis: HDMI2 bekommt Signal (PC per CEC eingeschaltet) -> einmalig melden
      if (bazzite && bazzite.sourceId) {
        var pc = inputs.filter(function (i) { return i.id === "source:" + bazzite.sourceId; })[0];
        var live = !!(pc && pc.connected);
        if (bazziteLive === false && live && typeof options.onBazziteReady === "function") {
          try { options.onBazziteReady(bazzite.title || "Bazzite PC"); } catch (_) {}
        }
        if (pc) bazziteLive = live;
      }

      var next = JSON.stringify([apps, inputs]);
      if (next !== signature) {
        signature = next;
        if (platform && typeof platform.log === "function") {
          var tiles = apps.filter(function (a) { return /\/free-my-tv\/(icons|curated)\//.test(a.icon || ""); }).length;
          platform.log("apps=" + apps.length + " tiles=" + tiles + " inputs=" + inputs.length);
        }
        if (options.onChange) options.onChange();
      }
    }

    var platform = createPlatform(sdk, update);
    // Gaming-Status des Bazzite-Eingangs: global (ueberlebt Launcher-Remounts), alle 15 s gemessen,
    // solange HDMI2 aktiv ist. Der Drawer zeigt den letzten Stand (Launcher ist nur auf Home sichtbar).
    var gaming = root.__senseGaming || (root.__senseGaming = { sample: null, last: "" });
    function onBazziteSource(path) {
      var bz = cfg().bazzite, cur = String(path || "").toUpperCase();
      if (!bz || !bz.sourceId || cur.indexOf("HDMI") < 0) return false;
      var id = String(bz.sourceId).toUpperCase(), port = Number(id.replace(/\D/g, "")) - 1;
      return cur.indexOf(id) >= 0 || cur.indexOf("ID=" + port) >= 0;
    }
    function sampleGaming() {
      if (typeof platform.videoStatus !== "function") return false;
      var v = platform.videoStatus();
      if (!onBazziteSource(v.source)) return false;
      var info = [];
      try {
        var raw = root._V_SDK_.biz.video.getVideoInfo();
        if (raw && raw.length != null) info = Array.prototype.slice.call(raw).map(String);
      } catch (_) {}
      gaming.sample = { at: Date.now(), info: info, vrr: v.vrr, hdmiFormat: v.hdmiFormat,
        gameResponse: v.gameResponse, device: Array.prototype.slice.call(v.hdmiInfo || []).map(String) };
      var line = JSON.stringify([info, v.vrr, v.hdmiFormat, v.gameResponse]);
      if (line !== gaming.last) { gaming.last = line; platform.log("gaming " + line); }
      return true;
    }
    // Globale Timer; unref haelt Node (Tests) nicht am Leben, auf dem TV gibt es kein unref
    function background(timer) {
      if (timer && typeof timer.unref === "function") timer.unref();
      return timer;
    }
    if (!root.__senseGamingTimer && typeof root.setInterval === "function") {
      root.__senseGamingTimer = background(root.setInterval(function () {
        try { sampleGaming(); } catch (_) {}
      }, 15000));
    }

    // Nach dem Wechsel auf den Bazzite-PC: HDMI-Signalformat (VRR) sicherstellen und Signal/VRR protokollieren.
    // Laeuft ueber globale Timer weiter, auch wenn die Launcher-Route waehrenddessen deaktiviert wird.
    function afterBazziteSwitch(sourceId) {
      var video = cfg().video || {}, format = video.bazziteHdmiFormat;
      if (typeof platform.videoStatus !== "function") return;
      background(root.setTimeout(function () {
        try {
          if (format != null && format !== "") platform.log("hdmiFormat " + sourceId + ": " + platform.hdmiFormat(sourceId, format));
        } catch (error) { report("hdmiFormat", error); }
      }, 6000));
      [12000, 45000].forEach(function (delay) {
        background(root.setTimeout(function () {
          try { sampleGaming(); platform.log("video@" + (delay / 1000) + "s " + JSON.stringify(platform.videoStatus())); }
          catch (error) { report("video", error); }
        }, delay));
      });
    }
    // Optional: Weck-URL (z. B. Wake-on-LAN-Dienst) beim Wechsel auf den Bazzite-PC aufrufen
    function wakePc() {
      var url = cfg().bazzite && cfg().bazzite.wakeUrl;
      if (typeof url !== "string" || !/^https?:\/\/[^\s"'<>]+$/.test(url) || typeof root.XMLHttpRequest !== "function") return;
      try {
        var xhr = new root.XMLHttpRequest();
        xhr.open("GET", url, true);
        xhr.timeout = 4000;
        xhr.send();
        if (typeof platform.log === "function") platform.log("wakeUrl aufgerufen");
      } catch (error) { report("wakeUrl", error); }
    }
    function report(label, error) {
      if (typeof platform.log === "function") platform.log(label + " failed: " + (error && error.message || error));
    }
    function action(fn, done, label) {
      if (!running) { if (done) done(false); return; }
      var result;
      try { result = fn(); }
      catch (error) { report(label || "action", error); if (done) done(false); return; }
      Promise.resolve(result).then(function (value) { if (done) done(value !== false); },
        function (error) { report(label || "action", error); if (done) done(false); });
    }
    function releaseHold() {
      var release = releaseSaver;
      releaseSaver = null;
      if (release) release();
    }
    function hold(predicate) {
      if (typeof predicate !== "function") throw new Error("Screensaver hold requires a predicate");
      if (!running) return;
      releaseHold();
      var release = options.holdScreenSaver(function () {
        if (!running) return false;
        try { return !!predicate(); } catch { return false; }
      });
      if (typeof release !== "function") throw new Error("Screensaver registration must provide cleanup");
      releaseSaver = release;
    }
    return {
      name: "vidaa",
      keys: {
        left: keys.LEFT,
        up: keys.UP,
        right: keys.RIGHT,
        down: keys.DOWN,
        ok: keys.ENTER,
        back: keys.BACK == null ? keys.BACKSPACE : keys.BACK,
        menu: keys.MENU_SRC != null ? keys.MENU_SRC : 409,
        red: keys.RED != null ? keys.RED : 420,
        green: keys.GREEN != null ? keys.GREEN : 421,
        yellow: keys.YELLOW != null ? keys.YELLOW : 422,
        blue: keys.BLUE != null ? keys.BLUE : 423
      },
      start: function () {
        if (running) return;
        running = true;
        try { platform.start(); }
        catch (error) { running = false; platform.stop(); throw error; }
        // CEC: gewuenschte TV-Schalter sicherstellen (config.cec.ensure) und Status protokollieren
        var cec = cfg().cec;
        if (cec && typeof platform.cecStatus === "function") {
          try {
            var changed = cec.ensure ? platform.ensureCec(cec.ensure) : [];
            var s = platform.cecStatus();
            platform.log("cec functionality=" + s.functionality + " deviceAutoOn=" + s.deviceAutoOn +
              " tvAutoOn=" + s.tvAutoOn + " deviceStandby=" + s.deviceStandby +
              " devices=" + JSON.stringify(s.devices) + " types=" + JSON.stringify(s.types) +
              (changed.length ? " changed=" + changed.join(",") : ""));
          } catch (error) { report("cec", error); }
        }
        // Gaming/VRR: FreeSync + ALLM sicherstellen und Status protokollieren
        var video = cfg().video;
        if (video && typeof platform.videoStatus === "function") {
          try {
            var vchanged = video.ensure ? platform.ensureVideo(video.ensure) : [];
            platform.log("video " + JSON.stringify(platform.videoStatus()) +
              (vchanged.length ? " changed=" + vchanged.join(",") : ""));
          } catch (error) { report("video", error); }
        }
      },
      // Letzter Gaming-Stand + aktueller Signalzustand von HDMI2 fuer die Drawer-Kachel
      gaming: function (done) {
        var bz = cfg().bazzite || {};
        var pc = inputs.filter(function (i) { return i.id === "source:" + bz.sourceId; })[0];
        var s = gaming.sample;
        done({ title: bz.title || "Bazzite PC", port: bz.sourceId || "HDMI2", connected: !!(pc && pc.connected),
          sample: s ? { at: s.at, info: s.info.slice(), vrr: s.vrr, hdmiFormat: s.hdmiFormat,
            gameResponse: s.gameResponse, device: Array.prototype.slice.call(s.device || []) } : null });
      },
      pictureMode: function (modes, done) {
        if (!running || typeof platform.pictureMode !== "function") { done(null); return; }
        try { done(platform.pictureMode(modes)); }
        catch (error) { report("pictureMode", error); done(null); }
      },
      stop: function () {
        if (!running) return;
        try { releaseHold(); }
        finally { running = false; platform.stop(); }
      },
      refresh: function () {
        if (running && typeof platform.refresh === "function") platform.refresh();
      },
      apps: function (done) { done(apps.map(function (app) { return Object.assign({}, app); })); },
      inputs: function (done) { done(inputs.map(function (input) { return Object.assign({}, input); })); },
      launch: function (id, _params, done) {
        action(function () {
          var bz = cfg().bazzite;
          if (Object.prototype.hasOwnProperty.call(shortcutSources, id)) {
            wakePc();
            afterBazziteSwitch(shortcutSources[id]);
            return platform.changeSource(shortcutSources[id], true);
          }
          if (Object.prototype.hasOwnProperty.call(sourceIds, id)) {
            if (bz && sourceIds[id] === bz.sourceId) afterBazziteSwitch(sourceIds[id]);
            return platform.changeSource(sourceIds[id]);
          }
          if (Object.prototype.hasOwnProperty.call(appIds, id)) {
            try { return platform.launchApp(appIds[id]); }
            catch (err) {
              if (Object.prototype.hasOwnProperty.call(customWebApps, id) && platform.launchWebApp) {
                return platform.launchWebApp(customWebApps[id]);
              }
              throw err;
            }
          }
          if (Object.prototype.hasOwnProperty.call(customWebApps, id) && platform.launchWebApp) {
            return platform.launchWebApp(customWebApps[id]);
          }
          throw new Error("Unknown or removed native app/input");
        }, done, "launch " + id);
      },
      settings: function (done) { action(function () { return platform.openSettings(); }, done); },
      quickSettings: function (done) { action(function () { return platform.openQuickSettings(); }, done); },
      holdScreenSaver: hold,
      back: function () { if (running) options.back(); },
      zone: function () { return typeof options.timeZone === "function" ? options.timeZone() : options.timeZone || ""; }
    };
  }
  if (typeof module !== "undefined" && module.exports) module.exports = createWebTV;
  else root.AlvidaaNativeWebTV = createWebTV;
}(typeof self !== "undefined" ? self : this));

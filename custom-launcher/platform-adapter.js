/* Native SDK platform adapter (75U8QTUK / 55E7NQ VIDAA 09.60 family)
 * Erweitert um direkten Vollbild-WebApp-Start fuer Jellyfin (StoreType 99),
 * falls app-service noch keinen Neuscan nach Appinfo.json-Eintrag ausgefuehrt hat.
 */
(function (root) {
  "use strict";
  function createPlatform(sdk, onUpdate) {
    if (!sdk || !sdk.me || !sdk.apc || !sdk.message || !sdk.key || !sdk.key.KEYMAP) {
      throw new Error("Native SDK services are required");
    }
    var events = [
      "o2n://app-service/all-apps-changed",
      "o2n://all-inputs/inputs-data-changed",
      "APP_INSTALL_COMPLETED",
      "APP_UNINSTALL_COMPLETED",
      "APP_UPDATE_COMPLETED",
      "SOURCES_CHANGED"
    ];
    var delays = [1000, 2000, 3000, 5000, 5000, 10000, 10000, 15000, 20000];
    var apps = [], sources = [], running = false, reading = false, attempt = 0, timer = null;
    var logger = null, lastLine = "";
    try {
      var biz = root._V_SDK_ && root._V_SDK_.biz;
      if (biz && typeof biz.Logger === "function") logger = new biz.Logger("Sense Launcher");
    } catch (_) { logger = null; }

    // TV-Modellwerte (Kilby) wie in der Stock-Einstellungs-App: _V_SDK_.biz.modelJs
    var CEC_KEYS = {
      functionality: "kilby.sl2.i32.cec.functionality",   // CEC an/aus
      deviceAutoOn: "kilby.sl2.i32.cec.device.autoon",     // Geraete gehen mit dem TV an
      tvAutoOn: "kilby.sl2.i32.cec.remote.tv",             // Geraet (PC) darf den TV einschalten
      deviceStandby: "kilby.sl2.i32.cec.tv.standby"        // Geraete gehen mit dem TV in Standby
    };
    // Gaming/VRR: FreeSync (VRR), ALLM (automatischer Spielmodus), HDMI-Signalformat je Eingang
    // (0 Standard, 1 Erweitert, 3 Erweitert 144/240 Hz, 2 Auto; nur am aktiven HDMI-Eingang setzbar)
    var VIDEO_KEYS = {
      freesync: ["kilby.sl2.i32.video.freesync.mode.enable", "kilby.sl2.i32.video.freesync.mode.supported"],
      allm: ["kilby.sl2.i32.video.allm.mode.enable", "kilby.sl2.i32.video.allm.mode.supported"],
      // Spielmodus (Instant Game Response): 0 Aus, 1 An, 2 Auto (per ALLM vom PC)
      gameResponse: ["kilby.sl2.i32.video.enum.instant.game.response", "kilby.sl2.i32.video.instant.game.response.supported"]
    };
    var HDMI_FORMAT = "kilby.sl2.i32.video.enum.hdmi.signal.format";
    var PICTURE_GET = "kilby.sl2.i32.video.enum.picture.adjustment";
    var PICTURE_SET = "kilby.sl2.action.video.set.picture.adjustment";
    function model() {
      var m = root._V_SDK_ && root._V_SDK_.biz && root._V_SDK_.biz.modelJs;
      if (!m || typeof m.getIntValue !== "function") throw new Error("TV model values unavailable");
      return m;
    }

    // Schreibt ueber den Stock-Logger nach /var/log/log.txt ("[Sense Launcher]: ...").
    function log() {
      if (!logger) return;
      try { (logger.always || logger.info).apply(logger, arguments); } catch (_) {}
    }

    // VIDAA 09.60 verpackt Listen als { result: [...] } (vgl. Stock-Launcher: getData(...).result).
    function readList(module, method, args) {
      var response = sdk.me.req(module).getData(method, args);
      if (response == null) return [];
      var key = module === "app-service" ? "apps" : "sources";
      var value = Array.isArray(response) ? response : null;
      if (!value && typeof response === "object") {
        if (Array.isArray(response.result)) value = response.result;
        else if (Array.isArray(response[key])) value = response[key];
        else if (response.result == null && (!(key in response) || response[key] == null)) return [];
      }
      if (!Array.isArray(value)) throw new Error(module + "." + method + " did not return a list");
      return value.slice();
    }
    function cancelTimer() { clearTimeout(timer); timer = null; }
    function refresh() {
      if (!running) return;
      cancelTimer();
      var errors = [];
      reading = true;
      try { apps = readList("app-service", "getAppList", { sceneCode: "launcher" }); }
      catch (error) { errors.push("Apps: " + error.message); }
      try { sources = readList("all-inputs", "getAllInputsData"); }
      catch (error) { errors.push("Inputs: " + error.message); }
      reading = false;
      var waiting = errors.length > 0 || apps.length === 0 || sources.length === 0;
      var retrying = waiting && attempt < delays.length;
      var line = "refresh apps=" + apps.length + " sources=" + sources.length +
        (errors.length ? " errors=" + errors.join(" | ") : "") + (retrying ? " retry=" + attempt : "");
      if (line !== lastLine) { lastLine = line; log(line); }
      if (retrying) timer = setTimeout(refresh, delays[attempt++]);
      try {
        onUpdate({ apps: apps.slice(), sources: sources.slice(), errors: errors,
          waiting: waiting, retrying: retrying });
      } catch (_) {}
    }
    function changed() {
      if (!running || reading) return;
      attempt = 0;
      cancelTimer();
      // Ereignisse kommen oft in Schueben (Apps + Eingaenge + AirPlay): einmal gebuendelt einlesen
      timer = setTimeout(refresh, 400);
    }
    function stop() {
      if (!running) return;
      running = false;
      cancelTimer();
      events.forEach(function (event) { sdk.message.off(event, changed); });
    }
    function command(name, fallback) {
      var cm = sdk.apc && sdk.apc.CMDMETHOD;
      return (cm && cm[name]) || fallback;
    }
    function has(object, key) {
      return Object.prototype.hasOwnProperty.call(object, key);
    }
    function pick(primary, secondary, key, fallback) {
      if (primary && has(primary, key) && primary[key] != null) return primary[key];
      if (secondary && has(secondary, key) && secondary[key] != null) return secondary[key];
      return fallback;
    }
    return {
      start: function () {
        if (running) return;
        running = true;
        attempt = 0;
        try {
          events.forEach(function (event) { sdk.message.on(event, changed); });
          refresh();
        } catch (error) { stop(); throw error; }
      },
      stop: stop,
      refresh: changed,
      openSettings: function () {
        return sdk.me.req("setting").open("settings");
      },
      openQuickSettings: function () {
        return sdk.me.req("setting").open("settings", { type: "quickSettings" });
      },
      launchWebApp: function (spec) {
        if (!spec || typeof spec.url !== "string" || !/^https?:\/\//.test(spec.url)) {
          throw new Error("Invalid custom web app URL");
        }
        return sdk.apc.start({
          name: String(spec.title || spec.appId || "WebApp"),
          appId: String(spec.appId || "custom-webapp"),
          url: String(spec.url),
          storeType: spec.storeType != null ? spec.storeType : 99,
          startMethod: command("LAUNCHER_RECOMMEND", "52"),
          typeCode: String(spec.typeCode || "600002"),
          rateInfo: ""
        });
      },
      launchApp: function (appId) {
        var item = apps.filter(function (app) {
          return app && String(app.appId) === String(appId);
        })[0];
        if (!item) throw new Error("App is not in the current native app list");
        var response = sdk.me.req("app-service").getData("getAppInfo",
          { appId: String(appId), url: "", checkRange: 1 });
        var info = response && response.result;
        if (!info) throw new Error("App is unavailable or restricted");
        if (typeof info === "object" && info.appId != null &&
            String(info.appId) !== String(appId)) {
          throw new Error("App details do not match the requested app");
        }
        var detail = typeof info === "object" && info ? info : {};
        return sdk.apc.start({
          name: String(pick(detail, item, "appName", "")),
          appId: pick(detail, item, "appId", String(appId)),
          url: String(pick(detail, item, "url", "")),
          storeType: pick(detail, item, "storeType", pick(detail, item, "openMode", 0)),
          startMethod: command("LAUNCHER_RECOMMEND", "52"),
          typeCode: String(pick(detail, item, "typeCode", "600002")),
          rateInfo: ""
        });
      },
      // Eingangswechsel wie im Stock-Launcher (VIDAA 09.60):
      //  - physische Eingaenge: live-tv.open("liveTV", { sourceId, from, changeChannelFrom: "7" })
      //  - alle anderen (AirPlay, Freigaben, virtuelle): all-inputs.invoke("changeSourceTo", sourceId, "launcher")
      //  - Fallback fuer physische Eingaenge ebenfalls changeSourceTo
      // `trusted` erlaubt konfigurierte Shortcuts (Bazzite/HDMI2), bevor die Eingangsliste geladen ist.
      changeSource: function (sourceId, trusted) {
        var validId = (typeof sourceId === "string" && sourceId.trim() !== "") ||
          (typeof sourceId === "number" && isFinite(sourceId));
        if (!validId) throw new Error("Invalid source id");
        var source = sources.filter(function (item) {
          return item && item.sourceId === sourceId;
        })[0];
        if (!source && !trusted) throw new Error("Source is not in the current native input list");
        function viaAllInputs() {
          return sdk.me.req("all-inputs").invoke("changeSourceTo", sourceId, "launcher");
        }
        // AirPlay, AnyviewCast (Bildschirmfreigabe), Media (Inhaltsfreigabe), MusicSharing, virtuelle
        // Eingaenge: all-inputs.changeSourceTo verzweigt selbst (OPEN_AIRPLAY, OPEN_BLUE_SPEAKER, ...).
        var type = source && typeof source.sourceType === "string" ? source.sourceType : "";
        if (source && type !== "physicalInput") {
          log("changeSource all-inputs " + sourceId + " type=" + type);
          return viaAllInputs();
        }
        function fallback(error) {
          if (error) log("live-tv.open failed: " + (error && error.message || error));
          log("changeSource all-inputs " + sourceId);
          return viaAllInputs();
        }
        var liveTv = sdk.me.req("live-tv");
        if (!liveTv || typeof liveTv.open !== "function") return fallback(null);
        var opened;
        try {
          log("changeSource live-tv " + sourceId);
          opened = liveTv.open("liveTV", {
            sourceId: sourceId,
            from: command("LAUNCHER_RECOMMEND", "52"),
            changeChannelFrom: "7"
          });
        } catch (error) { return fallback(error); }
        if (opened === false) return fallback("returned false");
        if (opened && typeof opened.then === "function") {
          return opened.then(function (value) { return value === false ? fallback("resolved false") : value; }, fallback);
        }
        return opened;
      },
      // CEC-Einstellungen + erkannte CEC-Geraete (Namen/Typen je HDMI-Port)
      cecStatus: function () {
        var m = model(), out = {};
        Object.keys(CEC_KEYS).forEach(function (k) { out[k] = Number(m.getIntValue(CEC_KEYS[k], 0)); });
        try { out.devices = m.getStringVectorValue("kilby.sl2.cec.input.names", []); } catch (_) { out.devices = []; }
        try { out.types = m.getIntVectorValue("kilby.sl2.vint32.cec.hdmi.devices.type", []); } catch (_) { out.types = []; }
        return out;
      },
      // Gewuenschte CEC-Schalter setzen (nur wenn abweichend); liefert die geaenderten Schluessel
      ensureCec: function (wanted) {
        var m = model(), changed = [];
        Object.keys(wanted || {}).forEach(function (k) {
          if (!has(CEC_KEYS, k)) return;
          var value = wanted[k] ? 1 : 0;
          if (Number(m.getIntValue(CEC_KEYS[k], 0)) !== value) {
            m.setIntValue(CEC_KEYS[k], value);
            changed.push(k + "=" + value);
          }
        });
        return changed;
      },
      // VRR-/Gaming-Status fuer Diagnose
      videoStatus: function () {
        var m = model(), out = {};
        function read(key, getter) {
          try { return m[getter || "getIntValue"](key); } catch (_) { return null; }
        }
        Object.keys(VIDEO_KEYS).forEach(function (k) {
          out[k] = read(VIDEO_KEYS[k][0]);
          out[k + "Supported"] = read(VIDEO_KEYS[k][1]);
        });
        out.gameMode = read("kilby.sl2.i32.video.game.mode.enable");
        out.vrr = read("kilby.sl2.i32.video.vrr.status.value");
        out.refreshRateMode = read("kilby.i32.video.refresh.rate.mode");
        out.hdmiFormat = read(HDMI_FORMAT);
        try { out.formatSupport = m.getIntVectorValue("kilby.sl2.vint32.cec.hdmi.format.support", []); } catch (_) { out.formatSupport = null; }
        try { out.hdmiInfo = m.getStringVectorValue("kilby.sl2.str.video.hdmi.info", []); } catch (_) { out.hdmiInfo = null; }
        try { out.source = root._V_SDK_.biz.source.getCurrentPath(); } catch (_) { out.source = ""; }
        return out;
      },
      // FreeSync/ALLM einschalten (nur wenn vom TV unterstuetzt); liefert die Aenderungen
      ensureVideo: function (wanted) {
        var m = model(), changed = [];
        Object.keys(wanted || {}).forEach(function (k) {
          if (!has(VIDEO_KEYS, k)) return;
          var supported = 1;
          try { supported = Number(m.getIntValue(VIDEO_KEYS[k][1])); } catch (_) {}
          if (!supported) return;
          var value = typeof wanted[k] === "number" ? wanted[k] : (wanted[k] ? 1 : 0);
          var current = Number(m.getIntValue(VIDEO_KEYS[k][0]));
          // Spielmodus nur einschalten, wenn er aus ist - eine bewusste Wahl ("An"/"Auto") bleibt
          if (k === "gameResponse" && current !== 0) return;
          if (current !== value) {
            m.setIntValue(VIDEO_KEYS[k][0], value);
            changed.push(k + "=" + value);
          }
        });
        return changed;
      },
      // HDMI-Signalformat des AKTIVEN HDMI-Eingangs setzen (z. B. 1 = Erweitert fuer VRR)
      hdmiFormat: function (sourceId, value) {
        var m = model(), current = "";
        try { current = String(root._V_SDK_.biz.source.getCurrentPath() || ""); } catch (_) {}
        var cur = current.toUpperCase(), wantedId = String(sourceId || "").toUpperCase();
        var portIndex = Number(wantedId.replace(/\D/g, "")) - 1;   // HDMI2 -> rec://plain/hdmi?id=1
        if (cur.indexOf("HDMI") < 0 || (wantedId && cur.indexOf(wantedId) < 0 && cur.indexOf("ID=" + portIndex) < 0)) {
          return "skip (source " + current + ")";
        }
        var before = Number(m.getIntValue(HDMI_FORMAT));
        if (before === Number(value)) return "unchanged " + before;
        m.setIntValue(HDMI_FORMAT, Number(value));
        return before + " -> " + value;
      },
      // Bildmodus zyklisch weiterschalten (Werte wie Stock: 0 Dynamisch, 1 Standard, 3 Kino Tag, 9 Filmmaker ...)
      pictureMode: function (modes) {
        var m = model(), list = (modes || []).map(Number).filter(function (v) { return isFinite(v) && v >= 0; });
        if (!list.length) throw new Error("No picture modes configured");
        var current = Number(m.getIntValue(PICTURE_GET, -1));
        var next = list[(list.indexOf(current) + 1) % list.length];
        m.invoke(PICTURE_SET, [String(next), "1", "1"]);
        log("pictureMode " + current + " -> " + next);
        return next;
      },
      log: log
    };
  }
  if (typeof module !== "undefined" && module.exports) module.exports = createPlatform;
  else root.AlvidaaNativePlatform = createPlatform;
}(typeof self !== "undefined" ? self : this));

/* Verwaltet den Lifecycle des SenseTV Custom Launchers innerhalb der /Launcher-Route. */
(function (root) {
  "use strict";
  var STORE = "alvidaa.freeMyTV.web.";

  function storage(sdk) {
    function key(name) {
      if (!/^fmtv\.[a-z0-9._-]+$/.test(name)) throw Error("Unexpected preference key");
      return STORE + name;
    }
    var local = {
      getItem: function (name) {
        var value = sdk.storage.get(key(name));
        return value == null ? null : String(value);
      },
      setItem: function (name, value) { sdk.storage.set(key(name), String(value)); },
      removeItem: function (name) { sdk.storage.set(key(name), null); }
    };
    var conf = root.SenseLauncherConfig || {};
    var defaults = {
      theme: conf.defaultTheme || "dark",
      language: conf.language || "de",
      weather: conf.defaultWeather !== false,
      quotes: conf.defaultQuotes === true
    };
    var existing = local.getItem("fmtv.prefs");
    if (existing === null) {
      var prefs = Object.assign({}, defaults);
      var old = sdk.storage.get("alvidaa.freeMyTV");
      if (typeof old === "string") { try { old = JSON.parse(old); } catch { old = null; } }
      if (old && typeof old === "object" && ["auto", "light", "dark"].indexOf(old.theme) >= 0 && !conf.defaultTheme) {
        prefs.theme = old.theme;
      }
      local.setItem("fmtv.prefs", JSON.stringify(prefs));
    }
    // Einmalige Migration: Builds <= v2 lasen keine nativen Apps; eine damals gespeicherte Leiste
    // enthaelt nur die Shortcuts. Diese verwerfen, damit shelfApps aus config.js wieder greift.
    if (local.getItem("fmtv.migrated-shelf-v3") === null) {
      try {
        var saved = JSON.parse(local.getItem("fmtv.prefs") || "{}");
        var only = Array.isArray(saved.shelf) && saved.shelf.every(function (id) {
          return id === "shortcut:bazzite" || id === "app:jellyfin";
        });
        if (only) { saved.shelf = null; local.setItem("fmtv.prefs", JSON.stringify(saved)); }
      } catch (_) {}
      local.setItem("fmtv.migrated-shelf-v3", "true");
    }
    if (local.getItem("fmtv.night") === null && defaults.theme === "dark") {
      local.setItem("fmtv.night", "true");
    }
    return local;
  }

  function timezone() {
    if (typeof root.AlvidaaNativeWebZone === "function") {
      try { return String(root.AlvidaaNativeWebZone()); } catch { return "Europe/Berlin"; }
    }
    return "Europe/Berlin";
  }

  var WEATHER_URL = /^https:\/\/api\.open-meteo\.com\/v1\/forecast\?[A-Za-z0-9_.,=&%-]+$/;

  // Browser-XHR fuer das Frontend: nur Open-Meteo-Wetterabfragen (GET, ohne Credentials) sind erlaubt.
  // Alle anderen Ziele (TMDB, Binance, ...) scheitern asynchron wie ein Netzwerkfehler.
  function weatherOnlyXHR(host, track) {
    return function WeatherXHR() {
      var xhr = new host.XMLHttpRequest(), blocked = true, nativeOpen = xhr.open, nativeSend = xhr.send;
      xhr.open = function (method, url) {
        blocked = !(String(method).toUpperCase() === "GET" && typeof url === "string" && WEATHER_URL.test(url));
        if (!blocked) return nativeOpen.call(xhr, "GET", url, true);
      };
      xhr.setRequestHeader = function () {};
      xhr.send = function () {
        if (!blocked) { if (track) track(xhr); return nativeSend.call(xhr, null); }
        host.setTimeout(function () { if (typeof xhr.onerror === "function") xhr.onerror(); }, 0);
      };
      return xhr;
    };
  }

  function mount(sdk, element, remount) {
    var bundle = root.AlvidaaNativeWebBundle, ended = false, scope = null, native = null;
    var requests = [], pollTimer = null, program = null;
    var local = storage(sdk);
    function active() { return !ended && !root.document.hidden && sdk.router.isCurrentPathEqualTo("/Launcher"); }
    var lastActive = active(), initialZone = timezone();

    // Ohne Upstream-Feed-Worker gibt es weder context.json noch snapshot.json: kein hiutils-RPC mehr
    // (vorher 1 HTTP-POST pro Sekunde an localhost:9009). Nur noch Sichtbarkeit/Zeitzone pruefen.
    function context() {}

    function poll() {
      var visible = active();
      if (visible && timezone() !== initialZone) {
        pollTimer = root.setTimeout(function () { if (!ended) remount(); }, 0);
        return;
      }
      if (visible !== lastActive) { lastActive = visible; scope.emit("visibilitychange"); }
      if (!ended) pollTimer = root.setTimeout(poll, visible ? 1000 : 3000);
    }

    var tv = root.AlvidaaNativeWebTV(sdk, {
      back: function () { scope.forwardKey(); },
      timeZone: timezone,
      holdScreenSaver: root.AlvidaaNativeWebScreenSaver(sdk),
      onChange: function () { if (native && native.refreshApps) native.refreshApps(); },
      onBazziteReady: function (title) {
        var conf = root.SenseLauncherConfig || {};
        if (conf.bazziteReadyHint === false || !native || typeof native.notify !== "function" || !active()) return;
        native.notify(title + " ist bereit – grüne Taste zum Wechseln");
      }
    });
    native = root.AlvidaaNativeWebCompat(root, element, {
      assetBase: bundle.assetBase, assets: bundle.assets, TV: tv, context: context
    });
    scope = root.AlvidaaNativeWebScope(root, element, {
      isActive: active, keys: tv.keys, storage: local, language: "de-DE",
      XMLHttpRequest: weatherOnlyXHR(root, function (xhr) {
        requests.push(xhr);
        xhr.addEventListener("loadend", function () {
          var i = requests.indexOf(xhr);
          if (i >= 0) requests.splice(i, 1);
        });
      }),
      Image: native.Image, imageElement: native.imageElement
    });

    var baseConfig = {
      tmdbKey: "", latitude: "", longitude: "", language: "de",
      showCrypto: false, hideApps: [], shelfApps: [],
      showQuotesInHeader: false, colorKeys: null, wallpapers: [], defaultWallpaper: "none"
    };
    var senseConf = root.SenseLauncherConfig;
    if (senseConf) {
      baseConfig.language = senseConf.language || "de";
      baseConfig.showCrypto = senseConf.defaultQuotes === true;
      baseConfig.hideApps = senseConf.hideApps || [];
      baseConfig.shelfApps = senseConf.shelfApps || [];
      baseConfig.showQuotesInHeader = senseConf.showQuotesInHeader === true;
      baseConfig.colorKeys = senseConf.colorKeys || null;
      baseConfig.showTopButtons = senseConf.showTopButtons !== false;
      baseConfig.bazziteReadyHint = senseConf.bazziteReadyHint !== false;
      baseConfig.screensaver = senseConf.screensaver || {};
      baseConfig.gamingPanel = !(senseConf.video && senseConf.video.panel === false);
      baseConfig.vrrRange = String((senseConf.video && senseConf.video.vrrRange) || "");
      var wallBase = String(senseConf.wallpaperBase || "");
      if (/^file:\/\/\/hisenseUI\/var\/local\/artCache\/free-my-tv\/wallpapers\/$/.test(wallBase)) {
        baseConfig.wallpapers = (senseConf.wallpapers || []).filter(function (w) {
          return w && /^[a-z0-9-]+$/.test(w.id);
        }).map(function (w) { return { id: w.id, name: String(w.name || w.id), src: wallBase + w.id + ".jpg" }; });
        baseConfig.defaultWallpaper = String(senseConf.defaultWallpaper || "none");
      }
      var place = senseConf.weather;
      if (place && /^-?\d{1,2}(\.\d+)?$/.test(String(place.latitude)) &&
          /^-?\d{1,3}(\.\d+)?$/.test(String(place.longitude))) {
        baseConfig.latitude = String(place.latitude);
        baseConfig.longitude = String(place.longitude);
        baseConfig.city = String(place.city || "");
      }
    }
    scope.window.CONFIG = baseConfig;

    function keyDown(event) {
      if (!scope.key(event)) return;
      if (event.preventDefault) event.preventDefault();
      if (event.stopPropagation) event.stopPropagation();
      try {
        if (sdk.tts && sdk.tts.isEnable()) {
          var focus = element.querySelector(".focus");
          if (focus) {
            var label = focus.getAttribute("title") || focus.textContent;
            if (!label) {
              var symbol = focus.querySelector("[data-fmtv-symbol]");
              label = symbol && symbol.getAttribute("data-fmtv-symbol").replace(/_/g, " ");
            }
            if (label) sdk.tts.speak(String(label));
          }
        }
      } catch (_) {}
    }

    function stop() {
      if (ended) return;
      ended = true;
      if (pollTimer !== null) root.clearTimeout(pollTimer);
      requests.splice(0).forEach(function (xhr) { xhr.abort(); });
      root.document.body.removeEventListener("key-down", keyDown);
      tv.stop(); scope.dispose(); native.dispose(); element.innerHTML = "";
    }

    try {
      if (!root.document.getElementById("alvidaa-web-styles")) {
        var style = root.document.createElement("style");
        style.id = "alvidaa-web-styles";
        style.textContent = bundle.fontCSS + "\n" + bundle.css;
        root.document.head.appendChild(style);
      }
      function append(parent, nodes) {
        nodes.forEach(function (spec) {
          var node = root.document.createElement(spec.tag);
          Object.keys(spec.attrs).forEach(function (key) { node.setAttribute(key, spec.attrs[key]); });
          parent.appendChild(node);
          append(node, spec.children);
        });
      }
      append(element, bundle.tree);
      if (local.getItem("fmtv.night") !== "false") element.className = "night";
      tv.start();
      program = bundle.run(scope.window, native);
      root.document.body.addEventListener("key-down", keyDown);
      native.invalidate();
      poll();
    } catch (error) { stop(); throw error; }

    return {
      stop: stop,
      route: function (query) {
        scope.emit("visibilitychange");
        if (!active()) return;
        var keys = sdk.key.KEYMAP;
        var cmd = sdk.apc && sdk.apc.CMDMETHOD;
        if (query.focusArea === "input" || Number(query.value) === keys.SOURCE ||
            Number(query.value) === keys.KEYPAD_INPUT ||
            (cmd && query.startLauncherFrom === cmd.KEY_INPUT_START)) {
          native.openInputs();
        } else if (program.control.back) {
          scope.emit("appcontrol");
        }
      }
    };
  }

  function settingsRoute(sdk) {
    try {
      var next = typeof sdk.router.getChangingPage === "function" && sdk.router.getChangingPage();
      var page = next && typeof next.path === "string" ? next : sdk.router.getCurrentPage();
      var route = page && sdk.router.parseRoute(page);
      return route && route.moduleName === "setting";
    } catch { return false; }
  }

  function settingsBackdrop(sdk, element) {
    if (root.document.hidden || !settingsRoute(sdk)) return null;
    var node = null, timer = null;
    function clear() {
      if (timer !== null) { root.clearTimeout(timer); timer = null; }
      if (node && node.parentNode) node.parentNode.removeChild(node);
      node = null;
    }
    function refresh() {
      if (root.document.hidden || !settingsRoute(sdk)) { clear(); return; }
      timer = root.setTimeout(refresh, 100);
    }
    try {
      node = element.cloneNode(true);
      node.setAttribute("aria-hidden", "true");
      node.setAttribute("inert", "");
      node.setAttribute("data-alvidaa-settings-backdrop", "");
      node.style.pointerEvents = "none";
      node.style.zIndex = "0";
      root.document.body.insertBefore(node, root.document.body.firstChild);
      refresh();
      return { clear: clear };
    } catch { clear(); return null; }
  }

  root.AlvidaaFreeMyTV = function (sdk) {
    return {
      name: "Launcher",
      mounted: function () { this.start(); },
      activated: function () { this.start(); this.routeFocus(); },
      deactivated: function () { this.stop(true); },
      beforeDestroy: function () { this.stop(); },
      watch: { $route: function () { this.routeFocus(); } },
      methods: {
        start: function () {
          if (this._settingsBackdrop) { this._settingsBackdrop.clear(); this._settingsBackdrop = null; }
          if (!this._nativeWeb) {
            var self = this;
            this._nativeWeb = mount(sdk, this.$el, function () { self.stop(); self.start(); });
          }
        },
        stop: function (preserveSettings) {
          if (this._settingsBackdrop) { this._settingsBackdrop.clear(); this._settingsBackdrop = null; }
          if (this._nativeWeb) {
            if (preserveSettings) this._settingsBackdrop = settingsBackdrop(sdk, this.$el);
            this._nativeWeb.stop();
            this._nativeWeb = null;
          }
        },
        routeFocus: function () {
          if (this._nativeWeb) this._nativeWeb.route(this.$route && this.$route.query || {});
        }
      },
      render: function (h) {
        return h("div", {
          attrs: { id: "alvidaa-web-home" },
          style: { position: "absolute", left: "0", top: "0", width: "1920px", height: "1080px" }
        });
      }
    };
  };
  if (typeof module !== "undefined" && module.exports) module.exports = { storage: storage, timezone: timezone };
}(typeof self !== "undefined" ? self : this));

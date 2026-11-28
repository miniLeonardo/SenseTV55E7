/* Zentrale Konfiguration fuer den SenseTV Custom Launcher (VIDAA 09.60).
 * Aenderungen hier steuern Startleiste, ausgeblendete Apps/Eingaenge,
 * Direkt-Verknuepfungen (Bazzite / Jellyfin) und Farbtasten-Belegung.
 */
(function (root) {
  "use strict";

  var CURATED_BASE = "file:///hisenseUI/var/local/artCache/free-my-tv/curated/";
  var VENDOR_ICON_HOST = /^https:\/\/img\.vidaahub\.com\/[A-Za-z0-9][A-Za-z0-9\u0080-\uffff/_.-]*$/;

  root.SenseLauncherConfig = {
    timezone: "Europe/Berlin",
    language: "de",
    defaultTheme: "dark",       // "dark" | "light" | "auto"
    defaultWeather: true,
    // Hintergrundbilder (build-wallpapers.py, liegen auf dem TV im artCache). Auswahl im Launcher:
    // Einstellungen -> Hintergrund. "none" = urspruenglicher grauer Verlauf.
    defaultWallpaper: "duenen",
    wallpapers: [
      { id: "polarlicht", name: "Polarlicht" },
      { id: "nebel", name: "Nebel" },
      { id: "duenen", name: "Dünen" },
      { id: "seide", name: "Seide" },
      { id: "glut", name: "Glut" },
      { id: "mosaik", name: "Mosaik" },
      { id: "linien", name: "Linien" },
      { id: "kreise", name: "Kreise" }
    ],
    wallpaperBase: "file:///hisenseUI/var/local/artCache/free-my-tv/wallpapers/",
    // Wetter-Standort (Open-Meteo, kein API-Key noetig). Fuer einen anderen Ort einfach
    // Stadtname + Koordinaten (Dezimalgrad, Punkt als Trennzeichen) anpassen.
    weather: {
      city: "Solingen",
      latitude: "51.1714",
      longitude: "7.0838"
    },
    defaultQuotes: false,       // Krypto-Leiste standardmaessig ruhig/aus
    showQuotesInHeader: false,
    showTopButtons: false,      // runde Buttons oben rechts (Store/TV-Einstellungen/Einstellungen) ausblenden
    bazziteReadyHint: true,     // Hinweis, sobald der Bazzite-PC (HDMI2) Signal liefert
    // Bildschirmschoner: Hintergrundbilder im Wechsel mit Uhr + Wetter; minutes = Wartezeit
    screensaver: { minutes: 5, wallpapers: true },

    // Direkt-Kachel #1: Gaming-PC auf HDMI2 ("PC") via nativem Eingangswechsel
    bazzite: {
      id: "shortcut:bazzite",
      sourceId: "HDMI2",
      title: "Bazzite PC",
      icon: CURATED_BASE + "bazzite.png",
      colors: ["#4B2BFF", "#0E62D8"],
      // Optional: URL, die beim Wechsel auf den PC aufgerufen wird (z. B. Wake-on-LAN-Dienst auf dem
      // Server, falls der PC beim TV-Aus herunterfaehrt). Leer = aus.
      wakeUrl: ""
    },

    // Direkt-Kachel #2: Jellyfin als eigenstaendige Vollbild-WebApp (StoreType 99)
    jellyfin: {
      id: "app:jellyfin",
      appId: "jellyfin",
      title: "Jellyfin",
      url: "http://192.168.8.66:30013/web/#/home",
      storeType: 99,
      typeCode: "600002",
      icon: CURATED_BASE + "jellyfin.png",
      colors: ["#AA5CC3", "#00A4DC"]
    },

    // Reihenfolge der Kacheln auf der Start-Leiste (id- oder Titel-Teilstring)
    shelfApps: [
      "shortcut:bazzite",
      "jellyfin",
      "netflix",
      "youtube",
      "prime video",
      "apple tv",
      "ard mediathek",
      "zdf",
      "rtl tvnow",
      "spotify",
      "app store"
    ],

    // Ausgeblendete Apps (bleiben auf dem TV installiert, erscheinen aber nicht im Launcher).
    // Neue Eintraege einfach per Titel (Kleinschreibung) ergaenzen oder entfernen.
    hideApps: [
      // System- & Info-Kacheln
      "richtlinien",
      "public value",
      "e-manual",

      // Vorinstallierte VIDAA-Bloatware / ungenutzte Portale
      "kids",
      "art gallery",
      "on demand",
      "hd+ live tv",

      // Vorinstallierte Cloud- & H5-Mini-Spiele
      "antstream arcade",
      "boosteroid tv",
      "blacknut",
      "game center",
      "couchplay spielecenter",
      "free games by play.works",
      "tankee",
      "play.works",
      "pac rat",
      "nugget seeker",
      "maze game",
      "little dino adventure",
      "snake and ladders",
      "water craft rush"
    ],

    // Eingaenge ausblenden (Source-IDs aus /dev/shm/shm_tmp/airplay_input_list)
    // Fuer TV-Empfang einfach "TV" hier entfernen; fuer HDMI1 einfach "HDMI1" entfernen.
    hideInputs: ["vidaatv", "AVS", "TV", "HDMI1", "HDMI3"],

    // Klare deutsche Benennung der Eingaenge (nach Source-ID)
    renameInputs: {
      HDMI2: "Bazzite PC",
      HDMI1: "Server (HDMI 1)",
      HDMI3: "HDMI 3",
      AirPlay: "AirPlay",
      TV: "Live-TV"
    },

    // Belegung der 4 Farbtasten der Hisense-Fernbedienung (nur wenn Home aktiv).
    // "long" = Zweitbelegung bei langem oder doppeltem Druck.
    // pictureMode-Werte: 0 Dynamisch, 1 Standard, 2 Kino Nacht, 3 Kino Tag, 4 Spiel, 5 Sport, 9 Filmmaker, 10 PC
    colorKeys: {
      red:    { action: "drawer", label: "Eingänge" },
      green:  { action: "launch", target: "shortcut:bazzite", label: "Bazzite PC" },
      yellow: { action: "launch", target: "app:jellyfin",     label: "Jellyfin" },
      blue:   { action: "tvSettings", label: "TV-Einstellungen",
                long: { action: "pictureMode", modes: [1, 3, 9, 0], label: "Bildmodus" } }
    },

    // HDMI-CEC-Schalter des TVs, die der Launcher beim Start sicherstellt (Einstellungen -> Verbindung).
    // tvAutoOn erlaubt dem Bazzite-PC, den TV aufzuwecken und auf HDMI2 zu schalten.
    cec: {
      ensure: { functionality: true, deviceAutoOn: true, tvAutoOn: true, deviceStandby: true }
    },

    // Gaming/VRR fuer den Bazzite-PC: FreeSync (VRR) + ALLM am TV einschalten; HDMI2 beim Wechsel
    // auf das erweiterte Signalformat stellen (0 Standard, 1 Erweitert, 3 Erweitert 144/240 Hz, 2 Auto).
    // FreeSync/ALLM-Schalter gibt es auf dem 55E7NQ nicht (VRR laeuft im erweiterten HDMI-Format automatisch);
    // gameResponse = Spielmodus 0 Aus / 1 An / 2 Auto (ALLM); wird nur gesetzt, wenn er auf "Aus" steht.
    // Nicht unterstuetzte Schalter werden uebersprungen.
    video: {
      ensure: { freesync: true, allm: true, gameResponse: 2 },
      panel: true,              // Gaming-Kachel im Drawer (Aufloesung, Hz, VRR des Bazzite-Eingangs)
      vrrRange: "48–60 Hz",     // laut TV-EDID (HDMI2, erweitertes Format)
      bazziteHdmiFormat: 1
    },

    // Zulaessige App-Icons fuer bekannte Apps (optional lokal gestaged oder Vendor-CDN)
    curatedIcons: {
      bazzitepc: "bazzite.png",
      jellyfin: "jellyfin.png"
    },
    curatedBase: CURATED_BASE,
    vendorIconPattern: VENDOR_ICON_HOST
  };

  root.AlvidaaNativeWebZone = function () {
    return root.SenseLauncherConfig.timezone;
  };

  root.AlvidaaWebDirectImage = function (uri) {
    return typeof uri === "string" && VENDOR_ICON_HOST.test(uri);
  };

  root.AlvidaaWebIconPolicy = function (app) {
    var candidates = [app.img, app.presetImg, app.icon, app.appIcon, app.httpIcon];
    for (var i = 0; i < candidates.length; i++) {
      var value = candidates[i];
      if (typeof value === "string" && VENDOR_ICON_HOST.test(value)) {
        return value;
      }
    }
    return "";
  };

  // App-Kachel waehlen: 1. eigene Icons (curatedIcons), 2. Vektor-Logo per Namensteil
  // ("match:<teil>", logos.json), 3. Raster-Kachel per App-Name ("title:<name>"),
  // 4. Raster-Kachel per Icon-URL. Alles aus build-icons.py (self.SenseIconMap).
  root.AlvidaaWebAppPolicy = function (entry, app) {
    var key = String(entry && entry.title || "").toLowerCase().replace(/[^a-z0-9]/g, "");
    var file = root.SenseLauncherConfig.curatedIcons[key];
    if (file) return { icon: CURATED_BASE + file };
    var map = root.SenseIconMap || {}, has = Object.prototype.hasOwnProperty, hit = "";
    for (var k in map) {
      if (has.call(map, k) && k.indexOf("match:") === 0 && k.length > 6 && key.indexOf(k.slice(6)) >= 0) { hit = map[k]; break; }
    }
    if (!hit && key && has.call(map, "title:" + key)) hit = map["title:" + key];
    if (!hit && app) {
      var urls = [app.icon, app.img, app.presetImg, app.appIcon, app.httpIcon];
      for (var i = 0; i < urls.length && !hit; i++) {
        if (typeof urls[i] === "string" && has.call(map, urls[i])) hit = map[urls[i]];
      }
    }
    return hit ? { icon: hit } : null;
  };

  root.AlvidaaWebConfig = {
    language: root.SenseLauncherConfig.language,
    showCrypto: root.SenseLauncherConfig.defaultQuotes,
    shelfApps: root.SenseLauncherConfig.shelfApps,
    hideApps: root.SenseLauncherConfig.hideApps
  };
}(typeof self !== "undefined" ? self : this));

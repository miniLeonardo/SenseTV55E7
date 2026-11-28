/* Native TV screensaver hold lifecycle using the stock VIDAA event. */
(function (root) {
  "use strict";
  function createScreenSaver(sdk) {
    if (!sdk || !sdk.message || typeof sdk.message.on !== "function" ||
        typeof sdk.message.off !== "function" || typeof sdk.message.emit !== "function") {
      throw new Error("Native SDK message bus is required for screensaver lifecycle");
    }
    var uri = "n2o://screen-saver/art-start-screensaver";
    return function register(shouldHold) {
      if (typeof shouldHold !== "function") throw new Error("Screensaver hold predicate is required");
      function handler(callback) {
        var hold = false;
        try { hold = !!shouldHold(); } catch { hold = false; }
        if (typeof callback === "function") callback(hold ? 1 : 0);
        else if (!hold) sdk.message.emit(uri);
      }
      sdk.message.on(uri, handler);
      return function release() { sdk.message.off(uri, handler); };
    };
  }
  if (typeof module !== "undefined" && module.exports) module.exports = createScreenSaver;
  else root.AlvidaaNativeWebScreenSaver = createScreenSaver;
}(typeof self !== "undefined" ? self : this));

/* Route swap wrapper: replaces stock /Launcher component with Sense Custom Launcher. */
(function (root) {
  "use strict";
  var original = root._V_M_ && root._V_M_.launcher;
  if (typeof original !== "function") throw new Error("Stock launcher factory is required");
  var create = root.AlvidaaNativeComponent || root.AlvidaaFreeMyTV;
  if (typeof create !== "function") throw new Error("Native Home component is required");
  var wrapped = null;
  root._V_M_.launcher = function () {
    if (wrapped) return wrapped;
    var stock = original();
    var sdk = new root._V_SDK_.vre.SDK("launcher", { storagePrefix: "Alvidaa" });
    var route = stock.route.filter(function (r) { return r.path === "/Launcher"; })[0];
    if (!route) throw new Error("Stock Home route is missing");
    route.component = create(sdk);
    wrapped = stock;
    return stock;
  };
}(self));

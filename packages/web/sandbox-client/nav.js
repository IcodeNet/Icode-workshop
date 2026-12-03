// Injected into workshop-served app pages (sandbox origin). Reports in-app
// navigation to the workshop UI and obeys back/forward/reload from it. It has
// no access to the UI or the API: messages go to the UI origin only.
(function () {
  var UI = "%ICODE_UI_ORIGIN%";
  window.__ICODE_UI_ORIGIN__ = UI;
  if (window.parent === window) return;
  // A random token per document: the UI tells this page's reports from the previous page's in the same frame. The
  // report sent on this document's load event is flagged `loaded`: only that one marks a page that loaded and answered
  // (a page left before its load event never sends it). It grants nothing.
  var DOC = Math.random().toString(36).slice(2, 14);
  function send(loaded) {
    try {
      var message = { type: "icode:location", href: location.pathname + location.search + location.hash, title: String(document.title || "").slice(0, 200), doc: DOC };
      if (loaded === true) message.loaded = true;
      window.parent.postMessage(message, UI);
    } catch (e) {}
  }
  ["pushState", "replaceState"].forEach(function (name) {
    var original = history[name];
    history[name] = function () {
      var r = original.apply(this, arguments);
      send();
      return r;
    };
  });
  addEventListener("popstate", send);
  addEventListener("hashchange", send);
  addEventListener("DOMContentLoaded", send);
  if (document.readyState === "complete") send(true);
  else addEventListener("load", function () { send(true); });
  addEventListener("message", function (event) {
    if (event.origin !== UI || event.source !== window.parent) return;
    var data = event.data || {};
    if (data.type !== "icode:history") return;
    if (data.action === "back") history.back();
    else if (data.action === "forward") history.forward();
    else if (data.action === "reload") location.reload();
  });
  send();
})();

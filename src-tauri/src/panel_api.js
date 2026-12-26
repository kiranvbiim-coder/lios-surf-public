/* The host's own script for a Suite's page: the page's only way out. The page is in a frame it cannot get out of (no network,
   no access to the app's page or storage); this talks to the host with messages, and the host decides what to do with them. */
(function () {
  "use strict";
  var next = 1, waiting = {}, themeWatchers = [], sizeWatchers = [], theme = null, size = null;
  function send(message) { message.lios = 1; parent.postMessage(message, "*"); }
  function ask(type, fields) {
    return new Promise(function (resolve, reject) {
      var id = next++;
      waiting[id] = { resolve: resolve, reject: reject };
      var message = fields || {};
      message.type = type;
      message.id = id;
      send(message);
    });
  }
  function useTheme(t) {
    theme = t;
    var root = document.documentElement;
    root.setAttribute("data-theme", t.mode);
    root.style.colorScheme = t.mode;
    Object.keys(t.tokens || {}).forEach(function (k) { root.style.setProperty("--lios-" + k, t.tokens[k]); });
    themeWatchers.slice().forEach(function (f) { try { f(t); } catch (e) { /* a page's own mistake stays in the page */ } });
  }
  window.addEventListener("message", function (event) {
    if (event.source !== parent) return;
    var m = event.data;
    if (!m || m.lios !== 1) return;
    if (m.type === "reply") {
      var w = waiting[m.id];
      if (!w) return;
      delete waiting[m.id];
      if (m.ok) w.resolve({ text: m.text, data: m.data }); else w.reject(new Error(m.text));
    } else if (m.type === "theme") {
      useTheme(m.theme);
    } else if (m.type === "size") {
      size = { width: m.width, height: m.height };
      sizeWatchers.slice().forEach(function (f) { try { f(size); } catch (e) { /* the same */ } });
    }
  });
  window.lios = Object.freeze({
    /** Asks the host to do one of this screen's actions. Resolves with {text, data}; rejects with a sentence for the person. */
    call: function (tool, args) { return ask("call", { tool: String(tool), args: args || {} }); },
    /** {mode: "light" | "dark", tokens: {bg, surface, text, muted, line, accent, ...}}; the same values are CSS variables --lios-<name>. */
    getTheme: function () { return theme ? Promise.resolve(theme) : ask("theme").then(function () { return theme; }); },
    onTheme: function (f) { themeWatchers.push(f); if (theme) f(theme); },
    /** Called with {width, height} now and whenever the pane is resized. */
    onResize: function (f) { sizeWatchers.push(f); if (size) f(size); }
  });
  send({ type: "hello" });
})();

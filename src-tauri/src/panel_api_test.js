/* Test builds only (see panels.rs): a window scenario cannot reach into the page's sandbox, so it asks the page to say what it
   shows and to press a button by its words. */
(function () {
  "use strict";
  window.addEventListener("message", function (event) {
    if (event.source !== parent) return;
    var m = event.data;
    if (!m || m.lios !== 1) return;
    if (m.type === "test-text") {
      var out = [document.body.innerText];
      document.querySelectorAll("[aria-label],[title],[placeholder],[alt]").forEach(function (el) {
        ["aria-label", "title", "placeholder", "alt"].forEach(function (a) { var v = el.getAttribute(a); if (v) out.push(v); });
      });
      parent.postMessage({ lios: 1, type: "test-reply", id: m.id, text: out.join("\n") }, "*");
    } else if (m.type === "test-click") {
      var hit = Array.prototype.filter.call(document.querySelectorAll("button,a,[role=button]"), function (el) { return el.innerText.trim() === m.label; })[0];
      if (hit) hit.click();
      parent.postMessage({ lios: 1, type: "test-reply", id: m.id, ok: !!hit }, "*");
    }
  });
})();

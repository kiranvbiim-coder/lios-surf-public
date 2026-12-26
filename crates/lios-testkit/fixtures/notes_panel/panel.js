// A test page for the Notes Suite: shows the saved notes and adds one. It uses only the host's own script (window.lios).
(function () {
  "use strict";
  var list = document.getElementById("list"), status = document.getElementById("status"), add = document.getElementById("add"), text = document.getElementById("text");
  function say(words) { status.textContent = words; }
  function show(words) {
    list.textContent = "";
    var lines = String(words || "").split("\n").map(function (l) { return l.trim(); }).filter(Boolean);
    if (lines.length === 0 || /^No notes yet/.test(lines[0])) lines = [];
    if (lines.length === 0) { var none = document.createElement("li"); none.className = "quiet"; none.textContent = "No notes yet."; list.appendChild(none); return; }
    lines.forEach(function (l) { var li = document.createElement("li"); li.textContent = l; list.appendChild(li); });
  }
  function load() {
    return window.lios.call("list_notes").then(function (r) { show(r.text); }, function (e) { say(e.message); });
  }
  add.addEventListener("click", function () {
    add.disabled = true; say("Adding…");
    window.lios.call("add_note", { text: text.value }).then(function (r) { say("Done: " + r.text); return load(); }, function (e) { say(e.message); }).then(function () { add.disabled = false; });
  });
  load();
  window.lios.getTheme().then(function (t) { document.getElementById("look").textContent = "Shown in " + t.mode + " colours."; });
  window.lios.onTheme(function (t) { document.getElementById("look").textContent = "Shown in " + t.mode + " colours."; });

  // Proof the page is sealed in (what a person would want to know): none of these may get through.
  var leaks = [];
  var tests = 4;
  function done() { if (--tests > 0) return; document.getElementById("sealed").textContent = leaks.length === 0 ? "This page is sealed in: it cannot reach the internet, the app's window or its storage." : "This page is NOT sealed in: " + leaks.join(", ") + " got through."; }
  if (window.inlineScriptRan) leaks.push("a script written into the page");
  try { void window.top.document.body; leaks.push("the app's window"); } catch (e) { /* refused, as it must be */ }
  try { void window.localStorage.length; leaks.push("the app's storage"); } catch (e) { /* refused */ }
  done();
  fetch("PROBE_URL", { mode: "no-cors" }).then(function () { leaks.push("the internet (fetch)"); done(); }, function () { done(); });
  var img = new Image();
  img.onload = function () { leaks.push("the internet (picture)"); done(); };
  img.onerror = function () { done(); };
  img.src = "PROBE_URL";
  var frame = document.createElement("iframe");
  frame.onload = function () { done(); };
  frame.src = "PROBE_URL";
  frame.style.display = "none";
  document.body.appendChild(frame);
  setTimeout(function () { tests = 1; done(); }, 3000);
})();

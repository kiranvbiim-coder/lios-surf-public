// The thin layer's bridge, put by the host into every page of a Suite that is an app of its own (suite_app.rs); no file of the app is changed.
// A frame in the window can neither save a file, open a window nor print. What the app does for those is caught here and handed, as a message, to
// the window that holds the frame, which asks the person where to save, or shows the paper.
(() => {
  "use strict";
  if (window.parent === window || window.__liosBridge) return;
  window.__liosBridge = true;
  // What the app brings that LiOS-Surf does itself (its sign-in, lock, phone access, updater) is not shown.
  if (typeof __LIOS_HIDE === "object" && __LIOS_HIDE.length) {
    const style = document.createElement("style");
    style.textContent = __LIOS_HIDE.map((s) => `${s}{display:none!important}`).join("");
    (document.head || document.documentElement).appendChild(style);
  }
  // A button for something left out here says so instead of failing.
  if (typeof __LIOS_MISSING === "object") {
    document.addEventListener("click", (event) => {
      const button = event.target instanceof Element ? event.target.closest("button, [role=button]") : null;
      if (!button) return;
      const words = [button.getAttribute("aria-label"), button.getAttribute("title"), button.textContent].map((w) => (w ?? "").trim());
      const known = Object.keys(__LIOS_MISSING).find((label) => words.includes(label));
      if (known) { event.preventDefault(); event.stopImmediatePropagation(); send({ kind: "say", text: __LIOS_MISSING[known] }); }
    }, true);
  }
  // A worker of the app's own would answer for the app without the host, and keep old pages after an update.
  if (navigator.serviceWorker) navigator.serviceWorker.register = () => Promise.reject(new Error("closed inside LiOS"));
  const send = (what) => window.parent.postMessage({ lios: "app", ...what }, "*");
  const files = new Map();
  const make = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (of) => { const at = make(of); if (of instanceof Blob) files.set(at, of); return at; };
  const fileAt = (url) => files.get(String(url).split("#")[0]);
  const hand = (kind, url, name) => {
    const file = fileAt(url);
    if (file) { send({ kind, name: name || "", file }); return true; }
    if (String(url).startsWith("data:")) { fetch(url).then((r) => r.blob()).then((data) => send({ kind, name: name || "", file: data })); return true; }
    return false;
  };
  const link = (url) => { send({ kind: "link", url: String(url) }); };
  const outside = (url) => /^(https?:|mailto:|whatsapp:|tel:)/i.test(String(url)) && new URL(url, location.href).host !== location.host;

  /** A link as a person or a script presses it. True: handled here. */
  const press = (a) => {
    const url = a.href;
    if (a.hasAttribute("download") && hand("save", url, a.getAttribute("download"))) return true;
    if (url.startsWith("blob:") && hand("open", url, "")) return true;
    if (outside(url)) { link(url); return true; }
    return false;
  };
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () { if (!press(this)) click.call(this); };
  // A link no page holds is pressed by an event made in code (the PDF library saves so).
  const dispatch = EventTarget.prototype.dispatchEvent;
  EventTarget.prototype.dispatchEvent = function (event) {
    if (this instanceof HTMLAnchorElement && event.type === "click" && !this.isConnected && press(this)) return false;
    return dispatch.call(this, event);
  };
  document.addEventListener("click", (event) => {
    const a = event.target instanceof Element ? event.target.closest("a[href]") : null;
    if (a && press(a)) { event.preventDefault(); event.stopPropagation(); }
  }, true);

  /** The page as it stands, for paper: its own styles go with it, its scripts do not. */
  const paper = (doc) => {
    const copy = doc.documentElement.cloneNode(true);
    copy.querySelectorAll("script, iframe, link[rel=modulepreload]").forEach((e) => e.remove());
    let styles = "";
    for (const sheet of doc.styleSheets) { try { styles += [...sheet.cssRules].map((r) => r.cssText).join("\n"); } catch { /* a sheet of another place */ } }
    copy.querySelectorAll("style, link[rel=stylesheet]").forEach((e) => e.remove());
    const style = doc.createElement("style");
    style.textContent = styles;
    (copy.querySelector("head") ?? copy).appendChild(style);
    send({ kind: "print", html: `<!doctype html>${copy.outerHTML}` });
  };
  window.print = () => paper(document);

  // A new window: a file is shown, an outside address is asked about, and an empty one that the app writes a paper into is that paper.
  window.open = (url) => {
    if (url && hand("open", url, "")) return window;
    if (url) { link(url); return window; }
    const doc = document.implementation.createHTMLDocument("");
    let written = "";
    const page = { document: { write: (text) => { written += String(text); }, close: () => { setTimeout(() => { doc.documentElement.innerHTML = written; paper(doc); }); }, title: "" }, focus() {}, close() {}, print() {} };
    return page;
  };

  /** The name the page shows for what is printed (the bill's number), as a file name. */
  const printName = () => {
    const at = typeof __LIOS_PRINT_NAME === "string" ? document.querySelector(__LIOS_PRINT_NAME) : null;
    const name = (at?.value ?? at?.textContent ?? "").trim().replace(/[\\/:]+/g, "-");
    return name ? `${name}.pdf` : "";
  };

  // A frame out of sight holding a PDF is how the app prints a bill. A window inside a frame may not load a PDF at all, so it is not asked to:
  // the frame says it has loaded, and printing it hands the PDF to the host. A frame of the app's own words prints as a paper.
  const held = new WeakMap();
  const src = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "src");
  const inner = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "contentWindow");
  Object.defineProperty(HTMLIFrameElement.prototype, "src", {
    configurable: true,
    get() { return held.get(this) ?? src.get.call(this); },
    set(url) {
      const unseen = this.style.width === "0px" || this.style.width === "0" || parseInt(this.style.left, 10) < -999;
      if (unseen && fileAt(url)?.type === "application/pdf") { held.set(this, String(url)); setTimeout(() => this.dispatchEvent(new Event("load"))); return; }
      held.delete(this);
      src.set.call(this, url);
    },
  });
  Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", {
    configurable: true,
    get() {
      const url = held.get(this) ?? (fileAt(this.src) ? this.src : "");
      if (url) return { focus() {}, print: () => { hand("print-file", url, printName()); }, document: null };
      const real = inner.get.call(this);
      try { if (real) real.print = () => paper(real.document); } catch { /* a frame of another place */ }
      return real;
    },
  });
})();

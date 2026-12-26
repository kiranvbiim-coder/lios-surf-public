/** The model's text is untrusted. A link is shown only when it is a plain web or mail address; anything else
 *  (javascript:, data:, file:, custom schemes, relative paths) is dropped and the words are shown unlinked. */
export function safeUrl(raw: string | null | undefined): string | null {
  if (!raw || raw.length > 2048 || /[\s\u0000-\u001f\u007f]/.test(raw)) return null;
  let u: URL;
  try { u = new URL(raw); } catch { return null; /* no address: the words stand without a link */ }
  if (u.protocol === "https:" || u.protocol === "http:") return u.hostname ? u.href : null;
  if (u.protocol === "mailto:") return u.pathname ? u.href : null;
  return null;
}

/** The address as a person should read it before choosing to open it. */
export function shownAddress(url: string): string {
  try {
    const u = new URL(url);
    return u.protocol === "mailto:" ? u.pathname : u.host + (u.pathname === "/" ? "" : u.pathname);
  } catch { return url; /* shown as it was given */ }
}

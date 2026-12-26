// Built by scripts/vendor-form.mjs from the engine's source, v19.8.14 b5d5c0788df0edc83b960a1765eae2158de9b53e (MIT, licence in src/vendor/omp-tool-view/LICENSE).
// body a5b8df2e30ed3d343b243f857d562c965f2b734c18811d9625d4644f0984c63b
// Do not edit: build it again.
// utils/src/dom/parser.ts
var RAW_TEXT_CLOSE = { script: /<\/script\s*>/gi, style: /<\/style\s*>/gi };
var RCDATA_CLOSE = { textarea: /<\/textarea\s*>/gi, title: /<\/title\s*>/gi };
var DOCTYPE_PATTERN = /<!doctype\b/iy;
var TAG_NAME_PATTERN = /[^\s/>]+/y;
var ATTRIBUTE_NAME_PATTERN = /[^\s=/>]+/y;
var UNQUOTED_VALUE_PATTERN = /[^\s>]+/y;
var SVG_NAMESPACE = "http://www.w3.org/2000/svg";
var HTML_NAMESPACE = "http://www.w3.org/1999/xhtml";
var SVG_TAG_NAMES = new Map(
  [
    "altGlyph",
    "altGlyphDef",
    "altGlyphItem",
    "animateColor",
    "animateMotion",
    "animateTransform",
    "clipPath",
    "feBlend",
    "feColorMatrix",
    "feComponentTransfer",
    "feComposite",
    "feConvolveMatrix",
    "feDiffuseLighting",
    "feDisplacementMap",
    "feDistantLight",
    "feDropShadow",
    "feFlood",
    "feFuncA",
    "feFuncB",
    "feFuncG",
    "feFuncR",
    "feGaussianBlur",
    "feImage",
    "feMerge",
    "feMergeNode",
    "feMorphology",
    "feOffset",
    "fePointLight",
    "feSpecularLighting",
    "feSpotLight",
    "feTile",
    "feTurbulence",
    "foreignObject",
    "glyphRef",
    "linearGradient",
    "radialGradient",
    "textPath"
  ].map((name) => [name.toLowerCase(), name])
);
var VOID_ELEMENTS = {
  area: true,
  base: true,
  br: true,
  col: true,
  embed: true,
  hr: true,
  img: true,
  input: true,
  link: true,
  meta: true,
  param: true,
  source: true,
  track: true,
  wbr: true
};
var CLOSE_ON_OPEN = {
  li: ["li"],
  dt: ["dt", "dd"],
  dd: ["dt", "dd"],
  tr: ["tr"],
  th: ["th", "td"],
  td: ["th", "td"],
  option: ["option"],
  thead: ["thead", "tbody", "tfoot"],
  tbody: ["thead", "tbody", "tfoot"],
  tfoot: ["thead", "tbody", "tfoot"]
};
var P_CLOSERS = {
  address: true,
  article: true,
  aside: true,
  blockquote: true,
  div: true,
  dl: true,
  fieldset: true,
  footer: true,
  form: true,
  h1: true,
  h2: true,
  h3: true,
  h4: true,
  h5: true,
  h6: true,
  header: true,
  hr: true,
  menu: true,
  nav: true,
  ol: true,
  p: true,
  pre: true,
  section: true,
  table: true,
  ul: true
};
var NAMED_ENTITIES = {
  AElig: "Æ",
  Aacute: "Á",
  Acirc: "Â",
  Agrave: "À",
  Aring: "Å",
  Atilde: "Ã",
  Auml: "Ä",
  Ccedil: "Ç",
  ETH: "Ð",
  Eacute: "É",
  Ecirc: "Ê",
  Egrave: "È",
  Euml: "Ë",
  Iacute: "Í",
  Icirc: "Î",
  Igrave: "Ì",
  Iuml: "Ï",
  Ntilde: "Ñ",
  Oacute: "Ó",
  Ocirc: "Ô",
  Ograve: "Ò",
  Oslash: "Ø",
  Otilde: "Õ",
  Ouml: "Ö",
  THORN: "Þ",
  Uacute: "Ú",
  Ucirc: "Û",
  Ugrave: "Ù",
  Uuml: "Ü",
  Yacute: "Ý",
  aacute: "á",
  acirc: "â",
  aelig: "æ",
  agrave: "à",
  aring: "å",
  atilde: "ã",
  auml: "ä",
  amp: "&",
  apos: "'",
  bull: "•",
  brvbar: "¦",
  ccedil: "ç",
  cedil: "¸",
  cent: "¢",
  copy: "©",
  deg: "°",
  curren: "¤",
  divide: "÷",
  emsp: " ",
  ensp: " ",
  euro: "€",
  eacute: "é",
  ecirc: "ê",
  egrave: "è",
  eth: "ð",
  euml: "ë",
  frac12: "½",
  frac14: "¼",
  frac34: "¾",
  gt: ">",
  iacute: "í",
  icirc: "î",
  iexcl: "¡",
  igrave: "ì",
  iquest: "¿",
  iuml: "ï",
  hellip: "…",
  laquo: "«",
  ldquo: "“",
  lsquo: "‘",
  lt: "<",
  mdash: "—",
  macr: "¯",
  micro: "µ",
  middot: "·",
  nbsp: " ",
  ndash: "–",
  ntilde: "ñ",
  oacute: "ó",
  ocirc: "ô",
  ograve: "ò",
  ordf: "ª",
  ordm: "º",
  oslash: "ø",
  otilde: "õ",
  ouml: "ö",
  para: "¶",
  pound: "£",
  plusmn: "±",
  quot: '"',
  raquo: "»",
  rdquo: "”",
  reg: "®",
  rsquo: "’",
  sect: "§",
  shy: "­",
  szlig: "ß",
  thorn: "þ",
  sup1: "¹",
  sup2: "²",
  sup3: "³",
  thinsp: " ",
  times: "×",
  trade: "™",
  uacute: "ú",
  ucirc: "û",
  ugrave: "ù",
  uml: "¨",
  uuml: "ü",
  yacute: "ý",
  yuml: "ÿ",
  yen: "¥"
};
var ENTITY_PATTERN = /&(#(?:x[0-9a-f]+|\d+)|[a-z][a-z0-9]+);/gi;
function decodeEntities(value) {
  if (!value.includes("&")) return value;
  return value.replace(ENTITY_PATTERN, (whole, entity) => {
    if (entity[0] !== "#") return NAMED_ENTITIES[entity] ?? NAMED_ENTITIES[entity.toLowerCase()] ?? whole;
    const hexadecimal = entity[1]?.toLowerCase() === "x";
    const codePoint = Number.parseInt(entity.slice(hexadecimal ? 2 : 1), hexadecimal ? 16 : 10);
    if (!Number.isFinite(codePoint) || codePoint <= 0 || codePoint > 1114111 || codePoint >= 55296 && codePoint <= 57343) {
      return "�";
    }
    return String.fromCodePoint(codePoint);
  });
}
function findTagEnd(html, start) {
  let quote = "";
  for (let index = start; index < html.length; index++) {
    const character = html[index];
    if (quote) {
      if (character === quote) quote = "";
    } else if (character === '"' || character === "'") {
      quote = character;
    } else if (character === ">") {
      return index;
    }
  }
  return html.length - 1;
}
function parseStartTag(source) {
  let index = 0;
  while (/\s/.test(source[index] ?? "")) index++;
  TAG_NAME_PATTERN.lastIndex = index;
  const nameMatch = TAG_NAME_PATTERN.exec(source);
  if (!nameMatch) return null;
  const name = nameMatch[0].toLowerCase();
  index += nameMatch[0].length;
  const attributes = [];
  let selfClosing = false;
  while (index < source.length) {
    while (/\s/.test(source[index] ?? "")) index++;
    if (source[index] === "/") {
      selfClosing = true;
      break;
    }
    ATTRIBUTE_NAME_PATTERN.lastIndex = index;
    const attributeMatch = ATTRIBUTE_NAME_PATTERN.exec(source);
    if (!attributeMatch) break;
    const attributeName = attributeMatch[0];
    index += attributeMatch[0].length;
    while (/\s/.test(source[index] ?? "")) index++;
    let value = "";
    if (source[index] === "=") {
      index++;
      while (/\s/.test(source[index] ?? "")) index++;
      const quote = source[index];
      if (quote === '"' || quote === "'") {
        index++;
        const end = source.indexOf(quote, index);
        if (end < 0) {
          value = source.slice(index);
          index = source.length;
        } else {
          value = source.slice(index, end);
          index = end + 1;
        }
      } else {
        UNQUOTED_VALUE_PATTERN.lastIndex = index;
        const valueMatch = UNQUOTED_VALUE_PATTERN.exec(source);
        value = valueMatch?.[0] ?? "";
        index += value.length;
      }
    }
    if (!attributes.some(([existing]) => existing.toLowerCase() === attributeName.toLowerCase())) {
      attributes.push([attributeName, decodeEntities(value)]);
    }
  }
  return { name, attributes, selfClosing };
}
function closeOptionalElements(stack, incoming) {
  const current = stack[stack.length - 1];
  if (!current) return;
  if (current.localName === "p" && P_CLOSERS[incoming]) {
    stack.pop();
    return;
  }
  const closeable = CLOSE_ON_OPEN[incoming];
  if (closeable?.includes(current.localName)) stack.pop();
}
function parseInto(html, document, root) {
  const stack = [];
  const xmlLike = root instanceof Document && /^\s*(?:<\?xml[\s\S]*?\?>\s*)?<(?:feed|rss)\b/i.test(html);
  let parent = root;
  let index = 0;
  while (index < html.length) {
    if (html.startsWith("<!--", index)) {
      const end2 = html.indexOf("-->", index + 4);
      const contentEnd = end2 < 0 ? html.length : end2;
      parent.appendChild(document.createComment(html.slice(index + 4, contentEnd)));
      index = end2 < 0 ? html.length : end2 + 3;
      continue;
    }
    if (html[index] !== "<") {
      const next = html.indexOf("<", index);
      const end2 = next < 0 ? html.length : next;
      parent.appendChild(new Text(decodeEntities(html.slice(index, end2)), document, xmlLike));
      index = end2;
      continue;
    }
    if (html[index + 1] === "!" && isDoctypeAt(html, index)) {
      const end2 = html.indexOf(">", index + 2);
      index = end2 < 0 ? html.length : end2 + 1;
      continue;
    }
    if (html.startsWith("<![CDATA[", index)) {
      const end2 = html.indexOf("]]>", index + 9);
      const contentEnd = end2 < 0 ? html.length : end2;
      parent.appendChild(new Text(html.slice(index + 9, contentEnd), document, xmlLike));
      index = end2 < 0 ? html.length : end2 + 3;
      continue;
    }
    if (html[index + 1] === "/") {
      const end2 = findTagEnd(html, index + 2);
      const closingName = html.slice(index + 2, end2).trim().split(/\s/, 1)[0].toLowerCase();
      const matchIndex = stack.findLastIndex((element2) => element2.localName === closingName);
      if (matchIndex >= 0) stack.length = matchIndex;
      parent = stack[stack.length - 1] ?? root;
      index = end2 + 1;
      continue;
    }
    if (html[index + 1] === "!" || html[index + 1] === "?") {
      const end2 = html.indexOf(">", index + 2);
      index = end2 < 0 ? html.length : end2 + 1;
      continue;
    }
    const end = findTagEnd(html, index + 1);
    const parsed = parseStartTag(html.slice(index + 1, end));
    if (!parsed) {
      parent.appendChild(document.createTextNode("<"));
      index++;
      continue;
    }
    closeOptionalElements(stack, parsed.name);
    parent = stack[stack.length - 1] ?? root;
    const namespace = parent !== root && parent instanceof Element && parent.namespaceURI === SVG_NAMESPACE || parsed.name === "svg" ? SVG_NAMESPACE : HTML_NAMESPACE;
    const element = document.createElementNS(
      namespace,
      namespace === SVG_NAMESPACE ? SVG_TAG_NAMES.get(parsed.name) ?? parsed.name : parsed.name
    );
    for (let attributeIndex = parsed.attributes.length - 1; attributeIndex >= 0; attributeIndex--) {
      const [name, value] = parsed.attributes[attributeIndex];
      element.setAttribute(name, value);
    }
    parent.appendChild(element);
    index = end + 1;
    if (RAW_TEXT_CLOSE[parsed.name] && !parsed.selfClosing) {
      const closePattern = Object.hasOwn(RAW_TEXT_CLOSE, parsed.name) ? RAW_TEXT_CLOSE[parsed.name] : new RegExp(`</${parsed.name}\\s*>`, "ig");
      const [text, next] = readUntilClose(html, index, closePattern);
      element.appendChild(new Text(text, document));
      index = next;
      continue;
    }
    if (!xmlLike && namespace === HTML_NAMESPACE && Object.hasOwn(RCDATA_CLOSE, parsed.name) && !parsed.selfClosing) {
      const [text, next] = readUntilClose(html, index, RCDATA_CLOSE[parsed.name]);
      if (text) element.appendChild(new Text(decodeEntities(text), document));
      index = next;
      continue;
    }
    const isVoid = xmlLike ? parsed.selfClosing : VOID_ELEMENTS[parsed.name] || namespace === SVG_NAMESPACE && parsed.selfClosing;
    if (!isVoid) {
      stack.push(element);
      parent = element;
    }
  }
}
function readUntilClose(html, index, closePattern) {
  closePattern.lastIndex = index;
  const match = closePattern.exec(html);
  if (!match) return [html.slice(index), html.length];
  return [html.slice(index, match.index), closePattern.lastIndex];
}
function isDoctypeAt(html, index) {
  DOCTYPE_PATTERN.lastIndex = index;
  return DOCTYPE_PATTERN.test(html);
}
function parseFragment(html, document, _contextTag) {
  const fragment = document.createDocumentFragment();
  parseInto(html, document, fragment);
  return fragment;
}
function parseDocument(html) {
  const document = new Document();
  parseInto(html, document, document);
  return document;
}

// utils/src/dom/selector.ts
var SUPPORTED_PSEUDOS = {
  not: true,
  is: true,
  where: true,
  "first-child": true,
  "last-child": true,
  "only-child": true,
  empty: true,
  root: true,
  "nth-child": true,
  "first-of-type": true,
  "last-of-type": true
};
var ATTRIBUTE_PATTERN = /^\s*([^\s~|^$*!=]+)\s*(?:(\^=|\$=|\*=|~=|\|=|=)\s*(?:(["'])(.*?)\3|([^\s]+))\s*([isIS])?)?\s*$/;
var IDENTIFIER_CHARACTER = /[a-zA-Z0-9_-]/;
var MAX_CACHED_SELECTORS = 512;
var compiledSelectors = /* @__PURE__ */ new Map();
function splitTopLevel(value, delimiter) {
  const parts = [];
  let start = 0;
  let brackets = 0;
  let parentheses = 0;
  let quote = "";
  for (let index = 0; index < value.length; index++) {
    const character = value[index];
    if (quote) {
      if (character === quote && value[index - 1] !== "\\") quote = "";
      continue;
    }
    if (character === '"' || character === "'") quote = character;
    else if (character === "[") brackets++;
    else if (character === "]") brackets--;
    else if (character === "(") parentheses++;
    else if (character === ")") parentheses--;
    else if (character === delimiter && brackets === 0 && parentheses === 0) {
      parts.push(value.slice(start, index).trim());
      start = index + 1;
    }
  }
  parts.push(value.slice(start).trim());
  return parts.filter(Boolean);
}
function splitComplex(selector) {
  const simples = [];
  const combinators = [];
  let current = "";
  let brackets = 0;
  let parentheses = 0;
  let quote = "";
  for (let index = 0; index < selector.length; index++) {
    const character = selector[index];
    if (quote) {
      current += character;
      if (character === quote && selector[index - 1] !== "\\") quote = "";
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      current += character;
      continue;
    }
    if (character === "[") brackets++;
    else if (character === "]") brackets--;
    else if (character === "(") parentheses++;
    else if (character === ")") parentheses--;
    if (brackets || parentheses) {
      current += character;
      continue;
    }
    if (character === ">" || character === "+" || character === "~") {
      if (current.trim()) simples.push(current.trim());
      current = "";
      combinators.push(character);
      while (/\s/.test(selector[index + 1] ?? "")) index++;
      continue;
    }
    if (/\s/.test(character)) {
      while (/\s/.test(selector[index + 1] ?? "")) index++;
      const next = selector[index + 1];
      if (current.trim()) {
        simples.push(current.trim());
        current = "";
        if (next !== ">" && next !== "+" && next !== "~" && next !== void 0) combinators.push(" ");
      }
      continue;
    }
    current += character;
  }
  if (current.trim()) simples.push(current.trim());
  while (combinators.length >= simples.length) combinators.pop();
  return { simples, combinators };
}
function readIdentifier(source, start) {
  let value = "";
  let index = start;
  while (index < source.length) {
    const character = source[index];
    if (character === "\\" && index + 1 < source.length) {
      value += source[index + 1];
      index += 2;
      continue;
    }
    if (!IDENTIFIER_CHARACTER.test(character)) break;
    value += character;
    index++;
  }
  return { value, end: index };
}
function findClosing(source, start, opener, closer) {
  let depth = 1;
  let quote = "";
  for (let index = start + 1; index < source.length; index++) {
    const character = source[index];
    if (quote) {
      if (character === quote && source[index - 1] !== "\\") quote = "";
    } else if (character === '"' || character === "'") quote = character;
    else if (character === opener) depth++;
    else if (character === closer && --depth === 0) return index;
  }
  return source.length - 1;
}
function compileAttribute(expression) {
  const match = ATTRIBUTE_PATTERN.exec(expression);
  if (!match) return null;
  const [, name, operator, , quotedValue, bareValue, flag] = match;
  const ignoreCase = flag?.toLowerCase() === "i";
  const value = (quotedValue ?? bareValue ?? "").replace(/\\(.)/g, "$1");
  return { name, operator, value: ignoreCase ? value.toLowerCase() : value, ignoreCase };
}
function compileNth(expression) {
  const normalized = expression.trim().toLowerCase().replace(/\s+/g, "");
  if (normalized === "odd" || normalized === "even") return { kind: normalized };
  if (/^[+-]?\d+$/.test(normalized)) return { kind: "index", index: Number(normalized) };
  const match = /^([+-]?\d*)n([+-]\d+)?$/.exec(normalized);
  if (!match) return { kind: "invalid" };
  const coefficient = match[1] === "" || match[1] === "+" ? 1 : match[1] === "-" ? -1 : Number(match[1]);
  return { kind: "formula", coefficient, offset: Number(match[2] ?? 0) };
}
function compilePseudo(name, argument) {
  if (!SUPPORTED_PSEUDOS[name]) return null;
  if (name === "not" || name === "is" || name === "where") {
    return argument === void 0 ? null : { name, list: compileSelector(argument), nth: null };
  }
  if (name === "nth-child") return argument === void 0 ? null : { name, list: null, nth: compileNth(argument) };
  return { name, list: null, nth: null };
}
function compileCompound(selector) {
  const compound = {
    tag: null,
    ids: [],
    classes: [],
    attributes: [],
    pseudos: [],
    invalid: false,
    bare: false
  };
  let index = 0;
  if (selector[index] === "*") index++;
  else if (/[a-zA-Z_]/.test(selector[index] ?? "")) {
    const tag = readIdentifier(selector, index);
    compound.tag = tag.value.toLowerCase();
    index = tag.end;
  }
  while (index < selector.length) {
    const marker = selector[index];
    if (marker === "#" || marker === ".") {
      const identifier = readIdentifier(selector, index + 1);
      if (!identifier.value) {
        compound.invalid = true;
        break;
      }
      (marker === "#" ? compound.ids : compound.classes).push(identifier.value);
      index = identifier.end;
      continue;
    }
    if (marker === "[") {
      const end = findClosing(selector, index, "[", "]");
      const attribute = compileAttribute(selector.slice(index + 1, end));
      if (!attribute) {
        compound.invalid = true;
        break;
      }
      compound.attributes.push(attribute);
      index = end + 1;
      continue;
    }
    if (marker === ":") {
      const identifier = readIdentifier(selector, index + 1);
      let argument;
      index = identifier.end;
      if (selector[index] === "(") {
        const end = findClosing(selector, index, "(", ")");
        argument = selector.slice(index + 1, end);
        index = end + 1;
      }
      const pseudo = compilePseudo(identifier.value.toLowerCase(), argument);
      if (!pseudo) {
        compound.invalid = true;
        break;
      }
      compound.pseudos.push(pseudo);
      continue;
    }
    compound.invalid = true;
    break;
  }
  compound.bare = !compound.invalid && compound.ids.length === 0 && compound.classes.length === 0 && compound.attributes.length === 0 && compound.pseudos.length === 0;
  return compound;
}
function compileSelector(selector) {
  const cached = compiledSelectors.get(selector);
  if (cached) return cached;
  const list = { universal: false, tags: null, complexes: [] };
  for (const part of splitTopLevel(selector, ",")) {
    const { simples, combinators } = splitComplex(part);
    if (!simples.length) continue;
    const compounds = simples.map(compileCompound);
    const only = compounds[0];
    if (compounds.length === 1 && only.bare) {
      if (only.tag === null) list.universal = true;
      else (list.tags ??= /* @__PURE__ */ new Set()).add(only.tag);
      continue;
    }
    list.complexes.push({ compounds, combinators });
  }
  if (compiledSelectors.size >= MAX_CACHED_SELECTORS) compiledSelectors.clear();
  compiledSelectors.set(selector, list);
  return list;
}
function isWhitespace(code) {
  return code === 32 || code >= 9 && code <= 13 || code === 160 || code === 5760 || code >= 8192 && code <= 8202 || code === 8232 || code === 8233 || code === 8239 || code === 8287 || code === 12288 || code === 65279;
}
function hasClassToken(className, token) {
  if (!token) return false;
  for (let index = 0; index < token.length; index++) if (isWhitespace(token.charCodeAt(index))) return false;
  let from = 0;
  while (true) {
    const found = className.indexOf(token, from);
    if (found < 0) return false;
    const end = found + token.length;
    if ((found === 0 || isWhitespace(className.charCodeAt(found - 1))) && (end === className.length || isWhitespace(className.charCodeAt(end)))) {
      return true;
    }
    from = found + 1;
  }
}
function matchAttribute(element, test) {
  const actual = element.getAttribute(test.name);
  if (!test.operator) return actual !== null;
  if (actual === null) return false;
  const left = test.ignoreCase ? actual.toLowerCase() : actual;
  const right = test.value;
  switch (test.operator) {
    case "=":
      return left === right;
    case "^=":
      return left.startsWith(right);
    case "$=":
      return left.endsWith(right);
    case "*=":
      return left.includes(right);
    case "~=":
      return left.split(/\s+/).includes(right);
    case "|=":
      return left === right || left.startsWith(`${right}-`);
    default:
      return false;
  }
}
function elementIndex(element) {
  const parent = element.parentElement;
  if (!parent) return 0;
  let index = 0;
  for (const sibling of parent.childNodes) {
    if (!(sibling instanceof Element)) continue;
    index++;
    if (sibling === element) return index;
  }
  return 0;
}
function matchNth(element, test) {
  if (test.kind === "invalid") return false;
  const index = elementIndex(element);
  switch (test.kind) {
    case "odd":
      return index % 2 === 1;
    case "even":
      return index % 2 === 0;
    case "index":
      return index === test.index;
    case "formula":
      return test.coefficient === 0 ? index === test.offset : (index - test.offset) / test.coefficient >= 0 && Number.isInteger((index - test.offset) / test.coefficient);
  }
}
function hasSingleElementChild(parent) {
  let count = 0;
  for (const child of parent.childNodes) if (child instanceof Element && ++count > 1) return false;
  return count === 1;
}
function matchPseudo(element, pseudo) {
  switch (pseudo.name) {
    case "not":
      return !matchesList(element, pseudo.list);
    case "is":
    case "where":
      return matchesList(element, pseudo.list);
    case "first-child":
      return element.parentElement?.firstElementChild === element;
    case "last-child":
      return element.parentElement?.lastElementChild === element;
    case "only-child": {
      const parent = element.parentElement;
      return parent !== null && hasSingleElementChild(parent);
    }
    case "empty":
      return !element.hasChildNodes() || element.childNodes.every((child) => child.nodeType === Node.COMMENT_NODE || child.textContent === "");
    case "root":
      return element.ownerDocument?.documentElement === element;
    case "nth-child":
      return matchNth(element, pseudo.nth);
    case "first-of-type": {
      for (let sibling = element.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
        if (sibling.tagName === element.tagName) return false;
      }
      return true;
    }
    case "last-of-type": {
      for (let sibling = element.nextElementSibling; sibling; sibling = sibling.nextElementSibling) {
        if (sibling.tagName === element.tagName) return false;
      }
      return true;
    }
    default:
      return false;
  }
}
function matchCompound(element, compound) {
  if (compound.invalid) return false;
  if (compound.tag !== null && element.localName !== compound.tag) return false;
  if (compound.bare) return true;
  for (const id of compound.ids) if (element.id !== id) return false;
  if (compound.classes.length) {
    const className = element.className;
    for (const token of compound.classes) if (!hasClassToken(className, token)) return false;
  }
  for (const attribute of compound.attributes) if (!matchAttribute(element, attribute)) return false;
  for (const pseudo of compound.pseudos) if (!matchPseudo(element, pseudo)) return false;
  return true;
}
function matchComplexAt(element, complex, index) {
  if (!matchCompound(element, complex.compounds[index])) return false;
  if (index === 0) return true;
  const combinator = complex.combinators[index - 1] ?? " ";
  if (combinator === ">")
    return element.parentElement !== null && matchComplexAt(element.parentElement, complex, index - 1);
  if (combinator === "+") {
    const previous = element.previousElementSibling;
    return previous !== null && matchComplexAt(previous, complex, index - 1);
  }
  if (combinator === "~") {
    for (let sibling = element.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
      if (matchComplexAt(sibling, complex, index - 1)) return true;
    }
    return false;
  }
  for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
    if (matchComplexAt(ancestor, complex, index - 1)) return true;
  }
  return false;
}
function matchesList(element, list) {
  if (list.universal) return true;
  if (list.tags?.has(element.localName)) return true;
  for (const complex of list.complexes) {
    if (matchComplexAt(element, complex, complex.compounds.length - 1)) return true;
  }
  return false;
}
function collectMatches(nodes, list, result) {
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index];
    if (node instanceof Element && matchesList(node, list)) result.push(node);
    if (node.hasChildNodes()) collectMatches(node.childNodes, list, result);
  }
}
function findMatch(nodes, list) {
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index];
    if (node instanceof Element && matchesList(node, list)) return node;
    if (node.hasChildNodes()) {
      const found = findMatch(node.childNodes, list);
      if (found) return found;
    }
  }
  return null;
}
function matchesSelector(element, selector) {
  return matchesList(element, compileSelector(selector));
}
function closestMatching(element, selector) {
  const list = compileSelector(selector);
  for (let current = element; current; current = current.parentElement) {
    if (matchesList(current, list)) return current;
  }
  return null;
}
function querySelectorAllFrom(root, selector, _includeRoot) {
  const result = [];
  if (root.hasChildNodes()) collectMatches(root.childNodes, compileSelector(selector), result);
  return result;
}
function querySelectorFrom(root, selector) {
  return root.hasChildNodes() ? findMatch(root.childNodes, compileSelector(selector)) : null;
}

// utils/src/dom/core.ts
var Event = class {
  type;
  bubbles;
  cancelable;
  target = null;
  currentTarget = null;
  defaultPrevented = false;
  #stopped = false;
  constructor(type, init = {}) {
    this.type = type;
    this.bubbles = init.bubbles ?? false;
    this.cancelable = init.cancelable ?? false;
  }
  /** Initialize an event created through Document.createEvent. */
  initEvent(type, bubbles = false, cancelable = false) {
    this.type = type;
    this.bubbles = bubbles;
    this.cancelable = cancelable;
    this.defaultPrevented = false;
  }
  /** Cancel this event when it is cancelable. */
  preventDefault() {
    if (this.cancelable) this.defaultPrevented = true;
  }
  /** Stop bubbling this event. */
  stopPropagation() {
    this.#stopped = true;
  }
  /** Whether propagation has been stopped. */
  get propagationStopped() {
    return this.#stopped;
  }
};
var CustomEvent = class extends Event {
  detail;
  constructor(type, init = {}) {
    super(type, init);
    this.detail = init.detail;
  }
};
var EventTarget = class {
  /** Allocated on the first `addEventListener`; most nodes never get listeners. */
  #listeners;
  /** Register an event listener. */
  addEventListener(type, listener) {
    if (!listener) return;
    const listenerMap = this.#listeners ??= /* @__PURE__ */ new Map();
    let listeners = listenerMap.get(type);
    if (!listeners) {
      listeners = /* @__PURE__ */ new Set();
      listenerMap.set(type, listeners);
    }
    listeners.add(listener);
  }
  /** Remove an event listener. */
  removeEventListener(type, listener) {
    if (listener) this.#listeners?.get(type)?.delete(listener);
  }
  /** Dispatch an event to listeners and optionally through node ancestors. */
  dispatchEvent(event) {
    if (!event.target) event.target = this;
    event.currentTarget = this;
    const listeners = this.#listeners?.get(event.type);
    for (const listener of listeners ? Array.from(listeners) : []) {
      if (typeof listener === "function") listener.call(this, event);
      else listener.handleEvent(event);
      if (event.propagationStopped) break;
    }
    if (event.bubbles && !event.propagationStopped && this instanceof Node && this.parentNode) {
      this.parentNode.dispatchEvent(event);
    }
    return !event.defaultPrevented;
  }
};
var indexInParent;
var Node = class _Node extends EventTarget {
  static ELEMENT_NODE = 1 /* ELEMENT */;
  static ATTRIBUTE_NODE = 2 /* ATTRIBUTE */;
  static TEXT_NODE = 3 /* TEXT */;
  static COMMENT_NODE = 8 /* COMMENT */;
  static DOCUMENT_NODE = 9 /* DOCUMENT */;
  static DOCUMENT_FRAGMENT_NODE = 11 /* DOCUMENT_FRAGMENT */;
  nodeType;
  nodeName;
  parentNode = null;
  ownerDocument;
  /** Allocated on first access or insertion, so leaf nodes (text, comments, attributes) usually never allocate. */
  #childNodes;
  /** Last known index in the parent's `childNodes`; always verified before use, so a stale value only costs a rescan. */
  #index = 0;
  static {
    indexInParent = (node) => {
      const siblings = node.#siblings();
      return siblings ? node.#indexIn(siblings) : -1;
    };
  }
  constructor(nodeType, nodeName, ownerDocument = null) {
    super();
    this.nodeType = nodeType;
    this.nodeName = nodeName;
    this.ownerDocument = ownerDocument;
  }
  /** Child nodes in tree order. */
  get childNodes() {
    this.#childNodes ??= [];
    return this.#childNodes;
  }
  set childNodes(value) {
    this.#childNodes = value;
  }
  /** Whether this node has any children (without allocating a child list). */
  hasChildNodes() {
    return this.#childNodes !== void 0 && this.#childNodes.length > 0;
  }
  /** First child node, if present. */
  get firstChild() {
    return this.#childNodes?.[0] ?? null;
  }
  /** Last child node, if present. */
  get lastChild() {
    const children = this.#childNodes;
    return children ? children[children.length - 1] ?? null : null;
  }
  /** Previous node with the same parent. */
  get previousSibling() {
    const siblings = this.#siblings();
    if (!siblings) return null;
    const index = this.#indexIn(siblings);
    return index > 0 ? siblings[index - 1] : null;
  }
  /** Next node with the same parent. */
  get nextSibling() {
    const siblings = this.#siblings();
    if (!siblings) return null;
    const index = this.#indexIn(siblings);
    return index >= 0 ? siblings[index + 1] ?? null : null;
  }
  /** The parent's child list, without allocating one. */
  #siblings() {
    const parent = this.parentNode;
    return parent ? parent.#childNodes : void 0;
  }
  /** Locate this node in `siblings` via the index hint, re-indexing all siblings on a miss. */
  #indexIn(siblings) {
    const hint = this.#index;
    if (siblings[hint] === this) return hint;
    if (siblings[hint + 1] === this) return ++this.#index;
    if (hint > 0 && siblings[hint - 1] === this) return --this.#index;
    let found = -1;
    for (let index = 0; index < siblings.length; index++) {
      const sibling = siblings[index];
      sibling.#index = index;
      if (found < 0 && sibling === this) found = index;
    }
    if (found >= 0) this.#index = found;
    return found;
  }
  /** Index of a child in this node's `childNodes`, or -1. */
  #childIndex(child) {
    const children = this.#childNodes;
    if (!children) return -1;
    return child?.parentNode === this ? child.#indexIn(children) : children.indexOf(child);
  }
  /** Move every child of a fragment into this node at `index` (append for null). */
  #adoptChildren(fragment, index) {
    const moved = fragment.#childNodes;
    if (!moved?.length) return;
    if (moved.some((nested) => nested.parentNode !== fragment || nested instanceof DocumentFragment)) {
      const reference = index === null ? null : this.#childNodes?.[index] ?? null;
      for (const nested of Array.from(moved)) {
        if (reference === null) this.appendChild(nested);
        else this.insertBefore(nested, reference);
      }
      return;
    }
    const document = this.documentForCreation();
    const nodes = moved.slice();
    moved.length = 0;
    const children = this.#childNodes ??= [];
    const tail = index === null ? [] : children.splice(index);
    for (const node of nodes) {
      node.parentNode = this;
      node.setOwnerDocument(document);
      node.#index = children.length;
      children.push(node);
    }
    for (const node of tail) {
      node.#index = children.length;
      children.push(node);
    }
  }
  /** Connectedness to a document. */
  get isConnected() {
    let node = this;
    while (node?.parentNode) node = node.parentNode;
    return node?.nodeType === 9 /* DOCUMENT */;
  }
  /** Node value for character-data nodes. */
  get nodeValue() {
    return null;
  }
  set nodeValue(_value) {
  }
  /** Text contained by this node. */
  get textContent() {
    const children = this.#childNodes;
    if (!children?.length) return "";
    const only = children[0];
    if (children.length === 1 && only instanceof Text) return only.data;
    return collectText(children);
  }
  set textContent(value) {
    this.replaceChildren();
    if (value) this.appendChild(this.documentForCreation().createTextNode(value));
  }
  /** Parent element, excluding document and fragments. */
  get parentElement() {
    return this.parentNode instanceof Element ? this.parentNode : null;
  }
  /** Append a node, moving it from its old parent. */
  appendChild(child) {
    const node = child;
    if (node === this || node.contains(this)) throw new Error("The new child is an ancestor of this node");
    if (child instanceof DocumentFragment) {
      this.#adoptChildren(child, null);
      return child;
    }
    child.parentNode?.removeChild(child);
    child.parentNode = this;
    child.setOwnerDocument(this.documentForCreation());
    const children = this.#childNodes ??= [];
    node.#index = children.length;
    children.push(child);
    return child;
  }
  /** Insert a node before a current child, or append for null. */
  insertBefore(child, reference) {
    if (reference === null) return this.appendChild(child);
    const index = this.#childIndex(reference);
    if (index < 0) throw new Error("The reference node is not a child of this node");
    if (child instanceof DocumentFragment) {
      this.#adoptChildren(child, index);
      return child;
    }
    child.parentNode?.removeChild(child);
    child.parentNode = this;
    child.setOwnerDocument(this.documentForCreation());
    const node = child;
    node.#index = index;
    this.childNodes.splice(index, 0, child);
    return child;
  }
  /** Replace a current child with another node. */
  replaceChild(child, previous) {
    const index = this.#childIndex(previous);
    if (index < 0) throw new Error("The node to replace is not a child of this node");
    this.removeChild(previous);
    this.insertBefore(child, this.#childNodes?.[index] ?? null);
    return previous;
  }
  /** Remove a current child. */
  removeChild(child) {
    const index = this.#childIndex(child);
    if (index < 0) throw new Error("The node to remove is not a child of this node");
    this.childNodes.splice(index, 1);
    child.parentNode = null;
    return child;
  }
  /** Replace all children with nodes or strings. */
  replaceChildren(...children) {
    const previous = this.#childNodes;
    if (previous) for (const child of previous) child.parentNode = null;
    this.#childNodes = void 0;
    this.append(...children);
  }
  /** Append nodes or strings. */
  append(...children) {
    for (const child of children) {
      this.appendChild(typeof child === "string" ? this.documentForCreation().createTextNode(child) : child);
    }
  }
  /** Prepend nodes or strings. */
  prepend(...children) {
    const reference = this.firstChild;
    for (const child of children) {
      this.insertBefore(
        typeof child === "string" ? this.documentForCreation().createTextNode(child) : child,
        reference
      );
    }
  }
  /** Remove this node from its parent. */
  remove() {
    this.parentNode?.removeChild(this);
  }
  /** Replace this node in its parent. */
  replaceWith(...nodes) {
    const parent = this.parentNode;
    if (!parent) return;
    for (const node of nodes) {
      parent.insertBefore(typeof node === "string" ? this.documentForCreation().createTextNode(node) : node, this);
    }
    parent.removeChild(this);
  }
  /** Whether this node contains another node. */
  contains(other) {
    for (let node = other; node; node = node.parentNode) if (node === this) return true;
    return false;
  }
  /** Clone this node, optionally including descendants. */
  cloneNode(deep = false) {
    const clone = new _Node(this.nodeType, this.nodeName, this.ownerDocument);
    if (deep && this.#childNodes) for (const child of this.#childNodes) clone.appendChild(child.cloneNode(true));
    return clone;
  }
  /** Compare tree position sufficiently for document-order consumers. */
  compareDocumentPosition(other) {
    if (this === other) return 0;
    if (this.contains(other)) return 20;
    if (other.contains(this)) return 10;
    const root = this.ownerDocument ?? this;
    const nodes = [];
    const visit = (node) => {
      nodes.push(node);
      for (const child of node.#childNodes ?? []) visit(child);
    };
    visit(root);
    return nodes.indexOf(this) < nodes.indexOf(other) ? 4 : 2;
  }
  setOwnerDocument(document) {
    if (this.nodeType !== 9 /* DOCUMENT */) this.ownerDocument = document;
    const children = this.#childNodes;
    if (children) for (const child of children) child.setOwnerDocument(document);
  }
  documentForCreation() {
    if (this instanceof Document) return this;
    if (!this.ownerDocument) throw new Error("This node has no owner document");
    return this.ownerDocument;
  }
};
var Text = class _Text extends Node {
  data;
  serializeRaw;
  constructor(data, ownerDocument = null, serializeRaw = false) {
    super(3 /* TEXT */, "#text", ownerDocument);
    this.data = data;
    this.serializeRaw = serializeRaw;
  }
  /** Number of UTF-16 code units. */
  get length() {
    return this.data.length;
  }
  get nodeValue() {
    return this.data;
  }
  set nodeValue(value) {
    this.data = value ?? "";
  }
  get textContent() {
    return this.data;
  }
  set textContent(value) {
    this.data = value ?? "";
  }
  /** Split this text node at an offset. */
  splitText(offset) {
    const tail = new _Text(this.data.slice(offset), this.ownerDocument, this.serializeRaw);
    this.data = this.data.slice(0, offset);
    this.parentNode?.insertBefore(tail, this.nextSibling);
    return tail;
  }
  cloneNode() {
    return new _Text(this.data, this.ownerDocument, this.serializeRaw);
  }
};
var Comment = class _Comment extends Text {
  constructor(data, ownerDocument = null) {
    super(data, ownerDocument);
    Object.defineProperty(this, "nodeType", { value: 8 /* COMMENT */ });
    Object.defineProperty(this, "nodeName", { value: "#comment" });
  }
  cloneNode() {
    return new _Comment(this.data, this.ownerDocument);
  }
};
var Attr = class _Attr extends Node {
  name;
  value;
  namespaceURI;
  constructor(name, value, ownerDocument = null, namespaceURI = null) {
    super(2 /* ATTRIBUTE */, name, ownerDocument);
    this.name = name;
    this.value = value;
    this.namespaceURI = namespaceURI;
  }
  get nodeValue() {
    return this.value;
  }
  set nodeValue(value) {
    this.value = value ?? "";
  }
  get textContent() {
    return this.value;
  }
  set textContent(value) {
    this.value = value ?? "";
  }
  cloneNode() {
    return new _Attr(this.name, this.value, this.ownerDocument, this.namespaceURI);
  }
};
var NamedNodeMap = class extends Array {
  /** Find an attribute case-insensitively. */
  getNamedItem(name) {
    const normalized = name.toLowerCase();
    for (let index = 0; index < this.length; index++) {
      const attr = this[index];
      if (attr.name === normalized || attr.name.toLowerCase() === normalized) return attr;
    }
    return null;
  }
  /** Set an attribute object and return the prior one. */
  setNamedItem(attr) {
    const previous = this.getNamedItem(attr.name);
    if (previous) this.splice(this.indexOf(previous), 1, attr);
    else this.push(attr);
    return previous;
  }
  /** Remove and return a named attribute. */
  removeNamedItem(name) {
    const attr = this.getNamedItem(name);
    if (!attr) throw new Error(`Attribute not found: ${name}`);
    this.splice(this.indexOf(attr), 1);
    return attr;
  }
};
var DOMTokenList = class {
  #element;
  constructor(element) {
    this.#element = element;
  }
  #tokens() {
    return this.#element.className.trim() ? this.#element.className.trim().split(/\s+/) : [];
  }
  #write(tokens) {
    this.#element.className = [...new Set(tokens)].join(" ");
  }
  /** Token count. */
  get length() {
    return this.#tokens().length;
  }
  /** String representation. */
  get value() {
    return this.#element.className;
  }
  set value(value) {
    this.#element.className = value;
  }
  /** Add class tokens. */
  add(...tokens) {
    this.#write([...this.#tokens(), ...tokens]);
  }
  /** Remove class tokens. */
  remove(...tokens) {
    const removed = new Set(tokens);
    this.#write(this.#tokens().filter((token) => !removed.has(token)));
  }
  /** Whether a class token exists. */
  contains(token) {
    return hasClassToken(this.#element.className, token);
  }
  /** Toggle a class token. */
  toggle(token, force) {
    const present = this.contains(token);
    const enabled = force ?? !present;
    if (enabled && !present) this.add(token);
    else if (!enabled && present) this.remove(token);
    return enabled;
  }
  /** Replace one class token with another. */
  replace(previous, next) {
    const tokens = this.#tokens();
    const index = tokens.indexOf(previous);
    if (index < 0) return false;
    tokens[index] = next;
    this.#write(tokens);
    return true;
  }
  /** Token at an index. */
  item(index) {
    return this.#tokens()[index] ?? null;
  }
  [Symbol.iterator]() {
    return this.#tokens()[Symbol.iterator]();
  }
  toString() {
    return this.value;
  }
};
var CSSStyleDeclaration = class {
  /** Allocated on the first non-empty declaration. */
  #values;
  /** Serialized declarations; `undefined` after a change until the next read. */
  #cssText = "";
  /** Serialized declarations. */
  get cssText() {
    this.#cssText ??= this.#values ? [...this.#values].map(([name, value]) => `${name}: ${value};`).join(" ") : "";
    return this.#cssText;
  }
  set cssText(value) {
    this.#values?.clear();
    this.#cssText = void 0;
    for (const declaration of value.split(";")) {
      const colon = declaration.indexOf(":");
      if (colon > 0) this.setProperty(declaration.slice(0, colon).trim(), declaration.slice(colon + 1).trim());
    }
  }
  /** Read a CSS property. */
  getPropertyValue(name) {
    return this.#values?.get(name) ?? "";
  }
  /** Set a CSS property. */
  setProperty(name, value, _priority) {
    if (value === null || value === "") {
      if (this.#values?.delete(name)) this.#cssText = void 0;
      return;
    }
    this.#values ??= /* @__PURE__ */ new Map();
    this.#values.set(name, String(value));
    this.#cssText = void 0;
  }
  /** Remove and return a CSS property. */
  removeProperty(name) {
    const value = this.getPropertyValue(name);
    if (this.#values?.delete(name)) this.#cssText = void 0;
    return value;
  }
};
var HTML_NAMESPACE2 = "http://www.w3.org/1999/xhtml";
var SVG_NAMESPACE2 = "http://www.w3.org/2000/svg";
var inlineStyleOf;
var Element = class _Element extends Node {
  localName;
  tagName;
  namespaceURI;
  qualifiedName;
  /** Attribute, class-list and style objects are created on first use. */
  #attributes;
  #classList;
  #style;
  static {
    inlineStyleOf = (element) => element.#style;
  }
  constructor(tagName, ownerDocument = null, namespaceURI = HTML_NAMESPACE2) {
    const localName = tagName.toLowerCase();
    const qualified = namespaceURI === HTML_NAMESPACE2 ? localName.toUpperCase() : tagName;
    super(1 /* ELEMENT */, qualified, ownerDocument);
    this.localName = localName;
    this.tagName = qualified;
    this.qualifiedName = tagName;
    this.namespaceURI = namespaceURI;
  }
  /** Attribute collection. */
  get attributes() {
    this.#attributes ??= new NamedNodeMap();
    return this.#attributes;
  }
  /** Class token list over the `class` attribute. */
  get classList() {
    this.#classList ??= new DOMTokenList(this);
    return this.#classList;
  }
  /** Inline style declaration. */
  get style() {
    this.#style ??= new CSSStyleDeclaration();
    return this.#style;
  }
  /** Whether the element has any attribute objects (without allocating the collection). */
  hasAttributes() {
    return this.#attributes !== void 0 && this.#attributes.length > 0;
  }
  /** Element children. */
  get children() {
    return childElements(this);
  }
  /** First element child. */
  get firstElementChild() {
    return firstElementIn(this);
  }
  /** Last element child. */
  get lastElementChild() {
    return lastElementIn(this);
  }
  /** Previous sibling that is an element. */
  get previousElementSibling() {
    const index = indexInParent(this);
    if (index < 0) return null;
    const siblings = this.parentNode.childNodes;
    for (let position = index - 1; position >= 0; position--) {
      const sibling = siblings[position];
      if (sibling instanceof _Element) return sibling;
    }
    return null;
  }
  /** Next sibling that is an element. */
  get nextElementSibling() {
    const index = indexInParent(this);
    if (index < 0) return null;
    const siblings = this.parentNode.childNodes;
    for (let position = index + 1; position < siblings.length; position++) {
      const sibling = siblings[position];
      if (sibling instanceof _Element) return sibling;
    }
    return null;
  }
  /** Attribute-backed element id. */
  get id() {
    return this.getAttribute("id") ?? "";
  }
  set id(value) {
    this.setAttribute("id", value);
  }
  /** Attribute-backed class string. */
  get className() {
    return this.getAttribute("class") ?? "";
  }
  set className(value) {
    this.setAttribute("class", value);
  }
  /** Data attributes exposed as camel-cased properties. */
  get dataset() {
    const element = this;
    return new Proxy(
      {},
      {
        get(_target, property) {
          if (typeof property !== "string") return void 0;
          return element.getAttribute(`data-${property.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`) ?? void 0;
        },
        set(_target, property, value) {
          if (typeof property === "string") {
            element.setAttribute(
              `data-${property.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`,
              String(value)
            );
          }
          return true;
        },
        ownKeys() {
          return element.attributes.filter((attr) => attr.name.startsWith("data-")).map((attr) => attr.name.slice(5).replace(/-([a-z])/g, (_m, letter) => letter.toUpperCase()));
        },
        getOwnPropertyDescriptor() {
          return { configurable: true, enumerable: true };
        }
      }
    );
  }
  /** Linkedom-compatible legacy text property (only specialized elements define a value). */
  get text() {
    return void 0;
  }
  /** HTML contained inside this element. */
  get innerHTML() {
    return serializeChildren(this);
  }
  set innerHTML(value) {
    this.replaceChildren();
    parseInto(value, this.documentForCreation(), this);
  }
  /** Serialized element and descendants. */
  get outerHTML() {
    return serializeNode(this);
  }
  set outerHTML(value) {
    const parent = this.parentNode;
    if (!parent) return;
    parent.insertBefore(parseFragment(value, this.documentForCreation()), this);
    parent.removeChild(this);
  }
  /** Read an attribute. */
  getAttribute(name) {
    const style = this.#style;
    if (style && name.toLowerCase() === "style") {
      const cssText = style.cssText;
      if (cssText) return cssText;
    }
    return this.#attributes?.getNamedItem(name)?.value ?? null;
  }
  /** Read an attribute object. */
  getAttributeNode(name) {
    return this.#attributes?.getNamedItem(name) ?? null;
  }
  /** Whether an attribute exists. */
  hasAttribute(name) {
    return (this.#attributes?.getNamedItem(name) ?? null) !== null || this.#style !== void 0 && name.toLowerCase() === "style" && Boolean(this.#style.cssText);
  }
  /** Set an attribute. */
  setAttribute(name, value) {
    const normalized = name.toLowerCase();
    if (normalized === "style") this.style.cssText = String(value);
    const attributes = this.attributes;
    const existing = attributes.getNamedItem(normalized);
    if (existing) existing.value = String(value);
    else attributes.unshift(new Attr(name, String(value), this.ownerDocument));
  }
  /** Set a namespaced attribute. */
  setAttributeNS(_namespace, name, value) {
    this.setAttribute(name, value);
  }
  /** Remove an attribute. */
  removeAttribute(name) {
    const attributes = this.#attributes;
    const existing = attributes?.getNamedItem(name);
    if (attributes && existing) attributes.splice(attributes.indexOf(existing), 1);
    if (this.#style && name.toLowerCase() === "style") this.#style.cssText = "";
  }
  /** Find the first descendant matching a selector. */
  querySelector(selector) {
    return querySelectorFrom(this, selector);
  }
  /** Find all descendants matching a selector. */
  querySelectorAll(selector) {
    return querySelectorAllFrom(this, selector, false);
  }
  /** Whether this element matches a selector. */
  matches(selector) {
    return matchesSelector(this, selector);
  }
  /** Find the nearest matching ancestor including this element. */
  closest(selector) {
    return closestMatching(this, selector);
  }
  /** Descendant elements with a tag name. */
  getElementsByTagName(tagName) {
    return this.querySelectorAll(tagName === "*" ? "*" : tagName);
  }
  /** Descendant elements containing all requested class tokens. */
  getElementsByClassName(classNames) {
    const tokens = classNames.trim().split(/\s+/).filter(Boolean);
    return querySelectorAllFrom(this, "*", false).filter((element) => {
      const className = element.className;
      return tokens.every((token) => hasClassToken(className, token));
    });
  }
  /**
   * Return a zero-sized rectangle because this parser DOM has no layout.
   * Browser-side scripts only use this method's standard shape.
   */
  getBoundingClientRect() {
    return { x: 0, y: 0, bottom: 0, height: 0, left: 0, right: 0, top: 0, width: 0 };
  }
  /** Focus this element in its owner document. */
  focus() {
    if (this.ownerDocument) this.ownerDocument.activeElement = this;
    this.dispatchEvent(new Event("focus"));
  }
  /** Clear focus from this element. */
  blur() {
    if (this.ownerDocument?.activeElement === this) this.ownerDocument.activeElement = this.ownerDocument.body;
    this.dispatchEvent(new Event("blur"));
  }
  /** Trigger a synthetic click event. */
  click() {
    this.dispatchEvent(new Event("click", { bubbles: true, cancelable: true }));
  }
  cloneNode(deep = false) {
    const clone = this.ownerDocument?.createElementNS(this.namespaceURI, this.qualifiedName) ?? new _Element(this.qualifiedName, null, this.namespaceURI);
    const attributes = this.#attributes;
    if (attributes) {
      for (let index = attributes.length - 1; index >= 0; index--) {
        const attr = attributes[index];
        clone.setAttribute(attr.name, attr.value);
      }
    }
    if (deep && this.hasChildNodes()) for (const child of this.childNodes) clone.appendChild(child.cloneNode(true));
    return clone;
  }
};
var HTMLElement = class extends Element {
  value = "";
  checked = false;
  selected = false;
  disabled = false;
  multiple = false;
  defaultValue = "";
  defaultChecked = false;
  /** Reflected title attribute. */
  get title() {
    return this.getAttribute("title") ?? "";
  }
  set title(value) {
    this.setAttribute("title", value);
  }
  /** Reflected href attribute. */
  get href() {
    const value = this.getAttribute("href") ?? "";
    try {
      return new URL(value, this.ownerDocument?.URL || "about:blank").href;
    } catch {
      return value;
    }
  }
  set href(value) {
    this.setAttribute("href", value);
  }
  /** Reflected input type. */
  get type() {
    return this.getAttribute("type") ?? "";
  }
  set type(value) {
    this.setAttribute("type", value);
  }
  /** Reflected name. */
  get name() {
    return this.getAttribute("name") ?? "";
  }
  set name(value) {
    this.setAttribute("name", value);
  }
};
var HTMLMetaElement = class extends HTMLElement {
  /** Reflected metadata content. */
  get content() {
    return this.getAttribute("content") ?? "";
  }
  set content(value) {
    this.setAttribute("content", value);
  }
};
var SVGElement = class extends Element {
};
var HTMLIFrameElement = class extends HTMLElement {
};
var DocumentFragment = class _DocumentFragment extends Node {
  constructor(ownerDocument = null) {
    super(11 /* DOCUMENT_FRAGMENT */, "#document-fragment", ownerDocument);
  }
  /** Element children. */
  get children() {
    return childElements(this);
  }
  /** First element child. */
  get firstElementChild() {
    return firstElementIn(this);
  }
  /** Last element child. */
  get lastElementChild() {
    return lastElementIn(this);
  }
  /** First matching descendant. */
  querySelector(selector) {
    return querySelectorFrom(this, selector);
  }
  /** All matching descendants. */
  querySelectorAll(selector) {
    return querySelectorAllFrom(this, selector, false);
  }
  cloneNode(deep = false) {
    const clone = new _DocumentFragment(this.ownerDocument);
    if (deep) for (const child of this.childNodes) clone.appendChild(child.cloneNode(true));
    return clone;
  }
};
var HTMLTemplateElement = class _HTMLTemplateElement extends HTMLElement {
  content;
  constructor(tagName, ownerDocument = null, namespaceURI = HTML_NAMESPACE2) {
    super(tagName, ownerDocument, namespaceURI);
    this.content = new DocumentFragment(ownerDocument);
  }
  get innerHTML() {
    return serializeChildren(this.content);
  }
  set innerHTML(value) {
    this.content.replaceChildren();
    parseInto(value, this.documentForCreation(), this.content);
  }
  get textContent() {
    return this.content.textContent ?? "";
  }
  set textContent(value) {
    this.content.textContent = value;
  }
  appendChild(child) {
    return this.content.appendChild(child);
  }
  insertBefore(child, reference) {
    return this.content.insertBefore(child, reference);
  }
  replaceChild(child, previous) {
    return this.content.replaceChild(child, previous);
  }
  removeChild(child) {
    return this.content.removeChild(child);
  }
  cloneNode(deep = false) {
    const clone = new _HTMLTemplateElement(this.qualifiedName, this.ownerDocument, this.namespaceURI);
    for (let index = this.attributes.length - 1; index >= 0; index--) {
      const attr = this.attributes[index];
      clone.setAttribute(attr.name, attr.value);
    }
    if (deep) for (const child of this.content.childNodes) clone.content.appendChild(child.cloneNode(true));
    return clone;
  }
};
var Document = class _Document extends Node {
  defaultView = null;
  URL = "about:blank";
  activeElement = null;
  constructor() {
    super(9 /* DOCUMENT */, "#document", null);
    this.ownerDocument = null;
  }
  /** Root element of the document. */
  get documentElement() {
    return firstElementIn(this);
  }
  /** Element children. */
  get children() {
    return childElements(this);
  }
  /** HTML body, or a detached empty body when absent like linkedom. */
  get body() {
    const body = querySelectorFrom(this, "body");
    return body instanceof HTMLElement ? body : this.createElement("body");
  }
  /** HTML head, or a detached empty head when absent. */
  get head() {
    const head = querySelectorFrom(this, "head");
    return head instanceof HTMLElement ? head : this.createElement("head");
  }
  /** Document title text. */
  get title() {
    return querySelectorFrom(this, "title")?.textContent ?? "";
  }
  set title(value) {
    let title = querySelectorFrom(this, "title");
    if (!title) {
      title = this.createElement("title");
      this.head.appendChild(title);
    }
    title.textContent = value;
  }
  get textContent() {
    return null;
  }
  set textContent(_value) {
  }
  /** Create an HTML element. */
  createElement(tagName, _options) {
    switch (tagName.toLowerCase()) {
      case "iframe":
        return new HTMLIFrameElement(tagName, this, HTML_NAMESPACE2);
      case "meta":
        return new HTMLMetaElement(tagName, this, HTML_NAMESPACE2);
      case "template":
        return new HTMLTemplateElement(tagName, this, HTML_NAMESPACE2);
      default:
        return new HTMLElement(tagName, this, HTML_NAMESPACE2);
    }
  }
  /** Create a namespaced element. */
  createElementNS(namespace, tagName) {
    if (namespace === SVG_NAMESPACE2) return new SVGElement(tagName, this, namespace);
    if (namespace === null || namespace === HTML_NAMESPACE2) return this.createElement(tagName);
    return new HTMLElement(tagName, this, namespace);
  }
  /** Create a text node. */
  createTextNode(data) {
    return new Text(data, this);
  }
  /** Create a comment. */
  createComment(data) {
    return new Comment(data, this);
  }
  /** Create an attribute. */
  createAttribute(name) {
    return new Attr(name.toLowerCase(), "", this);
  }
  /** Create a document fragment. */
  createDocumentFragment() {
    return new DocumentFragment(this);
  }
  /** Find the first element by id. */
  getElementById(id) {
    const element = SELECTOR_SAFE_ID.test(id) ? findElementById(this, id) : querySelectorFrom(this, `#${cssEscapeIdentifier(id)}`);
    return element instanceof HTMLElement ? element : null;
  }
  /** Find the first matching descendant. */
  querySelector(selector) {
    return querySelectorFrom(this, selector);
  }
  /** Find all matching descendants. */
  querySelectorAll(selector) {
    return querySelectorAllFrom(this, selector, true);
  }
  /** Descendant elements with a tag name. */
  getElementsByTagName(tagName) {
    return this.querySelectorAll(tagName === "*" ? "*" : tagName);
  }
  /** Descendant elements containing all class tokens. */
  getElementsByClassName(classNames) {
    const tokens = classNames.trim().split(/\s+/).filter(Boolean);
    return this.querySelectorAll("*").filter((element) => {
      const className = element.className;
      return tokens.every((token) => hasClassToken(className, token));
    });
  }
  /** Adopt a node into this document. */
  adoptNode(node) {
    node.parentNode?.removeChild(node);
    node.setOwnerDocument(this);
    return node;
  }
  /** Import a cloned node into this document. */
  importNode(node, deep = false) {
    const clone = node.cloneNode(deep);
    clone.setOwnerDocument(this);
    return clone;
  }
  /** Legacy event factory used by libraries. */
  createEvent(_kind) {
    return new Event("");
  }
  cloneNode(deep = false) {
    const clone = new _Document();
    if (deep) for (const child of this.childNodes) clone.appendChild(child.cloneNode(true));
    return clone;
  }
};
var DOMWindow = class extends EventTarget {
  document;
  Node = Node;
  Element = Element;
  HTMLElement = HTMLElement;
  HTMLIFrameElement = HTMLIFrameElement;
  SVGElement = SVGElement;
  Text = Text;
  Comment = Comment;
  Document = Document;
  DocumentFragment = DocumentFragment;
  Event = Event;
  CustomEvent = CustomEvent;
  navigator = { userAgent: "pi-utils-dom", platform: "" };
  location = { href: "about:blank" };
  window;
  self;
  top;
  parent;
  constructor(document) {
    super();
    this.document = document;
    this.window = this;
    this.self = this;
    this.top = this;
    this.parent = this;
    document.defaultView = this;
  }
  /** Browser-compatible computed style placeholder. */
  getComputedStyle(element) {
    return element.style;
  }
  /** Schedule an animation callback. */
  requestAnimationFrame(callback) {
    return globalThis.setTimeout(() => callback(Date.now()), 16);
  }
  /** Cancel an animation callback. */
  cancelAnimationFrame(handle) {
    globalThis.clearTimeout(handle);
  }
  /** Empty selection object. */
  getSelection() {
    return { rangeCount: 0, removeAllRanges() {
    } };
  }
};
var VOID_ELEMENTS2 = {
  area: true,
  base: true,
  br: true,
  col: true,
  embed: true,
  hr: true,
  img: true,
  input: true,
  link: true,
  meta: true,
  param: true,
  source: true,
  track: true,
  wbr: true
};
var BOOLEAN_ATTRIBUTES = {
  allowfullscreen: true,
  async: true,
  autofocus: true,
  autoplay: true,
  checked: true,
  controls: true,
  default: true,
  defer: true,
  disabled: true,
  formnovalidate: true,
  hidden: true,
  inert: true,
  ismap: true,
  itemscope: true,
  loop: true,
  multiple: true,
  muted: true,
  nomodule: true,
  novalidate: true,
  open: true,
  playsinline: true,
  readonly: true,
  required: true,
  reversed: true,
  selected: true
};
var TEXT_ESCAPE_PATTERN = /[&\u00a0<>]/;
var SELECTOR_SAFE_ID = /^[^\s,>+~"'[\]()\\]+$/;
function escapeText(value) {
  if (!TEXT_ESCAPE_PATTERN.test(value)) return value;
  return value.replace(/&/g, "&amp;").replace(/\u00a0/g, "&#160;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function escapeAttribute(value) {
  return value.includes('"') ? value.replace(/"/g, "&quot;") : value;
}
function serializeChildren(parent, raw = false) {
  if (!parent.hasChildNodes()) return "";
  let html = "";
  for (const child of parent.childNodes) html += raw && child instanceof Text ? child.data : serializeNode(child);
  return html;
}
function serializeNode(node) {
  if (node instanceof Comment) return `<!--${node.data}-->`;
  if (node instanceof Text) return node.serializeRaw ? node.data : escapeText(node.data);
  if (node instanceof Document || node instanceof DocumentFragment) return serializeChildren(node);
  if (!(node instanceof Element)) return "";
  let opening = `<${node.qualifiedName}`;
  const hasAttributes = node.hasAttributes();
  if (hasAttributes) {
    for (const attr of node.attributes) {
      opening += attr.value === "" && BOOLEAN_ATTRIBUTES[attr.name.toLowerCase()] ? ` ${attr.name}` : ` ${attr.name}="${escapeAttribute(attr.value)}"`;
    }
  }
  const cssText = inlineStyleOf(node)?.cssText;
  if (cssText && !(hasAttributes && node.attributes.getNamedItem("style"))) {
    opening += ` style="${escapeAttribute(cssText)}"`;
  }
  opening += ">";
  if (VOID_ELEMENTS2[node.localName]) return opening;
  const raw = node.localName === "script" || node.localName === "style";
  const content = serializeChildren(node instanceof HTMLTemplateElement ? node.content : node, raw);
  return `${opening}${content}</${node.qualifiedName}>`;
}
function childElements(parent) {
  return parent.hasChildNodes() ? parent.childNodes.filter((child) => child instanceof Element) : [];
}
function firstElementIn(parent) {
  if (!parent.hasChildNodes()) return null;
  for (const child of parent.childNodes) if (child instanceof Element) return child;
  return null;
}
function lastElementIn(parent) {
  if (!parent.hasChildNodes()) return null;
  const children = parent.childNodes;
  for (let index = children.length - 1; index >= 0; index--) {
    const child = children[index];
    if (child instanceof Element) return child;
  }
  return null;
}
function findElementById(parent, id) {
  if (!parent.hasChildNodes()) return null;
  for (const child of parent.childNodes) {
    if (child instanceof Element && child.id === id) return child;
    const found = findElementById(child, id);
    if (found) return found;
  }
  return null;
}
function collectText(children) {
  let text = "";
  const pending = [];
  for (let index = children.length - 1; index >= 0; index--) pending.push(children[index]);
  while (pending.length > 0) {
    const node = pending.pop();
    if (node instanceof Text) {
      text += node.data;
      continue;
    }
    if (node instanceof Attr) {
      text += node.value;
      continue;
    }
    if (node instanceof Document) continue;
    const owner = node instanceof HTMLTemplateElement ? node.content : node;
    if (!owner.hasChildNodes()) continue;
    const nested = owner.childNodes;
    for (let index = nested.length - 1; index >= 0; index--) pending.push(nested[index]);
  }
  return text;
}
function cssEscapeIdentifier(value) {
  return value.replace(/([^a-zA-Z0-9_-])/g, "\\$1");
}

// utils/src/dom.ts
function parseHTML(html) {
  return new DOMWindow(parseDocument(html));
}

// coding-agent/src/tools/html-form/parse.ts
var SKIPPED = {
  button: true,
  head: true,
  iframe: true,
  link: true,
  meta: true,
  noscript: true,
  script: true,
  style: true,
  template: true,
  title: true
};
var BLOCK = {
  address: true,
  article: true,
  aside: true,
  blockquote: true,
  dd: true,
  details: true,
  div: true,
  dl: true,
  dt: true,
  figure: true,
  figcaption: true,
  footer: true,
  header: true,
  li: true,
  main: true,
  nav: true,
  p: true,
  section: true
};
var HEADING = { h1: true, h2: true, h3: true, h4: true, h5: true, h6: true, summary: true };
var STYLE_OF = {
  b: "strong",
  code: "code",
  em: "em",
  i: "em",
  kbd: "code",
  mark: "mark",
  samp: "code",
  strong: "strong",
  tt: "code"
};
var IGNORED_INPUTS = { button: true, file: true, image: true, reset: true, submit: true };
var CONTROL_SELECTOR = "input, select, textarea";
function parseHtmlForm(html) {
  const document = parseHTML(html).document;
  return new FormBuilder(document.querySelector("form") ?? document).build();
}
function appendSpan(spans, text, style) {
  if (!text) return;
  const last = spans[spans.length - 1];
  if (last && last.style === style) last.text += text;
  else spans.push(style ? { text, style } : { text });
}
function joinSpans(parts) {
  const joined = [];
  for (const part of parts) {
    if (part.length === 0) continue;
    if (joined.length > 0) appendSpan(joined, " · ", void 0);
    for (const span of part) appendSpan(joined, span.text, span.style);
  }
  return joined;
}
function normalizeSpans(spans) {
  const out = [];
  for (const span of spans) {
    const text = span.text.replace(/[^\S\n]+/g, " ").replace(/ ?\n ?/g, "\n");
    appendSpan(out, text, span.style);
  }
  const first = out[0];
  if (first) first.text = first.text.replace(/^\s+/, "");
  const last = out[out.length - 1];
  if (last) last.text = last.text.replace(/\s+$/, "");
  return out.filter((span) => span.text !== "");
}
function spansText(spans) {
  return spans.map((span) => span.text).join("");
}
function choiceGroupKey(control) {
  const type = (control.getAttribute("type") ?? "").toLowerCase();
  if (control.localName !== "input" || type !== "radio" && type !== "checkbox") return void 0;
  return `${type}\0${control.getAttribute("name") ?? ""}`;
}
function isField(control) {
  const type = (control.getAttribute("type") ?? "").toLowerCase();
  return control.localName !== "input" || type !== "hidden" && !IGNORED_INPUTS[type];
}
function svgTitle(svg) {
  const label = svg.getAttribute("aria-label");
  if (label) return label.trim();
  const title = svg.children.find((child) => child.localName === "title");
  return (title?.textContent ?? "").replace(/\s+/g, " ").trim();
}
function endsInput(node) {
  for (let at = node; at; at = at.parentNode) if (at.nextSibling) return false;
  return true;
}
function mermaidSource(pre) {
  const code = pre.children.length === 1 && pre.children[0].localName === "code" ? pre.children[0] : void 0;
  const classes = `${pre.getAttribute("class") ?? ""} ${code?.getAttribute("class") ?? ""}`;
  return /(?:^|\s)(?:language-)?mermaid(?:\s|$)/i.test(classes) ? (pre.textContent ?? "").trim() : void 0;
}
function sideLabel(element, name) {
  return element.getAttribute(name)?.replace(/\s+/g, " ").trim() || void 0;
}
function placeholderAttr(control) {
  return (control.getAttribute("placeholder") ?? "").replace(/[^\S\n]*\r?\n\s*/g, " ");
}
function numberAttr(element, name) {
  const raw = element.getAttribute(name);
  if (raw === null || raw.trim() === "") return void 0;
  const value = Number(raw);
  return Number.isFinite(value) ? value : void 0;
}
var FormBuilder = class {
  #root;
  #sections = [];
  #fields = [];
  #hidden = [];
  #cards = [];
  /** Inside a `<card>`: content only, no controls and no sections. */
  #inCard = false;
  /** Radio/checkbox groups by `type\0name`, with the section and block of their first option. */
  #groups = /* @__PURE__ */ new Map();
  /** `<label for>` elements by the id of the control they name. */
  #labelFor = /* @__PURE__ */ new Map();
  #section = { title: [], blocks: [], fieldset: false };
  #inline = [];
  #fieldsetDepth = 0;
  constructor(root) {
    this.#root = root;
    this.#sections.push(this.#section);
  }
  build() {
    const ids = /* @__PURE__ */ new Set();
    for (const control of this.#root.querySelectorAll(CONTROL_SELECTOR)) {
      if (control.id) ids.add(control.id);
    }
    for (const label of this.#root.querySelectorAll("label")) {
      const target = label.getAttribute("for");
      if (target && ids.has(target) && !this.#labelFor.has(target)) this.#labelFor.set(target, label);
    }
    this.#children(this.#root, void 0);
    this.#flush(false);
    for (const field of this.#fields) {
      if (field.kind !== "choice" || field.select || field.options.length < 2) continue;
      field.other = !field.options.some((option) => /^\s*other\b/i.test(spansText(option.label)));
    }
    return {
      sections: this.#sections.filter((section) => section.blocks.length > 0 || section.title.length > 0),
      fields: this.#fields,
      hidden: this.#hidden,
      cards: this.#cards
    };
  }
  #children(node, style) {
    for (const child of node.childNodes) this.#walk(child, style);
  }
  #walk(node, style) {
    if (node instanceof Comment) return;
    if (node instanceof Text) {
      appendSpan(this.#inline, node.data, style);
      return;
    }
    if (!(node instanceof Element)) return;
    const tag = node.localName;
    if (SKIPPED[tag]) return;
    switch (tag) {
      case "br":
        appendSpan(this.#inline, "\n", void 0);
        return;
      case "hr":
        this.#flush(false);
        return;
      case "input":
      case "select":
      case "textarea":
        this.#control(node, void 0);
        return;
      case "label":
        this.#label(node, style);
        return;
      case "fieldset":
        if (this.#inCard) break;
        this.#fieldset(node);
        return;
      case "booldeck":
        if (!this.#inCard) this.#deck(node);
        return;
      case "card":
        if (this.#inCard) return;
        break;
      case "legend":
        this.#flush(false);
        this.#children(node, style);
        this.#flush(true);
        return;
      case "ul":
      case "ol":
        this.#list(node, tag === "ol");
        return;
      case "pre": {
        this.#flush(false);
        const source = mermaidSource(node);
        this.#section.blocks.push(
          source === void 0 ? { kind: "pre", text: (node.textContent ?? "").replace(/^\n/, "").trimEnd() } : { kind: "mermaid", source }
        );
        return;
      }
      case "table":
        this.#table(node);
        return;
      case "img": {
        const src = node.getAttribute("src")?.trim();
        if (!src) return;
        this.#flush(false);
        this.#section.blocks.push({ kind: "image", src, alt: (node.getAttribute("alt") ?? "").trim() });
        return;
      }
      case "svg":
        this.#flush(false);
        this.#section.blocks.push({
          kind: "svg",
          markup: node.outerHTML,
          alt: svgTitle(node),
          last: endsInput(node)
        });
        return;
    }
    if (HEADING[tag]) {
      this.#flush(false);
      this.#children(node, style);
      this.#flush(true);
      return;
    }
    if (BLOCK[tag] || tag === "fieldset") {
      this.#flush(false);
      this.#children(node, style);
      this.#flush(false);
      return;
    }
    this.#children(node, STYLE_OF[tag] ?? style);
  }
  /** A `<booldeck>` deck: each `<card>` in it becomes a {@link SwipeCard}; anything else inside is dropped. */
  #deck(deck) {
    this.#flush(false);
    const yes = sideLabel(deck, "yes") ?? "Yes";
    const no = sideLabel(deck, "no") ?? "No";
    const outer = this.#section;
    this.#inCard = true;
    for (const card of deck.querySelectorAll("card")) {
      this.#section = { title: [], blocks: [], fieldset: false };
      this.#children(card, void 0);
      this.#flush(false);
      this.#cards.push({
        name: card.getAttribute("name") ?? "",
        blocks: this.#section.blocks,
        yes: sideLabel(card, "yes") ?? yes,
        no: sideLabel(card, "no") ?? no
      });
    }
    this.#inCard = false;
    this.#section = outer;
  }
  /** Emit buffered inline content as a text block. */
  #flush(heading) {
    const spans = normalizeSpans(this.#inline);
    this.#inline = [];
    if (spans.length > 0) this.#section.blocks.push({ kind: "text", spans, heading });
  }
  /** Inline spans of `element`, skipping controls (their label is the text around them). */
  #spansOf(element) {
    const spans = [];
    const visit = (node, style) => {
      if (node instanceof Comment) return;
      if (node instanceof Text) {
        appendSpan(spans, node.data, style);
        return;
      }
      if (!(node instanceof Element)) return;
      const tag = node.localName;
      if (SKIPPED[tag] || tag === "input" || tag === "select" || tag === "textarea" || tag === "svg") return;
      if (tag === "br") {
        appendSpan(spans, "\n", void 0);
        return;
      }
      if (tag === "img") {
        appendSpan(spans, node.getAttribute("alt") ?? "", style);
        return;
      }
      if (BLOCK[tag] || HEADING[tag]) appendSpan(spans, " ", void 0);
      for (const child of node.childNodes) visit(child, STYLE_OF[tag] ?? style);
    };
    for (const child of element.childNodes) visit(child, void 0);
    return normalizeSpans(spans);
  }
  #label(label, style) {
    const controls = label.querySelectorAll(CONTROL_SELECTOR);
    if (controls.length === 0) {
      const target = label.getAttribute("for");
      if (target && this.#labelFor.get(target) === label) return;
      this.#children(label, style);
      return;
    }
    this.#flush(false);
    const spans = this.#spansOf(label);
    for (const control of controls) this.#control(control, spans);
  }
  #fieldset(fieldset) {
    this.#flush(false);
    const legend = fieldset.children.find((child) => child.localName === "legend");
    if (this.#fieldsetDepth > 0) {
      if (legend) this.#walk(legend, void 0);
    } else {
      this.#startSection(legend ? this.#spansOf(legend) : [], true);
    }
    this.#fieldsetDepth++;
    for (const child of fieldset.childNodes) {
      if (child !== legend) this.#walk(child, void 0);
    }
    this.#flush(false);
    this.#fieldsetDepth--;
    if (this.#fieldsetDepth === 0) this.#startSection([], false);
  }
  #startSection(title, fieldset) {
    if (this.#section.blocks.length === 0 && this.#section.title.length === 0) {
      this.#section.title = title;
      this.#section.fieldset = fieldset;
      return;
    }
    this.#section = { title, blocks: [], fieldset };
    this.#sections.push(this.#section);
  }
  #list(list, ordered) {
    this.#flush(false);
    if (list.querySelector(CONTROL_SELECTOR)) {
      this.#children(list, void 0);
      this.#flush(false);
      return;
    }
    const items = list.children.filter((child) => child.localName === "li").map((item) => this.#spansOf(item)).filter((spans) => spans.length > 0);
    if (items.length > 0) this.#section.blocks.push({ kind: "list", items, ordered });
  }
  #table(table) {
    this.#flush(false);
    const rows = table.querySelectorAll("tr").filter((row) => row.closest("table") === table);
    const cellsOf = (row) => row.children.filter((cell) => cell.localName === "td" || cell.localName === "th");
    if (!table.querySelector(CONTROL_SELECTOR)) {
      const cells = rows.map((row) => cellsOf(row).map((cell) => this.#spansOf(cell)));
      let headerRows = 0;
      while (headerRows < rows.length && (rows[headerRows].closest("thead") !== null || cellsOf(rows[headerRows]).every((cell) => cell.localName === "th"))) {
        headerRows++;
      }
      if (cells.some((row) => row.length > 0)) this.#section.blocks.push({ kind: "table", rows: cells, headerRows });
      return;
    }
    const rowKeys = rows.map(
      (row) => cellsOf(row).flatMap((cell) => cell.querySelectorAll(CONTROL_SELECTOR).filter(isField).map(choiceGroupKey))
    );
    const merged = rows.some(
      (row) => cellsOf(row).some(
        (cell) => ["rowspan", "colspan"].some((name) => {
          const span = Number.parseInt(cell.getAttribute(name) ?? "1", 10);
          return !Number.isNaN(span) && span !== 1;
        })
      )
    );
    const hasText = rows.map(
      (row) => cellsOf(row).some((cell) => !cell.querySelector(CONTROL_SELECTOR) && this.#spansOf(cell).length > 0)
    );
    const isRowOption = (key) => !merged && key !== void 0 && rowKeys.every((keys) => keys.indexOf(key) === keys.lastIndexOf(key)) && rowKeys.filter((keys, at) => hasText[at] && keys.includes(key)).length > 1;
    let header = [];
    for (const [index, row] of rows.entries()) {
      const cells = cellsOf(row);
      if (cells.every((cell) => cell.localName === "th") && !row.querySelector(CONTROL_SELECTOR)) {
        header = cells.map((cell) => this.#spansOf(cell));
        continue;
      }
      const plain = cells.filter((cell) => !cell.querySelector(CONTROL_SELECTOR)).map((cell) => this.#spansOf(cell));
      const text = joinSpans(plain);
      const cellTexts = plain.map(spansText);
      const keys = rowKeys[index];
      const optionRow = !this.#inCard && hasText[index] && keys.length > 0 && keys.every(isRowOption);
      if (text.length > 0 && !optionRow) this.#section.blocks.push({ kind: "text", spans: text, heading: false });
      const asked = this.#section.blocks.at(-1)?.kind === "text" || this.#section.title.length > 0;
      const captioned = !this.#inCard && (new Set(keys.filter(isRowOption)).size > 1 || !asked);
      cells.forEach((cell, column) => {
        for (const control of cell.querySelectorAll(CONTROL_SELECTOR)) {
          const key = choiceGroupKey(control);
          const own = control.closest("label");
          const spans = own && cell.contains(own) ? this.#spansOf(own) : this.#spansOf(cell);
          let label = spans.length > 0 ? spans : header[column] ?? [];
          if (optionRow) {
            const named = spans.length > 0 ? spans : this.#detachedLabel(control);
            label = joinSpans([cellTexts.includes(spansText(named)) ? [] : named, text]);
          } else if (spans.length === 0 && isRowOption(key)) {
            const named = this.#detachedLabel(control);
            const rowLabel = named.length > 0 ? named : text.length > 0 ? text : joinSpans(cells.map((other) => other === cell ? [] : this.#spansOf(other)));
            if (rowLabel.length > 0) label = rowLabel;
          }
          const caption = header[column];
          if (captioned && isRowOption(key) && !this.#groups.has(key) && caption && caption.length > 0) {
            this.#section.blocks.push({ kind: "text", spans: caption, heading: false });
          }
          this.#control(control, label);
        }
      });
    }
  }
  /** Label of a control outside any wrapping `<label>`: `<label for>`, then `aria-label`, `title`. */
  #detachedLabel(control) {
    const label = control.id ? this.#labelFor.get(control.id) : void 0;
    if (label) return this.#spansOf(label);
    const text = control.getAttribute("aria-label") ?? control.getAttribute("title");
    return text ? normalizeSpans([{ text }]) : [];
  }
  #control(control, wrapping) {
    this.#flush(false);
    if (this.#inCard) return;
    const label = wrapping && wrapping.length > 0 ? wrapping : this.#detachedLabel(control);
    const name = control.getAttribute("name") ?? "";
    const required = control.hasAttribute("required");
    const tag = control.localName;
    if (tag === "select") {
      const multi = control.hasAttribute("multiple");
      const options = control.querySelectorAll("option").map((option) => {
        const text = (option.textContent ?? "").replace(/\s+/g, " ").trim();
        return {
          value: option.getAttribute("value") ?? text,
          label: [{ text }],
          checked: option.hasAttribute("selected"),
          disabled: option.hasAttribute("disabled")
        };
      });
      if (!multi && !options.some((option) => option.checked)) {
        const first = options.find((option) => !option.disabled);
        if (first) first.checked = true;
      }
      this.#addField({ kind: "choice", name, multi, select: true, other: false, label, options, required });
      return;
    }
    if (tag === "textarea") {
      this.#addField({
        kind: "text",
        name,
        type: "textarea",
        multiline: true,
        label: label.length > 0 ? label : this.#nameLabel(name),
        value: (control.textContent ?? "").replace(/^\r?\n/, ""),
        placeholder: placeholderAttr(control),
        required,
        minLength: numberAttr(control, "minlength"),
        maxLength: numberAttr(control, "maxlength"),
        rows: numberAttr(control, "rows") ?? 4
      });
      return;
    }
    const type = (control.getAttribute("type") ?? "text").toLowerCase();
    const value = control.getAttribute("value");
    if (!isField(control)) {
      if (type === "hidden" && name) this.#hidden.push([name, value ?? ""]);
      return;
    }
    if (type === "radio" || type === "checkbox") {
      const option = {
        value: value ?? "on",
        label: label.length > 0 ? label : [{ text: value ?? name }],
        checked: control.hasAttribute("checked"),
        disabled: control.hasAttribute("disabled")
      };
      const key = choiceGroupKey(control);
      const group = this.#groups.get(key);
      if (group) {
        group.field.options.push(option);
        group.field.required ||= required;
        if (group.section === this.#section && this.#section.blocks.at(-1) !== group.block) {
          group.block.optionsEnd = this.#section.blocks.length;
        }
        return;
      }
      const field = {
        kind: "choice",
        name,
        multi: type === "checkbox",
        select: false,
        other: false,
        label: [],
        options: [option],
        required
      };
      this.#groups.set(key, { field, section: this.#section, block: this.#addField(field) });
      return;
    }
    this.#addField({
      kind: "text",
      name,
      type,
      multiline: false,
      label: label.length > 0 ? label : this.#nameLabel(name),
      value: value ?? "",
      placeholder: placeholderAttr(control),
      required,
      min: numberAttr(control, "min"),
      max: numberAttr(control, "max"),
      pattern: control.getAttribute("pattern") ?? void 0,
      minLength: numberAttr(control, "minlength"),
      maxLength: numberAttr(control, "maxlength"),
      rows: 1
    });
  }
  /** Last-resort label from the control name: `sentry_dsn` → `sentry dsn`. */
  #nameLabel(name) {
    return name ? [{ text: name.replace(/[_-]+/g, " ") }] : [];
  }
  #addField(field) {
    const block = { kind: "field", field };
    this.#fields.push(field);
    this.#section.blocks.push(block);
    return block;
  }
};

// utils/src/format.ts
var SEC = 1e3;
var MIN = 60 * SEC;
var HOUR = 60 * MIN;
var DAY = 24 * HOUR;
function flattenLine(text) {
  return text.replace(/\s+/g, " ").trim();
}

// coding-agent/src/tools/html-form/data.ts
function isArrayChoice(field) {
  return field.multi && field.options.length > 1;
}
function choiceValue(field, checked, other) {
  const typed = field.other ? other?.trim() : void 0;
  const values = field.options.flatMap(
    (option, index) => checked.has(index) && !option.disabled ? [option.value] : []
  );
  if (isArrayChoice(field)) return typed ? [...values, typed] : values;
  return typed || values[0];
}
function textValue(field, text) {
  if ((field.type === "number" || field.type === "range") && text.trim() !== "") {
    const number = Number(text);
    if (Number.isFinite(number)) return number;
  }
  return text;
}
function fieldError(field, value) {
  if (field.kind === "choice") {
    const empty = value === void 0 || Array.isArray(value) && value.length === 0;
    if (!field.required || !empty) return void 0;
    return isArrayChoice(field) ? "Select at least one" : "Required";
  }
  const text = value === void 0 ? "" : String(value);
  if (text.trim() === "") return field.required ? "Required" : void 0;
  if (field.type === "number" || field.type === "range") {
    const number = Number(text);
    if (!Number.isFinite(number)) return "Enter a number";
    if (field.min !== void 0 && number < field.min) return `Must be at least ${field.min}`;
    if (field.max !== void 0 && number > field.max) return `Must be at most ${field.max}`;
  }
  if (field.minLength !== void 0 && text.length < field.minLength)
    return `Needs at least ${field.minLength} characters`;
  if (field.maxLength !== void 0 && text.length > field.maxLength) return `At most ${field.maxLength} characters`;
  if (field.type === "email" && !/^[^\s@]+@[^\s@]+$/.test(text)) return "Enter an email address";
  if (field.type === "url" && !URL.canParse(text)) return "Enter a full URL";
  if (field.pattern && compilePattern(field.pattern)?.test(text) === false) {
    return `Must match ${field.pattern.length > 40 ? `${field.pattern.slice(0, 39)}…` : field.pattern}`;
  }
  return void 0;
}
function compilePattern(pattern) {
  try {
    return new RegExp(`^(?:${pattern})$`, "v");
  } catch {
    return void 0;
  }
}
function fieldQuestions(form) {
  const questions = /* @__PURE__ */ new Map();
  for (const section of form.sections) {
    const title = spansText(section.title);
    let caption = "";
    for (const block of section.blocks) {
      if (block.kind === "field") {
        const field = block.field;
        const own = spansText(field.label);
        const lone = field.kind === "choice" && field.options.length === 1 ? spansText(field.options[0].label) : "";
        questions.set(field, flattenLine(own || caption || title || lone || field.name));
        caption = "";
        continue;
      }
      caption = block.kind === "text" ? spansText(block.spans) : "";
    }
  }
  return questions;
}
function cardTitle(card) {
  return card.blocks.findIndex((block) => block.kind === "text");
}
function cardQuestion(card) {
  const title = card.blocks[cardTitle(card)];
  if (title?.kind === "text") return flattenLine(spansText(title.spans));
  for (const block of card.blocks) {
    if ((block.kind === "image" || block.kind === "svg") && block.alt) return flattenLine(block.alt);
  }
  return card.name;
}

// coding-agent/src/ui/forms/html-form/layout.ts
function formLayout(form) {
  const intro = [];
  const groups = [];
  let lead = [];
  form.sections.forEach((section, index) => {
    const end = section.blocks.length;
    if (!section.blocks.some((block) => block.kind === "field")) {
      (groups.length === 0 ? intro : lead).push({ section: index, start: 0, end });
      return;
    }
    const fieldBlocks = section.blocks.flatMap(
      (block, at) => block.kind === "field" ? [{ at, through: Math.max(at + 1, block.optionsEnd ?? 0), field: block.field }] : []
    );
    const cuts = section.fieldset ? [] : fieldBlocks.flatMap(({ at, through, field }, nth) => {
      const reachable = field.kind === "text" || field.other || field.options.some((option) => !option.disabled);
      if (!reachable) return [];
      return [through <= (fieldBlocks[nth + 1]?.at ?? end) ? through : at + 1];
    });
    if (cuts.length === 0) cuts.push(end);
    else cuts[cuts.length - 1] = end;
    let start = 0;
    for (const cut of cuts) {
      const fields = section.blocks.slice(start, cut).flatMap((block) => block.kind === "field" ? [form.fields.indexOf(block.field)] : []);
      groups.push({ parts: [...lead, { section: index, start, end: cut }], fields });
      lead = [];
      start = cut;
    }
  });
  groups.at(-1)?.parts.push(...lead);
  return { intro, groups: groups.map((group, index) => ({ index, ...group })) };
}
function isFoldCaption(blocks, at, focused, question) {
  const block = blocks[at];
  const next = blocks[at + 1];
  return block?.kind === "text" && next?.kind === "field" && next.field !== focused && question(next.field) === spansText(block.spans).replace(/\s+/g, " ").trim();
}
export {
  cardQuestion,
  cardTitle,
  choiceValue,
  fieldError,
  fieldQuestions,
  formLayout,
  isArrayChoice,
  isFoldCaption,
  parseHtmlForm,
  spansText,
  textValue
};

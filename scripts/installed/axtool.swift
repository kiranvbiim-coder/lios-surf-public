// axtool: reads and drives one program through the macOS Accessibility API directly (AXUIElement), in place of the slow JXA / System Events route.
// usage: axtool <pid> <command> [json]    commands: text | dump | click | type | pressall | choose | keys | state
// Exit 0 = the answer is on stdout. Exit 2 = a plain-words problem on stderr.
// Built on first use by ax.mjs into a temp folder (cached by the hash of this file). Needs the Accessibility permission of the program that starts it, like osascript did.
import Cocoa
import ApplicationServices

func fail(_ m: String) -> Never { FileHandle.standardError.write((m + "\n").data(using: .utf8)!); exit(2) }
func attr(_ e: AXUIElement, _ a: String) -> CFTypeRef? { var v: CFTypeRef?; return AXUIElementCopyAttributeValue(e, a as CFString, &v) == .success ? v : nil }

/// A value as the JXA read gave it: strings as they are, numbers without a trailing ".0", booleans as true/false, anything else empty.
func text(_ v: CFTypeRef?) -> String {
  guard let v = v else { return "" }
  if CFGetTypeID(v) == CFBooleanGetTypeID() { return CFBooleanGetValue((v as! CFBoolean)) ? "true" : "false" }
  if let s = v as? String { return s }
  if let n = v as? NSNumber { let d = n.doubleValue; return d == d.rounded() && abs(d) < 1e15 ? String(Int64(d)) : String(d) }
  return ""
}

struct El {
  let ref: AXUIElement
  let role: String, title: String, desc: String, value: String, roleDesc: String, placeholder: String
  let enabled: Bool
  let hasDesc: Bool
  let hasStringValue: Bool
  /// The names System Events gave: name = title, else the text value, else the description; description = the description, else the role's description.
  var name: String { if !title.isEmpty { return title }; if hasStringValue && !value.isEmpty { return value }; return desc }
  var description: String { hasDesc ? desc : roleDesc }
}

let attrNames: [CFString] = ["AXRole", "AXTitle", "AXDescription", "AXValue", "AXRoleDescription", "AXPlaceholderValue", "AXEnabled", "AXChildren"] as [CFString]

func read(_ e: AXUIElement) -> (El, [AXUIElement]) {
  var out: CFArray?
  var vals = [CFTypeRef?](repeating: nil, count: attrNames.count)
  if AXUIElementCopyMultipleAttributeValues(e, attrNames as CFArray, AXCopyMultipleAttributeOptions(rawValue: 0), &out) == .success, let arr = out as? [Any] {
    for (i, x) in arr.enumerated() where i < vals.count {
      let o = x as CFTypeRef
      if CFGetTypeID(o) == AXValueGetTypeID(), AXValueGetType(o as! AXValue) == .axError { continue }
      vals[i] = o
    }
  }
  let v = vals[3]
  let el = El(ref: e, role: text(vals[0]), title: text(vals[1]), desc: text(vals[2]), value: text(v), roleDesc: text(vals[4]), placeholder: text(vals[5]),
              enabled: vals[6] == nil ? true : text(vals[6]) != "false", hasDesc: vals[2] != nil, hasStringValue: (v as? String) != nil && CFGetTypeID(v!) == CFStringGetTypeID())
  return (el, (vals[7] as? [AXUIElement]) ?? [])
}

let args = CommandLine.arguments
guard args.count >= 3, let pidNum = Int32(args[1]) else { fail("usage: axtool <pid> <command> [json]") }
let cmd = args[2]
let opts: [String: Any] = args.count > 3 ? ((try? JSONSerialization.jsonObject(with: args[3].data(using: .utf8)!)) as? [String: Any] ?? [:]) : [:]
let app = AXUIElementCreateApplication(pidNum)
guard NSRunningApplication(processIdentifier: pidNum) != nil else { fail("GONE: the app (process \(pidNum)) is no longer running: it quit or crashed") }
AXUIElementSetAttributeValue(app, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)
AXUIElementSetAttributeValue(app, "AXManualAccessibility" as CFString, kCFBooleanTrue)

func sleepMs(_ ms: Int) { usleep(UInt32(ms * 1000)) }

/// Every element of the main window in page order (like entireContents). Waits up to 14 s for a page (an AXWebArea) to show, like the JXA read did.
func allElements() -> [El] {
  for attempt in 0..<14 {
    let wins = (attr(app, "AXWindows") as? [AXUIElement]) ?? []
    let win = wins.first(where: { text(attr($0, "AXTitle")) == "LiOS-Surf" }) ?? wins.first
    if let w = win {
      var out: [El] = []
      var stack: [AXUIElement] = []
      let (_, top) = read(w)
      stack = top.reversed()
      while let e = stack.popLast() {
        let (el, kids) = read(e)
        out.append(el)
        stack.append(contentsOf: kids.reversed())
      }
      if ProcessInfo.processInfo.environment["AXTOOL_ANY"] != nil || out.contains(where: { $0.role == "AXWebArea" }) { return out } // AXTOOL_ANY: a program without a web page (TextEdit, System Settings), for trying the tool
    }
    if attempt < 13 { sleepMs(1000) }
  }
  fail("the app window has no readable page (accessibility did not switch on)")
}

func frontmostPid() -> Int32? { NSWorkspace.shared.frontmostApplication?.processIdentifier }
func mustBeFront() {
  if frontmostPid() == pidNum { return } // already in front: touching the window again can take focus out of a field the page just opened (a rename box commits on blur)
  AXUIElementSetAttributeValue(app, "AXFrontmost" as CFString, kCFBooleanTrue)
  if frontmostPid() != pidNum { NSRunningApplication(processIdentifier: pidNum)?.activate(options: [.activateAllWindows]) }
  // This program hears of the change only while its run loop runs: a single look after a fixed time said "not in front" of an app that was.
  for _ in 0..<30 where frontmostPid() != pidNum { RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.1)) }
  sleepMs(200)
  if frontmostPid() != pidNum { fail("the app is not the frontmost program, so no keys were sent (someone is using the computer)") }
}

func has(_ s: String, _ pattern: String) -> Bool { s.range(of: pattern, options: .regularExpression) != nil }

/// Seconds since a person last touched keyboard, mouse or trackpad (what this tool sends itself does not count).
func untouchedFor() -> Double { CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: CGEventType(rawValue: ~0)!) }

// ---- key events
let flagFor: [String: CGEventFlags] = ["command down": .maskCommand, "shift down": .maskShift, "option down": .maskAlternate, "control down": .maskControl]
let letterCodes: [Character: CGKeyCode] = ["a": 0, "s": 1, "d": 2, "f": 3, "h": 4, "g": 5, "z": 6, "x": 7, "c": 8, "v": 9, "b": 11, "q": 12, "w": 13, "e": 14, "r": 15, "y": 16, "t": 17, "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "9": 25, "7": 26, "8": 28, "0": 29, "o": 31, "u": 32, "i": 34, "p": 35, "l": 37, "j": 38, "k": 40, "n": 45, "m": 46]
let src = CGEventSource(stateID: .hidSystemState)
func post(_ e: CGEvent?) { e?.post(tap: .cghidEventTap) }
func keyCode(_ code: CGKeyCode, _ flags: CGEventFlags = []) {
  for down in [true, false] { let e = CGEvent(keyboardEventSource: src, virtualKey: code, keyDown: down); e?.flags = flags; post(e); usleep(8000) }
}
func typeString(_ s: String) {
  let units = Array(s.utf16); var i = 0
  while i < units.count {
    if units[i] == 10 { keyCode(36); i += 1; continue }
    var j = i; while j < units.count && j - i < 8 && units[j] != 10 { j += 1 }
    var chunk = Array(units[i..<j])
    for down in [true, false] { let e = CGEvent(keyboardEventSource: src, virtualKey: 0, keyDown: down); e?.keyboardSetUnicodeString(stringLength: chunk.count, unicodeString: &chunk); post(e); usleep(4000) }
    i = j
  }
}
func keystroke(_ s: String, _ mods: [String]) {
  if mods.isEmpty { typeString(s); return }
  var flags: CGEventFlags = []; for m in mods { if let f = flagFor[m] { flags.insert(f) } }
  for ch in s.lowercased() { guard let code = letterCodes[ch] else { fail("cannot send \(ch) with \(mods)") }; keyCode(code, flags) }
}

// ---- commands
switch cmd {
case "state": // is the app there, does it have a window, is it in front
  let wins = (attr(app, "AXWindows") as? [AXUIElement]) ?? []
  print("windows=\(wins.count) frontmost=\(frontmostPid() == pidNum)")

case "untouched":
  print(Int(untouchedFor()))

case "enabled": // is the first control with this exact name switched on? prints true / false / none
  let want = opts["label"] as? String ?? ""
  var res = "none"
  for e in allElements() where has(e.role, "Button|CheckBox|RadioButton|Link|PopUp|MenuItem") {
    let n = e.name.isEmpty ? (e.title.isEmpty ? e.description : e.title) : e.name
    if n == want { res = e.enabled ? "true" : "false"; break }
  }
  print(res)

case "text":
  // The same words come as an element's value, name and title, and again from the text inside it; the same words further down are another line.
  var out: [String] = []
  for e in allElements() where has(e.role, "Static|Heading|Button|Text|Pop|Check|Radio|Link|MenuItem") {
    for s in [e.value, e.name, e.title] where !s.isEmpty && !out.suffix(3).contains(s) { out.append(s) }
  }
  print(out.joined(separator: "\n"))

case "dump":
  print(allElements().map { [$0.role, $0.name, $0.description, $0.value].joined(separator: " | ") }.joined(separator: "\n"))

case "click":
  let o = opts
  let label = o["label"] as? String ?? ""; let ci = o["ci"] as? Bool ?? false; let exact = o["exact"] as? Bool ?? false; let contains = o["contains"] as? Bool ?? false
  let enabledOnly = o["enabled"] as? Bool ?? false; let roleFilter = o["role"] as? String ?? ""; var skip = o["nth"] as? Int ?? 0
  let t = ci ? label.lowercased() : label
  var r = "none"; var sawOff = false
  for e in allElements() where has(e.role, "Button|CheckBox|RadioButton|Link|PopUp|Group|DisclosureTriangle|MenuItem|ComboBox" + (roleFilter == "StaticText" ? "|StaticText" : "")) { // the options of an open list are plain text on a Mac: only when asked for by role
    if !roleFilter.isEmpty && !has(e.role, roleFilter) { continue }
    var n = e.name.isEmpty ? (e.title.isEmpty ? e.description : e.title) : e.name; if ci { n = n.lowercased() }
    if n == t || (!exact && n.hasPrefix(t)) || (contains && n.contains(t)) {
      if skip > 0 { skip -= 1; continue }
      if enabledOnly && !e.enabled { sawOff = true; continue }
      if o["mouse"] as? Bool ?? false { // a real mouse click at the element's centre: for controls that open a system file window, which a page only allows after a real user gesture (AXPress is not one)
        guard let pv = attr(e.ref, "AXPosition"), let sv = attr(e.ref, "AXSize") else { fail("the control \"\(label)\" has no position on screen") }
        var pos = CGPoint.zero, size = CGSize.zero
        AXValueGetValue(pv as! AXValue, .cgPoint, &pos); AXValueGetValue(sv as! AXValue, .cgSize, &size)
        mustBeFront()
        let p = CGPoint(x: pos.x + size.width / 2, y: pos.y + size.height / 2)
        for t in [CGEventType.mouseMoved, .leftMouseDown, .leftMouseUp] { CGEvent(mouseEventSource: src, mouseType: t, mouseCursorPosition: p, mouseButton: .left)?.post(tap: .cghidEventTap); usleep(80000) }
        r = "clicked"; break
      }
      if AXUIElementPerformAction(e.ref, "AXPress" as CFString) == .success { r = "clicked"; break }
      fail("the control \"\(label)\" would not be pressed")
    }
  }
  if r == "none" && sawOff { r = "disabled" }
  print(r)

case "pressall": // several controls in one go, each looked up fresh (a dialog may close itself): any case, any part of the name, buttons and choices only
  var results: [String] = []
  for w in (opts["labels"] as? [String] ?? []).map({ $0.lowercased() }) {
    var r = "none"
    for e in allElements() where has(e.role, "Button|CheckBox|RadioButton") {
      let n = (e.name.isEmpty ? (e.title.isEmpty ? e.description : e.title) : e.name).lowercased()
      if n == w || n.contains(w) { if AXUIElementPerformAction(e.ref, "AXPress" as CFString) == .success { r = "clicked" }; break }
    }
    results.append(r); sleepMs(400)
  }
  print(results.joined(separator: ","))

case "choose": // answer a question form: press the choice, check it took, then Submit
  let w = (opts["label"] as? String ?? "").lowercased()
  let els = allElements()
  func nm(_ e: El) -> String { (e.name.isEmpty ? (e.title.isEmpty ? e.description : e.title) : e.name).lowercased() }
  guard let c = els.first(where: { has($0.role, "RadioButton|CheckBox") && nm($0).contains(w) }) else { print("notfound"); exit(0) }
  func on() -> Bool { let v = read(c.ref).0.value.lowercased(); return v == "1" || v == "true" }
  if !on() { AXUIElementPerformAction(c.ref, "AXPress" as CFString); sleepMs(400) }
  if !on() { print("unselected"); exit(0) }
  if let b = els.first(where: { has($0.role, "Button") && nm($0) == "submit" }) { AXUIElementPerformAction(b.ref, "AXPress" as CFString); print("submitted") } else { print("nosubmit") }

case "type":
  let field = (opts["field"] as? String ?? ""); let value = opts["value"] as? String ?? ""
  var found: El? = nil
  for e in allElements() where has(e.role, "TextArea|TextField") {
    let n = e.name.isEmpty ? (e.description.isEmpty ? e.placeholder : e.description) : e.name
    if n.trimmingCharacters(in: .whitespaces) == field { found = e; break }
  }
  guard let f = found else { print("none"); exit(0) }
  mustBeFront()
  // A real click in the field first: when the page's view is not the window's first responder (after a control was pressed through the accessibility API), key events go nowhere. 
  if !(opts["noclick"] as? Bool ?? false), !(opts["nomouse"] as? Bool ?? false), let pv = attr(f.ref, "AXPosition"), let sv = attr(f.ref, "AXSize") {
    var pos = CGPoint.zero, size = CGSize.zero
    AXValueGetValue(pv as! AXValue, .cgPoint, &pos); AXValueGetValue(sv as! AXValue, .cgSize, &size)
    let p = CGPoint(x: pos.x + min(size.width / 2, 120), y: pos.y + size.height / 2)
    for t in [CGEventType.mouseMoved, .leftMouseDown, .leftMouseUp] { CGEvent(mouseEventSource: src, mouseType: t, mouseCursorPosition: p, mouseButton: .left)?.post(tap: .cghidEventTap); usleep(60000) }
    sleepMs(200)
  }
  let inPlace = opts["noclick"] as? Bool ?? false // the field already has the focus (a box the page just opened): touch nothing, it would close on blur, and put the words in by paste
  if !inPlace { AXUIElementSetAttributeValue(f.ref, "AXFocused" as CFString, kCFBooleanTrue); sleepMs(300) }
  mustBeFront()
  if opts["replace"] as? Bool ?? false { keyCode(0, .maskCommand); sleepMs(150) } // select what is there, so the new words take its place
  if value.count > 40 || inPlace { // long words go in by paste: typed key events arrive in pieces and get mixed up while the page is busy. The clipboard is put back afterwards.
    let pb = NSPasteboard.general; let old = pb.string(forType: .string)
    pb.clearContents(); pb.setString(value, forType: .string)
    mustBeFront(); keyCode(9, .maskCommand)
    var w3 = 0; while text(attr(f.ref, "AXValue")).isEmpty && w3 < 5000 { sleepMs(300); w3 += 300 }
    sleepMs(300)
    pb.clearContents(); if let o = old { pb.setString(o, forType: .string) }
  } else { keystroke(value, []) }
  // Check the words landed; if the field is still empty (it can happen right after an attachment appears), type them once more with no focus change.
  // Long text reaches the page slowly and the field may read empty until the page has processed it: look for up to 8 s. Only a field that stays empty means the words were dropped; typing again while they are still on their way would mix two copies.
  var waited = 0
  while text(attr(f.ref, "AXValue")).isEmpty && waited < 8000 && !value.isEmpty { sleepMs(300); waited += 300 }
  if !value.isEmpty && text(attr(f.ref, "AXValue")).isEmpty {
    // Typed key events were dropped. Put the words on the clipboard and paste them (Cmd+V goes through the menu, not the page's key handling), then look again.
    let pb = NSPasteboard.general; pb.clearContents(); pb.setString(value, forType: .string)
    mustBeFront(); keyCode(9, .maskCommand)
    var w2 = 0; while text(attr(f.ref, "AXValue")).isEmpty && w2 < 3000 { sleepMs(300); w2 += 300 }
  }
  if !value.isEmpty && text(attr(f.ref, "AXValue")).isEmpty { print("empty"); exit(0) } // dropped (the page is not ready for input yet): the caller waits and tries again
  sleepMs(200 + value.count * 4) // let the rest of a long text land before anything else is pressed
  print("typed")

case "keys": // [{"code":36} | {"stroke":"a","mods":["command down"]} | {"delay":0.4}]
  mustBeFront()
  for op in (opts["ops"] as? [[String: Any]] ?? []) {
    if let c = op["code"] as? Int { var fl: CGEventFlags = []; for md in (op["mods"] as? [String] ?? []) { if let f = flagFor[md] { fl.insert(f) } }; keyCode(CGKeyCode(c), fl) }
    else if let s = op["stroke"] as? String { keystroke(s, op["mods"] as? [String] ?? []) }
    else if let d = op["delay"] as? Double { usleep(UInt32(d * 1_000_000)) }
  }
  print("")

default: fail("unknown command \(cmd)")
}

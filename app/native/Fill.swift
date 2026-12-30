// Filling other apps: the shortcut, the panel, finding the login fields, and typing into them.
// Also the one network request this app can make, and checking who is on the other end of the browser socket.
import AppKit
import ApplicationServices
import Carbon.HIToolbox
import Security
#if DEBUG
import WebKit
#endif

#if DEBUG
/// A test run in a throwaway folder. It may fill only its own windows.
private let testing = ProcessInfo.processInfo.environment["VAULT_DIR"] != nil
#else
private let testing = false
#endif
private func put(_ d: Data, _ out: UnsafeMutablePointer<UInt8>, _ cap: Int) -> Int {
    guard d.count <= cap else { return -1 }
    d.copyBytes(to: out, count: d.count)
    return d.count
}

/* ---------- Have I Been Pwned ---------- */

/// Sends 5 characters and nothing else that says who is asking. No cookies, no cache, nothing written to disk.
@_cdecl("mac_range")
public func range(_ first5: UnsafePointer<UInt8>, _ out: UnsafeMutablePointer<UInt8>, _ cap: Int) -> Int {
    let p = String(decoding: UnsafeBufferPointer(start: first5, count: 5), as: UTF8.self)
    guard p.allSatisfy({ $0.isASCII && $0.isHexDigit }), let url = URL(string: "https://api.pwnedpasswords.com/range/" + p) else { return -1 }
    let c = URLSessionConfiguration.ephemeral
    c.httpCookieStorage = nil; c.urlCache = nil; c.timeoutIntervalForRequest = 12; c.timeoutIntervalForResource = 20
    var r = URLRequest(url: url), body: Data?
    // Padding makes every answer about the same size, so its length says nothing.
    r.setValue("true", forHTTPHeaderField: "Add-Padding")
    r.setValue("password-check", forHTTPHeaderField: "User-Agent")
    let s = URLSession(configuration: c), done = DispatchSemaphore(value: 0)
    s.dataTask(with: r) { d, a, _ in if (a as? HTTPURLResponse)?.statusCode == 200 { body = d }; done.signal() }.resume()
    done.wait()
    s.finishTasksAndInvalidate()
    return body.map { put($0, out, cap) } ?? -1
}

/* ---------- permission and shortcut ---------- */

@_cdecl("mac_may_fill") public func mayFill() -> Bool {
    #if DEBUG
    if testing { return true }
    #endif
    return AXIsProcessTrusted()
}
/// Opens the macOS question, which leads to the right page of System Settings.
@_cdecl("mac_ask_fill") public func askFill() {
    #if DEBUG
    if testing { return }
    #endif
    DispatchQueue.main.async {
        if AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary) { return }
        NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")!)
    }
}

private var hotKey: EventHotKeyRef?, handler: EventHandlerRef?, pressed: (@convention(c) () -> Void)?
private var front: NSRunningApplication?
/// Control Option V. macOS reports only this one combination to the app, not other typing.
@_cdecl("mac_shortcut")
public func shortcut(_ on: Bool, _ call: @escaping @convention(c) () -> Void) {
    DispatchQueue.main.async {
        pressed = call
        if handler == nil {
            var kind = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
            InstallEventHandler(GetApplicationEventTarget(), { _, _, _ in shortcutPressed(); return noErr }, 1, &kind, nil, &handler)
        }
        if on && hotKey == nil { RegisterEventHotKey(UInt32(kVK_ANSI_V), UInt32(controlKey | optionKey), EventHotKeyID(signature: 0x564C5446, id: 1), GetApplicationEventTarget(), 0, &hotKey) }
        if !on, let k = hotKey { UnregisterEventHotKey(k); hotKey = nil }
    }
}
private func shortcutPressed() {
    if let p = panel, p.isVisible { p.orderOut(nil); return }
    front = NSWorkspace.shared.frontmostApplication
    if front?.processIdentifier != getpid() { pressed?() }
}

/* ---------- reading the other app ---------- */

/// Asking about our own windows runs right here instead of in another app, so a test run has to do it on the main thread.
private func ax<T>(_ f: () -> T) -> T { testing && !Thread.isMainThread ? DispatchQueue.main.sync(execute: f) : f() }
private func attr(_ e: AXUIElement, _ name: String) -> CFTypeRef? { ax { var v: CFTypeRef?; return AXUIElementCopyAttributeValue(e, name as CFString, &v) == .success ? v : nil } }
@discardableResult private func set(_ e: AXUIElement, _ name: CFString, _ v: CFTypeRef) -> AXError { ax { AXUIElementSetAttributeValue(e, name, v) } }
private func element(_ v: CFTypeRef?) -> AXUIElement? { v.flatMap { CFGetTypeID($0) == AXUIElementGetTypeID() ? ($0 as! AXUIElement) : nil } }
private func text(_ e: AXUIElement, _ name: String) -> String { attr(e, name) as? String ?? "" }
private func same(_ a: AXUIElement?, _ b: AXUIElement?) -> Bool { a != nil && b != nil && CFEqual(a, b) }

/// Where the person's typing goes in that app.
private func focused(_ app: AXUIElement) -> AXUIElement? {
    #if DEBUG
    // A background app has no such field, so a test run starts at the first field of its form.
    if testing { return testFocus ?? (attr(app, "AXWindows") as? [AXUIElement])?.first { text($0, "AXTitle") == "Test form" }.flatMap { firstField($0) } }
    #endif
    return element(attr(app, "AXFocusedUIElement"))
}
/// The nearest web page around an element. Inside a frame, that is the frame, because its site gets what is typed.
private func page(_ e: AXUIElement?) -> AXUIElement? {
    var x = e
    for _ in 0..<80 { guard let y = x else { return nil }; if text(y, "AXRole") == "AXWebArea" { return y }; x = element(attr(y, "AXParent")) }
    return nil
}
private func address(_ area: AXUIElement?) -> URL? { area.flatMap { attr($0, "AXURL") as? URL } }
private func origin(_ u: URL?) -> String? { u.flatMap { u in u.host.map { "\(u.scheme ?? "")://\($0.lowercased()):\(u.port ?? -1)" } } }

private struct Aim { var pid: pid_t, app: AXUIElement, field: AXUIElement?, area: AXUIElement?, browser: Bool, origin: String? }
private var aim: Aim?

private let browsers = ["com.google.Chrome", "com.brave.Browser", "com.microsoft.edgemac", "com.vivaldi.Vivaldi", "com.operasoftware.Opera", "company.thebrowser.", "org.chromium.Chromium", "org.mozilla.", "com.apple.Safari", "com.duckduckgo.macos.browser", "com.kagi.kagimacOS", "app.zen-browser"]
/// Anything that can open web links counts, so an unknown browser is never treated as a plain app.
private func isBrowser(_ a: NSRunningApplication) -> Bool {
    let id = a.bundleIdentifier ?? ""
    return browsers.contains { id.hasPrefix($0) } || NSWorkspace.shared.urlsForApplications(toOpen: URL(string: "https://example.com")!).contains { $0.standardizedFileURL == a.bundleURL?.standardizedFileURL }
}

/// What the person was looking at when they pressed the shortcut, as JSON. Call from a background thread.
@_cdecl("mac_target")
public func target(_ out: UnsafeMutablePointer<UInt8>, _ cap: Int) -> Int {
    aim = nil
    guard let a = front else { return -1 }
    var browser = isBrowser(a)
    #if DEBUG
    if testing && testWeb { browser = true }
    #endif
    let app = AXUIElementCreateApplication(a.processIdentifier)
    AXUIElementSetMessagingTimeout(app, 1.5)
    var field = focused(app), area = page(field)
    if area == nil && AXIsProcessTrusted() {
        // Chrome and Electron apps describe their pages only once something asks for it.
        set(app, "AXManualAccessibility" as CFString, kCFBooleanTrue)
        if browser {
            set(app, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)
            for _ in 0..<12 where area == nil { usleep(100_000); field = focused(app); area = page(field) }
            // Left on, this slows some window managers down.
            set(app, "AXEnhancedUserInterface" as CFString, kCFBooleanFalse)
        }
    }
    let u = address(area)
    aim = Aim(pid: a.processIdentifier, app: app, field: field, area: area, browser: browser, origin: origin(u))
    var j: [String: Any] = ["bundle": a.bundleIdentifier ?? "", "name": a.localizedName ?? "this app", "browser": browser]
    if browser, let u { j["url"] = u.absoluteString }
    return (try? JSONSerialization.data(withJSONObject: j)).map { put($0, out, cap) } ?? -1
}

private struct Field { var e: AXUIElement, secret: Bool }
/// The text fields in reading order. Frames inside a page belong to someone else and are skipped.
private func fields(_ top: AXUIElement) -> [Field] {
    let names = ["AXRole", "AXSubrole", "AXChildren"] as CFArray
    var out: [Field] = [], seen = 0
    func walk(_ e: AXUIElement, _ depth: Int) {
        seen += 1
        guard seen < 6000, depth < 90 else { return }
        var v: CFArray?
        guard ax({ AXUIElementCopyMultipleAttributeValues(e, names, [], &v) }) == .success, let a = v as? [AnyObject], a.count == 3 else { return }
        let role = a[0] as? String ?? "", sub = a[1] as? String ?? ""
        if role == "AXWebArea" && depth > 0 && !same(e, top) { return }
        if sub == "AXSecureTextField" || role == "AXSecureTextField" { out.append(Field(e: e, secret: true)); return }
        if (role == "AXTextField" || role == "AXComboBox") && sub != "AXSearchField" { out.append(Field(e: e, secret: false)); return }
        for c in a[2] as? [AXUIElement] ?? [] { walk(c, depth + 1) }
    }
    walk(top, 0)
    return out
}

/* ---------- filling ---------- */

private let done: Int32 = 0, moved: Int32 = 1, noField: Int32 = 2, otherPage: Int32 = 3, refused: Int32 = 4

/// A test run stays in the background, so that it never takes the keyboard from the person at this Mac.
private func inFront(_ a: Aim) -> Bool { testing || NSWorkspace.shared.frontmostApplication?.processIdentifier == a.pid }
private func length(_ e: AXUIElement) -> Int? { (attr(e, "AXValue") as? String)?.count }
/// Types into one field, after checking again that it is still the same app, page and field.
private func enter(_ s: String, _ e: AXUIElement, _ a: Aim) -> Int32 {
    guard inFront(a) else { return moved }
    if a.browser { guard let o = a.origin, origin(address(page(e))) == o else { return otherPage } }
    set(e, "AXFocused" as CFString, kCFBooleanTrue)
    #if DEBUG
    testFocus = e
    #endif
    var here = false
    for _ in 0..<15 { if same(focused(a.app), e) { here = true; break }; usleep(20_000) }
    guard here else { return noField }
    let before = length(e) ?? 0
    if before > 0 {
        var r = CFRange(location: 0, length: (attr(e, "AXValue") as? String)?.utf16.count ?? before)
        if let v = AXValueCreate(.cfRange, &r) { set(e, "AXSelectedTextRange" as CFString, v) }
    }
    // Real key presses, because many apps and pages ignore a value that is set behind their back.
    // Sent only to that app, so nothing lands elsewhere if the person switches away.
    if let from = CGEventSource(stateID: .privateState) {
        for c in s {
            let u = Array(String(c).utf16)
            for down in [true, false] {
                guard let k = CGEvent(keyboardEventSource: from, virtualKey: 0, keyDown: down) else { return refused }
                k.flags = []
                k.keyboardSetUnicodeString(stringLength: u.count, unicodeString: u)
                k.postToPid(a.pid)
            }
            usleep(1500)
        }
    }
    // Give a busy app time. Setting the value while key presses are still arriving would double the text.
    var last = -1, still = 0
    for _ in 0..<150 {
        guard let n = length(e) else { return done }
        if n == s.count { return done }
        still = n == last ? still + 1 : 0
        if still > 25 { break }
        last = n; usleep(20_000)
    }
    // Some text arrived but not all of it. Better to say so than to guess.
    if last > 0 && last != before { return refused }
    // The app did not take the key presses at all. Set the value instead.
    guard same(focused(a.app), e) else { return moved }
    return set(e, "AXValue" as CFString, s as CFString) == .success ? done : refused
}

private func string(_ p: UnsafePointer<UInt8>, _ n: Int) -> String { String(decoding: UnsafeBufferPointer(start: p, count: n), as: UTF8.self) }
/// Fills the username and password, or only a one-time code. A password goes only into a password field.
@_cdecl("mac_fill")
public func fill(_ user: UnsafePointer<UInt8>, _ un: Int, _ pw: UnsafePointer<UInt8>, _ pn: Int, _ code: UnsafePointer<UInt8>, _ cn: Int) -> Int32 {
    guard let a = aim else { return moved }
    #if DEBUG
    guard AXIsProcessTrusted() || a.pid == getpid() else { return refused }
    #else
    guard AXIsProcessTrusted() else { return refused }
    #endif
    for _ in 0..<50 where !inFront(a) { usleep(20_000) }
    guard let top = a.area ?? element(a.field.flatMap { attr($0, "AXWindow") }) ?? element(attr(a.app, "AXFocusedWindow")) else { return noField }
    let all = fields(top), at = all.firstIndex { same($0.e, a.field) }
    if cn > 0 {
        guard let n = at, !all[n].secret else { return noField }
        return enter(string(code, cn), all[n].e, a)
    }
    // Start from the chosen field. Without one, use the first password field on screen.
    var name: Field?, secret: Field?, always = false
    if let n = at, !all[n].secret { name = all[n]; always = true; secret = all[n...].first { $0.secret } }
    else if let n = at ?? all.firstIndex(where: { $0.secret }) { secret = all[n]; name = all[..<n].last { !$0.secret } }
    guard name != nil || secret != nil else { return noField }
    if let f = name, un > 0, always || (length(f.e) ?? 0) == 0 { let r = enter(string(user, un), f.e, a); if r != done { return r } }
    if let f = secret, pn > 0 { let r = enter(string(pw, pn), f.e, a); if r != done { return r } }
    return done
}

/* ---------- the panel ---------- */

/// Takes key presses without bringing this app forward, so the app being filled stays in front.
private final class Panel: NSPanel, NSWindowDelegate {
    override var canBecomeKey: Bool { true }
    func windowDidResignKey(_ n: Notification) { orderOut(nil) }
}
private var panel: Panel?

/// Moves the web view out of its hidden window into the panel. Call on the main thread.
@_cdecl("mac_panel_make")
public func panelMake(_ web: UnsafeMutableRawPointer) {
    let v = Unmanaged<NSView>.fromOpaque(web).takeUnretainedValue()
    let p = Panel(contentRect: NSRect(x: 0, y: 0, width: 350, height: 200), styleMask: [.titled, .fullSizeContentView, .nonactivatingPanel], backing: .buffered, defer: true)
    p.titlebarAppearsTransparent = true; p.titleVisibility = .hidden; p.isFloatingPanel = true; p.level = .modalPanel; p.hidesOnDeactivate = false
    p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .transient]; p.isReleasedWhenClosed = false; p.delegate = p; p.animationBehavior = .none
    for b in [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton] { p.standardWindowButton(b)?.isHidden = true }
    v.removeFromSuperview()
    v.frame = p.contentView!.bounds; v.autoresizingMask = [.width, .height]
    p.contentView!.addSubview(v)
    panel = p
}
private func frame(_ e: AXUIElement?) -> NSRect? {
    guard let e, let p = attr(e, "AXPosition"), let s = attr(e, "AXSize"), CFGetTypeID(p) == AXValueGetTypeID(), CFGetTypeID(s) == AXValueGetTypeID(), let main = NSScreen.screens.first else { return nil }
    var o = CGPoint.zero, z = CGSize.zero
    AXValueGetValue(p as! AXValue, .cgPoint, &o); AXValueGetValue(s as! AXValue, .cgSize, &z)
    return z.width > 0 ? NSRect(x: o.x, y: main.frame.maxY - o.y - z.height, width: z.width, height: z.height) : nil
}
/// Shows the panel beside the login field, or resizes it in place when it is already open.
@_cdecl("mac_panel_show")
public func panelShow(_ height: Double) {
    let near = panel?.isVisible == true ? nil : frame(aim?.field)
    DispatchQueue.main.async {
        guard let p = panel else { return }
        let size = NSSize(width: 350, height: min(max(height, 80), 520))
        if p.isVisible { var f = p.frame; f.origin.y += f.height - size.height; f.size = size; p.setFrame(f, display: true); return }
        let s = (near.flatMap { n in NSScreen.screens.first { $0.frame.intersects(n) } } ?? NSScreen.main ?? NSScreen.screens[0]).visibleFrame
        var o = NSPoint(x: s.midX - 175, y: s.midY + s.height * 0.12 - size.height / 2)
        if let n = near {
            o = NSPoint(x: n.maxX + 14, y: n.maxY + 40 - size.height)
            if o.x + 350 > s.maxX - 8 { o = NSPoint(x: n.minX, y: n.minY - 10 - size.height); if o.y < s.minY + 8 { o.y = n.maxY + 10 } }
        }
        o.x = min(max(o.x, s.minX + 8), s.maxX - 358); o.y = min(max(o.y, s.minY + 8), s.maxY - size.height - 8)
        p.setFrame(NSRect(origin: o, size: size), display: true)
        p.orderFrontRegardless()
        if testing { return }
        p.makeKey()
        if let v = p.contentView?.subviews.last { p.makeFirstResponder(v) }
    }
}
@_cdecl("mac_panel_hide") public func panelHide() { DispatchQueue.main.async { panel?.orderOut(nil) } }

/* ---------- who is calling from the browser ---------- */

private func signature(_ c: SecCode) -> [String: Any]? {
    var s: SecStaticCode?, i: CFDictionary?
    guard SecCodeCheckValidity(c, [], nil) == errSecSuccess, SecCodeCopyStaticCode(c, [], &s) == errSecSuccess, let s, SecCodeCopySigningInformation(s, SecCSFlags(rawValue: kSecCSSigningInformation), &i) == errSecSuccess else { return nil }
    return i as? [String: Any]
}
private func code(_ a: [CFString: Any]) -> SecCode? { var c: SecCode?; return SecCodeCopyGuestWithAttributes(nil, a as CFDictionary, [], &c) == errSecSuccess ? c : nil }
/// True for a running browser that carries its maker's own signature.
@_cdecl("mac_is_browser")
public func realBrowser(_ pid: Int32) -> Bool {
    let makers = [("com.google.Chrome", "EQHXZ8M8AV"), ("com.brave.Browser", "KL8N8XSYF4"), ("com.microsoft.edgemac", "UBF8T346G9")]
    guard let c = code([kSecGuestAttributePid: pid]) else { return false }
    return makers.contains { id, team in
        var r: SecRequirement?
        return SecRequirementCreateWithString("anchor apple generic and identifier \"\(id)\" and certificate leaf[subject.OU] = \"\(team)\"" as CFString, [], &r) == errSecSuccess && SecCodeCheckValidity(c, [], r) == errSecSuccess
    }
}
/// Who is at the other end, if it is this very app run by the same person.
private func samePeer(_ fd: Int32) -> audit_token_t? {
    var t = audit_token_t(), n = socklen_t(MemoryLayout<audit_token_t>.size), uid = uid_t(), gid = gid_t(), me: SecCode?
    guard getpeereid(fd, &uid, &gid) == 0, uid == getuid(), getsockopt(fd, 0 /* SOL_LOCAL */, 0x006 /* LOCAL_PEERTOKEN */, &t, &n) == 0 else { return nil }
    let token = withUnsafeBytes(of: &t) { Data($0) }
    guard let c = code([kSecGuestAttributeAudit: token]), SecCodeCopySelf([], &me) == errSecSuccess, let me,
          let a = signature(c)?[kSecCodeInfoUnique as String] as? Data, let b = signature(me)?[kSecCodeInfoUnique as String] as? Data, a == b else { return nil }
    return t
}
/// For the helper, before it hands over anything typed: the program answering must be this very app.
@_cdecl("mac_peer_same") public func peerSame(_ fd: Int32) -> Bool { samePeer(fd) != nil }
/// For the app: the caller must be this very app, started by a real browser.
@_cdecl("mac_peer_ok")
public func peerOK(_ fd: Int32) -> Bool {
    guard let t = samePeer(fd) else { return false }
    var k = kinfo_proc(), z = MemoryLayout<kinfo_proc>.size, mib = [CTL_KERN, KERN_PROC, KERN_PROC_PID, Int32(bitPattern: t.val.5)]
    guard sysctl(&mib, 4, &k, &z, nil, 0) == 0, z > 0 else { return false }
    #if DEBUG
    // The test browser has no maker's signature.
    if ProcessInfo.processInfo.environment["VAULT_DIR"] != nil { return true }
    #endif
    return realBrowser(k.kp_eproc.e_ppid)
}

#if DEBUG
/* ---------- test only: a login form of our own, standing in for another app or a browser ---------- */

private var testFocus: AXUIElement?
private func firstField(_ e: AXUIElement) -> AXUIElement? { text(e, "AXRole") == "AXTextField" ? e : (attr(e, "AXChildren") as? [AXUIElement])?.lazy.compactMap(firstField).first }
private var testWindow: NSWindow?, testWeb = false, testView: WebView?
func testForm(_ what: String) {
    let say = { (s: String) in print(s); fflush(stdout) }
    if what == "read" {
        if let v = testView { say("FORM " + (v.stringByEvaluatingJavaScript(from: "[u.value, p.value, seen.join()].join('|')") ?? "")); return }
        say("FORM " + (testWindow?.contentView?.subviews.compactMap { ($0 as? NSTextField)?.stringValue }.joined(separator: "|") ?? "")); return
    }
    if what == "close" {
        let w = NSApp.windows.first { $0.title == "Vault" && !($0 is NSPanel) }; let was = w?.isVisible == true; w?.performClose(nil)
        // A busy Mac can take a moment, so look again for up to 3 seconds.
        func look(_ left: Int) { if w?.isVisible == true && left > 0 { DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { look(left - 1) } } else { say(!was ? "CLOSED it was not open before" : w?.isVisible == true ? "CLOSED it stayed open" : "CLOSED true") } }
        look(30); return
    }
    testWindow?.orderOut(nil); testView = nil; testFocus = nil
    let w = NSWindow(contentRect: NSRect(x: 300, y: 400, width: 420, height: 240), styleMask: [.titled], backing: .buffered, defer: false)
    w.isReleasedWhenClosed = false; w.title = "Test form"; testWindow = w; testWeb = what != "native"
    let user = NSTextField(frame: NSRect(x: 40, y: 140, width: 300, height: 24)), pw = NSSecureTextField(frame: NSRect(x: 40, y: 90, width: 300, height: 24))
    if testWeb {
        // The older web view keeps its page in this process, where it can be read without permission.
        let v = WebView(frame: w.contentView!.bounds, frameName: nil, groupName: nil)!; testView = v; w.contentView!.addSubview(v)
        v.mainFrame.loadHTMLString("<form><input id=u type=email><input id=p type=password></form><script>seen=[];for(const e of [u,p])e.addEventListener('input',()=>{if(seen.at(-1)!==e.id)seen.push(e.id)});u.focus()</script>", baseURL: URL(string: what))
    } else { w.contentView!.addSubview(user); w.contentView!.addSubview(pw) }
    w.orderFrontRegardless(); w.makeFirstResponder(testView ?? user)
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { front = .current; say("note this app has the keyboard: \(NSApp.isActive)"); pressed?() }
}
#endif

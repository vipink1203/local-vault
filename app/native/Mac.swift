// The few things only macOS can do: Touch ID, the clipboard, and noticing sleep or a locked screen.
import AppKit
import CryptoKit
import LocalAuthentication

private let ok: Int32 = 0, cancelled: Int32 = 1, changed: Int32 = 2, failed: Int32 = 3, notActive: Int32 = 4

/* ---------- fingerprints only in the active window ---------- */

private func window() -> NSWindow? { NSApp.windows.first { !($0 is NSPanel) && $0.title == "Vault" } }
/// True while Vault's own window is the one in use. The small autofill panel over other apps does not count.
private func active() -> Bool { NSApp.isActive && NSApp.keyWindow != nil && NSApp.keyWindow === window() }
private enum Finger { case yes, no, away }
/// The only place in this app that asks for a fingerprint. It asks only while Vault's window is the
/// active one, and takes the question back when another app comes to the front.
/// Call from a background thread: it waits for the answer.
private func finger(_ c: LAContext, _ reason: String) -> (Finger, Error?) {
    c.localizedFallbackTitle = ""
    c.touchIDAuthenticationAllowableReuseDuration = 0
    let center = NSWorkspace.shared.notificationCenter, done = DispatchSemaphore(value: 0)
    var pass = false, why: Error?, left = false, watch: NSObjectProtocol?
    let here = DispatchQueue.main.sync { () -> Bool in
        guard active() else { return false }
        watch = center.addObserver(forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main) { n in
            guard let a = n.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication, a.processIdentifier != getpid() else { return }
            // The fingerprint sheet is a background part of macOS that comes to the front by itself.
            if a.activationPolicy != .regular && a.bundleURL?.path.hasPrefix("/System/Library/") == true { return }
            left = true
            c.invalidate()
        }
        return true
    }
    guard here else { return (.away, nil) }
    c.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: reason) { p, e in pass = p; why = e; done.signal() }
    done.wait()
    return DispatchQueue.main.sync {
        if let w = watch { center.removeObserver(w) }
        return (left ? .away : pass ? .yes : .no, why)
    }
}

/// Which fingerprints are enrolled right now. Changes when one is added or removed.
private func fingerprints(_ c: LAContext) -> Data {
    if #available(macOS 15.0, *) { return c.domainState.biometry.stateHash ?? Data() }
    return c.evaluatedPolicyDomainState ?? Data()
}
private func ready(_ c: LAContext) -> Bool { c.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil) }

@_cdecl("mac_touch_available") public func touchAvailable() -> Bool { SecureEnclave.isAvailable && ready(LAContext()) }

private struct Blob: Codable { var handle: Data; var other: Data; var sealed: Data; var prints: Data }

private func wrapKey(_ s: SharedSecret, _ vault: Data) -> SymmetricKey {
    s.hkdfDerivedSymmetricKey(using: SHA256.self, salt: vault, sharedInfo: Data("local-vault touch 1".utf8), outputByteCount: 32)
}

/// Seals the vault key to a new key inside the Secure Enclave. That key works only on this Mac,
/// only with a fingerprint, and stops working for good when the enrolled fingerprints change.
@_cdecl("mac_touch_seal")
public func touchSeal(_ key: UnsafePointer<UInt8>, _ vault: UnsafePointer<UInt8>, _ out: UnsafeMutablePointer<UInt8>, _ cap: Int) -> Int {
    let c = LAContext()
    guard ready(c), let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleWhenUnlockedThisDeviceOnly, [.privateKeyUsage, .biometryCurrentSet], nil),
          let mine = try? SecureEnclave.P256.KeyAgreement.PrivateKey(accessControl: access) else { return -1 }
    let once = P256.KeyAgreement.PrivateKey(), id = Data(bytes: vault, count: 16)
    var plain = Data(bytes: key, count: 32)
    defer { plain.resetBytes(in: 0..<32) }
    guard let s = try? once.sharedSecretFromKeyAgreement(with: mine.publicKey),
          let box = try? ChaChaPoly.seal(plain, using: wrapKey(s, id), authenticating: id),
          let d = try? PropertyListEncoder().encode(Blob(handle: mine.dataRepresentation, other: once.publicKey.x963Representation, sealed: box.combined, prints: fingerprints(c))),
          d.count <= cap else { return -1 }
    d.copyBytes(to: out, count: d.count)
    return d.count
}

/// Opens the vault key with a fingerprint, asked for only in Vault's active window. Call from a background thread: it waits for the answer.
@_cdecl("mac_touch_open")
public func touchOpen(_ blob: UnsafePointer<UInt8>, _ len: Int, _ vault: UnsafePointer<UInt8>, _ out: UnsafeMutablePointer<UInt8>) -> Int32 {
    guard let b = try? PropertyListDecoder().decode(Blob.self, from: Data(bytes: blob, count: len)) else { return changed }
    let c = LAContext(), id = Data(bytes: vault, count: 16)
    guard ready(c) else { return failed }
    if b.prints != fingerprints(c) { return changed }
    let (answer, why) = finger(c, "unlock your vault")
    if answer == .away { return notActive }
    guard answer == .yes else { return (why as? LAError)?.code == .biometryLockout ? failed : cancelled }
    do {
        let mine = try SecureEnclave.P256.KeyAgreement.PrivateKey(dataRepresentation: b.handle, authenticationContext: c)
        let s = try mine.sharedSecretFromKeyAgreement(with: P256.KeyAgreement.PublicKey(x963Representation: b.other))
        var plain = try ChaChaPoly.open(ChaChaPoly.SealedBox(combined: b.sealed), using: wrapKey(s, id), authenticating: id)
        defer { plain.resetBytes(in: 0..<plain.count) }
        guard plain.count == 32 else { return changed }
        plain.copyBytes(to: out, count: 32)
        return ok
    } catch { return changed }
}

#if DEBUG
/// Tests get a clipboard of their own and leave the real one alone.
private let board = ProcessInfo.processInfo.environment["VAULT_DIR"] == nil ? NSPasteboard.general : NSPasteboard(name: .init("app.localvault.test" + (ProcessInfo.processInfo.environment["VAULT_TEST"] ?? "")))
#else
private let board = NSPasteboard.general
#endif
private var ours = -1
/// Marks the text as concealed, so clipboard history apps that follow the convention skip it.
@_cdecl("mac_copy")
public func copy(_ text: UnsafePointer<UInt8>, _ len: Int, _ seconds: Int) {
    let s = String(decoding: UnsafeBufferPointer(start: text, count: len), as: UTF8.self)
    DispatchQueue.main.async {
        let p = board, item = NSPasteboardItem()
        item.setString(s, forType: .string)
        item.setString("", forType: .init("org.nspasteboard.ConcealedType"))
        item.setString("", forType: .init("org.nspasteboard.TransientType"))
        // Keeps the text off other devices signed in to the same Apple Account.
        p.prepareForNewContents(with: .currentHostOnly)
        p.writeObjects([item])
        let mark = p.changeCount
        ours = mark
        if seconds > 0 { DispatchQueue.main.asyncAfter(deadline: .now() + .seconds(seconds)) { if ours == mark { clearCopied() } } }
    }
}
/// Clears the clipboard only if it still holds what this app put there.
@_cdecl("mac_clear_copied")
public func clearCopied() {
    if ours >= 0 && board.changeCount == ours { board.clearContents() }
    ours = -1
}

@_cdecl("mac_watch_sleep")
public func watchSleep(_ call: @escaping @convention(c) () -> Void) {
    let w = NSWorkspace.shared.notificationCenter
    for n in [NSWorkspace.willSleepNotification, NSWorkspace.screensDidSleepNotification, NSWorkspace.sessionDidResignActiveNotification] {
        w.addObserver(forName: n, object: nil, queue: .main) { _ in call() }
    }
    var outside = ["com.apple.screenIsLocked"]
    #if DEBUG
    // Two test runs can go side by side, so each has its own name.
    let test = "app.localvault.test" + (ProcessInfo.processInfo.environment["VAULT_TEST"] ?? "")
    DistributedNotificationCenter.default().addObserver(forName: .init(test + ".picture"), object: nil, queue: .main) { n in picture(n.object as? String ?? "") }
    outside.append(test + ".locked")
    // A test app has no Dock icon and is never brought forward, so its window has to be shown by hand.
    // On a busy Mac the window can take longer to appear, so this tries again until it is there.
    func bring(_ left: Int) {
        let w = NSApp.windows.first { $0.title == "Vault" && !($0 is NSPanel) }
        w?.orderFrontRegardless()
        if w?.isVisible != true && left > 0 { DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { bring(left - 1) } }
    }
    if ProcessInfo.processInfo.environment["VAULT_DIR"] != nil { DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { bring(20) } }
    DistributedNotificationCenter.default().addObserver(forName: .init(test + ".form"), object: nil, queue: .main) { n in testForm(n.object as? String ?? "") }
    #endif
    for n in outside { DistributedNotificationCenter.default().addObserver(forName: .init(n), object: nil, queue: .main) { _ in call() } }
}

#if DEBUG
/// An app may take a picture of its own window without screen recording permission.
private func picture(_ path: String) {
    typealias Take = @convention(c) (CGRect, UInt32, UInt32, UInt32) -> Unmanaged<CGImage>?
    let panel = path.contains("panel")
    guard let w = NSApp.windows.first(where: { $0.isVisible && $0 is NSPanel == panel }), let f = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "CGWindowListCreateImage"),
          let i = unsafeBitCast(f, to: Take.self)(.null, 8, UInt32(w.windowNumber), 1)?.takeRetainedValue() else { return }
    try? NSBitmapImageRep(cgImage: i).representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: path))
}
#endif

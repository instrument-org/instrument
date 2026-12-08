// instrument-keychain-check: what the app runs at launch, before anything
// reads the login-keychain item where Chromium keeps the password behind
// safeStorage and the encrypted cookies.
//
//   instrument-keychain-check --name <product name>
//
// The item is service "<name> Safe Storage", account "<name> Key". Before a
// 2.x build installs this app it hands that item over (its own
// instrument-keychain-handoff): the password goes into a stash item, "<name>
// Safe Storage Handoff", trusting both apps, and the main item is deleted
// and added again trusting both. A crash between the delete and the add
// leaves only the stash, and Chromium mints a new key when it finds no main
// item, so whenever a stash is found it is the password: the main item is
// put back from it, with the trust the stash has, and the stash is deleted
// once the main item reads back the same password. The restore is the 2.x
// helper's `--restore`, unchanged.
//
// Then it reports whether this app can read the main item without the
// keychain asking. It runs as the app's child, signed with the app's own
// identifier and team (electron-builder/mac-sign.ts), so an item that
// trusts the app trusts it too. Keychain interaction is off and the read
// asks for no authentication UI, so an item that doesn't trust it fails at
// once with errSecInteractionNotAllowed rather than raising a prompt.
//
// Only the file-based login keychain is used, through the legacy SecKeychain
// calls and SecItem calls that name it; SecAccess exists only there.
//
// Prints one line per keychain call with its OSStatus, then a `restore:`
// line (restored, nothing-to-restore or failed) and last an `item:` line:
// readable, missing, asks (the item is there and reading it would ask), or
// failed. After `asks` it says why: the app's signature and the apps the
// item trusts, each with whether this app meets it. Exits 0; bad arguments
// exit 2.

import Foundation
import Security

func describe(_ status: OSStatus) -> String {
  let message = (SecCopyErrorMessageString(status, nil) as String?) ?? "unknown"
  return "\(status) (\(message))"
}

@discardableResult
func report(_ label: String, _ status: OSStatus) -> OSStatus {
  print("\(label): \(describe(status))")
  return status
}

func usage(_ message: String) -> Never {
  FileHandle.standardError.write(Data("\(message)\n".utf8))
  exit(2)
}

var name: String?
do {
  var args = CommandLine.arguments.dropFirst()
  while let arg = args.popFirst() {
    switch arg {
    case "--name": name = args.popFirst()
    default: usage("unexpected argument \(arg)")
    }
  }
}
guard let name, !name.isEmpty else { usage("--name <product name> is required") }

let account = "\(name) Key"
let mainService = "\(name) Safe Storage"
let stashService = "\(name) Safe Storage Handoff"

// A prompt would name this helper and wait on the person; with interaction
// off, an item whose ACL doesn't trust it fails at once with
// errSecInteractionNotAllowed.
report("SecKeychainSetUserInteractionAllowed(false)", SecKeychainSetUserInteractionAllowed(false))

struct Item {
  let ref: SecKeychainItem
  let password: Data
}

/// The item for `service`, its password read, or nil with the status when it can't be read.
func find(_ service: String) -> (Item?, OSStatus) {
  var length: UInt32 = 0
  var bytes: UnsafeMutableRawPointer?
  var ref: SecKeychainItem?
  let status = SecKeychainFindGenericPassword(
    nil,
    UInt32(service.utf8.count), service,
    UInt32(account.utf8.count), account,
    &length, &bytes, &ref)
  report("SecKeychainFindGenericPassword(\(service))", status)
  guard status == errSecSuccess, let ref, let bytes else { return (nil, status) }
  let password = Data(bytes: bytes, count: Int(length))
  SecKeychainItemFreeContent(nil, bytes)
  return (Item(ref: ref, password: password), status)
}

/// Whether there is an item for `service`, found by its attributes alone,
/// which the keychain gives without reading the password or asking.
func exists(_ service: String) -> Bool {
  let query: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: service,
    kSecAttrAccount as String: account,
    kSecReturnAttributes as String: true,
    kSecMatchLimit as String: kSecMatchLimitOne,
    kSecUseDataProtectionKeychain as String: false,
  ]
  var result: CFTypeRef?
  let status = report("SecItemCopyMatching(\(service), attributes)", SecItemCopyMatching(query as CFDictionary, &result))
  return status == errSecSuccess
}

func add(_ service: String, label: String, password: Data, access: SecAccess?) -> OSStatus {
  var query: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: service,
    kSecAttrAccount as String: account,
    kSecAttrLabel as String: label,
    kSecValueData as String: password,
    kSecUseDataProtectionKeychain as String: false,
  ]
  if let access { query[kSecAttrAccess as String] = access }
  let status = SecItemAdd(query as CFDictionary, nil)
  report("SecItemAdd(\(service), \(access == nil ? "default access" : "the stash's apps"))", status)
  return status
}

@discardableResult
func delete(_ item: Item, _ service: String) -> OSStatus {
  report("SecKeychainItemDelete(\(service))", SecKeychainItemDelete(item.ref))
}

/// Whether the item for `service` reads back `password`.
func readsBack(_ service: String, _ password: Data) -> Bool {
  let (item, _) = find(service)
  let same = item?.password == password
  print("read back \(service): \(same ? "same password" : "not the same password")")
  return same
}

/// The apps the item's ACL lets decrypt it without asking.
func decryptTrustedApps(_ item: Item) -> [SecTrustedApplication]? {
  var access: SecAccess?
  guard report("SecKeychainItemCopyAccess", SecKeychainItemCopyAccess(item.ref, &access)) == errSecSuccess,
    let access,
    let acls = SecAccessCopyMatchingACLList(access, kSecACLAuthorizationDecrypt) as? [SecACL],
    let acl = acls.first
  else { return nil }
  var apps: CFArray?
  var description: CFString?
  var prompt = SecKeychainPromptSelector()
  guard report("SecACLCopyContents", SecACLCopyContents(acl, &apps, &description, &prompt)) == errSecSuccess,
    let trusted = apps as? [SecTrustedApplication], !trusted.isEmpty
  else { return nil }
  print("stash trusts \(trusted.count) apps")
  return trusted
}

/// Adds the main item with `password` and `access` (the default access, which
/// trusts this app, when nil) and reads it back. A main item already there is
/// a key Chromium minted meanwhile, and is deleted for the add to go again.
func putMain(_ password: Data, label: String, access: SecAccess?) -> Bool {
  for _ in 1...3 {
    let status = add(mainService, label: label, password: password, access: access)
    if status == errSecDuplicateItem {
      guard let minted = find(mainService).0 else { return false }
      if minted.password == password { return true }
      print("a main item with another password appeared; replacing it")
      guard delete(minted, mainService) == errSecSuccess else { return false }
      continue
    }
    return status == errSecSuccess && readsBack(mainService, password)
  }
  return false
}

/// Puts the main item back from the stash, when there is one.
func restoreFromStash() -> String {
  let (stash, stashStatus) = find(stashService)
  if stashStatus == errSecItemNotFound { return "nothing-to-restore" }
  guard let stash else { return "failed" }
  let (main, mainStatus) = find(mainService)
  if let main, main.password == stash.password {
    return delete(stash, stashService) == errSecSuccess ? "restored" : "failed"
  }
  if main == nil, mainStatus != errSecItemNotFound { return "failed" }
  // The main item trusts the apps the stash trusts, which are the ones the
  // handoff named. The stash's own access can't be reused for another item:
  // SecItemAdd refuses it with errSecAuthFailed.
  let access = decryptTrustedApps(stash).flatMap { apps in
    var access: SecAccess?
    report("SecAccessCreate", SecAccessCreate(mainService as CFString, apps as CFArray, &access))
    return access
  }
  guard putMain(stash.password, label: mainService, access: access)
    || (access != nil && putMain(stash.password, label: mainService, access: nil))
  else { return "failed" }
  return delete(stash, stashService) == errSecSuccess ? "restored" : "failed"
}

/// Whether this app can read the main item's password without the keychain asking.
func probeMain() -> String {
  let query: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: mainService,
    kSecAttrAccount as String: account,
    kSecReturnData as String: true,
    kSecMatchLimit as String: kSecMatchLimitOne,
    kSecUseAuthenticationUI as String: kSecUseAuthenticationUIFail,
    kSecUseDataProtectionKeychain as String: false,
  ]
  var result: CFTypeRef?
  let status = report("SecItemCopyMatching(\(mainService), data, no UI)", SecItemCopyMatching(query as CFDictionary, &result))
  switch status {
  case errSecSuccess: return "readable"
  case errSecItemNotFound: return "missing"
  // An ACL that doesn't trust this app, or a locked keychain: either way
  // the app's own read would ask.
  case errSecInteractionNotAllowed, errSecAuthFailed: return "asks"
  default: return "failed"
  }
}

/// The app bundle this helper sits in (`Contents/MacOS/<helper>`).
func appBundle() -> URL {
  let helper = Bundle.main.executableURL ?? URL(fileURLWithPath: CommandLine.arguments[0])
  return helper.resolvingSymlinksInPath()
    .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
}

/// Whether `code`'s whole signature holds, resources and nested code included,
/// or "unknown" past `seconds`, so a slow disk can't hold the launch.
func signatureCheck(_ code: SecStaticCode, seconds: Double) -> String {
  var status: OSStatus?
  let done = DispatchSemaphore(value: 0)
  DispatchQueue.global().async {
    let flags = SecCSFlags(rawValue: kSecCSCheckNestedCode | kSecCSStrictValidate | kSecCSCheckAllArchitectures)
    status = SecStaticCodeCheckValidity(code, flags, nil)
    done.signal()
  }
  guard done.wait(timeout: .now() + seconds) == .success, let status else { return "unknown (timed out)" }
  return status == errSecSuccess ? "valid" : "invalid, \(describe(status))"
}

/// The requirement a trusted app was recorded with. Security.framework
/// exports it but its header is private, so it is looked up at run time.
typealias CopyRequirement = @convention(c) (SecTrustedApplication, UnsafeMutablePointer<SecRequirement?>) -> OSStatus
let copyRequirement = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "SecTrustedApplicationCopyRequirement")
  .map { unsafeBitCast($0, to: CopyRequirement.self) }

/// Why the item would ask: this app's signature as the keychain sees it, and
/// each app the item lets decrypt without asking, by the requirement it was
/// recorded with (a designated requirement holds across updates, a `cdhash`
/// only for one build) and whether this app meets it. Reads no password.
func describeTrust() {
  var staticCode: SecStaticCode?
  guard report("SecStaticCodeCreateWithPath", SecStaticCodeCreateWithPath(appBundle() as CFURL, [], &staticCode)) == errSecSuccess,
    let code = staticCode
  else { return }
  var info: CFDictionary?
  SecCodeCopySigningInformation(code, SecCSFlags(rawValue: kSecCSSigningInformation), &info)
  let signing = info as? [String: Any] ?? [:]
  let cdhash = (signing[kSecCodeInfoUnique as String] as? Data)?.map { String(format: "%02x", $0) }.joined() ?? "none"
  print("app: identifier \(signing[kSecCodeInfoIdentifier as String] as? String ?? "none"), team \(signing[kSecCodeInfoTeamIdentifier as String] as? String ?? "none"), cdhash \(cdhash)")
  print("app signature: \(signatureCheck(code, seconds: 2))")

  var ref: SecKeychainItem?
  guard report("SecKeychainFindGenericPassword(\(mainService), no data)", SecKeychainFindGenericPassword(
    nil, UInt32(mainService.utf8.count), mainService, UInt32(account.utf8.count), account, nil, nil, &ref)) == errSecSuccess,
    let ref
  else { return }
  var accessRef: SecAccess?
  guard report("SecKeychainItemCopyAccess", SecKeychainItemCopyAccess(ref, &accessRef)) == errSecSuccess, let access = accessRef else { return }
  for acl in SecAccessCopyMatchingACLList(access, kSecACLAuthorizationDecrypt) as? [SecACL] ?? [] {
    var apps: CFArray?
    var description: CFString?
    var prompt = SecKeychainPromptSelector()
    guard SecACLCopyContents(acl, &apps, &description, &prompt) == errSecSuccess else { continue }
    guard let trusted = apps as? [SecTrustedApplication] else {
      print("trusted: any app")
      continue
    }
    for app in trusted {
      var data: CFData?
      SecTrustedApplicationCopyData(app, &data)
      let path = (data as Data?).map { String(decoding: $0.prefix { $0 != 0 }, as: UTF8.self) } ?? "(no path)"
      var requirement: SecRequirement?
      var text: CFString?
      guard let copyRequirement, copyRequirement(app, &requirement) == errSecSuccess, let requirement,
        SecRequirementCopyString(requirement, [], &text) == errSecSuccess, let text
      else {
        print("trusted: \(path) (requirement unreadable)")
        continue
      }
      let meets = SecStaticCodeCheckValidity(code, SecCSFlags(rawValue: kSecCSDoNotValidateResources), requirement) == errSecSuccess
      print("trusted: \(path), \(meets ? "matches this app" : "doesn't match"): \(text)")
    }
  }
  for acl in SecAccessCopyMatchingACLList(access, kSecACLAuthorizationPartitionID) as? [SecACL] ?? [] {
    var apps: CFArray?
    var description: CFString?
    var prompt = SecKeychainPromptSelector()
    guard SecACLCopyContents(acl, &apps, &description, &prompt) == errSecSuccess, let description else { continue }
    // The description is a property list, hex-encoded.
    let hex = Array(String(description).utf8)
    let bytes = stride(from: 0, to: hex.count - 1, by: 2).compactMap { UInt8(String(decoding: hex[$0...$0 + 1], as: UTF8.self), radix: 16) }
    let plist = try? PropertyListSerialization.propertyList(from: Data(bytes), format: nil) as? [String: Any]
    let partitions = plist?["Partitions"] as? [String]
    print("partitions: \(partitions?.joined(separator: ", ") ?? String(description))")
  }
}

// A stash is rare, so the usual launch checks for one by its attributes
// alone, and only reads it when it is there.
let restored = exists(stashService) ? restoreFromStash() : "nothing-to-restore"
print("restore: \(restored)")
let item = probeMain()
print("item: \(item)")
if item == "asks" { describeTrust() }
exit(0)

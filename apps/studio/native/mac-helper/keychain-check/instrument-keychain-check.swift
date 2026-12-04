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
// failed. Exits 0; bad arguments exit 2.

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

// A stash is rare, so the usual launch checks for one by its attributes
// alone, and only reads it when it is there.
let restored = exists(stashService) ? restoreFromStash() : "nothing-to-restore"
print("restore: \(restored)")
print("item: \(probeMain())")
exit(0)

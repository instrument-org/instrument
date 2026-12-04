// instrument-keychain-handoff: lets the new Instrument (3.0, bundle identifier
// com.oldhabit.instrument) read the login-keychain item where Chromium keeps
// the password behind safeStorage and the encrypted cookies, without asking.
//
//   instrument-keychain-handoff --name <product name> <new app>
//   instrument-keychain-handoff --name <product name> --restore
//
// The item is service "<name> Safe Storage", account "<name> Key", and its ACL
// trusts only the app that made it. Changing that ACL in place asks the person
// for their keychain password, so the handoff reads the password, deletes the
// item and adds it again with an access trusting this app and the new one.
// Before the delete the password goes into a stash item, "<name> Safe Storage
// Handoff", which is deleted only once the new item reads back the same
// password. Whenever a stash is found, it is the password: `--restore` and
// every handoff first put the main item back from it.
//
// Chromium mints a new key when it finds no "<name> Key" item (moving an
// item under the bare account "<name>" into it first, when there is one), so
// nothing runs between the delete and the add, and a main item found where
// one is about to be added is a key minted meanwhile: it is replaced with the
// stash's password. The item under the bare account is never touched.
//
// Only the file-based login keychain is used, through the legacy SecKeychain
// calls and SecItem calls that name it; SecAccess exists only there. When an
// item can't be read (a locked keychain, one whose password is out of sync
// with the login password), nothing is changed and the result is failed.
//
// It reads the item only because the keychain takes it for the app: it is
// signed with the app's own identifier and team (electron-builder/mac-sign.ts)
// and runs as the app's child, in the person's login session. It trusts a new
// app only when that app is signed with com.oldhabit.instrument by this
// helper's own team.
//
// Prints one line per keychain call with its OSStatus, and last a `result:`
// line: handed-over, nothing-to-hand-over, restored, nothing-to-restore or
// failed. Exits 0 for all but failed, which exits 1; bad arguments exit 2.

import Foundation
import Security

/// The bundle identifier a new app has to be signed with to be trusted.
let successorIdentifier = "com.oldhabit.instrument"

func describe(_ status: OSStatus) -> String {
  let message = (SecCopyErrorMessageString(status, nil) as String?) ?? "unknown"
  return "\(status) (\(message))"
}

@discardableResult
func report(_ label: String, _ status: OSStatus) -> OSStatus {
  print("\(label): \(describe(status))")
  return status
}

func finish(_ result: String) -> Never {
  print("result: \(result)")
  exit(result == "failed" ? 1 : 0)
}

func usage(_ message: String) -> Never {
  FileHandle.standardError.write(Data("\(message)\n".utf8))
  exit(2)
}

var name: String?
var newApp: String?
var restoreOnly = false
do {
  var args = CommandLine.arguments.dropFirst()
  while let arg = args.popFirst() {
    switch arg {
    case "--name": name = args.popFirst()
    case "--restore": restoreOnly = true
    default:
      if arg.hasPrefix("--") || newApp != nil { usage("unexpected argument \(arg)") }
      newApp = arg
    }
  }
}
guard let name, !name.isEmpty else { usage("--name <product name> is required") }
guard restoreOnly || newApp != nil else { usage("pass the new app's path, or --restore") }

let account = "\(name) Key"
let mainService = "\(name) Safe Storage"
let stashService = "\(name) Safe Storage Handoff"

// A prompt would name this helper and wait on the person; with interaction
// off, an item whose ACL doesn't trust it (one a development build made, say)
// fails at once with errSecInteractionNotAllowed.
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

/// The attributes of the item for `service` and `itemAccount`, read without its password.
func attributes(_ service: String, account itemAccount: String = account) -> [String: Any]? {
  let query: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: service,
    kSecAttrAccount as String: itemAccount,
    kSecReturnAttributes as String: true,
    kSecMatchLimit as String: kSecMatchLimitOne,
    kSecUseDataProtectionKeychain as String: false,
  ]
  var result: CFTypeRef?
  guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
    let attributes = result as? [String: Any]
  else { return nil }
  return attributes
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
  report("SecItemAdd(\(service), \(access == nil ? "default access" : "this app and the new one"))", status)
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

/// The app this helper is inside: Contents/MacOS/<helper> in <app>.app.
func enclosingApp() -> String? {
  let app = URL(fileURLWithPath: CommandLine.arguments[0]).resolvingSymlinksInPath()
    .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
  return app.pathExtension == "app" ? app.path : nil
}

/// The team that signed this helper.
func ownTeam() -> String? {
  var code: SecCode?
  var staticCode: SecStaticCode?
  var info: CFDictionary?
  guard SecCodeCopySelf([], &code) == errSecSuccess, let code,
    SecCodeCopyStaticCode(code, [], &staticCode) == errSecSuccess, let staticCode,
    SecCodeCopySigningInformation(staticCode, SecCSFlags(rawValue: kSecCSSigningInformation), &info)
      == errSecSuccess,
    let info = info as? [String: Any]
  else { return nil }
  return info[kSecCodeInfoTeamIdentifier as String] as? String
}

/// Whether the app at `path` is signed with the successor's identifier by `team`.
func isSuccessor(_ path: String, team: String) -> Bool {
  let text = "identifier \"\(successorIdentifier)\" and anchor apple generic and certificate leaf[subject.OU] = \"\(team)\""
  var requirement: SecRequirement?
  var code: SecStaticCode?
  guard report("SecRequirementCreateWithString", SecRequirementCreateWithString(text as CFString, [], &requirement)) == errSecSuccess,
    let requirement,
    report("SecStaticCodeCreateWithPath(\(path))", SecStaticCodeCreateWithPath(URL(fileURLWithPath: path) as CFURL, [], &code)) == errSecSuccess,
    let code
  else { return false }
  // The installer verified the whole bundle; this only establishes who signed it.
  let flags = SecCSFlags(rawValue: kSecCSDoNotValidateResources)
  return report("SecStaticCodeCheckValidity(\(successorIdentifier), team \(team))", SecStaticCodeCheckValidity(code, flags, requirement)) == errSecSuccess
}

func trustedApp(_ path: String) -> SecTrustedApplication? {
  var app: SecTrustedApplication?
  report("SecTrustedApplicationCreateFromPath(\(path))", SecTrustedApplicationCreateFromPath(path, &app))
  return app
}

/// An access trusting the apps at `paths` to read the item without asking.
func access(trusting paths: [String], description: String) -> SecAccess? {
  let apps = paths.compactMap(trustedApp)
  guard apps.count == paths.count else { return nil }
  var access: SecAccess?
  report("SecAccessCreate", SecAccessCreate(description as CFString, apps as CFArray, &access))
  return access
}

if attributes(mainService, account: name) != nil {
  print("an item under the bare account \"\(name)\" is there; left alone")
}

let restored = restoreFromStash()
if restoreOnly || restored == "failed" { finish(restored) }

guard let newApp, let oldApp = enclosingApp() else {
  print("this helper isn't inside an app bundle")
  finish("failed")
}
guard let team = ownTeam() else {
  print("this helper isn't signed by a team")
  finish("failed")
}
guard isSuccessor(newApp, team: team) else { finish("failed") }

let (found, foundStatus) = find(mainService)
guard let original = found else {
  finish(foundStatus == errSecItemNotFound ? "nothing-to-hand-over" : "failed")
}
let originalLabel = attributes(mainService)?[kSecAttrLabel as String] as? String ?? mainService

guard let stashAccess = access(trusting: [oldApp, newApp], description: stashService),
  add(stashService, label: stashService, password: original.password, access: stashAccess) == errSecSuccess
else { finish("failed") }
guard readsBack(stashService, original.password) else {
  if let stash = find(stashService).0 { delete(stash, stashService) }
  finish("failed")
}

guard let mainAccess = access(trusting: [oldApp, newApp], description: mainService),
  delete(original, mainService) == errSecSuccess
else {
  if let stash = find(stashService).0 { delete(stash, stashService) }
  finish("failed")
}

#if CRASH_AFTER_DELETE
  // For testing the stash: stops where a crash would leave no main item.
  print("stopping after the delete (CRASH_AFTER_DELETE)")
  exit(3)
#endif
#if MINT_AFTER_DELETE
  // For testing the add: a key as Chromium would mint it, between the delete and the add.
  _ = add(mainService, label: mainService, password: Data("minted meanwhile".utf8), access: nil)
#endif

// The original access trusted this app, as the default access does.
guard putMain(original.password, label: originalLabel, access: mainAccess) else {
  if putMain(original.password, label: originalLabel, access: nil), let stash = find(stashService).0 {
    delete(stash, stashService)
  }
  finish("failed")
}
guard let stash = find(stashService).0, delete(stash, stashService) == errSecSuccess
else { finish("failed") }
finish("handed-over")

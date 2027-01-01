import Contacts
import CoreServices
import EventKit
import Foundation

// Calendar, Reminders, Contacts, Photos, Music and Maps through Apple's own frameworks, and the
// Mac's sound devices and displays through the system's. Every
// answer is one line of JSON on stdout; a failure is a sentence on stderr
// and a non-zero exit.
//
//   instrument-mac contacts [--search <words>] [--limit <n>]
//   instrument-mac add-contact|update-contact [--id <id>] [--given-name <n>] [--family-name <n>] [--nickname <n>] [--organization <o>] [--job-title <t>] [--emails <json>] [--phones <json>] [--birthday <date>]
//   instrument-mac delete-contact --id <id>
//   instrument-mac groups
//   instrument-mac add-to-group|remove-from-group --group <name> --ids <id,id>
//   instrument-mac access calendars|reminders|contacts|photos|music [--request]
//   instrument-mac calendars
//   instrument-mac lists
//   instrument-mac events [--from <date>] [--to <date>] [--calendar <name>] [--search <words>] [--limit <n>]
//   instrument-mac reminders [--list <name>] [--due-before <date>] [--due-after <date>] [--all] [--search <words>] [--tag <name>] [--urgent] [--flagged] [--limit <n>]
//   instrument-mac add-list --name <n> [--account <a>]
//   instrument-mac rename-list --list <name> --name <n>
//   instrument-mac delete-list --list <name>
//   instrument-mac add-event --title <t> --start <date> [--end <date>] [--calendar <name>] [--location <l>] [--notes <n>] [--repeat <RRULE>]
//   instrument-mac add-reminder --title <t> [--list <name>] [--due <date>] [--priority none|low|medium|high] [--notes <n>] [<detail>...]
//   instrument-mac update-event --id <id> [--title <t>] [--start <date>] [--end <date>] [--all-day true|false] [--calendar <name>] [--location <l>] [--notes <n>] [--repeat <RRULE>] [--span this|future]
//   instrument-mac delete-event --id <id> [--span this|future]
//   instrument-mac complete-reminder --id <id> [--undo]
//   instrument-mac update-reminder --id <id> [--title <t>] [--list <name>] [--due <date>] [--priority none|low|medium|high] [--notes <n>] [--remove-images] [<detail>...]
//   instrument-mac delete-reminder --id <id>
//   instrument-mac albums
//   instrument-mac photos [--from <date>] [--to <date>] [--album <id or name>] [--favorites] [--kind photo|video] [--ids <id,id>] [--words <words>] [--oldest] [--limit <n>]
//   instrument-mac sort-photos [the options photos takes]
//   instrument-mac export --to <folder> --ids <id,id> [--size small|large|original]
//   instrument-mac make-album --name <n>
//   instrument-mac add-to-album|remove-from-album --album <id or name> --ids <id,id>
//   instrument-mac import --files <path, one per line> [--album <id or name>]
//   instrument-mac set-favorite --ids <id,id> [--favorite true|false]
//   instrument-mac delete-photos --ids <id,id>
//   instrument-mac photo-pictures --ids <id,id> --longest <pixels> [--download]
//   instrument-mac playlists
//   instrument-mac songs [--search <words>] [--artist <a>] [--album <a>] [--genre <g>] [--kind <k>] [--playlist <id or name>] [--sort added|played|plays] [--limit <n>]
//   instrument-mac places --near <place> [--search <words>] [--categories <c,c>] [--within <meters>] [--limit <n>]
//   instrument-mac place --place <place>
//   instrument-mac directions --from <place> --to <place> [--mode driving|walking|cycling|transit] [--depart <time>|--arrive <time>] [--avoid tolls,highways] [--alternatives] [--steps]
//   instrument-mac travel-times --from <json> --to <json> [--mode <m>] [--depart <time>|--arrive <time>] [--avoid tolls,highways]
//   instrument-mac map --places <json> --folder <folder> [--mode <m>] [--satellite] [--traffic]
//   instrument-mac look-around --place <place> --folder <folder>
//   instrument-mac icloud-folders
//   instrument-mac finder-favorites
//   instrument-mac sort-files --folders <path, one per line>
//   instrument-mac pick-photos --to <folder> [--title <t>]
//   instrument-mac print --file <pdf or picture> [--title <t>] [--fit]
//   instrument-mac sound-devices --direction output|input
//   instrument-mac set-sound-device --direction output|input --uid <uid>
//   instrument-mac displays
//   instrument-mac try-displays (--width <n> --height <n> --pixel-width <n> --hz <n> | --arrangement mirror|extend) --app <pid> --seconds <n>
//
// A reminder's <detail>s are --urgent true|false, --flagged true|false,
// --tags <one per line>, --url <link>, --images <path, one per line>,
// --early <15m|2h|1d|1w|1mo>, --repeat <RRULE>, --location <json {address,
// when: arriving|leaving, radius}>, --parent <id> and --section <name>.
//
// A <place> is a Place ID, "<latitude>,<longitude>", an address, or a name
// with its city. A <time> is a date and time as below, at the place it is
// about where it has no offset.
//
// A date is today, tomorrow, yesterday, 2026-10-06, or 2026-10-06T14:30
// (local time), with an optional Z or offset. A calendar or list is named
// by its title or its id; when two accounts share a title, --account says
// which, and the id tells apart two in one account. An empty value clears a
// field a change command is given.

struct Failure: Error {
  let message: String
  let code: Int32
}

/// Where the answer goes. Apple's frameworks print there too (MapKit, drawing
/// some areas), so what anything else prints goes to stderr.
let answerOutput = FileHandle(fileDescriptor: dup(STDOUT_FILENO))
dup2(STDERR_FILENO, STDOUT_FILENO)

let store = EKEventStore()
let contactStore = CNContactStore()

func fail(_ message: String, _ code: Int32 = 1) -> Never {
  FileHandle.standardError.write(Data((message + "\n").utf8))
  exit(code)
}

func emit(_ value: Any) {
  guard
    let data = try? JSONSerialization.data(
      withJSONObject: value, options: [.sortedKeys, .withoutEscapingSlashes])
  else { fail("could not encode the answer") }
  answerOutput.write(data)
  answerOutput.write(Data("\n".utf8))
}

/// Asks once, the first time; after that answers from what the user chose.
func requireAccess(to entity: EKEntityType) async {
  let what = entity == .event ? "Calendars" : "Reminders"
  switch EKEventStore.authorizationStatus(for: entity) {
  case .fullAccess, .authorized:
    return
  case .denied, .restricted:
    fail(
      "Instrument is not allowed to use your \(what.lowercased()). The user can allow it under System Settings, Privacy & Security, \(what).",
      2)
  default:
    do {
      let granted =
        entity == .event
        ? try await store.requestFullAccessToEvents()
        : try await store.requestFullAccessToReminders()
      if !granted {
        fail(
          "The user declined access to their \(what.lowercased()). Only they can change it, under System Settings, Privacy & Security, \(what).",
          2)
      }
    } catch {
      fail("Could not ask for access to \(what.lowercased()): \(error.localizedDescription)")
    }
  }
}

/// Asks once, the first time; after that answers from what the user chose.
func requireContactsAccess() async {
  switch CNContactStore.authorizationStatus(for: .contacts) {
  case .authorized:
    return
  case .denied, .restricted:
    fail(
      "Instrument is not allowed to use your contacts. The user can allow it under System Settings, Privacy & Security, Contacts.",
      2)
  default:
    do {
      if !(try await contactStore.requestAccess(for: .contacts)) {
        fail(
          "The user declined access to their contacts. Only they can change it, under System Settings, Privacy & Security, Contacts.",
          2)
      }
    } catch {
      fail("Could not ask for access to contacts: \(error.localizedDescription)")
    }
  }
}

/// A labeled phone or email as a person reads it: "mobile", "work".
func labeled<T>(_ values: [CNLabeledValue<T>], _ text: (T) -> String) -> [[String: String]] {
  values.map { value in
    [
      "label": value.label.map { CNLabeledValue<T>.localizedString(forLabel: $0) } ?? "",
      "value": text(value.value),
    ]
  }
}

func parseDate(_ text: String, endOfDay: Bool = false) -> Date {
  let calendar = Calendar.current
  let today = calendar.startOfDay(for: Date())
  let named: [String: Int] = ["yesterday": -1, "today": 0, "tomorrow": 1]
  if let offset = named[text.lowercased()] {
    let day = calendar.date(byAdding: .day, value: offset, to: today)!
    return endOfDay ? calendar.date(byAdding: .day, value: 1, to: day)! : day
  }
  let dayOnly = DateFormatter()
  dayOnly.locale = Locale(identifier: "en_US_POSIX")
  dayOnly.dateFormat = "yyyy-MM-dd"
  if let day = dayOnly.date(from: text) {
    return endOfDay ? calendar.date(byAdding: .day, value: 1, to: day)! : day
  }
  let formatter = DateFormatter()
  formatter.locale = Locale(identifier: "en_US_POSIX")
  // XXXXX reads Z, +02:00 and +0200; the forms without it are local time.
  for format in [
    "yyyy-MM-dd'T'HH:mm:ss.SSSXXXXX", "yyyy-MM-dd'T'HH:mm:ssXXXXX", "yyyy-MM-dd'T'HH:mmXXXXX",
    "yyyy-MM-dd'T'HH:mm:ss", "yyyy-MM-dd'T'HH:mm", "yyyy-MM-dd HH:mm",
  ] {
    formatter.dateFormat = format
    if let date = formatter.date(from: text) { return date }
  }
  fail(
    "\(text) is not a date this reads: today, tomorrow, yesterday, 2026-10-06, or 2026-10-06T14:30.")
}

/// The bounds of a range, the last day included, each nil when not given.
/// Bounds nothing can fall between are refused, since an empty answer would
/// read as there being nothing.
func dateRange(from start: String, to end: String) -> (from: Date?, to: Date?) {
  let from = given[start].map { parseDate($0) }
  let to = given[end].map { parseDate($0, endOfDay: true) }
  if let from, let to, to <= from {
    fail(
      "--\(end) \(given[end] ?? "") is not after --\(start) \(given[start] ?? ""), so nothing can fall between them.")
  }
  return (from, to)
}

func iso(_ date: Date?) -> Any {
  guard let date else { return NSNull() }
  let formatter = ISO8601DateFormatter()
  formatter.timeZone = TimeZone.current
  formatter.formatOptions = [.withInternetDateTime]
  return formatter.string(from: date)
}

/// `--name value` pairs and bare `--flag`s, after the command.
func options(_ args: ArraySlice<String>) -> [String: String] {
  var found: [String: String] = [:]
  var index = args.startIndex
  while index < args.endIndex {
    let arg = args[index]
    guard arg.hasPrefix("--") else { fail("\(arg) is not an option; each takes --name value.") }
    let name = String(arg.dropFirst(2))
    let next = args.index(after: index)
    if next < args.endIndex, !args[next].hasPrefix("--") {
      found[name] = args[next]
      index = args.index(after: next)
    } else {
      found[name] = ""
      index = next
    }
  }
  return found
}

func calendarNamed(
  _ name: String?, account: String?, for entity: EKEntityType, writing: Bool = false
) -> EKCalendar? {
  guard let name else { return nil }
  let all = store.calendars(for: entity)
  let kind = entity == .event ? "calendar" : "list"
  let named =
    all.first { $0.calendarIdentifier == name }.map { [$0] }
    ?? all.filter {
      $0.title.caseInsensitiveCompare(name) == .orderedSame
        && (account == nil || $0.source.title.caseInsensitiveCompare(account!) == .orderedSame)
    }
  guard let match = named.first else {
    let names = all.map { "\($0.title) (\($0.source.title))" }.joined(separator: ", ")
    fail("There is no \(kind) named \(name)\(account.map { " in \($0)" } ?? ""). There are: \(names).")
  }
  if named.count > 1 {
    let ids = named.map { "\($0.calendarIdentifier) (\($0.source.title))" }
      .joined(separator: ", ")
    fail("More than one \(kind) is named \(name); pass its id instead: \(ids).")
  }
  // A subscribed or shared calendar takes no additions, and saving into one
  // fails with an error that does not say so.
  if writing && !match.allowsContentModifications {
    fail("The \(kind) \(name) (\(match.source.title)) is read-only; add to another.")
  }
  return match
}

/// Text with case and accents folded away and curly quotes made straight,
/// as both sides of a search are compared.
func folded(_ text: String) -> String {
  text.folding(options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: nil)
    .replacingOccurrences(of: "[\u{2018}\u{2019}]", with: "'", options: .regularExpression)
    .replacingOccurrences(of: "[\u{201C}\u{201D}]", with: "\"", options: .regularExpression)
}

/// Whether any of the texts holds every word of the search, case and
/// accents aside.
func matches(_ search: String?, _ texts: [String?]) -> Bool {
  guard let search, !search.isEmpty else { return true }
  let haystack = folded(texts.compactMap { $0 }.joined(separator: " "))
  return folded(search).split(separator: " ").allSatisfy { haystack.contains($0) }
}

func limited<T>(_ items: [T]) -> [T] {
  guard let raw = given["limit"] else { return items }
  guard let limit = Int(raw), limit > 0 else { fail("--limit takes a positive number.") }
  return Array(items.prefix(limit))
}

@MainActor func fetchReminders(_ predicate: NSPredicate) async -> [EKReminder] {
  await withCheckedContinuation { continuation in
    store.fetchReminders(matching: predicate) { continuation.resume(returning: $0 ?? []) }
  }
}

let args = CommandLine.arguments.dropFirst()
guard let command = args.first else {
  fail("Usage: instrument-mac calendars | lists | events | reminders | add-event | add-reminder")
}
// `access` names its kind outright; every other command takes --name value.
let given = command == "access" ? [:] : options(args.dropFirst())

switch command {
// Calendars and reminder lists are listed apart, so a question about one
// asks macOS only for that one.
case "calendars":
  await requireAccess(to: .event)
  emit(store.calendars(for: .event).map(listAnswer))

case "lists":
  await requireAccess(to: .reminder)
  emit(
    store.calendars(for: .reminder).map { list in
      var answer = listAnswer(list)
      if let sections = try? reminderKit?.sections(ofList: list.calendarIdentifier),
        !sections.isEmpty
      {
        answer["sections"] = sections
      }
      return answer
    })

case "add-list":
  await requireAccess(to: .reminder)
  emit(addListAnswer())

case "rename-list":
  await requireAccess(to: .reminder)
  emit(renameListAnswer())

case "delete-list":
  await requireAccess(to: .reminder)
  emit(await deleteListAnswer())

case "events":
  let range = dateRange(from: "from", to: "to")
  let from = range.from ?? parseDate("today")
  let to = range.to ?? parseDate(given["from"] ?? "today", endOfDay: true)
  if to <= from { fail("The range ends before it starts; give --from and --to.") }
  // One query spans at most four years; past that EventKit quietly answers
  // with less.
  if to.timeIntervalSince(from) > 4 * 365 * 24 * 3600 {
    fail("A range of more than four years is more than one query answers; narrow --from and --to.")
  }
  await requireAccess(to: .event)
  let calendars = calendarNamed(given["calendar"], account: given["account"], for: .event).map {
    [$0]
  }
  let predicate = store.predicateForEvents(withStart: from, end: to, calendars: calendars)
  // The predicate takes both ends, so an event starting on the end itself,
  // at midnight, belongs to the next range and is left to it.
  let found = store.events(matching: predicate).filter {
    $0.calendar != nil && $0.startDate < to
      && matches(given["search"], [$0.title, $0.location, $0.notes])
  }
  emit(limited(found.sorted { $0.startDate < $1.startDate }).map(eventAnswer))

case "reminders":
  let (after, before) = dateRange(from: "due-after", to: "due-before")
  await requireAccess(to: .reminder)
  let lists = calendarNamed(given["list"], account: given["account"], for: .reminder).map {
    [$0]
  }
  let all = given["all"] != nil
  let predicate =
    all
    ? store.predicateForReminders(in: lists)
    : store.predicateForIncompleteReminders(
      withDueDateStarting: after.map(gregorian.startOfDay), ending: before, calendars: lists)
  func due(_ reminder: EKReminder) -> Date? {
    reminder.dueDateComponents.flatMap { gregorian.date(from: $0) }
  }
  // The predicate for every reminder takes no due range, and the other one's
  // starts with the whole first day, so the range is applied here: a bound
  // leaves out undated ones, and one due on a day with no time is due until
  // that day ends.
  let found = await fetchReminders(predicate).filter { reminder in
    guard reminder.calendar != nil, matches(given["search"], [reminder.title, reminder.notes])
    else { return false }
    guard after != nil || before != nil else { return true }
    guard let at = due(reminder) else { return false }
    let from = reminder.dueDateComponents?.hour == nil ? after.map(gregorian.startOfDay) : after
    return (from.map { at >= $0 } ?? true) && (before.map { at < $0 } ?? true)
  }
  // EventKit fetches in no order; soonest due first, undated last, so a
  // limit keeps the soonest. Reminders with the same due, or none, are in
  // the order they were added.
  let sorted = found.sorted { one, other in
    switch (due(one), due(other)) {
    case let (a?, b?) where a != b: return a < b
    case (_?, nil): return true
    case (nil, _?): return false
    default:
      let added = (one.creationDate ?? .distantPast, other.creationDate ?? .distantPast)
      if added.0 != added.1 { return added.0 < added.1 }
      return (one.title ?? "").localizedStandardCompare(other.title ?? "") == .orderedAscending
    }
  }
  // Filtering by what only ReminderKit knows reads it for every reminder
  // found; otherwise it is read for the ones answered.
  let tag = given["tag"].map { $0.hasPrefix("#") ? String($0.dropFirst()) : $0 }
  let filtered = tag != nil || given["urgent"] != nil || given["flagged"] != nil
  let kit = kitDetails(filtered ? sorted : limited(sorted))
  if filtered && kit == nil {
    fail("Could not read which reminders are urgent, flagged or tagged; list them without that.")
  }
  let chosen = sorted.filter { reminder in
    guard filtered else { return true }
    let details = kit?[reminder.calendarItemIdentifier] ?? [:]
    let tags = details["tags"] as? [String] ?? []
    return (tag.map { name in tags.contains { $0.caseInsensitiveCompare(name) == .orderedSame } }
      ?? true) && (given["urgent"] == nil || details["urgent"] != nil)
      && (given["flagged"] == nil || details["flagged"] != nil)
  }
  emit(limited(chosen).map { reminderAnswer($0, kit?[$0.calendarItemIdentifier]) })

case "add-event":
  await requireAccess(to: .event)
  emit(addEventAnswer())

case "update-event":
  await requireAccess(to: .event)
  emit(updateEventAnswer())

case "delete-event":
  await requireAccess(to: .event)
  emit(deleteEventAnswer())

case "add-reminder":
  await requireAccess(to: .reminder)
  emit(await addReminderAnswer())

case "complete-reminder":
  await requireAccess(to: .reminder)
  emit(completeReminderAnswer())

case "update-reminder":
  await requireAccess(to: .reminder)
  emit(await updateReminderAnswer())

case "delete-reminder":
  await requireAccess(to: .reminder)
  emit(deleteReminderAnswer())

case "access":
  // Where the user stands on one kind of data, for a page that asks ahead
  // of the first task; --request raises the system's prompt when nobody has
  // answered it yet.
  let kind = args.dropFirst().first ?? ""
  let request = args.contains("--request")
  func named(_ granted: Bool) -> String { granted ? "allowed" : "denied" }
  switch kind {
  case "calendars", "reminders":
    let entity: EKEntityType = kind == "calendars" ? .event : .reminder
    var status = EKEventStore.authorizationStatus(for: entity)
    if request && status == .notDetermined {
      let granted =
        (try? await (entity == .event
          ? store.requestFullAccessToEvents() : store.requestFullAccessToReminders())) ?? false
      status = granted ? .fullAccess : .denied
    }
    // A switch, not a table: .authorized is the old name of .fullAccess, and
    // a dictionary literal holding both traps on the duplicate key.
    let name: String
    switch status {
    case .fullAccess: name = "allowed"
    case .writeOnly: name = "write-only"
    case .denied: name = "denied"
    case .restricted: name = "restricted"
    case .notDetermined: name = "not-asked"
    @unknown default: name = "unknown"
    }
    emit(["kind": kind, "status": name])
  case "contacts":
    var status = CNContactStore.authorizationStatus(for: .contacts)
    if request && status == .notDetermined {
      let granted = (try? await contactStore.requestAccess(for: .contacts)) ?? false
      status = granted ? .authorized : .denied
    }
    let names: [CNAuthorizationStatus: String] = [
      .authorized: "allowed", .denied: "denied", .restricted: "restricted",
      .notDetermined: "not-asked",
    ]
    emit(["kind": kind, "status": names[status] ?? "unknown"])
  case "photos":
    emit(["kind": kind, "status": await photosAccess(request: request)])
  case "music":
    emit(["kind": kind, "status": await musicAccess(request: request)])
  default:
    fail("access takes calendars, reminders, contacts, photos, or music.")
  }

case "contacts":
  await requireContactsAccess()
  var found: [CNContact] = []
  do {
    try contactStore.enumerateContacts(with: CNContactFetchRequest(keysToFetch: contactKeys)) {
      contact, _ in
      let texts: [String?] =
        [
          contact.givenName, contact.familyName, contact.nickname, contact.organizationName,
          contact.jobTitle,
        ] + contact.emailAddresses.map { String($0.value) }
      let phones = contact.phoneNumbers.map { $0.value.stringValue }
      if contactMatches(given["search"], texts + phones, phones: phones) { found.append(contact) }
    }
  } catch {
    fail("Could not read contacts: \(error.localizedDescription)")
  }
  emit(limited(found).map(contactAnswer))

case "add-contact":
  await requireContactsAccess()
  emit(addContactAnswer())

case "update-contact":
  await requireContactsAccess()
  emit(updateContactAnswer())

case "delete-contact":
  await requireContactsAccess()
  emit(deleteContactAnswer())

case "groups":
  await requireContactsAccess()
  emit(allGroups().map(groupAnswer))

case "add-to-group", "remove-from-group":
  await requireContactsAccess()
  emit(groupMembersAnswer(adding: command == "add-to-group"))

case "albums":
  await requirePhotosAccess()
  emit(albumsAnswer())

case "photos":
  await requirePhotosAccess()
  emit(limited(fetchedAssets()).map(assetAnswer))

case "export":
  await requirePhotosAccess()
  emit(await exportAnswer())

case "sort-photos":
  requireSorting()
  await requirePhotosAccess()
  emit(await sortPhotosAnswer())

case "sort-files":
  requireSorting()
  emit(await sortFilesAnswer())

case "make-album":
  await requirePhotosAccess()
  emit(await makeAlbumAnswer())

case "add-to-album", "remove-from-album":
  await requirePhotosAccess()
  emit(await albumChangeAnswer(adding: command == "add-to-album"))

case "import":
  await requirePhotosAccess()
  emit(await importAnswer())

case "set-favorite":
  await requirePhotosAccess()
  emit(await favoriteAnswer())

case "photo-pictures": await sendPhotoPictures()

case "delete-photos":
  await requirePhotosAccess()
  emit(await deletePhotosAnswer())

case "playlists":
  await requireMusicAccess()
  emit(playlistsAnswer())

case "songs":
  await requireMusicAccess()
  emit(songsAnswer())

case "places": emit(await placesAnswer())
case "place": emit(await placeNamedAnswer())
case "directions": emit(await directionsAnswer())
case "travel-times": emit(await travelTimesAnswer())
case "map": emit(await mapAnswer())
case "look-around": emit(await lookAroundAnswer())

// The app folders the Finder shows at the top of iCloud Drive: every app's
// container the system has not flagged hidden, by the app's own name, at its
// Documents folder, which is what the Finder opens. Reading the containers
// takes the iCloud Drive permission, and the first try is what asks for it.
case "icloud-folders":
  let containers = URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent(
    "Library/Mobile Documents")
  let keys: Set<URLResourceKey> = [.isHiddenKey, .localizedNameKey]
  let documentsOf = { (container: URL) -> String? in
    let documents = container.appendingPathComponent("Documents")
    var isFolder: ObjCBool = false
    return FileManager.default.fileExists(atPath: documents.path, isDirectory: &isFolder)
      && isFolder.boolValue ? documents.path : nil
  }
  if let found = try? FileManager.default.contentsOfDirectory(
    at: containers, includingPropertiesForKeys: Array(keys))
  {
    emit([
      "access": "granted",
      "folders": found.compactMap { container -> [String: Any]? in
        guard container.lastPathComponent != "com~apple~CloudDocs",
          let values = try? container.resourceValues(forKeys: keys),
          values.isHidden == false, let name = values.localizedName,
          let documents = documentsOf(container)
        else { return nil }
        return ["name": name, "path": documents]
      },
    ])
  } else {
    emit(["access": "refused", "folders": [] as [Any]])
  }

// The folders under Favorites in the Finder's sidebar, in its order. The
// shared file list hands them over without a permission, where the file it
// keeps them in is guarded. Rows that are not a folder on disk (AirDrop,
// Recents, a server) are left out.
case "finder-favorites":
  guard
    let list = LSSharedFileListCreate(
      nil, kLSSharedFileListFavoriteItems.takeUnretainedValue(), nil)?
      .takeRetainedValue(),
    let items = LSSharedFileListCopySnapshot(list, nil)?.takeRetainedValue()
      as? [LSSharedFileListItem]
  else { fail("the Finder's favorites could not be read") }
  emit([
    "folders": items.compactMap { item -> String? in
      guard
        let url = LSSharedFileListItemCopyResolvedURL(
          item, UInt32(kLSSharedFileListNoUserInteraction | kLSSharedFileListDoNotMountVolumes),
          nil)?.takeRetainedValue() as URL?,
        url.isFileURL
      else { return nil }
      var isFolder: ObjCBool = false
      return FileManager.default.fileExists(atPath: url.path, isDirectory: &isFolder)
        && isFolder.boolValue ? url.path : nil
    }
  ])

// Apple's Photos picker, for the person to choose photos to hand over:
// copies of what they choose, written into --to. No Photos permission.
case "pick-photos":
  guard let to = given["to"], !to.isEmpty else { fail("pick-photos takes --to <folder>.") }
  pickPhotos(to: URL(fileURLWithPath: to), title: given["title"] ?? "Choose Photos")

// The system's print dialog for a PDF or picture, outside the app's process,
// which it would otherwise stop until it closes. --fit fits a PDF's pages to
// the paper as a picture's always are.
case "print":
  guard let file = given["file"], !file.isEmpty else { fail("print takes --file <path>.") }
  let url = URL(fileURLWithPath: file)
  printFile(
    url, title: given["title"] ?? url.lastPathComponent,
    fitToPaper: given["fit"] != nil || url.pathExtension.lowercased() != "pdf")

case "sound-devices", "set-sound-device":
  guard let direction = given["direction"].flatMap(SoundDirection.init) else {
    fail("\(command) takes --direction output or input.")
  }
  if command == "set-sound-device" {
    guard let uid = given["uid"] else { fail("set-sound-device takes --uid <uid>.") }
    setSoundDevice(direction, uid: uid)
  }
  emit(soundDevicesAnswer(direction))

case "displays":
  emit(displaysAnswer())

// A change to the displays that lasts only while this process runs, with a
// dialog over it, unless the person presses Keep changes. --app is the app's
// process, whose end takes the change back too.
case "try-displays":
  guard let app = given["app"].flatMap(pid_t.init), let seconds = given["seconds"].flatMap(Int.init)
  else { fail("try-displays takes --app <pid> and --seconds <n>.") }
  let steps: [DisplayStep]
  switch given["arrangement"] {
  case "mirror": steps = arrangementSteps(mirror: true)
  case "extend": steps = arrangementSteps(mirror: false)
  case .some: fail("--arrangement takes mirror or extend.")
  case nil:
    guard let width = given["width"].flatMap(Int.init),
      let height = given["height"].flatMap(Int.init),
      let pixelWidth = given["pixel-width"].flatMap(Int.init),
      let hz = given["hz"].flatMap(Double.init)
    else { fail("try-displays takes --width, --height, --pixel-width and --hz, or --arrangement.") }
    steps = [resolutionStep(width: width, height: height, pixelWidth: pixelWidth, hz: hz)]
  }
  tryDisplays(steps, app: app, seconds: seconds)

default:
  fail(
    "\(command) is not a command: calendars, lists, add-list, rename-list, delete-list, events, reminders, add-event, update-event, delete-event, add-reminder, complete-reminder, update-reminder, delete-reminder, contacts, add-contact, update-contact, delete-contact, groups, add-to-group, remove-from-group, albums, photos, photo-pictures, sort-photos, sort-files, delete-photos, export, places, place, directions, travel-times, map, look-around, icloud-folders, finder-favorites, pick-photos, print, sound-devices, set-sound-device, displays, try-displays, or access."
  )
}

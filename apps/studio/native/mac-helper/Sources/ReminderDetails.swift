import CoreLocation
import EventKit
import Foundation
import ImageIO
import ReminderKitBridge
import UniformTypeIdentifiers

// What a reminder has beyond its title, due, notes and priority. Repeats and
// places are EventKit's; the Urgent switch, the flag, tags, the link, images,
// the early reminder, subtasks and sections are ReminderKit's, through
// ReminderKitBridge, since EventKit has none of them.

let reminderKit = ReminderKitBridge.open()

/// ReminderKit's fields by the flag that sets each, as a refusal names them.
let kitFields: KeyValuePairs = [
  "urgent": "Urgent switch", "flagged": "flags", "tags": "tags", "url": "links",
  "images": "images", "early": "early reminders", "parent": "subtasks", "section": "sections",
]

/// The units of an early reminder, in ReminderKit's order.
let earlyUnits = ["m", "h", "d", "w", "mo"]

func trueOrFalse(_ name: String) -> Bool? {
  switch given[name] {
  case nil: return nil
  case "true": return true
  case "false": return false
  case let other?: fail("--\(name) takes true or false, not \(other).")
  }
}

/// ReminderKit's details by reminder id, or nil when they can't be read.
func kitDetails(_ reminders: [EKReminder]) -> [String: [String: Any]]? {
  try? reminderKit?.details(ofReminders: reminders.map(\.calendarItemIdentifier))
}

/// The details as an answer has them: only the ones the reminder has, or
/// `partial` when ReminderKit's could not be read.
func detailAnswer(_ reminder: EKReminder, _ kit: [String: Any]?) -> [String: Any] {
  var answer: [String: Any] = [:]
  if reminder.isCompleted, let at = reminder.completionDate { answer["completedAt"] = iso(at) }
  if let rule = reminder.recurrenceRules?.first { answer["repeat"] = ruleText(rule) }
  if let alarm = placeAlarm(reminder), let place = alarm.structuredLocation {
    answer["location"] = [
      "address": place.title ?? "", "radius": Int(place.radius),
      "when": alarm.proximity == .leave ? "leaving" : "arriving",
    ]
  }
  guard let kit else {
    answer["partial"] = true
    return answer
  }
  for name in ["urgent", "flagged", "tags", "urls", "parent", "section"] {
    answer[name] = kit[name]
  }
  if let files = kit["imageFiles"] as? [String] { answer["images"] = files.count }
  if let hours = kit["hourly"] as? Int { answer["repeat"] = hourlyText(hours) }
  if let early = kit["early"] as? [String: Int], let count = early["count"],
    let unit = early["unit"], earlyUnits.indices.contains(unit)
  {
    answer["early"] = "\(abs(count))\(earlyUnits[unit])"
  }
  return answer
}

/// What ReminderKit is to save for the flags given, once the reminder is in
/// `list` and due at `due`. Everything it would turn down, or save to no
/// effect, is refused here, before anything is saved.
func kitChanges(list: EKCalendar, due: DateComponents?) -> [String: Any] {
  var changes: [String: Any] = [:]
  if let urgent = trueOrFalse("urgent") {
    if urgent && dueMoment(due) == nil {
      fail(
        "An urgent reminder rings at the time it is due, and this one has no time; give --due a time."
      )
    }
    changes["urgent"] = urgent
  }
  if let flagged = trueOrFalse("flagged") { changes["flagged"] = flagged }
  if let tags = given["tags"] {
    changes["tags"] = tags.split(separator: "\n").map { raw -> String in
      let tag = raw.hasPrefix("#") ? raw.dropFirst() : raw
      if tag.isEmpty || tag.contains(where: \.isWhitespace) {
        fail("A tag is one word, with no spaces: \(raw).")
      }
      return String(tag)
    }
  }
  if let link = given["url"] {
    if !link.isEmpty {
      guard let scheme = URL(string: link)?.scheme, scheme != "file" else {
        fail("\(link) is not a link; it needs its https:// or an app's own scheme.")
      }
    }
    changes["url"] = link
  }
  if given["remove-images"] != nil { changes["removeImages"] = true }
  if let images = given["images"] {
    changes["images"] = images.split(separator: "\n").map { imageInput(String($0)) }
  }
  if let early = given["early"] {
    if !early.isEmpty && due == nil {
      fail("An early reminder counts back from the due, and this reminder has none.")
    }
    changes["early"] = early.isEmpty ? [:] : earlyInput(early)
  }
  if let parent = given["parent"] {
    if !parent.isEmpty, reminderWithId(parent).calendar != list {
      fail("A subtask is in its parent's list, and the parent is not in \(list.title).")
    }
    changes["parent"] = parent
  }
  if let section = given["section"] {
    if !section.isEmpty && !(given["parent"] ?? "").isEmpty {
      fail("A subtask has no section of its own; it shows under its parent.")
    }
    changes["section"] = section
  }
  if let hours = given["repeat"].flatMap(hourlyInterval) { changes["hourly"] = hours }
  if !changes.isEmpty { requireFeatures(of: list, for: changes) }
  return changes
}

/// An account that is not iCloud's keeps few of these fields, and an older
/// macOS has fewer of them.
func requireFeatures(of list: EKCalendar, for changes: [String: Any]) {
  guard let reminderKit else {
    fail("This version of macOS lets no other app set a reminder's \(kitFields.map(\.value).joined(separator: ", ")).")
  }
  let features: Set<String>
  do { features = try reminderKit.features(ofList: list.calendarIdentifier) } catch {
    fail("Could not read what the list \(list.title) takes: \(error.localizedDescription)")
  }
  var missing = kitFields.filter {
    (changes[$0.key] != nil || ($0.key == "images" && changes["removeImages"] != nil))
      && !features.contains($0.key)
  }.map(\.value)
  if changes["hourly"] != nil && !features.contains("hourly") { missing.append("hourly repeats") }
  if !missing.isEmpty {
    fail(
      "The list \(list.title) (\(list.source.title)) takes no \(missing.joined(separator: ", no ")): its account, or this version of macOS, does not have them. Nothing was saved."
    )
  }
}

/// An image's path and size in pixels as it is shown.
func imageInput(_ path: String) -> [String: Any] {
  guard
    let source = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil),
    let type = CGImageSourceGetType(source).flatMap({ UTType($0 as String) }),
    type.conforms(to: .image),
    let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
    let width = properties[kCGImagePropertyPixelWidth] as? Int,
    let height = properties[kCGImagePropertyPixelHeight] as? Int
  else {
    fail("\(path) is not an image this can read. Reminders takes images, and no other files.")
  }
  // Orientations 5 to 8 are turned on their side.
  let turned = (properties[kCGImagePropertyOrientation] as? Int ?? 1) >= 5
  return ["height": turned ? width : height, "path": path, "width": turned ? height : width]
}

/// 15m, 2h, 1d, 1w or 1mo, as the negative count ReminderKit keeps.
func earlyInput(_ text: String) -> [String: Int] {
  let digits = text.prefix { $0.isASCII && $0.isNumber }
  guard let count = Int(digits), count > 0,
    let unit = earlyUnits.firstIndex(of: String(text.dropFirst(digits.count)))
  else { fail("--early takes how long before the due, as 15m, 2h, 1d, 1w or 1mo, not \(text).") }
  return ["count": -count, "unit": unit]
}

func saveKitChanges(_ reminder: EKReminder, _ changes: [String: Any]) throws {
  try reminderKit?.changeReminder(reminder.calendarItemIdentifier, to: changes)
}

// Repeats, written and read as an iCalendar rule.

let weekdays: KeyValuePairs = [
  "SU": EKWeekday.sunday, "MO": .monday, "TU": .tuesday, "WE": .wednesday, "TH": .thursday,
  "FR": .friday, "SA": .saturday,
]
let frequencies: KeyValuePairs = [
  "DAILY": EKRecurrenceFrequency.daily, "WEEKLY": .weekly, "MONTHLY": .monthly, "YEARLY": .yearly,
]

func ruleParts(_ text: String) -> [String: String] {
  let rule = text.uppercased().hasPrefix("RRULE:") ? String(text.dropFirst(6)) : text
  var parts: [String: String] = [:]
  for part in rule.uppercased().split(separator: ";") {
    let pair = part.split(separator: "=", maxSplits: 1).map(String.init)
    guard pair.count == 2 else { fail("\(part) is not a part of a repeat rule, as FREQ=WEEKLY is.") }
    parts[pair[0]] = pair[1]
  }
  return parts
}

func ruleInterval(_ parts: [String: String]) -> Int {
  guard let raw = parts["INTERVAL"] else { return 1 }
  guard let interval = Int(raw), interval > 0 else { fail("INTERVAL takes a positive number.") }
  return interval
}

func hourlyText(_ hours: Int) -> String {
  "FREQ=HOURLY" + (hours > 1 ? ";INTERVAL=\(hours)" : "")
}

/// The hours between repeats of an hourly rule, which EventKit has no
/// frequency for; nil for any other rule.
func hourlyInterval(_ text: String) -> Int? {
  let parts = ruleParts(text)
  guard parts["FREQ"] == "HOURLY" else { return nil }
  if let other = parts.keys.sorted().first(where: { !["FREQ", "INTERVAL"].contains($0) }) {
    fail("An hourly repeat takes INTERVAL alone, not \(other).")
  }
  return ruleInterval(parts)
}

func recurrenceRule(_ text: String) -> EKRecurrenceRule {
  let parts = ruleParts(text)
  guard let name = parts["FREQ"], let frequency = frequencies.first(where: { $0.key == name })?.value
  else { fail("A repeat rule needs FREQ: HOURLY, DAILY, WEEKLY, MONTHLY or YEARLY.") }
  // Each part with the frequencies EventKit reads it for; for any other it
  // drops the part and says nothing.
  let takenBy: [String: [EKRecurrenceFrequency]] = [
    "BYDAY": [.weekly, .monthly, .yearly], "BYMONTH": [.yearly], "BYMONTHDAY": [.monthly],
    "BYSETPOS": [.monthly, .yearly],
  ]
  for key in parts.keys.sorted() where !["COUNT", "FREQ", "INTERVAL", "UNTIL"].contains(key) {
    guard let taken = takenBy[key] else { fail("Reminders has no \(key) in a repeat rule.") }
    if !taken.contains(frequency) { fail("\(key) does not go with FREQ=\(name).") }
  }
  func numbers(_ key: String, _ range: ClosedRange<Int>) -> [NSNumber]? {
    parts[key]?.split(separator: ",").map {
      guard let number = Int($0), number != 0, range.contains(number) else {
        fail("\($0) is not a value \(key) takes.")
      }
      return NSNumber(value: number)
    }
  }
  let days = parts["BYDAY"]?.split(separator: ",").map { day -> EKRecurrenceDayOfWeek in
    let week = day.dropLast(2)
    guard let weekday = weekdays.first(where: { $0.key == day.suffix(2) })?.value,
      week.isEmpty || (Int(week) ?? 0) != 0
    else { fail("\(day) is not a day BYDAY takes, as MO or -1FR is.") }
    if !week.isEmpty && frequency == .weekly {
      fail("A weekly repeat takes plain days, as MO, not \(day).")
    }
    return EKRecurrenceDayOfWeek(weekday, weekNumber: Int(week) ?? 0)
  }
  var end: EKRecurrenceEnd?
  if let raw = parts["COUNT"] {
    guard let count = Int(raw), count > 0 else { fail("COUNT takes a positive number.") }
    end = EKRecurrenceEnd(occurrenceCount: count)
  } else if let until = parts["UNTIL"] {
    end = EKRecurrenceEnd(end: untilDate(until))
  }
  return EKRecurrenceRule(
    recurrenceWith: frequency, interval: ruleInterval(parts), daysOfTheWeek: days,
    daysOfTheMonth: numbers("BYMONTHDAY", -31...31), monthsOfTheYear: numbers("BYMONTH", 1...12),
    weeksOfTheYear: nil, daysOfTheYear: nil, setPositions: numbers("BYSETPOS", -366...366), end: end
  )
}

/// 20261231T170000Z, or a day, 20261231 or any the other flags take, whose
/// own repeat is the last.
func untilDate(_ text: String) -> Date {
  let formatter = DateFormatter()
  formatter.locale = Locale(identifier: "en_US_POSIX")
  for format in ["yyyyMMdd'T'HHmmssXXXXX", "yyyyMMdd'T'HHmmss"] {
    formatter.dateFormat = format
    if let date = formatter.date(from: text) { return date }
  }
  formatter.dateFormat = "yyyyMMdd"
  let day = formatter.date(from: text) ?? parseDate(text)
  return text.contains(":")
    ? day : Calendar.current.date(byAdding: DateComponents(day: 1, second: -1), to: day)!
}

func ruleText(_ rule: EKRecurrenceRule) -> String {
  var parts = [
    "FREQ=\(frequencies.first { $0.value == rule.frequency }?.key ?? "UNKNOWN")"
  ]
  if rule.interval > 1 { parts.append("INTERVAL=\(rule.interval)") }
  if let days = rule.daysOfTheWeek, !days.isEmpty {
    let names = days.map { day in
      (day.weekNumber == 0 ? "" : String(day.weekNumber))
        + (weekdays.first { $0.value == day.dayOfTheWeek }?.key ?? "")
    }
    parts.append("BYDAY=\(names.joined(separator: ","))")
  }
  for (key, numbers) in [
    ("BYMONTHDAY", rule.daysOfTheMonth), ("BYMONTH", rule.monthsOfTheYear),
    ("BYSETPOS", rule.setPositions),
  ] {
    if let numbers, !numbers.isEmpty {
      parts.append("\(key)=\(numbers.map(\.stringValue).joined(separator: ","))")
    }
  }
  if let end = rule.recurrenceEnd {
    parts.append(
      end.endDate.map { "UNTIL=\(utcStamp($0))" } ?? "COUNT=\(end.occurrenceCount)")
  }
  return parts.joined(separator: ";")
}

/// `--repeat` on the reminder, whose rule needs a due to count from; empty
/// ends the repeat. An hourly rule is ReminderKit's to save (`kitChanges`).
func setRepeat(_ reminder: EKReminder) {
  guard let text = given["repeat"] else { return }
  if text.isEmpty {
    reminder.recurrenceRules = nil
    return
  }
  guard let due = reminder.dueDateComponents else {
    fail("A repeating reminder needs a due, which its first one falls on.")
  }
  if hourlyInterval(text) != nil {
    if due.hour == nil { fail("An hourly repeat needs a due with a time.") }
    return
  }
  reminder.recurrenceRules = [recurrenceRule(text)]
}

// Places.

struct PlaceInput: Decodable {
  let address: String
  let radius: Double?
  let when: String
}

func placeAlarm(_ reminder: EKReminder) -> EKAlarm? {
  (reminder.alarms ?? []).first { $0.structuredLocation != nil && $0.proximity != .none }
}

/// `--location` on the reminder, the address looked up through Apple's maps;
/// empty takes the place away.
@MainActor func setPlace(_ reminder: EKReminder) async {
  guard let raw = given["location"] else { return }
  var place: EKAlarm?
  if !raw.isEmpty {
    guard let input = try? JSONDecoder().decode(PlaceInput.self, from: Data(raw.utf8)),
      ["arriving", "leaving"].contains(input.when)
    else { fail("--location takes JSON {address, when: arriving or leaving, radius}.") }
    guard
      let found = try? await CLGeocoder().geocodeAddressString(input.address).first,
      let at = found.location
    else { fail("No place was found for \(input.address); give a fuller street address.") }
    // A name the maps don't know comes back as the city it is in.
    if found.thoroughfare == nil {
      fail(
        "Only \(placeName(found) ?? "a wider area") was found for \(input.address), not a place in it; give its street address."
      )
    }
    let location = EKStructuredLocation(title: placeName(found) ?? input.address)
    location.geoLocation = at
    // What Reminders itself starts with.
    location.radius = input.radius ?? 100
    let alarm = EKAlarm()
    alarm.structuredLocation = location
    alarm.proximity = input.when == "arriving" ? .enter : .leave
    place = alarm
  }
  if let old = placeAlarm(reminder) { reminder.removeAlarm(old) }
  if let place { reminder.addAlarm(place) }
}

/// The place found, in enough words to tell it from another.
func placeName(_ place: CLPlacemark) -> String? {
  var parts: [String] = []
  for part in [place.name, place.locality, place.administrativeArea, place.country] {
    if let part, !parts.contains(part) { parts.append(part) }
  }
  return parts.isEmpty ? nil : parts.joined(separator: ", ")
}

// Lists.

func listAnswer(_ list: EKCalendar) -> [String: Any] {
  [
    "account": list.source.title, "id": list.calendarIdentifier, "name": list.title,
    "writable": list.allowsContentModifications,
  ]
}

func addListAnswer() -> [String: Any] {
  guard let name = given["name"], !name.isEmpty else { fail("add-list needs --name.") }
  let list = EKCalendar(for: .reminder, eventStore: store)
  list.title = name
  if let account = given["account"] {
    let sources = Set(store.calendars(for: .reminder).compactMap(\.source))
    guard
      let source = sources.first(where: {
        $0.title.caseInsensitiveCompare(account) == .orderedSame
      })
    else {
      let names = sources.map(\.title).sorted().joined(separator: ", ")
      fail("There is no account with reminders named \(account). There are: \(names).")
    }
    list.source = source
  } else {
    list.source = store.defaultCalendarForNewReminders()?.source
  }
  do { try store.saveCalendar(list, commit: true) } catch {
    fail("Could not add the list: \(error.localizedDescription)")
  }
  return listAnswer(list)
}

func renameListAnswer() -> [String: Any] {
  guard let name = given["name"], !name.isEmpty,
    let list = calendarNamed(given["list"], account: given["account"], for: .reminder, writing: true)
  else { fail("rename-list needs --list and --name.") }
  list.title = name
  do { try store.saveCalendar(list, commit: true) } catch {
    fail("Could not rename the list: \(error.localizedDescription)")
  }
  return listAnswer(list)
}

/// Deletes a list with nothing left to do in it. Reminders gives no way to
/// bring one back.
@MainActor func deleteListAnswer() async -> [String: Any] {
  guard
    let list = calendarNamed(given["list"], account: given["account"], for: .reminder, writing: true)
  else { fail("delete-list needs --list.") }
  let open = await fetchReminders(
    store.predicateForIncompleteReminders(withDueDateStarting: nil, ending: nil, calendars: [list]))
  if !open.isEmpty {
    fail(
      "\(list.title) still has \(open.count) reminder\(open.count == 1 ? "" : "s") not done; move, complete or delete them first."
    )
  }
  let (title, id) = (list.title, list.calendarIdentifier)
  do { try store.removeCalendar(list, commit: true) } catch {
    fail("Could not delete the list: \(error.localizedDescription)")
  }
  return ["deleted": title, "id": id]
}

import EventKit
import Foundation

// Calendar events and reminders through EventKit, as the answers write them,
// and the commands that change or delete one by its id.
//
// Every occurrence of a repeating event shares its eventIdentifier, and
// fetching by it gives the first, so an occurrence's id adds the moment it
// was scheduled for: "<eventIdentifier>#<seconds since 1970>". A detached
// occurrence's eventIdentifier is "<series>/RID=<n>".

func utcStamp(_ date: Date) -> String {
  let formatter = DateFormatter()
  formatter.locale = Locale(identifier: "en_US_POSIX")
  formatter.timeZone = TimeZone(identifier: "UTC")
  formatter.dateFormat = "yyyyMMdd'T'HHmmss'Z'"
  return formatter.string(from: date)
}

func repeats(_ event: EKEvent) -> Bool { event.hasRecurrenceRules || event.isDetached }

func eventId(_ event: EKEvent) -> String {
  let base = event.eventIdentifier ?? event.calendarItemIdentifier
  guard repeats(event), let occurrence = event.occurrenceDate else { return base }
  return "\(base)#\(Int(occurrence.timeIntervalSince1970))"
}

func eventLink(_ event: EKEvent) -> String {
  let item =
    event.calendarItemIdentifier.addingPercentEncoding(withAllowedCharacters: urlUnreserved)
    ?? event.calendarItemIdentifier
  return "ical://ekevent/\(utcStamp(event.startDate))/\(item)?method=show&options=more"
}

func eventAnswer(_ event: EKEvent) -> [String: Any] {
  var answer: [String: Any] = [
    "allDay": event.isAllDay,
    "attendees": (event.attendees ?? []).map { attendee -> [String: Any] in
      let address = attendee.url.absoluteString
      return [
        "email": address.lowercased().hasPrefix("mailto:")
          ? String(address.dropFirst("mailto:".count)) : NSNull(),
        "name": attendee.name ?? NSNull(),
      ]
    },
    "calendar": event.calendar?.title ?? "", "end": iso(event.endDate), "id": eventId(event),
    "link": eventLink(event), "location": event.location ?? NSNull(),
    "notes": event.notes ?? NSNull(), "repeats": repeats(event), "start": iso(event.startDate),
    "title": event.title ?? "", "url": event.url?.absoluteString ?? NSNull(),
  ]
  if let rule = event.recurrenceRules?.first { answer["repeat"] = ruleText(rule) }
  return answer
}

/// `--repeat` as an event's rules, none when empty; nil when it was not given.
func eventRulesGiven() -> [EKRecurrenceRule]? {
  guard let text = given["repeat"] else { return nil }
  if text.isEmpty { return [] }
  if hourlyInterval(text) != nil { fail("An event repeats daily at most, not hourly.") }
  return [recurrenceRule(text)]
}

func eventWithId(_ id: String) -> EKEvent {
  var base = id
  var occurrence: Int?
  if let hash = id.lastIndex(of: "#"), let seconds = Int(id[id.index(after: hash)...]) {
    base = String(id[..<hash])
    occurrence = seconds
  }
  let series = base.range(of: "/RID=").map { String(base[..<$0.lowerBound]) } ?? base
  guard let first = store.event(withIdentifier: base) ?? store.event(withIdentifier: series) else {
    fail("No event has the id \(id); list the events again.")
  }
  guard let occurrence else { return first }
  // A detached occurrence may have moved from when it was scheduled, so the
  // search spans a month either side.
  let at = Date(timeIntervalSince1970: TimeInterval(occurrence))
  let month: TimeInterval = 31 * 24 * 3600
  let predicate = store.predicateForEvents(
    withStart: at - month, end: at + month, calendars: first.calendar.map { [$0] })
  let match = store.events(matching: predicate).first {
    guard let identifier = $0.eventIdentifier, let scheduled = $0.occurrenceDate else {
      return false
    }
    return (identifier == series || identifier.hasPrefix(series + "/"))
      && Int(scheduled.timeIntervalSince1970) == occurrence
  }
  guard let match else {
    fail("That occurrence of \(first.title ?? "the event") is no longer there; list the events again.")
  }
  return match
}

/// `--span future` for this occurrence and the ones after it.
func spanGiven() -> EKSpan {
  switch given["span"] {
  case nil, "this": return .thisEvent
  case "future": return .futureEvents
  case let other?: fail("--span takes this or future, not \(other).")
  }
}

func addEventAnswer() -> [String: Any] {
  guard let title = given["title"], let start = given["start"] else {
    fail("add-event needs --title and --start.")
  }
  let event = EKEvent(eventStore: store)
  event.title = title
  // A start with no time is a day: an all-day event, which EventKit ends on
  // the day its end falls on, included.
  event.isAllDay = !start.contains(":")
  event.startDate = parseDate(start)
  event.endDate =
    given["end"].map { parseDate($0) }
    ?? (event.isAllDay ? event.startDate : event.startDate.addingTimeInterval(3600))
  guard
    let calendar = calendarNamed(
      given["calendar"], account: given["account"], for: .event, writing: true)
      ?? store.defaultCalendarForNewEvents
  else { fail("There is no calendar to add to; name one with --calendar.") }
  event.calendar = calendar
  event.location = given["location"]
  event.notes = given["notes"]
  if let rules = eventRulesGiven() { event.recurrenceRules = rules }
  do { try store.save(event, span: .thisEvent) } catch {
    fail("Could not add the event: \(error.localizedDescription)")
  }
  return eventAnswer(event)
}

/// A start or end given for an event: a day with no time keeps the time of day
/// the event has, except in an all-day event, which has none.
func movedDate(_ text: String, from old: Date, allDay: Bool) -> Date {
  let date = parseDate(text)
  if allDay || text.contains(":") { return date }
  let calendar = Calendar.current
  let time = calendar.dateComponents([.hour, .minute, .second], from: old)
  return calendar.date(
    bySettingHour: time.hour ?? 0, minute: time.minute ?? 0, second: time.second ?? 0, of: date)
    ?? date
}

func updateEventAnswer() -> [String: Any] {
  guard let id = given["id"] else { fail("update-event needs --id.") }
  let event = eventWithId(id)
  if let calendar = event.calendar, !calendar.allowsContentModifications {
    fail("\(event.title ?? "The event") is on \(calendar.title), which is read-only.")
  }
  if let title = given["title"] { event.title = title }
  // Set ahead of the dates: EventKit reads an all-day event's end as its
  // last day, included, only once the event is all-day.
  switch given["all-day"] {
  case nil: break
  case "true": event.isAllDay = true
  case "false": event.isAllDay = false
  case let other?: fail("--all-day takes true or false, not \(other).")
  }
  let oldEnd: Date = event.endDate
  if let start = given["start"] {
    let length = oldEnd.timeIntervalSince(event.startDate)
    event.startDate = movedDate(start, from: event.startDate, allDay: event.isAllDay)
    event.endDate = event.startDate.addingTimeInterval(length)
  }
  if let end = given["end"] {
    event.endDate = movedDate(end, from: oldEnd, allDay: event.isAllDay)
  }
  if event.endDate < event.startDate { fail("The event would end before it starts.") }
  if let location = given["location"] { event.location = location.isEmpty ? nil : location }
  if let notes = given["notes"] { event.notes = notes.isEmpty ? nil : notes }
  if let calendar = calendarNamed(
    given["calendar"], account: given["account"], for: .event, writing: true)
  {
    event.calendar = calendar
  }
  if let rules = eventRulesGiven() {
    if repeats(event) && spanGiven() != .futureEvents {
      fail(
        "How an event repeats changes from this one on, never for one alone; pass --span future.")
    }
    event.recurrenceRules = rules
  }
  do { try store.save(event, span: spanGiven(), commit: true) } catch {
    fail("Could not change the event: \(error.localizedDescription)")
  }
  // A COUNT given partway through a series is spent on the events before this
  // one too. Saved, this event starts a series of its own, which counts right.
  if let rules = eventRulesGiven(), let count = rules.first?.recurrenceEnd?.occurrenceCount,
    count > 0, event.recurrenceRules?.first?.recurrenceEnd?.occurrenceCount != count
  {
    event.recurrenceRules = rules
    do { try store.save(event, span: .futureEvents, commit: true) } catch {
      fail(
        "The event was changed, but it repeats fewer than \(count) times: \(error.localizedDescription)"
      )
    }
  }
  return eventAnswer(event)
}

func deleteEventAnswer() -> [String: Any] {
  guard let id = given["id"] else { fail("delete-event needs --id.") }
  let event = eventWithId(id)
  let title = event.title ?? ""
  do { try store.remove(event, span: spanGiven(), commit: true) } catch {
    fail("Could not delete the event: \(error.localizedDescription)")
  }
  return ["deleted": title, "id": id]
}

func priorityName(_ priority: Int) -> Any {
  switch priority {
  case 1...4: return "high"
  case 5: return "medium"
  case 6...9: return "low"
  default: return NSNull()
  }
}

func reminderAnswer(_ reminder: EKReminder, _ kit: [String: Any]?) -> [String: Any] {
  let answer: [String: Any] = [
    "completed": reminder.isCompleted, "created": iso(reminder.creationDate),
    "due": dueText(reminder.dueDateComponents),
    "id": reminder.calendarItemIdentifier,
    "link": "x-apple-reminderkit://REMCDReminder/\(reminder.calendarItemIdentifier)",
    "list": reminder.calendar?.title ?? "", "notes": reminder.notes ?? NSNull(),
    "priority": priorityName(reminder.priority), "title": reminder.title ?? "",
  ]
  return answer.merging(detailAnswer(reminder, kit)) { answered, _ in answered }
}

/// The reminder as it stands once saved: completing one that repeats, say,
/// leaves it due next time and not done.
func savedReminderAnswer(_ reminder: EKReminder) -> [String: Any] {
  let id = reminder.calendarItemIdentifier
  // A reminder reads from its store, which has to outlive it.
  let fresh = EKEventStore()
  return withExtendedLifetime(fresh) {
    let saved = fresh.calendarItem(withIdentifier: id) as? EKReminder ?? reminder
    return reminderAnswer(saved, kitDetails([saved])?[id])
  }
}

func reminderWithId(_ id: String) -> EKReminder {
  guard let reminder = store.calendarItem(withIdentifier: id) as? EKReminder else {
    fail("No reminder has the id \(id); list the reminders again.")
  }
  return reminder
}

/// EventKit reads due components that name no calendar as Gregorian, whatever
/// calendar the person's Mac shows.
let gregorian: Calendar = {
  var calendar = Calendar(identifier: .gregorian)
  calendar.timeZone = .current
  return calendar
}()

/// A due given without a time (today, 2026-10-06) is a day with no time, as
/// Reminders makes one; every form with a time has a colon.
func dueComponents(_ text: String) -> DateComponents {
  let fields: Set<Calendar.Component> =
    text.contains(":") ? [.year, .month, .day, .hour, .minute] : [.year, .month, .day]
  return gregorian.dateComponents(fields, from: parseDate(text))
}

/// A day with no time answers as 2026-10-06, a timed due as its moment.
func dueText(_ due: DateComponents?) -> Any {
  guard let due, let date = gregorian.date(from: due) else { return NSNull() }
  guard due.hour == nil else { return iso(date) }
  return String(format: "%04d-%02d-%02d", due.year ?? 0, due.month ?? 0, due.day ?? 0)
}

/// The moment a timed due falls at; a day with no time has none.
func dueMoment(_ due: DateComponents?) -> Date? {
  guard let due, due.hour != nil else { return nil }
  return gregorian.date(from: due)
}

/// Reminders notifies at a timed due through an absolute alarm at that
/// moment, which it adds itself; EventKit adds none.
func addDueAlarm(_ reminder: EKReminder) {
  guard let at = dueMoment(reminder.dueDateComponents),
    !(reminder.alarms ?? []).contains(where: { $0.absoluteDate == at })
  else { return }
  reminder.addAlarm(EKAlarm(absoluteDate: at))
}

func saveReminder(_ reminder: EKReminder, _ what: String) {
  do { try store.save(reminder, commit: true) } catch {
    fail("Could not \(what): \(error.localizedDescription)")
  }
}

func setPriority(_ reminder: EKReminder) {
  switch given["priority"] {
  case nil: break
  case "none": reminder.priority = 0
  case "high": reminder.priority = 1
  case "medium": reminder.priority = 5
  case "low": reminder.priority = 9
  case let other?: fail("--priority takes none, low, medium or high, not \(other).")
  }
}

@MainActor func addReminderAnswer() async -> [String: Any] {
  guard let title = given["title"] else { fail("add-reminder needs --title.") }
  let reminder = EKReminder(eventStore: store)
  reminder.title = title
  guard
    let list = calendarNamed(
      given["list"], account: given["account"], for: .reminder, writing: true)
      ?? given["parent"].flatMap({ $0.isEmpty ? nil : reminderWithId($0).calendar })
      ?? store.defaultCalendarForNewReminders()
  else { fail("There is no reminder list to add to; name one with --list.") }
  reminder.calendar = list
  if let due = given["due"] { reminder.dueDateComponents = dueComponents(due) }
  addDueAlarm(reminder)
  reminder.notes = given["notes"]
  setPriority(reminder)
  setRepeat(reminder)
  let changes = kitChanges(list: list, due: reminder.dueDateComponents)
  await setPlace(reminder)
  saveReminder(reminder, "add the reminder")
  if !changes.isEmpty {
    do { try saveKitChanges(reminder, changes) } catch {
      // A reminder short of what was asked for would pass for the whole one.
      let kept = (try? store.remove(reminder, commit: true)) == nil
      fail(
        "Could not add the reminder: \(error.localizedDescription) \(kept ? "It was left in \(list.title) without its \(changes.keys.sorted().joined(separator: ", "))." : "Nothing was added.")"
      )
    }
  }
  return savedReminderAnswer(reminder)
}

func completeReminderAnswer() -> [String: Any] {
  guard let id = given["id"] else { fail("complete-reminder needs --id.") }
  let reminder = reminderWithId(id)
  reminder.isCompleted = given["undo"] == nil
  saveReminder(reminder, "change the reminder")
  return savedReminderAnswer(reminder)
}

@MainActor func updateReminderAnswer() async -> [String: Any] {
  guard let id = given["id"] else { fail("update-reminder needs --id.") }
  let reminder = reminderWithId(id)
  if let title = given["title"] { reminder.title = title }
  if let notes = given["notes"] { reminder.notes = notes.isEmpty ? nil : notes }
  if let due = given["due"] {
    // The alarm at the old due moves with it, or goes with its time; one at
    // another moment, before the due or at a place, stays. A due given a
    // time it had none of gets the alarm Reminders would add.
    let old = dueMoment(reminder.dueDateComponents)
    reminder.dueDateComponents = due.isEmpty ? nil : dueComponents(due)
    let atOld = (reminder.alarms ?? []).filter { alarm in
      guard let old, let at = alarm.absoluteDate else { return false }
      return abs(at.timeIntervalSince(old)) < 1
    }
    atOld.forEach(reminder.removeAlarm)
    if old == nil || !atOld.isEmpty { addDueAlarm(reminder) }
  }
  setPriority(reminder)
  setRepeat(reminder)
  let from = reminder.calendar
  if let list = calendarNamed(
    given["list"], account: given["account"], for: .reminder, writing: true)
  {
    reminder.calendar = list
  }
  let to = reminder.calendar
  var changes = to.map { kitChanges(list: $0, due: reminder.dueDateComponents) } ?? [:]
  // The switch stays on when the time goes, and would then ring at nothing.
  if given["due"] != nil && dueMoment(reminder.dueDateComponents) == nil
    && kitDetails([reminder])?[id]?["urgent"] != nil
  {
    changes["urgent"] = false
  }
  await setPlace(reminder)
  let edited = reminder.hasChanges
  do { try store.save(reminder, commit: true) } catch {
    let failure = error as NSError
    // Reminders refuses some moves through EventKit with this code alone;
    // reported cases are a shared list on either end and a reminder with
    // subtasks. Nothing in the save is kept.
    if let to, to != from && failure.domain == "com.apple.reminderkit" && failure.code == -3002 {
      fail(
        "Could not move the reminder to \(to.title) (com.apple.reminderkit error -3002). Reminders refuses some moves made outside the app, such as into or out of a shared list or of a reminder with subtasks. It is still in \(from?.title ?? "its list"), unchanged; move it in the Reminders app."
      )
    }
    fail("Could not change the reminder: \(error.localizedDescription)")
  }
  if !changes.isEmpty {
    do { try saveKitChanges(reminder, changes) } catch {
      let names = changes.keys.sorted().joined(separator: ", ")
      fail(
        "Could not change the reminder's \(names): \(error.localizedDescription) \(edited ? "The other changes were saved." : "Nothing was changed.")"
      )
    }
  }
  return savedReminderAnswer(reminder)
}

func deleteReminderAnswer() -> [String: Any] {
  guard let id = given["id"] else { fail("delete-reminder needs --id.") }
  let reminder = reminderWithId(id)
  let title = reminder.title ?? ""
  do { try store.remove(reminder, commit: true) } catch {
    fail("Could not delete the reminder: \(error.localizedDescription)")
  }
  return ["deleted": title, "id": id]
}

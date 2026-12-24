import EventKit
import Foundation

// How an event or a reminder repeats, written and read as an iCalendar rule.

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
    guard let taken = takenBy[key] else { fail("A repeat rule here takes no \(key).") }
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

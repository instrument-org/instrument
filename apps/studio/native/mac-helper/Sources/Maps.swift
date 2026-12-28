import AppKit
import Contacts
import MapKit

// Apple Maps through MapKit: places found by words or category, routes,
// travel times, and pictures of a map or a street. It reads nothing of the
// person's, so macOS asks nothing, and it never asks for this Mac's location:
// every command names the place it is about. A name on its own ("Portland")
// is Apple's to settle, and Apple leans toward places near this Mac's
// network address, so every answer says which place it took a name to mean.

/// How long Apple says to wait before asking again, where an error is Apple
/// turning requests away: about 50 of one kind a minute from one program.
/// Travel times report it only inside an error that otherwise reads as no
/// route found.
private func throttleWait(_ error: Error) -> TimeInterval? {
  let nsError = error as NSError
  let details = "\(nsError.userInfo)"
  let throttled =
    (nsError.domain == MKErrorDomain
      && nsError.code == Int(MKError.Code.loadingThrottled.rawValue))
    || details.contains("GEOErrorDomain Code=-3")
  guard throttled else { return nil }
  let seconds = details.firstMatch(of: #/timeUntilReset\s*=\s*(\d+)/#).flatMap { Double($0.1) }
  return min(seconds ?? 60, 60) + 1
}

/// Whether an error is Apple finding nothing: no such place, or no way
/// between two, which a route reports as a server failure (-7).
private func foundNothing(_ error: Error) -> Bool {
  switch (error as? MKError)?.code {
  case .placemarkNotFound, .directionsNotFound: return true
  default: return (error as NSError).userInfo["MKErrorGEOError"] as? Int == -7
  }
}

/// One request to Apple, waited out and asked once more where Apple turned it
/// away for asking too often. Nil where Apple found nothing.
@MainActor private func asked<T>(_ request: () async throws -> T) async -> T? {
  for attempt in 0... {
    do {
      return try await request()
    } catch {
      if let wait = throttleWait(error) {
        if attempt == 1 {
          fail(
            "Apple Maps is turning requests away: it answers about 50 a minute. Try again in a minute, with fewer places."
          )
        }
        try? await Task.sleep(for: .seconds(wait))
        continue
      }
      if foundNothing(error) { return nil }
      fail("Apple Maps could not answer: \(error.localizedDescription)")
    }
  }
  return nil
}

@MainActor private func search(_ request: MKLocalSearch.Request) async -> [MKMapItem] {
  await asked { try await MKLocalSearch(request: request).start().mapItems } ?? []
}

private func location(of place: MKMapItem) -> CLLocation {
  let at = place.placemark.coordinate
  return CLLocation(latitude: at.latitude, longitude: at.longitude)
}

/// `41.8781,-87.6298` as a coordinate.
private func coordinate(_ text: String) -> CLLocationCoordinate2D? {
  let parts = text.split(separator: ",").map {
    Double($0.trimmingCharacters(in: .whitespaces))
  }
  guard parts.count == 2, let latitude = parts[0], let longitude = parts[1] else { return nil }
  let found = CLLocationCoordinate2D(latitude: latitude, longitude: longitude)
  return CLLocationCoordinate2DIsValid(found) ? found : nil
}

/// How much of what was asked a place's name and address say, from 0 to 1.
private func likeness(_ place: MKMapItem, _ asked: String) -> Double {
  let words = asked.lowercased().split { !$0.isLetter && !$0.isNumber }.filter { $0.count > 2 }
  let said = [place.name, address(of: place)].compactMap { $0 }.joined(separator: " ").lowercased()
  return words.isEmpty
    ? 1 : Double(words.filter { said.contains($0) }.count) / Double(words.count)
}

/// The town or part of one a name is exactly, as "Boise, Idaho", which a
/// search takes for a business with those words in its name. Not one a few
/// streets wide: "Eiffel Tower" is a corner of Mumbai.
private func area(_ text: String, near: CLCircularRegion?) async -> MKMapItem? {
  guard
    let found = try? await CLGeocoder().geocodeAddressString(text, in: near).first,
    found.thoroughfare == nil, let name = found.name,
    let first = text.split(separator: ",").first?.trimmingCharacters(in: .whitespaces),
    name.compare(first, options: [.caseInsensitive, .diacriticInsensitive]) == .orderedSame,
    let radius = (found.region as? CLCircularRegion)?.radius, radius >= 500
  else { return nil }
  let item = MKMapItem(placemark: MKPlacemark(placemark: found))
  item.name = name
  item.timeZone = found.timeZone
  return item
}

/// The place a call names: by its Place ID, by coordinates, or by words, a
/// town by that name or else the first place Apple finds, looked for around
/// `near` where there is one.
@MainActor private func place(_ text: String, near: MKMapItem? = nil) async -> MKMapItem {
  if text.wholeMatch(of: #/I[0-9A-F]{8,}/#) != nil, #available(macOS 15.0, *),
    let id = MKMapItem.Identifier(rawValue: text)
  {
    guard let found = await asked({ try await MKMapItemRequest(mapItemIdentifier: id).mapItem })
    else { fail("Apple Maps has no place with the id \(text).") }
    return found
  }
  if let at = coordinate(text) {
    let here = CLLocation(latitude: at.latitude, longitude: at.longitude)
    guard
      let found = await asked({ try await CLGeocoder().reverseGeocodeLocation(here) })?.first
    else { return MKMapItem(placemark: MKPlacemark(coordinate: at)) }
    // At the coordinates given, not at the address nearest them.
    let item = MKMapItem(
      placemark: MKPlacemark(
        coordinate: at, postalAddress: found.postalAddress ?? CNPostalAddress()))
    item.name = found.name
    item.timeZone = found.timeZone
    return item
  }
  let around = near.map {
    CLCircularRegion(center: $0.placemark.coordinate, radius: 30_000, identifier: "near")
  }
  if let town = await area(text, near: around) { return town }
  let request = MKLocalSearch.Request(naturalLanguageQuery: text)
  request.region =
    near.map {
      MKCoordinateRegion(
        center: $0.placemark.coordinate, latitudinalMeters: 60_000, longitudinalMeters: 60_000)
    } ?? MKCoordinateRegion(MKMapRect.world)
  let found = await search(request).first
  if let found,
    identifier(of: found) != nil || likeness(found, text) == 1
      || text.rangeOfCharacter(from: .decimalDigits) != nil
  {
    return found
  }
  // Apple answers some names with the part of town they are in: "JFK
  // Airport" with Jamaica, NY.
  request.resultTypes = .pointOfInterest
  let business = await search(request).first
  guard let found else {
    guard let business else {
      fail("Apple Maps found no place called \(text). Add its city, or give its address.")
    }
    return business
  }
  guard let business, likeness(business, text) > likeness(found, text) else { return found }
  return business
}

/// The places several names mean, the first settled alone and the rest looked
/// for around it.
@MainActor private func places(_ names: [String]) async -> [String: MKMapItem] {
  guard let first = names.first else { return [:] }
  let start = await place(first)
  var found = [first: start]
  await withTaskGroup(of: (String, MKMapItem).self) { group in
    for name in Set(names.dropFirst()) where name != first {
      group.addTask { @MainActor in (name, await place(name, near: start)) }
    }
    for await (name, item) in group { found[name] = item }
  }
  return found
}

private func identifier(of place: MKMapItem) -> String? {
  if #available(macOS 15.0, *) { return place.identifier?.rawValue }
  return nil
}

private func oneLine(_ address: String) -> String {
  address.replacingOccurrences(of: "\n", with: ", ").replacingOccurrences(of: "  ", with: " ")
}

private func address(of place: MKMapItem) -> String? {
  if #available(macOS 26.0, *), let full = place.address?.fullAddress {
    return oneLine(full)
  }
  guard let postal = place.placemark.postalAddress else { return nil }
  let text = oneLine(CNPostalAddressFormatter.string(from: postal, style: .mailingAddress))
  return text.isEmpty ? nil : text
}

private func rounded(_ degrees: CLLocationDegrees) -> Double { (degrees * 1e6).rounded() / 1e6 }

/// A Maps link, which opens Maps on a Mac or iPhone and its website elsewhere.
private func mapsLink(_ path: String, _ items: [(String, String?)]) -> String {
  var parts = URLComponents(string: "https://maps.apple.com/\(path)")!
  parts.queryItems = items.compactMap { name, value in
    value.map { URLQueryItem(name: name, value: $0) }
  }
  return parts.string ?? "https://maps.apple.com"
}

/// A place in a route's link: its name and the Place ID that settles which
/// one, or its coordinates. The address is left out, since a long link is one
/// a model miscopies.
private func linked(_ role: String, _ place: MKMapItem) -> [(String, String?)] {
  let at = place.placemark.coordinate
  return [
    (role, (identifier(of: place) == nil ? nil : place.name) ?? "\(rounded(at.latitude)),\(rounded(at.longitude))"),
    ("\(role)-place-id", identifier(of: place)),
  ]
}

private let categoryPrefix = "MKPOICategory"

@MainActor private func placeAnswer(_ place: MKMapItem, from: MKMapItem? = nil) -> [String: Any] {
  let at = place.placemark.coordinate
  let id = identifier(of: place)
  var answer: [String: Any] = [
    "address": address(of: place) ?? NSNull(),
    "category": place.pointOfInterestCategory.map {
      $0.rawValue.replacingOccurrences(of: categoryPrefix, with: "")
    } ?? NSNull(),
    "id": id ?? NSNull(),
    "latitude": rounded(at.latitude),
    "link": id == nil
      ? mapsLink(
        "place",
        [("coordinate", "\(rounded(at.latitude)),\(rounded(at.longitude))"), ("name", place.name)])
      : mapsLink("place", [("place-id", id)]),
    "longitude": rounded(at.longitude),
    "name": place.name ?? NSNull(),
    "phone": place.phoneNumber ?? NSNull(),
    "timeZone": place.timeZone?.identifier ?? NSNull(),
    "website": place.url?.absoluteString ?? NSNull(),
  ]
  if let from { answer["meters"] = Int(location(of: place).distance(from: location(of: from))) }
  return answer
}

private func required(_ name: String) -> String {
  guard let value = given[name], !value.isEmpty else { fail("\(args.first ?? "") takes --\(name).") }
  return value
}

/// A list handed over as JSON.
private func names(_ option: String) -> [String] {
  guard
    let list = try? JSONSerialization.jsonObject(with: Data(required(option).utf8)) as? [String],
    !list.isEmpty
  else { fail("--\(option) takes a JSON list of places.") }
  return list
}

/// Places by words, by category, or both, around the place `--near` names.
/// `--within` leaves out any farther than that; without it Apple looks as far
/// as it has to.
@MainActor func placesAnswer() async -> Any {
  let near = await place(required("near"))
  let within = given["within"].flatMap(Double.init)
  let categories = given["categories"].map {
    $0.split(separator: ",").map { MKPointOfInterestCategory(rawValue: categoryPrefix + $0) }
  }
  var found: [MKMapItem]
  if let words = given["search"] {
    let request = MKLocalSearch.Request(naturalLanguageQuery: words)
    // A town's own size, or a walk around an address.
    let extent = (near.placemark.region as? CLCircularRegion)?.radius ?? 0
    let across = 2 * (within ?? min(max(extent, 1500), 25_000))
    request.region = MKCoordinateRegion(
      center: near.placemark.coordinate, latitudinalMeters: across, longitudinalMeters: across)
    if within != nil, #available(macOS 15.0, *) { request.regionPriority = .required }
    if let categories {
      request.resultTypes = .pointOfInterest
      request.pointOfInterestFilter = MKPointOfInterestFilter(including: categories)
    }
    found = await search(request)
  } else {
    let request = MKLocalPointsOfInterestRequest(
      center: near.placemark.coordinate,
      radius: min(within ?? 1500, MKLocalPointsOfInterestRequest.maxRadius))
    if let categories {
      request.pointOfInterestFilter = MKPointOfInterestFilter(including: categories)
    }
    found =
      await asked { try await MKLocalSearch(request: request).start().mapItems } ?? []
  }
  if let within {
    found.removeAll { location(of: $0).distance(from: location(of: near)) > within }
  }
  return [
    "near": placeAnswer(near),
    "places": limited(found).map { placeAnswer($0, from: near) },
  ]
}

@MainActor func placeNamedAnswer() async -> Any { placeAnswer(await place(required("place"))) }

private let modes: [String: MKDirectionsTransportType] = [
  "cycling": .cycling, "driving": .automobile, "transit": .transit, "walking": .walking,
]

/// A time as `parseDate` reads one, where one without an offset is the time
/// at `place` and not this Mac's.
private func date(_ text: String, at place: MKMapItem) -> Date {
  let zone = place.timeZone ?? .current
  let formatter = DateFormatter()
  formatter.locale = Locale(identifier: "en_US_POSIX")
  formatter.timeZone = zone
  for format in ["yyyy-MM-dd'T'HH:mm", "yyyy-MM-dd'T'HH:mm:ss", "yyyy-MM-dd HH:mm"] {
    formatter.dateFormat = format
    if let date = formatter.date(from: text) { return date }
  }
  return parseDate(text)
}

private func clock(_ date: Date, at place: MKMapItem) -> String {
  let formatter = ISO8601DateFormatter()
  formatter.timeZone = place.timeZone ?? .current
  formatter.formatOptions = [.withInternetDateTime]
  return formatter.string(from: date)
}

/// The end of Apple's transit timetables. Past it Apple answers for the last
/// night it has, as if that were what was asked.
private let lastTransitDay = Date().addingTimeInterval(30 * 24 * 3600)

private func directions(from: MKMapItem, to: MKMapItem) -> MKDirections.Request {
  let request = MKDirections.Request()
  request.source = from
  request.destination = to
  request.transportType = modes[given["mode"] ?? "driving"] ?? .automobile
  request.departureDate = given["depart"].map { date($0, at: from) }
  request.arrivalDate = given["arrive"].map { date($0, at: to) }
  if request.transportType == .transit,
    let date = request.departureDate ?? request.arrivalDate, date > lastTransitDay
  {
    fail(
      "Apple Maps knows transit times only about a month ahead. Ask for the same weekday and time within the next four weeks, and say so."
    )
  }
  let avoid = given["avoid"]?.split(separator: ",") ?? []
  request.tollPreference = avoid.contains("tolls") ? .avoid : .any
  request.highwayPreference = avoid.contains("highways") ? .avoid : .any
  return request
}

private func minutes(_ seconds: TimeInterval) -> Int { Int((seconds / 60).rounded()) }

/// The point half the way along a route.
private func halfway(_ line: MKPolyline) -> [String: Double] {
  let points = UnsafeBufferPointer(start: line.points(), count: line.pointCount)
  let lengths = zip(points, points.dropFirst()).map { $0.distance(to: $1) }
  var left = lengths.reduce(0, +) / 2
  var at = points.first ?? MKMapPoint()
  for (index, length) in lengths.enumerated() {
    if length >= left, length > 0 {
      let (one, other) = (points[index], points[index + 1])
      at = MKMapPoint(
        x: one.x + (other.x - one.x) * left / length, y: one.y + (other.y - one.y) * left / length)
      break
    }
    left -= length
  }
  let found = at.coordinate
  return ["latitude": rounded(found.latitude), "longitude": rounded(found.longitude)]
}

/// Ways from one place to another. Transit has a time and no route: MapKit
/// answers only that for it.
@MainActor func directionsAnswer() async -> Any {
  let (start, end) = (required("from"), required("to"))
  let found = await places([start, end])
  let (from, to) = (found[start]!, found[end]!)
  let mode = given["mode"] ?? "driving"
  let request = directions(from: from, to: to)
  let nothing = "Apple Maps has no \(mode) route from \(start) to \(end)."
  var answer: [String: Any] = [
    "from": placeAnswer(from), "mode": mode, "to": placeAnswer(to),
    "link": mapsLink(
      "directions",
      linked("source", from) + linked("destination", to) + [("mode", mode), ("avoid", given["avoid"])]),
  ]
  let eta: MKDirections.ETAResponse?
  let routes: [[String: Any]]
  if mode == "transit" {
    eta = await asked { try await MKDirections(request: request).calculateETA() }
    routes = eta.map { [["meters": Int($0.distance), "minutes": minutes($0.expectedTravelTime)]] } ?? []
  } else {
    eta = nil
    request.requestsAlternateRoutes = given["alternatives"] != nil
    routes =
      (await asked { try await MKDirections(request: request).calculate() }?.routes ?? []).map {
        route in
        var said: [String: Any] = [
          "halfway": halfway(route.polyline), "highways": route.hasHighways,
          "meters": Int(route.distance), "minutes": minutes(route.expectedTravelTime),
          "name": route.name, "notices": route.advisoryNotices, "tolls": route.hasTolls,
        ]
        if given["steps"] != nil {
          said["steps"] = route.steps.filter { !$0.instructions.isEmpty }.map {
            ["instruction": $0.instructions, "meters": Int($0.distance)] as [String: Any]
          }
        }
        return said
      }
  }
  guard let first = routes.first, let taken = first["minutes"] as? Int else { fail(nothing) }
  let seconds = TimeInterval(taken * 60)
  let leaves =
    eta?.expectedDepartureDate ?? request.departureDate
    ?? request.arrivalDate?.addingTimeInterval(-seconds) ?? Date()
  answer["departs"] = clock(leaves, at: from)
  answer["arrives"] = clock(
    eta?.expectedArrivalDate ?? request.arrivalDate ?? leaves.addingTimeInterval(seconds), at: to)
  answer["routes"] = routes
  return answer
}

/// How long it takes from each of some places to each of others.
@MainActor func travelTimesAnswer() async -> Any {
  let (starts, ends) = (names("from"), names("to"))
  let found = await places(starts + ends)
  let pairs = starts.flatMap { start in ends.filter { $0 != start }.map { (start, $0) } }
  var times: [Int: MKDirections.ETAResponse] = [:]
  await withTaskGroup(of: (Int, MKDirections.ETAResponse?).self) { group in
    var next = 0
    @MainActor func add() {
      guard next < pairs.count else { return }
      let (index, pair) = (next, pairs[next])
      next += 1
      let request = directions(from: found[pair.0]!, to: found[pair.1]!)
      group.addTask { @MainActor in
        (index, await asked { try await MKDirections(request: request).calculateETA() })
      }
    }
    for _ in 0..<6 { add() }
    for await (index, time) in group {
      times[index] = time
      add()
    }
  }
  return [
    "places": Set(starts + ends).sorted().map { name in
      placeAnswer(found[name]!).merging(["asked": name]) { $1 }
    },
    "times": pairs.enumerated().map { index, pair in
      [
        "from": pair.0, "to": pair.1,
        "meters": times[index].map { Int($0.distance) } ?? NSNull(),
        "minutes": times[index].map { minutes($0.expectedTravelTime) } ?? NSNull(),
      ] as [String: Any]
    },
  ]
}

private func savePNG(_ image: NSImage, name: String) -> String {
  let folder = URL(fileURLWithPath: required("folder"))
  let file = freeName(name, in: folder)
  guard let tiff = image.tiffRepresentation, let bitmap = NSBitmapImageRep(data: tiff),
    let png = bitmap.representation(using: .png, properties: [:]),
    (try? png.write(to: file)) != nil
  else { fail("The picture could not be written into \(folder.path).") }
  return file.path
}

/// A map with a numbered pin on each place in the order given, and the way
/// through them drawn where `--mode` says how it is traveled, but for transit,
/// whose lines Apple doesn't give. The first place
/// of a way is its start, whose pin has a dot, and the stops after it count
/// from 1. A place named again, as a round trip's start is at its end, keeps
/// its first pin.
@MainActor func mapAnswer() async -> Any {
  let wanted = names("places")
  let found = await places(wanted)
  let stops = wanted.map { found[$0]! }
  var lines: [MKPolyline] = []
  if let mode = given["mode"], mode != "transit" {
    for (from, to) in zip(stops, stops.dropFirst()) {
      let request = directions(from: from, to: to)
      if let route = await asked({ try await MKDirections(request: request).calculate() })?
        .routes.first
      {
        lines.append(route.polyline)
      }
    }
  }
  var area = MKMapRect.null
  for stop in stops {
    area = area.union(MKMapRect(origin: MKMapPoint(stop.placemark.coordinate), size: MKMapSize()))
  }
  for line in lines { area = area.union(line.boundingMapRect) }
  // Room around the pins, and never closer than a few blocks.
  let least = 800 * MKMapPointsPerMeterAtLatitude(stops[0].placemark.coordinate.latitude)
  area = area.insetBy(
    dx: -max(area.width * 0.15, (least - area.width) / 2),
    dy: -max(area.height * 0.15, (least - area.height) / 2))
  let options = MKMapSnapshotter.Options()
  options.size = NSSize(width: 1200, height: 900)
  options.mapRect = area
  options.appearance = NSAppearance(named: .aqua)
  if given["satellite"] != nil {
    let seenFromAbove = MKHybridMapConfiguration()
    seenFromAbove.showsTraffic = given["traffic"] != nil
    options.preferredConfiguration = seenFromAbove
  } else {
    let streets = MKStandardMapConfiguration()
    streets.showsTraffic = given["traffic"] != nil
    options.preferredConfiguration = streets
  }
  guard let shot = await asked({ try await MKMapSnapshotter(options: options).start() })
  else { fail("Apple Maps has no map of that area.") }
  let image = NSImage(size: options.size, flipped: false) { bounds in
    shot.image.draw(in: bounds)
    for line in lines {
      let path = NSBezierPath()
      for index in 0..<line.pointCount {
        let at = shot.point(for: line.points()[index].coordinate)
        if index == 0 { path.move(to: at) } else { path.line(to: at) }
      }
      path.lineWidth = 6
      path.lineJoinStyle = .round
      NSColor.systemBlue.withAlphaComponent(0.8).setStroke()
      path.stroke()
    }
    for (index, stop) in stops.enumerated() {
      let here = stop.placemark.coordinate
      if stops[..<index].contains(where: {
        $0.placemark.coordinate.latitude == here.latitude
          && $0.placemark.coordinate.longitude == here.longitude
      }) {
        continue
      }
      let at = shot.point(for: here)
      let circle = NSRect(x: at.x - 17, y: at.y - 17, width: 34, height: 34)
      NSColor.white.setFill()
      NSBezierPath(ovalIn: circle.insetBy(dx: -3, dy: -3)).fill()
      NSColor.systemRed.setFill()
      NSBezierPath(ovalIn: circle).fill()
      let isWay = given["mode"] != nil
      if isWay, index == 0 {
        NSColor.white.setFill()
        NSBezierPath(ovalIn: circle.insetBy(dx: 10, dy: 10)).fill()
        continue
      }
      let number = NSAttributedString(
        string: "\(isWay ? index : index + 1)",
        attributes: [.font: NSFont.boldSystemFont(ofSize: 18), .foregroundColor: NSColor.white])
      let size = number.size()
      number.draw(at: NSPoint(x: at.x - size.width / 2, y: at.y - size.height / 2))
    }
    return true
  }
  return ["file": savePNG(image, name: "Map.png"), "places": stops.map { placeAnswer($0) }]
}

/// A picture from the street in front of a place, where Apple has driven or
/// walked it for Look Around.
@MainActor func lookAroundAnswer() async -> Any {
  let at = await place(required("place"))
  guard let scene = await asked({ try await MKLookAroundSceneRequest(mapItem: at).scene }) ?? nil
  else { fail("Apple has no Look Around pictures at \(at.name ?? required("place")).") }
  let options = MKLookAroundSnapshotter.Options()
  options.size = CGSize(width: 1200, height: 800)
  guard
    let shot = await asked({
      try await MKLookAroundSnapshotter(scene: scene, options: options).snapshot
    })
  else { fail("Apple has no Look Around picture at \(at.name ?? required("place")).") }
  return ["file": savePNG(shot.image, name: "Look Around.png"), "place": placeAnswer(at)]
}

import Foundation
import MusicKit
import iTunesLibrary

// The Music library through the iTunesLibrary framework, read-only: its
// playlists and the songs in it, with what Music knows of each (plays,
// ratings, when it was added and last played). macOS asks once, under
// Media & Apple Music; MusicKit is what asks and answers where the user
// stands, since iTunesLibrary has no way to.

/// Asks once, the first time; after that answers from what the user chose.
func requireMusicAccess() async {
  switch MusicAuthorization.currentStatus {
  case .authorized:
    return
  case .denied, .restricted:
    fail(
      "Instrument is not allowed to use your music library. The user can allow it under System Settings, Privacy & Security, Media & Apple Music.",
      2)
  default:
    if await MusicAuthorization.request() != .authorized {
      fail(
        "The user declined access to their music library. Only they can change it, under System Settings, Privacy & Security, Media & Apple Music.",
        2)
    }
  }
}

func musicAccess(request: Bool) async -> String {
  var status = MusicAuthorization.currentStatus
  if request && status == .notDetermined {
    status = await MusicAuthorization.request()
  }
  switch status {
  case .authorized: return "allowed"
  case .denied: return "denied"
  case .restricted: return "restricted"
  case .notDetermined: return "not-asked"
  @unknown default: return "unknown"
  }
}

func musicLibrary() -> ITLibrary {
  do {
    return try ITLibrary(apiVersion: "1.1")
  } catch {
    fail("Music's library could not be read: \(error.localizedDescription)")
  }
}

/// The playlists a person made or Music keeps for them, in Music's order;
/// the library itself and folders are left out, since neither is a list of songs.
func listedPlaylists(_ library: ITLibrary) -> [ITLibPlaylist] {
  library.allPlaylists.filter { !$0.isPrimary && $0.kind != .folder }
}

/// An item's or playlist's persistent ID as Music's scripting writes it, 16
/// hexadecimal digits, which is how Music's scripts find it.
func persistentId(_ id: NSNumber) -> String {
  String(format: "%016llX", id.uint64Value)
}

func playlistsAnswer() -> [[String: Any]] {
  listedPlaylists(musicLibrary()).map { playlist in
    [
      "count": playlist.items.count,
      "id": persistentId(playlist.persistentID),
      "name": playlist.name,
      "smart": playlist.kind == .smart || playlist.distinguishedKind != .kindNone,
    ] as [String: Any]
  }
}

/// The playlist `named` names, by its id or else its name; two playlists of
/// that name are told apart by their ids.
func playlistNamed(_ named: String, in library: ITLibrary) -> ITLibPlaylist {
  let all = listedPlaylists(library)
  if let match = all.first(where: {
    persistentId($0.persistentID).caseInsensitiveCompare(named) == .orderedSame
  }) {
    return match
  }
  let matches = all.filter { $0.name.caseInsensitiveCompare(named) == .orderedSame }
  if matches.count > 1 {
    let ids = matches.map { persistentId($0.persistentID) }.joined(separator: ", ")
    fail("More than one playlist is named \(named); name one by its id: \(ids).")
  }
  guard let match = matches.first else {
    let names = all.map(\.name).joined(separator: ", ")
    fail("There is no playlist named \(named). There are: \(names).")
  }
  return match
}

func kindName(_ kind: ITLibMediaItemMediaKind) -> String {
  switch kind {
  case .kindSong: return "song"
  case .kindMusicVideo: return "music video"
  case .kindPodcast: return "podcast"
  case .kindAudiobook: return "audiobook"
  case .kindMovie, .kindHomeVideo: return "movie"
  case .kindTVShow: return "tv show"
  default: return "other"
  }
}

func songAnswer(_ item: ITLibMediaItem) -> [String: Any] {
  [
    "added": iso(item.addedDate),
    "album": item.album.title ?? NSNull(),
    "artist": item.artist?.name ?? NSNull(),
    "genre": item.genre.isEmpty ? NSNull() : item.genre,
    "id": persistentId(item.persistentID),
    "kind": kindName(item.mediaKind),
    "lastPlayed": iso(item.lastPlayedDate),
    "plays": item.playCount,
    // Music rates in stars, stored as 0 to 100; one it worked out from the
    // album's is no rating the person gave.
    "rating": item.rating > 0 && !item.isRatingComputed ? item.rating / 20 : NSNull(),
    "seconds": item.totalTime / 1000,
    "title": item.title,
    "year": item.year > 0 ? item.year : NSNull(),
  ]
}

/// Whether every word of `search` is somewhere in the item's title, artist,
/// album, album artist, genre or composer.
func songMatches(_ item: ITLibMediaItem, _ words: [String]) -> Bool {
  let text = [
    item.title, item.artist?.name, item.album.title, item.album.albumArtist, item.genre,
    item.composer,
  ].compactMap { $0 }.joined(separator: " ")
  return words.allSatisfy { text.range(of: $0, options: [.caseInsensitive, .diacriticInsensitive]) != nil }
}

func fieldHas(_ field: String?, _ wanted: String?) -> Bool {
  guard let wanted else { return true }
  return field?.range(of: wanted, options: [.caseInsensitive, .diacriticInsensitive]) != nil
}

func songsAnswer() -> [[String: Any]] {
  let library = musicLibrary()
  var items =
    given["playlist"].map { playlistNamed($0, in: library).items } ?? library.allMediaItems
  let words = (given["search"] ?? "").split(separator: " ").map(String.init)
  items = items.filter { item in
    (words.isEmpty || songMatches(item, words))
      && fieldHas(item.artist?.name ?? item.album.albumArtist, given["artist"])
      && fieldHas(item.album.title, given["album"])
      && fieldHas(item.genre, given["genre"])
      && (given["kind"] == nil || kindName(item.mediaKind) == given["kind"])
  }
  switch given["sort"] {
  case nil:
    // A playlist keeps its own order; the library reads newest first.
    if given["playlist"] == nil {
      items.sort { ($0.addedDate ?? .distantPast) > ($1.addedDate ?? .distantPast) }
    }
  case "plays": items.sort { $0.playCount > $1.playCount }
  case "played":
    items.sort { ($0.lastPlayedDate ?? .distantPast) > ($1.lastPlayedDate ?? .distantPast) }
  case "added":
    items.sort { ($0.addedDate ?? .distantPast) > ($1.addedDate ?? .distantPast) }
  case let other?: fail("--sort takes added, played or plays, not \(other).")
  }
  return limited(items).map(songAnswer)
}

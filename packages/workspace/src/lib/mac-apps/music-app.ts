import { z } from "zod";

import { parseRecords } from "./records";
import {
  defineTool,
  helperFlags,
  type MacAppDefinition,
  runHelper,
  runScript,
  type ScriptErrors,
  type ToolContext,
  ToolRefusal,
} from "./tool";

const DEFAULT_LIMIT = 50;

const PlaylistSchema = z.object({
  count: z.number(),
  id: z.string(),
  link: z.null(),
  name: z.string(),
  smart: z.boolean(),
});

const SongSchema = z.object({
  added: z.string().nullable(),
  album: z.string().nullable(),
  artist: z.string().nullable(),
  genre: z.string().nullable(),
  id: z.string(),
  kind: z.string(),
  lastPlayed: z.string().nullable(),
  link: z.null(),
  plays: z.number(),
  rating: z.number().nullable(),
  seconds: z.number(),
  title: z.string(),
  year: z.number().nullable(),
});

const NowPlayingSchema = {
  position: z.number().nullable(),
  state: z.string(),
  track: z
    .object({
      album: z.string(),
      artist: z.string(),
      id: z.string(),
      link: z.null(),
      seconds: z.number(),
      title: z.string(),
    })
    .nullable(),
};

/**
 * The handlers Music's scripts share: the separator, text from a value that
 * may be missing, what is playing, as `nowPlaying` writes it (the player's
 * state, then the track's persistent ID, name, artist, album and length in
 * seconds, and the seconds played so far), and the playlist a call names,
 * by its persistent ID or else its name, never a folder (a folder playlist
 * is a user playlist too). Two playlists of one name are refused with
 * their ids, error 9034.
 */
const MUSIC_HELPERS = `property US : character id 31

on str(x)
	if x is missing value then return ""
	return x as text
end str

on nowPlaying()
	tell application id "com.apple.Music"
		set theState to player state as text
		if theState is "stopped" then return theState
		try
			set theTrack to current track
			return theState & US & (persistent ID of theTrack) & US & my str(name of theTrack) & US & my str(artist of theTrack) & US & my str(album of theTrack) & US & ((round (duration of theTrack)) as text) & US & ((round player position) as text)
		on error
			return theState
		end try
	end tell
end nowPlaying

on playlistNamed(wanted)
	tell application id "com.apple.Music"
		set found to (every user playlist whose persistent ID is wanted and special kind is not folder)
		if (count of found) is 0 then set found to (every user playlist whose name is wanted and special kind is not folder)
		if (count of found) is 0 then error number 9032
		if (count of found) is greater than 1 then
			set ids to {}
			repeat with each in found
				set end of ids to persistent ID of each
			end repeat
			set saved to AppleScript's text item delimiters
			set AppleScript's text item delimiters to ", "
			set idsText to ids as text
			set AppleScript's text item delimiters to saved
			error idsText number 9034
		end if
		return item 1 of found
	end tell
end playlistNamed
`;

/**
 * Music's scripts, by what each does. Whatever a call supplies reaches a
 * script only as an `on run argv` value, never as script text.
 */
export const MUSIC_SCRIPTS = {
  addToPlaylist: `${MUSIC_HELPERS}
on run argv
	set wanted to item 1 of argv
	set missing to {}
	set added to 0
	tell application id "com.apple.Music"
		set thePlaylist to my playlistNamed(wanted)
		if smart of thePlaylist then error number 9033
		if genius of thePlaylist then error number 9035
		repeat with i from 2 to count of argv
			set theId to item i of argv
			set matches to (every track of library playlist 1 whose persistent ID is theId)
			if (count of matches) is 0 then
				set end of missing to theId
			else
				duplicate item 1 of matches to thePlaylist
				set added to added + 1
			end if
		end repeat
		set theName to name of thePlaylist
	end tell
	set saved to AppleScript's text item delimiters
	set AppleScript's text item delimiters to ","
	set missingText to missing as text
	set AppleScript's text item delimiters to saved
	return theName & US & (added as text) & US & missingText
end run
`,
  control: `${MUSIC_HELPERS}
on run argv
	-- Outside any tell, so asking doesn't open Music.
	if not (application id "com.apple.Music" is running) then return "not running"
	tell application id "com.apple.Music"
		if (item 1 of argv) is "pause" then
			pause
		else if (item 1 of argv) is "next" then
			next track
		else if (item 1 of argv) is "previous" then
			previous track
		end if
	end tell
	return my nowPlaying()
end run
`,
  play: `${MUSIC_HELPERS}
on run argv
	set wanted to item 2 of argv
	tell application id "com.apple.Music"
		if (item 1 of argv) is "song" then
			set found to (every track of library playlist 1 whose persistent ID is wanted)
			if (count of found) is 0 then error number 9031
			play item 1 of found
		else if (item 1 of argv) is "playlist" then
			set found to (every user playlist whose name is wanted)
			if (count of found) is 0 then error number 9032
			play item 1 of found
		else
			play
		end if
	end tell
	return my nowPlaying()
end run
`,
} as const;

/** What is playing, from the line `nowPlaying` writes. */
function nowPlayingOf(output: string) {
  const [state = "stopped", id, title, artist, album, seconds, position] =
    parseRecords(output)[0] ?? [];
  return {
    position: position === undefined ? null : Number(position),
    state,
    track:
      id === undefined
        ? null
        : {
            album: album ?? "",
            artist: artist ?? "",
            id,
            link: null,
            seconds: Number(seconds),
            title: title ?? "",
          },
  };
}

/** The answer to a call that changes what plays: what is playing now. */
async function playing(
  context: ToolContext,
  script: string,
  values: string[],
  errors: ScriptErrors = {},
) {
  const structured = nowPlayingOf(
    await runScript(context, script, values, errors),
  );
  const { track } = structured;
  return {
    structured,
    text: track
      ? `${structured.state === "playing" ? "Playing" : `Music is ${structured.state} on`} "${track.title}"${track.artist ? ` by ${track.artist}` : ""}.`
      : `Music is ${structured.state}.`,
  };
}

const PLAYLIST_ERRORS = (name: string): ScriptErrors => ({
  9032: `Music has no playlist of the person's own with the id or name "${name}". list_playlists lists them.`,
  9033: `"${name}" is a smart playlist, which Music fills in itself.`,
  9034: (ids) =>
    `More than one playlist is named ${name}; name one by its id: ${ids}.`,
  9035: `"${name}" is a Genius playlist, which Music fills in itself.`,
});

export const MUSIC_APP: MacAppDefinition = {
  about:
    "Music on this Mac: its playlists, and the songs in its library with plays, ratings and when each was added and last played. It plays, pauses and skips, and adds songs to the person's own playlists.",
  bundleId: "com.apple.Music",
  name: "Music",
  permissions: [
    { allows: "See your library", id: "library", needs: "app" },
    {
      allows: "Play music and add songs to playlists",
      id: "playback",
      needs: "control",
    },
  ],
  server: "apple-music",
  through: "helper",
  tools: [
    defineTool({
      description:
        "Every playlist, with how many songs it has: the person's own and the smart ones Music keeps.",
      input: {},
      name: "list_playlists",
      output: { playlists: z.array(PlaylistSchema) },
      readOnly: true,
      run: async (_input, context) => ({
        structured: {
          playlists: (
            await runHelper(
              context,
              ["playlists"],
              z.array(PlaylistSchema.omit({ link: true })),
            )
          ).map((playlist) => ({ ...playlist, link: null })),
        },
      }),
    }),
    defineTool({
      description:
        "Songs and other items in the library, newest added first (a playlist in its own order), each with its id, artist, album, genre, year, length in seconds, plays, the person's rating in stars, and when it was added and last played. search matches every word against title, artist, album, genre and composer; the rest narrow it.",
      input: {
        album: z.string().min(1).optional(),
        artist: z.string().min(1).optional(),
        genre: z.string().min(1).optional(),
        kind: z
          .enum([
            "song",
            "music video",
            "podcast",
            "audiobook",
            "movie",
            "tv show",
          ])
          .optional(),
        limit: z
          .int()
          .positive()
          .optional()
          .meta({
            description: `At most this many, ${DEFAULT_LIMIT} by default.`,
          }),
        playlist: z
          .string()
          .min(1)
          .optional()
          .meta({ description: "Only this playlist's, by its id or name." }),
        search: z.string().min(1).optional(),
        sort: z.enum(["added", "played", "plays"]).optional().meta({
          description:
            "added: newest first; played: most recently played first; plays: most played first.",
        }),
      },
      limited: { default: DEFAULT_LIMIT, list: "songs" },
      name: "find_songs",
      output: { songs: z.array(SongSchema) },
      readOnly: true,
      run: async (input, context, take) => ({
        structured: {
          songs: (
            await runHelper(
              context,
              ["songs", ...helperFlags({ ...input, limit: take })],
              z.array(SongSchema.omit({ link: true })),
            )
          ).map((song) => ({ ...song, link: null })),
        },
      }),
    }),
    defineTool({
      automation: true,
      description:
        "What Music is playing, whether it is playing or paused, and how far into the track it is, in seconds.",
      input: {},
      name: "now_playing",
      output: NowPlayingSchema,
      readOnly: true,
      run: (_input, context) =>
        playing(context, MUSIC_SCRIPTS.control, ["now"]),
    }),
    defineTool({
      automation: true,
      description:
        "Play a song by the id find_songs printed, or a playlist by its id or name; with neither, carry on with what was playing.",
      input: {
        playlist: z.string().min(1).optional(),
        song: z.string().min(1).optional(),
      },
      name: "play",
      output: NowPlayingSchema,
      readOnly: false,
      run: ({ playlist, song }, context) => {
        if (song !== undefined && playlist !== undefined) {
          throw new ToolRefusal("play takes a song or a playlist, not both.");
        }
        return playing(
          context,
          MUSIC_SCRIPTS.play,
          song !== undefined
            ? ["song", song]
            : playlist !== undefined
              ? ["playlist", playlist]
              : ["resume", ""],
          {
            9031: `Music's library has no song with the id "${song ?? ""}". Ids come from find_songs.`,
            ...PLAYLIST_ERRORS(playlist ?? ""),
          },
        );
      },
    }),
    defineTool({
      automation: true,
      description: "Pause Music.",
      input: {},
      name: "pause",
      output: NowPlayingSchema,
      readOnly: false,
      run: (_input, context) =>
        playing(context, MUSIC_SCRIPTS.control, ["pause"]),
    }),
    defineTool({
      automation: true,
      description: "Skip to the next track.",
      input: {},
      name: "next_track",
      output: NowPlayingSchema,
      readOnly: false,
      run: (_input, context) =>
        playing(context, MUSIC_SCRIPTS.control, ["next"]),
    }),
    defineTool({
      automation: true,
      description: "Go back to the previous track.",
      input: {},
      name: "previous_track",
      output: NowPlayingSchema,
      readOnly: false,
      run: (_input, context) =>
        playing(context, MUSIC_SCRIPTS.control, ["previous"]),
    }),
    defineTool({
      automation: true,
      description:
        "Add songs, by the ids find_songs printed, to the end of one of the person's own playlists, by its id or name.",
      input: {
        playlist: z.string().min(1),
        songs: z.array(z.string().min(1)).min(1),
      },
      name: "add_to_playlist",
      output: {
        added: z.number(),
        missing: z.array(z.string()),
        playlist: z.string(),
      },
      readOnly: false,
      run: async ({ playlist, songs }, context) => {
        const output = await runScript(
          context,
          MUSIC_SCRIPTS.addToPlaylist,
          [playlist, ...songs],
          {
            ...PLAYLIST_ERRORS(playlist),
            [-54]: `Music won't let songs be added to "${playlist}"; only the person's own playlists take them.`,
          },
        );
        const [name = playlist, added = "0", missing = ""] =
          parseRecords(output)[0] ?? [];
        const notFound = missing.split(",").filter(Boolean);
        return {
          structured: {
            added: Number(added),
            missing: notFound,
            playlist: name,
          },
          text: `Added ${added} to "${name}".${notFound.length > 0 ? ` Music's library has no song with the id ${notFound.join(", ")}.` : ""}`,
        };
      },
    }),
  ],
};

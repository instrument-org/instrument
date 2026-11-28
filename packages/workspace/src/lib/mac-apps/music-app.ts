import { z } from "zod";

import {
  defineTool,
  helperFlags,
  type MacAppDefinition,
  runHelper,
} from "./tool";

const DEFAULT_LIMIT = 50;

const PlaylistSchema = z.object({
  count: z.number(),
  name: z.string(),
  smart: z.boolean(),
});

const SongSchema = z.object({
  added: z.string().nullable(),
  album: z.string().nullable(),
  artist: z.string().nullable(),
  genre: z.string().nullable(),
  kind: z.string(),
  lastPlayed: z.string().nullable(),
  plays: z.number(),
  rating: z.number().nullable(),
  seconds: z.number(),
  title: z.string(),
  year: z.number().nullable(),
});

export const MUSIC_APP: MacAppDefinition = {
  about:
    "Music on this Mac: its playlists, and the songs in its library with plays, ratings and when each was added and last played. It only reads.",
  bundleId: "com.apple.Music",
  name: "Music",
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
          playlists: await runHelper(
            context,
            ["playlists"],
            z.array(PlaylistSchema),
          ),
        },
      }),
    }),
    defineTool({
      description:
        "Songs and other items in the library, newest added first (a playlist in its own order), with artist, album, genre, year, length in seconds, plays, the person's rating in stars, and when each was added and last played. search matches every word against title, artist, album, genre and composer; the rest narrow it.",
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
          .meta({ description: "Only this playlist's, by its name." }),
        search: z.string().min(1).optional(),
        sort: z.enum(["added", "played", "plays"]).optional().meta({
          description:
            "added: newest first; played: most recently played first; plays: most played first.",
        }),
      },
      name: "find_songs",
      output: { songs: z.array(SongSchema) },
      readOnly: true,
      run: async ({ limit, ...rest }, context) => ({
        structured: {
          songs: await runHelper(
            context,
            [
              "songs",
              ...helperFlags({ ...rest, limit: limit ?? DEFAULT_LIMIT }),
            ],
            z.array(SongSchema),
          ),
        },
      }),
    }),
  ],
};

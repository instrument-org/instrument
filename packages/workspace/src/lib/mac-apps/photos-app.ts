import { z } from "zod";

import {
  defineTool,
  helperFlags,
  type MacAppDefinition,
  runHelper,
  runScript,
} from "./tool";

const DEFAULT_LIMIT = 50;

/** As many as one search asks Photos for, which answers one at a time. */
const MAX_SEARCH = 500;

const DATE_WORDS =
  "today, yesterday, 2026-10-06, or 2026-10-06T14:30 in local time";

const AlbumSchema = z.object({
  count: z.number(),
  name: z.string(),
  shared: z.boolean(),
  smart: z.boolean(),
});

const PhotoSchema = z.object({
  date: z.string().nullable(),
  duration: z.number().nullable(),
  favorite: z.boolean(),
  file: z.string().nullable(),
  height: z.number(),
  id: z.string(),
  kind: z.enum(["photo", "video"]),
  location: z
    .object({ latitude: z.number(), longitude: z.number() })
    .nullable(),
  width: z.number(),
});

/**
 * Photos' own search, the one its search field runs (people, places, things
 * in a picture, text in it), answering the ids of what it found, one per
 * line, in Photos' order. PhotoKit has no search; Photos' scripting does,
 * and its ids are PhotoKit's.
 */
const SEARCH_SCRIPT = `on run argv
	set wanted to item 1 of argv
	set most to (item 2 of argv) as integer
	tell application "Photos"
		set found to search for wanted
		set ids to {}
		repeat with each in found
			if (count of ids) is greater than or equal to most then exit repeat
			set end of ids to id of each
		end repeat
	end tell
	set saved to AppleScript's text item delimiters
	set AppleScript's text item delimiters to linefeed
	set out to ids as text
	set AppleScript's text item delimiters to saved
	return out
end run`;

/**
 * Why a search can't run, said for the agent. Automation is its own
 * permission, apart from the library's: without it the rest of the app
 * still works, so the agent is pointed there instead of at a card.
 */
const SEARCH_ERRORS: Record<number, string> = {
  [-1743]:
    "macOS keeps Instrument from searching in Photos: that takes Photos under System Settings, Privacy & Security, Automation, Instrument. Without it, find photos by date, album or favorites instead, and tell the person how to turn search on.",
  [-1712]:
    "Photos didn't answer the search in time. macOS may be asking the person whether Instrument can control Photos; say so and try again once they answer.",
};

export const PHOTOS_APP: MacAppDefinition = {
  about:
    "Photos on this Mac: its albums, and the photos and videos in its library, iCloud Photos included. It only reads: it copies photos into a folder and never changes the library.",
  bundleId: "com.apple.Photos",
  name: "Photos",
  server: "apple-photos",
  through: "helper",
  tools: [
    defineTool({
      description:
        "Every album, with how many photos and videos it has: Favorites, Recently Added, Screenshots and the other smart albums first, then the person's own and shared ones.",
      input: {},
      name: "list_albums",
      output: { albums: z.array(AlbumSchema) },
      readOnly: true,
      run: async (_input, context) => ({
        structured: {
          albums: await runHelper(context, ["albums"], z.array(AlbumSchema)),
        },
      }),
    }),
    defineTool({
      description: `Photos and videos, newest first, with each one's id, date, size, place and file name. search runs Photos' own search (people, places, things in the picture, text in it, as Photos' search field does) and the rest narrow it. A date is ${DATE_WORDS}.`,
      input: {
        album: z
          .string()
          .min(1)
          .optional()
          .meta({ description: "Only this album's, by its name." }),
        favorites: z
          .boolean()
          .optional()
          .meta({ description: "Only favorites." }),
        from: z.string().min(1).optional(),
        kind: z.enum(["photo", "video"]).optional(),
        limit: z
          .int()
          .positive()
          .optional()
          .meta({
            description: `At most this many, ${DEFAULT_LIMIT} by default.`,
          }),
        oldest: z
          .boolean()
          .optional()
          .meta({ description: "Oldest first instead." }),
        search: z.string().min(1).optional(),
        to: z
          .string()
          .min(1)
          .optional()
          .meta({ description: "The last day, included." }),
      },
      name: "find_photos",
      output: { photos: z.array(PhotoSchema) },
      readOnly: true,
      run: async ({ limit, search, ...rest }, context) => {
        const ids =
          search === undefined
            ? undefined
            : (
                await runScript(
                  context,
                  SEARCH_SCRIPT,
                  [search, String(MAX_SEARCH)],
                  SEARCH_ERRORS,
                )
              )
                .split("\n")
                .filter((id) => id.length > 0);
        if (search !== undefined && ids?.length === 0) {
          return {
            structured: { photos: [] },
            text: `Photos found nothing for "${search}".`,
          };
        }
        return {
          structured: {
            photos: await runHelper(
              context,
              [
                "photos",
                ...helperFlags({
                  ...rest,
                  ids: ids?.join(","),
                  limit: limit ?? DEFAULT_LIMIT,
                }),
              ],
              z.array(PhotoSchema),
            ),
          },
        };
      },
    }),
    defineTool({
      description:
        "Copy photos and videos into a folder of yours, by the ids find_photos printed. A photo comes as a JPEG at most 2048 pixels on its longest side, to look at or share, unless size is original (the file as Photos keeps it: HEIC, RAW). A video is always the original. Nothing in Photos changes.",
      folders: ["to"],
      input: {
        ids: z.array(z.string().min(1)).min(1),
        size: z.enum(["large", "original"]).optional(),
        to: z.string().min(1).meta({
          description:
            "The folder the copies go in, which has to exist. A name already there gets a number added.",
        }),
      },
      name: "export_photos",
      output: {
        copied: z.array(z.object({ id: z.string(), path: z.string() })),
      },
      readOnly: true,
      run: async ({ ids, size, to }, context) => {
        const copied = await runHelper(
          context,
          ["export", ...helperFlags({ ids: ids.join(","), size, to })],
          z.array(z.object({ id: z.string(), path: z.string() })),
        );
        return {
          structured: { copied },
          text: copied.map((each) => each.path).join("\n"),
        };
      },
    }),
  ],
};

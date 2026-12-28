import { z } from "zod";

import {
  defineTool,
  helperFlags,
  type MacAppDefinition,
  runHelper,
  runScript,
  ToolRefusal,
} from "./tool";

const DEFAULT_LIMIT = 50;

/** As many of what one search found as are looked through, since Photos answers one at a time. */
const MAX_SEARCH = 500;

const DATE_WORDS =
  "today, yesterday, 2026-10-06, or 2026-10-06T14:30 in local time";

const AlbumSchema = z.object({
  count: z.number(),
  id: z.string(),
  link: z.string().nullable(),
  name: z.string(),
  shared: z.boolean(),
  smart: z.boolean(),
});

const PhotoSchema = z.object({
  caption: z.string().nullable(),
  date: z.string().nullable(),
  duration: z.number().nullable(),
  favorite: z.boolean(),
  file: z.string().nullable(),
  height: z.number(),
  id: z.string(),
  keywords: z.array(z.string()),
  kind: z.enum(["photo", "video"]),
  link: z.string().nullable(),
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
const Ids = z.array(z.string().min(1)).min(1).meta({
  description: "The photos' ids, as find_photos printed them.",
});

const Album = z.string().min(1).meta({
  description: "The album's id, as list_albums printed it, or its name.",
});

const AlbumChangeSchema = z.object({
  album: z.string(),
  count: z.number(),
  id: z.string(),
});

const NewAlbumSchema = z.object({
  id: z.string(),
  link: z.string().nullable(),
  name: z.string(),
});

const ImportedSchema = z.object({
  file: z.string(),
  id: z.string(),
  link: z.string().nullable(),
});

const FavoriteSchema = z.object({
  favorite: z.boolean(),
  ids: z.array(z.string()),
});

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

export const PHOTOS_APP: MacAppDefinition = {
  about:
    "Photos on this Mac: its albums, and the photos and videos in its library, iCloud Photos included. It copies photos into a folder, imports files, makes albums and fills them, and marks favorites; it never deletes a photo.",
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
      automation: ["search"],
      description: `Photos and videos, newest first, with each one's id, date, size, place, file name, caption and keywords. words matches captions, keywords and file names; search runs Photos' own search (people, places, things in the picture, text in it, as Photos' search field does), which the first time asks the person to let Instrument control Photos, so prefer words where it can find what's wanted. The rest narrow either. A date is ${DATE_WORDS}.`,
      input: {
        album: z
          .string()
          .min(1)
          .optional()
          .meta({ description: "Only this album's, by its id or name." }),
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
        words: z.string().min(1).optional().meta({
          description:
            "Only those whose caption, keywords or file name have every one of these words (macOS 27 and later).",
        }),
      },
      limited: { default: DEFAULT_LIMIT, list: "photos" },
      name: "find_photos",
      output: { photos: z.array(PhotoSchema) },
      readOnly: true,
      run: async ({ search, ...rest }, context, take) => {
        const ids =
          search === undefined
            ? undefined
            : (
                await runScript(context, SEARCH_SCRIPT, [
                  search,
                  String(MAX_SEARCH + 1),
                ])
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
          ...(search !== undefined &&
            ids !== undefined &&
            ids.length > MAX_SEARCH && {
              missed: `Photos found more than ${MAX_SEARCH} for "${search}" and only its first ${MAX_SEARCH} were looked through, so some may be missing. Search for something narrower to reach them.`,
            }),
          structured: {
            photos: await runHelper(
              context,
              [
                "photos",
                ...helperFlags({
                  ...rest,
                  ids: ids?.slice(0, MAX_SEARCH).join(","),
                  limit: take,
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
        ids: Ids,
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
    defineTool({
      description:
        "Make a new album of the person's own, empty, to add photos to by its id. A name one of their albums has already is refused.",
      input: { name: z.string().min(1) },
      name: "make_album",
      output: NewAlbumSchema.shape,
      readOnly: false,
      run: async ({ name }, context) => ({
        structured: await runHelper(
          context,
          ["make-album", ...helperFlags({ name })],
          NewAlbumSchema,
        ),
      }),
    }),
    defineTool({
      description:
        "Add photos and videos to one of the person's own albums. Smart albums fill themselves; for Favorites, use set_favorite.",
      input: { album: Album, ids: Ids },
      name: "add_to_album",
      output: AlbumChangeSchema.shape,
      readOnly: false,
      run: async ({ album, ids }, context) => ({
        structured: await runHelper(
          context,
          ["add-to-album", ...helperFlags({ album, ids: ids.join(",") })],
          AlbumChangeSchema,
        ),
      }),
    }),
    defineTool({
      description:
        "Take photos and videos out of one of the person's own albums. They stay in the library and in every other album.",
      input: { album: Album, ids: Ids },
      name: "remove_from_album",
      output: AlbumChangeSchema.shape,
      readOnly: false,
      run: async ({ album, ids }, context) => ({
        structured: await runHelper(
          context,
          ["remove-from-album", ...helperFlags({ album, ids: ids.join(",") })],
          AlbumChangeSchema,
        ),
      }),
    }),
    defineTool({
      description:
        "Import image and video files into the library, and into one of the person's own albums when album is given. The files stay where they are.",
      files: ["files"],
      input: {
        album: Album.optional(),
        files: z.array(z.string().min(1)).min(1).meta({
          description: "Paths of the files, which you have to be able to read.",
        }),
      },
      name: "import_photos",
      output: { imported: z.array(ImportedSchema) },
      readOnly: false,
      run: async ({ album, files }, context) => {
        if (files.some((file) => file.includes("\n"))) {
          throw new ToolRefusal("A file's path can't have a line break.");
        }
        return {
          structured: {
            imported: await runHelper(
              context,
              ["import", ...helperFlags({ album, files: files.join("\n") })],
              z.array(ImportedSchema),
            ),
          },
        };
      },
    }),
    defineTool({
      description:
        "Mark photos and videos as favorites, or take the mark off with favorite false.",
      input: { favorite: z.boolean().optional(), ids: Ids },
      name: "set_favorite",
      output: FavoriteSchema.shape,
      readOnly: false,
      run: async ({ favorite, ids }, context) => ({
        structured: await runHelper(
          context,
          [
            "set-favorite",
            ...helperFlags({
              favorite: String(favorite ?? true),
              ids: ids.join(","),
            }),
          ],
          FavoriteSchema,
        ),
      }),
    }),
  ],
};

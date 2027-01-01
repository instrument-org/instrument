import { z } from "zod";

import {
  ListedPhotoShape,
  listedPhoto,
  ShowField,
  SORTING_WORDS,
  SortedCountsShape,
  sortedList,
  SortedRowSchema,
} from "./photo-sorting";
import {
  defineTool,
  helperFlags,
  HelperTimedOut,
  type MacAppDefinition,
  runHelper,
  runScript,
  type ToolContext,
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

/** What narrows the library, for a list of photos and for a sorting of them. */
const Filters = {
  album: z
    .string()
    .min(1)
    .optional()
    .meta({ description: "Only this album's, by its id or name." }),
  favorites: z.boolean().optional().meta({ description: "Only favorites." }),
  from: z.string().min(1).optional(),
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
};

const Limit = z
  .int()
  .positive()
  .optional()
  .meta({ description: `At most this many, ${DEFAULT_LIMIT} by default.` });

/**
 * Photos' own search, the one its search field runs (people, places, things
 * in a picture, text in it), answering the ids of what it found, one per
 * line, in Photos' order. PhotoKit has no search; Photos' scripting does,
 * and its ids are PhotoKit's.
 */
const Ids = z.array(z.string().min(1)).min(1).meta({
  description: "The photos' ids, as find_photos printed them.",
});

/** How a reply shows a photo without a copy of it (`photo-address.ts` in `shared` reads it). */
const SHOWING_WORDS =
  "To show photos in your reply, write each as a picture by its id, ![what it is](instrument://photo/<id>), several in one paragraph to set them in rows: they are read from Photos as they are drawn, no copy is made, and they show only on this Mac.";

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

const DeletedSchema = z.object({
  declined: z.boolean(),
  deleted: z.array(z.string()),
  kept: z.array(z.object({ id: z.string(), why: z.string() })),
  missing: z.array(z.string()),
});

/** macOS's dialog outlives the helper that raised it (`PhotoDeleting.swift`). */
const DELETE_UNANSWERED =
  "The person hasn't answered macOS's dialog about this delete, so this stopped waiting. The dialog may still be on their screen, and Delete there still deletes every one of these photos. Don't tell them nothing was deleted, and don't call this again yet: a second call puts up a second dialog. Ask them to answer the one on screen, and what they pressed.";

const photos = (count: number) => `${count} photo${count === 1 ? "" : "s"}`;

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
 * The ids of what Photos' own search finds, at most `MAX_SEARCH` of them,
 * with what to say where it found more; undefined where nothing is searched
 * for.
 */
async function searched(
  context: ToolContext,
  search: string | undefined,
): Promise<{ ids: string[]; missed?: string } | undefined> {
  if (search === undefined) {
    return undefined;
  }
  const ids = (
    await runScript(context, SEARCH_SCRIPT, [search, String(MAX_SEARCH + 1)])
  )
    .split("\n")
    .filter((id) => id.length > 0);
  return {
    ids: ids.slice(0, MAX_SEARCH),
    ...(ids.length > MAX_SEARCH && {
      missed: `Photos found more than ${MAX_SEARCH} for "${search}" and only its first ${MAX_SEARCH} were looked through, so some may be missing. Search for something narrower to reach them.`,
    }),
  };
}

export const PHOTOS_APP: MacAppDefinition = {
  about:
    "Photos on this Mac: its albums, and the photos and videos in its library, iCloud Photos included. It sorts many photos at once (the best, the blurry, the near copies), copies photos into a folder, imports files, makes albums and fills them, marks favorites, and deletes photos, which macOS asks the person about each time.",
  bundleId: "com.apple.Photos",
  name: "Photos",
  permissions: [
    { allows: "See and organize your photos", id: "library", needs: "app" },
    {
      allows: "Search for people, places and things in photos",
      id: "search",
      needs: "control",
    },
  ],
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
      description: `Photos and videos, newest first, with each one's id, date, size, place, file name, caption and keywords. words matches captions, keywords and file names; search runs Photos' own search (people, places, things in the picture, text in it, as Photos' search field does), which needs the person to let Instrument control Photos, so prefer words where it can find what's wanted. The rest narrow either. A date is ${DATE_WORDS}. ${SHOWING_WORDS}`,
      input: {
        ...Filters,
        kind: z.enum(["photo", "video"]).optional(),
        limit: Limit,
        oldest: z
          .boolean()
          .optional()
          .meta({ description: "Oldest first instead." }),
      },
      limited: { default: DEFAULT_LIMIT, list: "photos" },
      name: "find_photos",
      output: { photos: z.array(PhotoSchema) },
      readOnly: true,
      run: async ({ search, ...rest }, context, take) => {
        const found = await searched(context, search);
        if (search !== undefined && found?.ids.length === 0) {
          return {
            structured: { photos: [] },
            text: `Photos found nothing for "${search}".`,
          };
        }
        return {
          missed: found?.missed,
          structured: {
            photos: await runHelper(
              context,
              [
                "photos",
                ...helperFlags({
                  ...rest,
                  ids: found?.ids.join(","),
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
      automation: ["search"],
      description: `Sort many photos without looking at each one: this Mac scores every photo, finds the blurry ones, and puts near copies in groups with the best of each. No picture is sent anywhere and no file is made. It takes find_photos' filters, or ids; videos are left out. ${SORTING_WORDS} bytes is each photo's size, and what all the blurry ones and near copies take up, on macOS 27 and later. Every call judges the photos again, a thousand in up to a minute, so for a long list pass a large limit once and write it to a file with --out. It needs macOS 15 or later.`,
      input: {
        ...Filters,
        ids: Ids.optional(),
        limit: Limit,
        show: ShowField,
      },
      limited: { default: DEFAULT_LIMIT, list: "photos" },
      name: "sort_photos",
      output: {
        ...SortedCountsShape,
        photos: z.array(
          z.object({
            file: z.string().optional(),
            id: z.string(),
            ...ListedPhotoShape,
          }),
        ),
      },
      readOnly: true,
      run: async ({ ids, limit: _limit, search, show, ...rest }, context) => {
        const found = await searched(context, search);
        const among =
          found?.ids.filter((id) => ids?.includes(id) ?? true) ?? ids;
        const rows =
          among?.length === 0
            ? []
            : await runHelper(
                context,
                [
                  "sort-photos",
                  ...helperFlags({ ...rest, ids: among?.join(",") }),
                ],
                z.array(
                  SortedRowSchema.extend({
                    favorite: z.boolean(),
                    file: z.string().nullable(),
                    id: z.string(),
                  }),
                ),
              );
        const { bytes, counts, listed } = sortedList(rows, show);
        const left = (among?.length ?? 0) - rows.length;
        const missed = [
          found?.missed,
          ids !== undefined &&
            left > 0 &&
            `${left} of those ids weren't sorted: each is a video, outside the other filters, or no longer in Photos.`,
        ].filter((said) => typeof said === "string");
        return {
          ...(missed.length > 0 && { missed: missed.join(" ") }),
          structured: {
            counts,
            ...(bytes !== undefined && { bytes }),
            photos: listed.map((row) => ({
              ...(row.file !== null && { file: row.file }),
              id: row.id,
              ...listedPhoto(row),
            })),
          },
          total: listed.length,
        };
      },
    }),
    defineTool({
      description:
        "Copy photos and videos into a folder of yours, by the ids find_photos printed. A photo comes as a JPEG at most 2048 pixels on its longest side, to share or keep, unless size is original (the file as Photos keeps it: HEIC, RAW) or small (1024 pixels). To look at a few yourself, copy them small into a folder of their own in your work folder, read them, and delete that folder; never copy photos only to show them in your reply. A video is always the original. Nothing in Photos changes.",
      folders: ["to"],
      input: {
        ids: Ids,
        size: z.enum(["small", "large", "original"]).optional(),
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
    defineTool({
      description:
        "Delete photos and videos, by their ids. They go to Recently Deleted in Photos, which keeps them for 30 days, and with iCloud Photos on they go from all the person's devices. macOS asks the person about every call, in a dialog that says how many, and neither which nor that their other devices lose them, so your reply is the only place they see what goes. Call this only once every photo it would delete, not only the ones to keep, has been in your reply as a picture, they know why each goes and they have agreed, with every id in one call. Look at a photo before you offer to delete it: a score or a mark is never the reason by itself. A photo in a shared album, or synced from a computer, can't be deleted here and stays.",
      input: { ids: Ids },
      name: "delete_photos",
      output: {
        declined: z.boolean(),
        deleted: z.number(),
        kept: DeletedSchema.shape.kept,
        missing: DeletedSchema.shape.missing,
      },
      readOnly: false,
      run: async ({ ids }, context) => {
        const { declined, deleted, kept, missing } = await runHelper(
          context,
          ["delete-photos", ...helperFlags({ ids: ids.join(",") })],
          DeletedSchema,
        ).catch((error: unknown) => {
          throw error instanceof HelperTimedOut
            ? new ToolRefusal(DELETE_UNANSWERED)
            : error;
        });
        const left =
          new Set(ids).size - deleted.length - kept.length - missing.length;
        return {
          structured: {
            declined,
            deleted: deleted.length,
            kept,
            missing,
          },
          text: [
            declined
              ? "The person said no when macOS asked, so nothing was deleted. Ask them what to change before you try again."
              : `${photos(deleted.length)} deleted, and in Recently Deleted in Photos.`,
            ...(!declined && left > 0
              ? [`${photos(left)} macOS left in the library.`]
              : []),
            ...[...new Set(kept.map((each) => each.why))].map(
              (why) =>
                `Can't be deleted, for being ${why}: ${kept
                  .filter((each) => each.why === why)
                  .map((each) => each.id)
                  .join(", ")}`,
            ),
            ...(missing.length > 0
              ? [`No longer in Photos: ${missing.join(", ")}`]
              : []),
          ].join("\n"),
        };
      },
    }),
  ],
};

import path from "node:path";
import { z } from "zod";

import { cutNote } from "../cut-note";
import {
  ListedPhotoShape,
  listedPhoto,
  ShowField,
  SORTING_WORDS,
  SortedCountsShape,
  sortedList,
  SortedRowSchema,
} from "../mac-apps/photo-sorting";
import { systemBackend } from "../mac-apps/backend";
import { hasPlaces, workspacePlaces } from "../workspace-places";
import { defineCapability } from "./define";

const DEFAULT_LIMIT = 50;

/** The Mac helper, which judges the pictures; undefined off a Mac and in a build without it. */
function helperPath(): string | undefined {
  return process.platform === "darwin" && hasPlaces()
    ? workspacePlaces().macHelperBinPath
    : undefined;
}

export const picturesSort = defineCapability({
  input: z.object({
    folders: z
      .array(z.string().min(1))
      .min(1, { error: "which folder?" })
      .meta({ description: "Folders of photos, each in quotes." }),
    limit: z.coerce
      .number()
      .int()
      .positive()
      .default(DEFAULT_LIMIT)
      .meta({ description: "At most this many." }),
    show: ShowField.meta({ description: "Which list; best when left out." }),
  }),
  name: "pictures.sort",
  output: z.object({
    ...SortedCountsShape,
    more: z.string().optional(),
    photos: z.array(
      z.object({
        beside: z.array(z.string()).optional(),
        path: z.string(),
        ...ListedPhotoShape,
      }),
    ),
  }),
  async run({ folders, limit, show }, ctx) {
    const reached = await Promise.all(
      folders.map((folder) => ctx.readableFolder(folder)),
    );
    const { exitCode, stderr, stdout } = (await systemBackend(
      helperPath(),
    ).helper?.(
      ["sort-files", "--folders", [...new Set(reached)].join("\n")],
      ctx.signal,
    )) ?? { exitCode: 1, stderr: "", stdout: "" };
    if (exitCode !== 0) {
      throw new Error(stderr.trim() || "the pictures could not be sorted.");
    }
    const rows = z
      .array(
        SortedRowSchema.extend({
          beside: z.array(z.string()),
          path: z.string(),
        }),
      )
      .parse(JSON.parse(stdout));
    const { bytes, counts, listed } = sortedList(rows, show);
    return {
      counts,
      ...(bytes !== undefined && { bytes }),
      photos: listed.slice(0, limit).map((row) => ({
        path: row.path,
        ...listedPhoto(row),
        ...(row.beside.length > 0 && { beside: row.beside }),
      })),
      ...(listed.length > limit && {
        more: cutNote({
          rest: "Pass a larger --limit for the rest.",
          shown: limit,
          total: listed.length,
          what: "photos",
        }),
      }),
    };
  },
  summary:
    "Sorts the photos in one or more folders without opening each one: scores, blurry ones, and near copies in groups with the best of each.",
  surfaces: {
    cli: {
      help: `Looks at the picture files straight in each folder, not in folders inside it. Nothing is
changed, sent anywhere or written, and it asks for no access to Photos.
${SORTING_WORDS}
beside names a photo's other files (its RAW file, a Live Photo's video): move them with it.
Hundreds take seconds. It needs macOS 15 or later.`,
      positional: ["folders"],
      words: ["pictures", "sort"],
    },
    script: { positional: ["folders"] },
  },
  text({ bytes, counts, more, photos }) {
    if (counts.photos === 0) {
      return "No picture files straight in there. Name the folders inside it to sort those.";
    }
    const [folder, ...others] = new Set(
      photos.map((photo) => path.dirname(photo.path)),
    );
    const isOneFolder = folder !== undefined && others.length === 0;
    return [
      `${counts.photos} photos: ${counts.best} best, ${counts.copies} near copies of a better one${sizeText(bytes?.copies)}, ${counts.blurry} blurry${sizeText(bytes?.blurry)}, ${counts.unread} not judged. ${counts.dark} are dark, ${counts.utility} utility.`,
      ...(isOneFolder ? [`In ${folder}:`] : []),
      ...photos.map((photo) =>
        [
          isOneFolder ? path.basename(photo.path) : photo.path,
          photo.score === null ? "not judged" : photo.score.toFixed(2),
          ...(photo.group === undefined
            ? []
            : [`group ${photo.group}${photo.best ? " best" : ""}`]),
          ...(photo.marks ?? []),
          ...(photo.date === undefined ? [] : [photo.date]),
          ...(photo.bytes === undefined ? [] : [megabytes(photo.bytes)]),
          ...(photo.beside === undefined
            ? []
            : [`beside ${photo.beside.join(", ")}`]),
        ].join("  "),
      ),
      ...(more === undefined ? [] : [more]),
    ].join("\n");
  },
  where: {
    available: () => helperPath() !== undefined,
    platforms: ["darwin"],
  },
});

const megabytes = (bytes: number) => `${(bytes / 1_000_000).toFixed(1)} MB`;

const sizeText = (bytes: number | undefined) =>
  bytes ? ` (${megabytes(bytes)})` : "";

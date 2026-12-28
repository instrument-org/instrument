import { eventIterator } from "@orpc/server";
import { z } from "zod";

import { liveComputerFolder } from "../../lib/chat/live-computer-folder";
import {
  computerDrives,
  ComputerDriveSchema,
  computerPlaces,
  ComputerPlacesSchema,
  freeSpaceAt,
  volumeChanges,
} from "../../lib/chat/computer-places";
import {
  ComputerFileEntrySchema,
  ComputerFolderEventSchema,
  ComputerFolderSchema,
  describeComputerFiles,
  listComputerFolder,
} from "../../lib/chat/computer";
import { computerFileTitles } from "../../lib/chat/computer-titles";
import { iCloudAppOf } from "../../lib/chat/icloud-drive";
import { outputFolderPath } from "../../lib/chat/output-folder";
import { workspacePlaces } from "../../lib/workspace-places";
import {
  LocatedPathSchema,
  locateComputerPath,
} from "../../lib/chat/locate-computer-path";
import { ChatIdSchema } from "../../schemas/chat-id";
import { base } from "../base";

/**
 * One folder of the computer as the person browsing sees it, with whether the
 * chat `id` can reach it.
 *
 * A folder the operating system will not let this app read is an answer
 * rather than a failure, and comes back as one, saying who refused: on a Mac
 * the first read of a protected folder is the moment the system asks, and a
 * refusal there is silent from then on, so every screen that lists a folder
 * has to say what happened and where it is undone. A path that names a file
 * is its own answer too: a typed path is asked for as a folder to
 * learn whether it is one, and the caller opens a file for that answer. So is
 * a path with nothing at it, which is what a path still being typed often is.
 */
const listErrors = base.errors({
  NOT_A_FOLDER: {
    data: z.object({ path: z.string() }),
    message: "The path names a file, not a folder",
  },
  NOT_FOUND: {
    data: z.object({ path: z.string() }),
    message: "Nothing is at the path",
  },
});

const ListInputSchema = z.object({ id: ChatIdSchema, path: z.string() });

const list = listErrors
  .input(ListInputSchema)
  .output(ComputerFolderSchema)
  .handler(async ({ context, errors, input }) => {
    try {
      return await listComputerFolder({
        files: context.services.files,
        path: input.path,
        chatId: input.id,
      });
    } catch (error) {
      throw listError(error, errors, input.path);
    }
  });

/**
 * The same folder as `list`, kept: the whole folder, then each change to it
 * as a patch, for as long as the caller listens (`liveComputerFolder`). A
 * folder removed while listened to ends it with `NOT_FOUND`, as a read of it
 * would answer.
 */
const liveList = listErrors
  .input(ListInputSchema)
  .output(eventIterator(ComputerFolderEventSchema))
  .handler(async function* ({ context, errors, input, signal }) {
    try {
      yield* liveComputerFolder({
        chatId: input.id,
        files: context.services.files,
        path: input.path,
        signal: signal ?? new AbortController().signal,
      });
    } catch (error) {
      throw listError(error, errors, input.path);
    }
  });

/** The answer a failed read of a folder gives the caller. */
function listError(
  error: unknown,
  errors: {
    NOT_A_FOLDER: (options: { data: { path: string } }) => Error;
    NOT_FOUND: (options: { data: { path: string } }) => Error;
  },
  path: string,
) {
  if (errorCode(error) === "ENOTDIR") {
    return errors.NOT_A_FOLDER({ data: { path } });
  }
  if (errorCode(error) === "ENOENT") {
    return errors.NOT_FOUND({ data: { path } });
  }
  return error;
}

/** The system error code a failed read carries, if it carries one. */
function errorCode(error: unknown) {
  return error instanceof Error && "code" in error ? error.code : undefined;
}

/**
 * What is at a path a person typed or pasted into an address field, asked
 * when they press Return rather than as they type, since the first read of a
 * protected folder is the moment the system asks about it.
 */
const locate = base
  .input(z.object({ path: z.string() }))
  .output(LocatedPathSchema)
  .handler(({ context, input }) =>
    locateComputerPath(context.services.files, input.path),
  );

/**
 * The folders the computer is entered from, and its volumes. A window can
 * ask before the workspace has started, whose own word on the drives and the
 * known folders is then left out.
 */
const places = base.output(ComputerPlacesSchema).handler(({ context }) =>
  computerPlaces({
    ...(context.hasStarted && {
      driveNames: context.services.files.driveNames,
      knownFolders: workspacePlaces().knownFolders,
    }),
    outputDir: outputFolderPath(),
  }),
);

/**
 * Says each time the disks or cloud folders `places` lists may have changed,
 * for as long as the caller listens, so the places can be kept until then.
 */
const liveVolumes = base
  .output(eventIterator(z.literal(true)))
  .handler(async function* ({ signal }) {
    yield* volumeChanges(signal ?? new AbortController().signal);
  });

/**
 * The app an iCloud container a path is in belongs to, by the name the
 * Finder shows it under in iCloud Drive; null for a path in no app's
 * container. Never asks the person for anything.
 */
const iCloudApp = base
  .input(z.object({ path: z.string() }))
  .output(z.object({ name: z.string(), path: z.string() }).nullable())
  .handler(async ({ input }) => (await iCloudAppOf(input.path)) ?? null);

/** The disks, with how much of each is free. */
const drives = base
  .output(ComputerDriveSchema.array())
  .handler(({ context }) =>
    computerDrives(
      context.hasStarted ? context.services.files.driveNames : undefined,
    ),
  );

/**
 * How many bytes are free on the disk a folder is on, as a file manager's
 * status bar says it; null where the disk does not say in a moment.
 */
const freeSpace = base
  .input(z.object({ path: z.string() }))
  .output(z.number().nullable())
  .handler(async ({ input }) => (await freeSpaceAt(input.path)) ?? null);

/**
 * Files by host path, in the order asked, each with whether the chat `id`
 * can reach it. Paths no longer there, or no longer files, are left out.
 */
const describe = base
  .input(z.object({ id: ChatIdSchema, paths: z.array(z.string()) }))
  .output(ComputerFileEntrySchema.array())
  .handler(({ input }) =>
    describeComputerFiles({ chatId: input.id, paths: input.paths }),
  );

/**
 * The titles the pages among `paths` give themselves, by host path, for a
 * folder listed by them; a file with none, or not on this computer's disk, is
 * left out.
 */
const titles = base
  .input(z.object({ paths: z.array(z.string()).max(5000) }))
  .output(z.record(z.string(), z.string()))
  .handler(({ input }) => computerFileTitles(input.paths));

export const computer = {
  describe,
  drives,
  freeSpace,
  iCloudApp,
  list,
  live: { list: liveList, volumes: liveVolumes },
  locate,
  places,
  titles,
};

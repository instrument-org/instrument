import { workspaceMachineDir } from "@/electron-main/lib/get-workspace-folder";
import {
  saveViewerFile,
  type ViewerSaved,
  ViewerSaveRefusal,
} from "@/electron-main/lib/viewer-saves";
import {
  chooseViewer,
  listViewers,
  viewerChoices,
  viewerThatSaves,
} from "@/electron-main/lib/viewers";
import { BUILT_IN_VIEW, VIEWER_ID_PATTERN } from "@/shared/viewers";
import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";
import path from "node:path";
import { z } from "zod";

import { base } from "../base";
import { followAliases, isClosed } from "./files";

/** The workspace's viewers, and what each type is shown with where the person picked. */
const list = base.handler(async () => ({
  choices: viewerChoices(),
  viewers: (await listViewers()).map(
    ({ entry: _entry, icon: _icon, ...viewer }) => viewer,
  ),
}));

/** Shows every file of a type with a viewer, or with no viewer, in this workspace on this computer. */
const choose = base
  .input(
    z.object({
      extension: z.string().min(1),
      view: z.union([
        z.literal(BUILT_IN_VIEW),
        z.string().regex(VIEWER_ID_PATTERN),
      ]),
    }),
  )
  .handler(({ input }) => {
    chooseViewer(input.extension, input.view);
  });

const HashSchema = z.string().regex(/^[0-9a-f]{64}$/);
const HostPathSchema = z.string().refine((value) => path.isAbsolute(value));

const SAVE_ERRORS = {
  CANNOT_WRITE: { message: "That file cannot be written to" },
  CHANGED: { message: "The file changed since the viewer opened it" },
  FORBIDDEN: { message: "This file is protected" },
  NOT_ALLOWED: { message: "This viewer can’t change files" },
  REFUSED: { message: "That save was refused" },
} as const;

/** Where a viewer's saves keep what they replaced: this computer's alone. */
function versionsFolder() {
  return path.join(
    workspaceMachineDir(),
    WORKSPACE_MACHINE_ENTRIES.viewerVersions,
  );
}

/**
 * A viewer's save of the file a window handed it (`viewer-saves.ts`). The
 * window sends only the file its frame was given; this checks the viewer
 * may write that type at all, and the file is not the app's own data.
 * `keep` is set on the first save of an opening, which keeps a copy of what
 * it replaces.
 */
const save = base
  .errors(SAVE_ERRORS)
  .input(
    z.object({
      base: HashSchema,
      bytes: z.instanceof(Blob),
      id: z.string().regex(VIEWER_ID_PATTERN),
      keep: z.boolean(),
      path: HostPathSchema,
    }),
  )
  .handler(async ({ errors, input }) => {
    if (!(await viewerThatSaves(input.id, input.path))) {
      throw errors.NOT_ALLOWED();
    }
    const file = await followAliases(input.path);
    if (await isClosed(input.path, file)) {
      throw errors.FORBIDDEN();
    }
    const bytes = new Uint8Array(await input.bytes.arrayBuffer());
    const done = await attempt(() =>
      saveViewerFile({
        base: input.base,
        bytes,
        file,
        keep: input.keep,
        versions: versionsFolder(),
      }),
    );
    if ("code" in done) {
      throw errors[done.code]({ message: done.message });
    }
    return done;
  });

/** A save's result, or the route's error it ends in. */
async function attempt(
  work: () => Promise<ViewerSaved>,
): Promise<
  | ViewerSaved
  | { code: "CANNOT_WRITE" | "CHANGED" | "REFUSED"; message?: string }
> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ViewerSaveRefusal) {
      return {
        code: error.reason === "changed" ? "CHANGED" : "REFUSED",
        message: error.message,
      };
    }
    return {
      code: "CANNOT_WRITE",
      ...(error instanceof Error ? { message: error.message } : {}),
    };
  }
}

export const viewers = { choose, list, save };

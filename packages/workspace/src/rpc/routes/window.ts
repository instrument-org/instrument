import { z } from "zod";

import { folderReach } from "../../lib/chat/folder-reach";
import {
  ensureOutputFolder,
  outputFolderPath,
} from "../../lib/chat/output-folder";
import { MountedFolder } from "../../schemas/mounted-folder";
import { WINDOW_ID } from "../../schemas/window-id";
import { base } from "../base";
import { report } from "../../lib/reporter";
import { workspacePlaces } from "../../lib/workspace-places";

/**
 * Makes what the window opens on, the workspace folder every chat reaches,
 * and answers with the folders the window reaches, by the name each is
 * mounted under.
 */
const ensure = base
  .output(
    z.object({
      folders: z.record(z.string(), MountedFolder.Schema),
    }),
  )
  .handler(async ({ context }) => {
    const made = await ensureOutputFolder();
    // Decorating the folder reads it, which macOS answers for a folder in
    // Documents with its own prompt, so only a folder the app already has
    // in hand is decorated: one it made just now, or the one the person
    // picked for their workspace, whose pick carries access with it. Any
    // other is left alone rather than asked about at startup.
    if (made || workspacePlaces().outputDir !== undefined) {
      // Folder decoration must not prevent a conversation from opening.
      void context.workspaceConfig
        .ensureOutputFolderIcon?.(outputFolderPath())
        .catch((error: unknown) => {
          report(error);
        });
    }
    return { folders: await folderReach(WINDOW_ID) };
  });

export const window = {
  ensure,
};

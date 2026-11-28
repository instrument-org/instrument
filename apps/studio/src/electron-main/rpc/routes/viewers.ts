import { listViewers, setViewerEnabled } from "@/electron-main/lib/viewers";
import { VIEWER_ID_PATTERN } from "@/shared/viewers";
import { z } from "zod";

import { base } from "../base";

/** The workspace's viewers, each with whether it is on here. */
const list = base.handler(async () =>
  (await listViewers()).map(
    ({ entry: _entry, icon: _icon, ...viewer }) => viewer,
  ),
);

/** Turns a viewer on or off for this workspace on this computer: the person's press, never an agent's. */
const setEnabled = base
  .input(
    z.object({ enabled: z.boolean(), id: z.string().regex(VIEWER_ID_PATTERN) }),
  )
  .handler(({ input }) => {
    setViewerEnabled(input.id, input.enabled);
  });

export const viewers = { list, setEnabled };

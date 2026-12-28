import { base } from "@/electron-main/rpc/base";
import { publisher } from "@/electron-main/rpc/publisher";
import { appWindowIdOf } from "@/electron-main/windows/app-window-ids";
import {
  forgetUnlistedPictures,
  sweepPictures,
} from "@/electron-main/windows/closed-pictures";
import { pictureOf } from "@/electron-main/windows/tab-picture";
import { readPictures } from "@/electron-main/windows/tab-pictures";
import {
  keepWindowPictures,
  takePagePicture,
  takeWindowPictures,
} from "@/electron-main/windows/take-pictures";
import { BrowserWindow, webContents } from "electron";
import { z } from "zod";

const RectSchema = z.object({
  height: z.number().int().positive(),
  width: z.number().int().positive(),
  x: z.number().int().nonnegative(),
  y: z.number().int().nonnegative(),
});

/** Pictures of tabs, their pages and tab groups as they last stood, for the cards that stand for them. */
export const tabPictures = {
  events: {
    /** The addresses of pictures thrown away, which no window is to show again. */
    thrownAway: base.handler(async function* ({ signal }) {
      for await (const event of publisher.subscribe(
        "tab-pictures.thrown-away",
        { signal },
      )) {
        yield event;
      }
    }),
  },
  /** What is gone from the window that asks, less what its closed list keeps (`closed`). */
  forget: base
    .input(z.object({ closed: z.array(z.string()), keys: z.array(z.string()) }))
    .handler(async ({ context, input }) => {
      await forgetUnlistedPictures({
        ...input,
        from: appWindowIdOf(context.webContentsId),
      });
    }),
  /** Keeps what `take` took, once the window says it showed the same throughout. */
  keep: base
    .input(z.object({ id: z.number() }))
    .handler(({ input }) => keepWindowPictures(input.id)),
  /** A picture of a part of the window that asks, in its CSS px, as an address an image can load, kept nowhere. */
  ofPart: base.input(RectSchema).handler(async ({ context, input }) => {
    const contents = webContents.fromId(context.webContentsId);
    const window = contents && BrowserWindow.fromWebContents(contents);
    return window ? pictureOf(window, input) : null;
  }),
  read: base
    .input(
      z.object({
        wanted: z.array(z.object({ key: z.string(), shows: z.string() })),
      }),
    )
    .handler(({ input }) => readPictures(input.wanted)),
  /** Throws away every picture no tab or closed list keeps, as a window comes up. */
  sweep: base.handler(() => sweepPictures()),
  /** Pictures of parts of the window that asks. */
  take: base
    .input(
      z.object({
        parts: z.array(
          z.object({
            key: z.string(),
            pages: z.array(z.string()),
            rect: RectSchema,
            shows: z.string(),
          }),
        ),
      }),
    )
    .handler(async ({ context, input }) => {
      const contents = webContents.fromId(context.webContentsId);
      return contents ? takeWindowPictures(contents, input.parts) : null;
    }),
  /** A picture of a tab's page alone, by its guest's contents id, in sight or not. */
  takePage: base
    .input(z.object({ key: z.string(), webContentsId: z.number() }))
    .handler(({ input }) => takePagePicture(input)),
};

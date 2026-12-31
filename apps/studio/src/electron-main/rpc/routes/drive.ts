import { getBrowserViewManager } from "@/electron-main/browser-view/manager";
import { devOnly } from "@/electron-main/rpc/base";
import { getCallingWindow } from "@/electron-main/windows/calling-window";
import {
  answerHeldDialog,
  appMenuRows,
  dismissHeldMenu,
  heldNative,
  type HeldDialog,
  type MenuRow,
  pressKeyIn,
  pressMenuKey,
  pressMenuRow,
} from "@/electron-main/windows/held-native";
import { isDrivenInstance } from "@/electron-main/windows/on-screen";
import { BrowserTargetIdSchema } from "@instrument-org/workspace/schemas";
import { app, type BrowserWindow } from "electron";
import { z } from "zod";

/**
 * What a script driving this instance cannot reach over CDP: the menus and
 * dialogs the system draws, and the keys the main process hears ahead of the
 * page. Answers only in an instance studio-drive started.
 */
const driven = devOnly.use(({ context, errors, next }) => {
  const window = getCallingWindow(context.webContentsId);
  if (!isDrivenInstance() || !window) {
    throw errors.UNAUTHORIZED({
      message: "Only an instance studio-drive started answers this",
    });
  }
  return next({ context: { window } satisfies { window: BrowserWindow } });
});

const MenuRowSchema: z.ZodType<MenuRow> = z.lazy(() =>
  z.object({
    accelerator: z.string().optional(),
    checked: z.boolean().optional(),
    enabled: z.boolean(),
    label: z.string(),
    submenu: z.array(MenuRowSchema).optional(),
  }),
);

const HeldDialogSchema: z.ZodType<HeldDialog> = z.object({
  buttons: z.array(z.string()),
  detail: z.string().optional(),
  id: z.string(),
  kind: z.enum(["message", "open", "save"]),
  message: z.string(),
});

const held = driven
  .output(
    z.object({
      dialogs: z.array(HeldDialogSchema),
      menu: z.array(MenuRowSchema).nullable(),
      opened: z.array(
        z.object({
          kind: z.enum(["external", "path", "reveal"]),
          target: z.string(),
        }),
      ),
    }),
  )
  .handler(() => heldNative());

const menuBar = driven
  .output(z.array(MenuRowSchema))
  .handler(() => appMenuRows());

const pressMenu = driven
  .input(
    z.object({ from: z.enum(["bar", "held"]), labels: z.array(z.string()) }),
  )
  .output(z.object({ pressed: z.boolean() }))
  .handler(({ context, input }) => ({
    pressed: pressMenuRow(input.from, input.labels, context.window),
  }));

const dismissMenu = driven.handler(() => {
  dismissHeldMenu();
});

const answerDialog = driven
  .input(
    z.object({
      button: z.number().optional(),
      cancel: z.boolean().optional(),
      checked: z.boolean().optional(),
      id: z.string().optional(),
      paths: z.array(z.string()).optional(),
    }),
  )
  .output(z.object({ answered: HeldDialogSchema.nullable() }))
  .handler(({ input }) => ({
    answered:
      answerHeldDialog(
        input.paths
          ? { paths: input.paths }
          : input.button === undefined || input.cancel
            ? "cancel"
            : { button: input.button, checked: input.checked ?? false },
        input.id,
      ) ?? null,
  }));

const pressKey = driven
  .input(
    z.object({
      /** The page holding the keyboard, when one does. */
      guestId: z.number().optional(),
      keyCode: z.string(),
      modifiers: z.array(z.enum(["alt", "control", "meta", "shift"])),
    }),
  )
  .output(z.object({ taken: z.boolean() }))
  .handler(({ context, input }) => ({
    taken: pressKeyIn(context.window, input.guestId, input),
  }));

const menuKey = driven
  .input(
    z.object({
      alt: z.boolean(),
      code: z.string(),
      control: z.boolean(),
      guestId: z.number().optional(),
      key: z.string(),
      meta: z.boolean(),
      shift: z.boolean(),
    }),
  )
  .output(z.object({ item: z.string().nullable() }))
  .handler(({ context, input }) => ({
    item: pressMenuKey(context.window, input.guestId, input) ?? null,
  }));

/** Sizes the window's content, which stays wherever it is off screen. */
const resize = driven
  .input(
    z.object({
      height: z.number().int().min(200),
      width: z.number().int().min(300),
    }),
  )
  .handler(({ context, input }) => {
    context.window.setContentSize(input.width, input.height);
  });

/**
 * A link handed to the app from outside it, as the system hands one over
 * (`open-url`), so a script follows the road a link clicked in another app
 * takes.
 */
const handOverLink = driven
  .input(z.object({ url: z.string() }))
  .handler(({ input }) => {
    app.emit("open-url", { preventDefault: () => undefined }, input.url);
  });

/**
 * A press in a page as an agent's click sends it, through the same way into
 * the browser its CDP connection takes, so what main and the window do about
 * the keyboard is what they do for an agent.
 */
const pressAsAgent = driven
  .input(
    z.object({
      targetId: BrowserTargetIdSchema,
      x: z.number(),
      y: z.number(),
    }),
  )
  .handler(async ({ input: { targetId, x, y } }) => {
    const { browser } = getBrowserViewManager();
    const at = { x, y };
    await browser.sendCommand(targetId, "Input.dispatchMouseEvent", {
      ...at,
      type: "mouseMoved",
    });
    for (const type of ["mousePressed", "mouseReleased"] as const) {
      await browser.sendCommand(targetId, "Input.dispatchMouseEvent", {
        ...at,
        button: "left",
        clickCount: 1,
        type,
      });
    }
  });

/** Discards the page of a tab out of sight, as its clock or low memory does; one on screen or in a popup stays. */
const discardPage = driven
  .input(z.object({ targetId: BrowserTargetIdSchema }))
  .handler(({ input }) =>
    getBrowserViewManager().browser.discardTarget(input.targetId),
  );

export const drive = {
  answerDialog,
  discardPage,
  dismissMenu,
  handOverLink,
  held,
  menuBar,
  menuKey,
  pressAsAgent,
  pressKey,
  pressMenu,
  resize,
};

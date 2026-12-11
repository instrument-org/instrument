import { eventIterator } from "@orpc/server";
import invariant from "tiny-invariant";
import { z } from "zod";

import { lastBrowserAgentActivity } from "../../lib/browser-agent-activity";
import { chatWorkingIn, tabsInUse } from "../../lib/chat/driven-tabs";
import { liveTabTitles } from "../../lib/chat/tab-page";
import { tablessPagesOf } from "../../lib/chat/tabless-pages";
import { askWindow } from "../../lib/chat/window-tab";
import { lastActOf, tabOfPage } from "../../lib/tab-activity";
import { openTabGuest } from "../../lib/open-tab-guest";
import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { BrowserTargetIdSchema } from "../../types";
import { base } from "../base";
import { distinct, liveRead } from "../live-read";
import { publisher } from "../publisher";

const PresenceSchema = z.object({ active: z.literal(true) });

// Create (or reuse) the browser guest for a window tab so the user can open it
// from the UI without waiting for an agent to run `agent-browser` first.
// createTarget is idempotent per tab: an agent's later commands reuse the same
// guest (page, cookies, debugger). We register the target with the browser
// lifecycle machine so a user-only page (no agent CDP traffic) is still
// tracked and reaped rather than leaking until app quit.
//
// `url` is what a caller opening the browser *at* something passes, and it is
// navigated here rather than by the caller because the guest does not exist yet
// when the click happens. Handing it over means the one place that already
// waits for the attach is the one place that navigates, so a caller never has
// to poll the renderer's pool for a `<webview>` that is still being built.
const open = base
  .errors({
    BROWSER_OPEN_FAILED: {
      message: "Failed to open the browser",
    },
  })
  .input(
    z.object({
      /** Where a tab that comes up blank goes: the address the window remembers it at. */
      restoreUrl: z.string().min(1).optional(),
      /**
       * Whether this window takes the page from another that has its guest,
       * which reloads it here: `parked` unless the other window is showing
       * it, `always` when the person asked for it here.
       */
      take: z.enum(["always", "parked"]).optional(),
      targetId: BrowserTargetIdSchema,
      url: z.string().min(1).optional(),
    }),
  )
  .handler(async ({ context, errors, input }) => {
    const { restoreUrl, take, targetId, url } = input;
    const { workspaceConfig, workspaceRef } = context;
    await openTabGuest(
      {
        ...(context.webContentsId === undefined
          ? {}
          : {
              host: {
                ...(take === undefined ? {} : { take }),
                webContentsId: context.webContentsId,
              },
            }),
        ...(restoreUrl === undefined ? {} : { restoreUrl }),
        targetId,
        ...(url === undefined ? {} : { url }),
      },
      {
        browser: workspaceConfig.browser,
        captureException: workspaceConfig.captureException,
        register: (target) => {
          workspaceRef.send({
            type: "registerBrowserTarget",
            value: { targetId: target },
          });
        },
      },
    ).catch((error: unknown) => {
      throw errors.BROWSER_OPEN_FAILED({
        message: error instanceof Error ? error.message : "Unknown error",
      });
    });
  });

/**
 * A hold, not a query: subscribing says the tab's page is drawn and aborting
 * says it left the screen, so the subscription's lifetime is the whole
 * payload. A tab with no hold starts its clock, and its guest is discarded
 * when the clock runs out (see `windowBrowserLogic`). The client holds one
 * for each page it draws and only while it draws it.
 *
 * The yielded value carries nothing, so the caller subscribes and ignores the
 * result. That is correct here and would be a bug on anything else under `live`.
 */
const presence = base
  .input(z.object({ targetId: BrowserTargetIdSchema }))
  .output(eventIterator(PresenceSchema))
  .handler(async function* ({ context, input, signal }) {
    invariant(signal, "presence subscription requires an AbortSignal");
    context.workspaceRef.send({
      type: "acquireBrowserPresence",
      value: { targetId: input.targetId },
    });

    try {
      yield { active: true as const };
      await new Promise<void>((resolve) => {
        if (signal.aborted) {
          resolve();
          return;
        }
        signal.addEventListener(
          "abort",
          () => {
            resolve();
          },
          { once: true },
        );
      });
    } finally {
      context.workspaceRef.send({
        type: "releaseBrowserPresence",
        value: { targetId: input.targetId },
      });
    }
  });

/**
 * Ticks while the agent is driving this chat's browser.
 *
 * A counter rather than a flag, because where a stretch of agent browser work
 * ends is not a question this side can answer: the commands arrive as separate
 * tool calls seconds apart, and only whoever is drawing the result knows how
 * long a gap should still read as one piece of work. So this reports arrivals
 * and the client decides how long each one lasts. Beside it, `inUse` says
 * whether a session with a turn running used the tab in that turn, and
 * `chat` whose (`chatWorkingIn`), read again on every agent's command in any
 * tab and as each session finishes, so a tab loses it as the turn ends.
 *
 * Revision 0 is emitted as soon as the subscription is live, before any
 * command, so a stream that has yet to see one still yields. It also means a
 * client can tell "nothing has happened here" from its first real tick.
 */
const agentActivity = base
  .input(
    z.object({
      /** The guest asked about: a window tab, which any session of its chat drives. */
      targetId: BrowserTargetIdSchema,
      /** One session of its chat, to hear only of the commands that session sent it. */
      sessionId: StoreId.SessionSchema.optional(),
    }),
  )
  .output(
    eventIterator(
      z.object({
        /** The chat whose running turn used the guest; only when no session was asked about and one did. */
        chat: ChatIdSchema.optional(),
        /** Whether a session with a turn running used the guest in that turn; only when no session was asked about. */
        inUse: z.boolean().optional(),
        /** When an agent (or the session asked about) last worked in the guest, in ms; absent when none has. */
        lastAt: z.number().optional(),
        revision: z.number(),
      }),
    ),
  )
  .handler(async function* ({ input, signal }) {
    const { sessionId, targetId } = input;
    const read = () => {
      const lastAt =
        sessionId === undefined
          ? lastBrowserAgentActivity(targetId)
          : lastActOf(tabOfPage(targetId), sessionId);
      const chat =
        sessionId === undefined ? chatWorkingIn(targetId) : undefined;
      return {
        ...(sessionId === undefined ? { inUse: chat !== undefined } : {}),
        ...(chat === undefined ? {} : { chat }),
        ...(lastAt === undefined ? {} : { lastAt }),
      };
    };
    let revision = 0;
    for await (const reading of distinct(
      liveRead({
        changes: [
          publisher.subscribe("browser.agentActivity", { signal }),
          publisher.subscribe("session.done", { signal }),
        ],
        read,
      }),
    )) {
      yield { ...reading, revision };
      revision += 1;
    }
  });

/** The tabs agents are on now (`tabsInUse`), read again on every agent's command and as each session finishes. */
const inUse = base
  .output(
    eventIterator(
      z.array(
        z.object({ chatId: ChatIdSchema, targetId: BrowserTargetIdSchema }),
      ),
    ),
  )
  .handler(async function* ({ signal }) {
    yield* distinct(
      liveRead({
        changes: [
          publisher.subscribe("browser.agentActivity", { signal }),
          publisher.subscribe("session.done", { signal }),
        ],
        read: tabsInUse,
      }),
    );
  });

/**
 * A chat's pages with no tab (`tabless-pages.ts`), each by the id agents
 * name it by, with the address it is at and its title: read again as one comes or goes
 * and on every agent's command, which may have sent one elsewhere.
 */
const tablessPages = base
  .input(z.object({ chatId: ChatIdSchema }))
  .output(
    eventIterator(
      z.array(
        z.object({
          id: z.string(),
          title: z.string().optional(),
          url: z.string().optional(),
        }),
      ),
    ),
  )
  .handler(async function* ({ context, input, signal }) {
    const { browser } = context.workspaceConfig;
    yield* distinct(
      liveRead({
        changes: [
          publisher.subscribe("browser.tablessPages", { signal }),
          publisher.subscribe("browser.agentActivity", { signal }),
        ],
        read: async () => {
          const pages = tablessPagesOf(input.chatId);
          const titles =
            pages.length === 0 ? undefined : await liveTabTitles(browser);
          return pages.map((page) => {
            const url = browser.getTargetAddress(page.targetId);
            const title = titles?.get(page.targetId);
            return {
              id: page.tabId,
              ...(title ? { title } : {}),
              ...(url === undefined ? {} : { url }),
            };
          });
        },
      }),
    );
  });

/**
 * Brings up a page of the chat's with no tab, as its card in the transcript
 * does when pressed: it gets its tab beside the chat, then comes up there
 * as the agent's `window show --front` brings a tab up.
 */
const showPage = base
  .input(z.object({ chatId: ChatIdSchema, tabId: z.string() }))
  .handler(async ({ input }) => {
    await askWindow({
      action: { front: true, kind: "show", tabId: input.tabId },
      askedBy: input.chatId,
      group: input.chatId,
    });
  });

/**
 * Closes a window tab's guest for good: the guest goes, and a chat holding
 * the tab is told on its next turn that its page is gone. What closing one of
 * the window's tabs means, as against hiding the panel it is drawn in.
 */
const close = base
  .input(z.object({ targetId: BrowserTargetIdSchema }))
  .handler(async ({ context, input }) => {
    await context.workspaceConfig.browser.closeTarget(input.targetId);
  });

export const browser = {
  close,
  events: {
    agentActivity,
  },
  live: {
    inUse,
    presence,
    tablessPages,
  },
  open,
  showPage,
};

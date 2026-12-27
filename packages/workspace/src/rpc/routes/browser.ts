import { eventIterator } from "@orpc/server";
import { isEqual } from "radashi";
import invariant from "tiny-invariant";
import { z } from "zod";

import {
  browserAgentActivityTargets,
  lastBrowserAgentActivity,
} from "../../lib/browser-agent-activity";
import { chatWorkingIn, tabsInUse } from "../../lib/chat/driven-tabs";
import { actOnTabs } from "../../lib/chat/act-on-tabs";
import { lastActOf, namedPages, tabOfPage } from "../../lib/tab-activity";
import { type ChatId, ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";
import { type BrowserTargetId, BrowserTargetIdSchema } from "../../types";
import { base } from "../base";
import { distinct, liveRead } from "../live-read";
import { publisher } from "../publisher";

const PresenceSchema = z.object({ active: z.literal(true) });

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
    context.workspaceRef.acquireBrowserPresence(input.targetId);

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
      context.workspaceRef.releaseBrowserPresence(input.targetId);
    }
  });

/**
 * What agents are doing in the guests, every guest at once, so a window
 * holds one stream however many tabs it has. Per guest, `lastAt` is when an
 * agent (or the session asked about) last sent it a command, and `chat` the
 * chat with a turn running that used it in that turn (`chatWorkingIn`),
 * only when no session was asked about. Read again on every agent's command
 * in any tab and as each session finishes, so a tab loses `chat` as the
 * turn ends.
 *
 * `lastAt` is when commands arrive rather than whether work is under way,
 * because where a stretch of agent browser work ends is not a question this
 * side can answer: the commands arrive as separate tool calls seconds apart,
 * and only whoever is drawing the result knows how long a gap should still
 * read as one piece of work.
 *
 * The first message has every guest with anything to report and is marked
 * `whole`; after it, a message has only the guests whose reading changed,
 * a guest with neither field having nothing now. Commands come one per CDP
 * call, unthrottled, so a message per command carries the one guest it
 * moved rather than all of them.
 */
const agentActivity = base
  .input(
    z
      .object({
        /** One session, to hear only of the commands that session sent. */
        sessionId: StoreId.SessionSchema.optional(),
      })
      .optional(),
  )
  .output(
    eventIterator(
      z.object({
        targets: z.array(
          z.object({
            /** The chat whose running turn used the guest; only when no session was asked about and one did. */
            chat: ChatIdSchema.optional(),
            /** When an agent (or the session asked about) last worked in the guest, in ms; absent when none has. */
            lastAt: z.number().optional(),
            /** The guest: a window tab, which any session of its chat drives. */
            targetId: BrowserTargetIdSchema,
          }),
        ),
        /** Whether this message has every guest, replacing what came before, rather than only those that changed. */
        whole: z.boolean(),
      }),
    ),
  )
  .handler(async function* ({ input, signal }) {
    const sessionId = input?.sessionId;
    const read = () => {
      const readings = new Map<
        BrowserTargetId,
        { chat?: ChatId; lastAt?: number }
      >();
      for (const targetId of new Set([
        ...namedPages(),
        ...browserAgentActivityTargets(),
      ])) {
        const lastAt =
          sessionId === undefined
            ? lastBrowserAgentActivity(targetId)
            : lastActOf(tabOfPage(targetId), sessionId);
        const chat =
          sessionId === undefined ? chatWorkingIn(targetId) : undefined;
        if (lastAt !== undefined || chat !== undefined) {
          readings.set(targetId, {
            ...(chat === undefined ? {} : { chat }),
            ...(lastAt === undefined ? {} : { lastAt }),
          });
        }
      }
      return readings;
    };
    let sent:
      | ReadonlyMap<BrowserTargetId, { chat?: ChatId; lastAt?: number }>
      | undefined;
    for await (const readings of liveRead({
      changes: [
        publisher.subscribe("browser.agentActivity", { signal }),
        publisher.subscribe("session.done", { signal }),
      ],
      read,
    })) {
      const before = sent;
      sent = readings;
      if (before === undefined) {
        yield {
          targets: [...readings].map(([targetId, reading]) => ({
            ...reading,
            targetId,
          })),
          whole: true,
        };
        continue;
      }
      const targets = [
        ...[...readings]
          .filter(
            ([targetId, reading]) => !isEqual(before.get(targetId), reading),
          )
          .map(([targetId, reading]) => ({ ...reading, targetId })),
        ...[...before.keys()]
          .filter((targetId) => !readings.has(targetId))
          .map((targetId) => ({ targetId })),
      ];
      if (targets.length > 0) {
        yield { targets, whole: false };
      }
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
 * Brings up a page of the chat's with no tab, as its card in the transcript
 * does when pressed: it gets its tab beside the chat, then comes up there
 * as the agent's `window show --front` brings a tab up.
 */
const showPage = base
  .input(z.object({ chatId: ChatIdSchema, tabId: z.string() }))
  .handler(async ({ input }) => {
    await actOnTabs({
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
  live: {
    agentActivity,
    inUse,
    presence,
  },
  showPage,
};

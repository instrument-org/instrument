import { storeJson } from "@/electron-main/stores/store-json";
import { logger } from "@/electron-main/lib/electron-logger";
import { publisher } from "@/electron-main/rpc/publisher";
import { NoticeSchema } from "@/shared/notices";
import { ReportInputSchema } from "@/shared/problem-reports";
import { app } from "electron";
import Store from "@/electron-main/stores/store";
import { z } from "zod";

/** How often to ask when the service doesn't say. */
const DEFAULT_POLL_SECONDS = 6 * 60 * 60;

/** What the person has done with one notice, by its id. */
const NoticeMarksSchema = z.object({
  /** Gone for good; showing it again takes a new id. */
  dismissedAt: z.number().optional(),
  /** Help was up with it in, so its dot went. */
  seenAt: z.number().optional(),
  /** It toasted, which a notice does once, ever. */
  toastedAt: z.number().optional(),
});

/**
 * The notices from us on this computer, whichever workspace is open: the
 * reports service's last answer, kept so a failed ask never empties
 * Help, the ETag and wait it came with, the last update this computer installed,
 * and what was done with each notice.
 */
const NoticesStoreSchema = z.object({
  /**
   * How many chats of the workspace open now are still on a database the
   * conversion would not replace, so they read as empty. One slot: a
   * different count is a different notice.
   */
  chatsLeftBehind: z
    .object({ at: z.number(), count: z.number().min(1) })
    .optional()
    .catch(undefined),
  /**
   * A disk the app writes to that is low on space, as last measured, and
   * since when. One slot: the lowest such disk, cleared once it has room
   * again, so the next time it runs low is a new notice. `full` is since
   * when it has had no room to save in, and what it had free then.
   */
  diskLow: z
    .object({
      at: z.number(),
      free: z.number(),
      full: z.object({ at: z.number(), free: z.number() }).optional(),
      total: z.number(),
    })
    .optional()
    .catch(undefined),
  /**
   * The UTC day (`YYYY-MM-DD`) of the last check that said it was the day's
   * first, so the next one knows whether it starts a new day, week or month.
   */
  countedDay: z.string().optional().catch(undefined),
  etag: z.string().optional(),
  /**
   * The last workspace folder a launch opened with no `.instrument/` in it,
   * so it started as a new workspace there. One slot: a later one replaces it.
   */
  startedOver: z
    .object({ at: z.number(), path: z.string() })
    .optional()
    .catch(undefined),
  /**
   * The question asked at the sidebar's foot (`lib/feedback-question.ts`):
   * how many days the app has been used and the last of them (`toDateString`,
   * this computer's day), which of those days the question went up on while
   * it is up, when it may next be asked, and what was answered but not sent
   * yet. `answerReport` is the last answer's report, which the follow-up names.
   */
  feedbackQuestion: z
    .object({
      answerReport: z.string().optional(),
      days: z.number(),
      lastDay: z.string().optional(),
      notBefore: z.number().optional(),
      shownOnDay: z.number().optional(),
      unsent: z
        .object({
          answer: ReportInputSchema.optional(),
          at: z.number(),
          followUp: ReportInputSchema.optional(),
        })
        .optional()
        .catch(undefined),
    })
    .optional()
    .catch(undefined),
  fetchedAt: z.number().default(0),
  marks: z.record(z.string(), NoticeMarksSchema).default({}),
  notices: z.array(NoticeSchema).default([]),
  pollAfter: z.number().default(DEFAULT_POLL_SECONDS),
  /**
   * The ChatGPT, Claude and Grok accounts of the workspace open now that were
   * signed out without the person asking, by connection id. Each keeps when
   * it was first seen, so a launch that finds it still signed out does not
   * remake a notice the person dismissed.
   */
  signedOut: z
    .record(
      z.string(),
      z.object({
        at: z.number(),
        label: z.string().optional(),
        type: z.enum(["chatgpt-account", "claude-account", "grok-account"]),
      }),
    )
    .default({})
    .catch({}),
  /**
   * An install the person asked for that relaunched on the version it was
   * meant to replace. One slot, cleared by the next update that lands.
   */
  installFailed: z
    .object({ at: z.number(), from: z.string(), to: z.string() })
    .optional()
    .catch(undefined),
  /**
   * The last update this computer launched into, for the What's new card,
   * and whether the person asked for it (which older builds toast) or the
   * app restarted for it in view of them (which the card says). One slot, so
   * a newer update takes the place of one whose card was never dismissed,
   * keeping where that one counted from.
   */
  updated: z
    .object({
      asked: z.boolean().optional(),
      at: z.number(),
      from: z.string(),
      restarted: z.boolean().optional(),
      to: z.string(),
    })
    .optional(),
});

export type NoticesStore = z.output<typeof NoticesStoreSchema>;

let STORE: null | Store<NoticesStore> = null;

export const getNoticesStore = (): Store<NoticesStore> => {
  if (STORE === null) {
    const defaults = NoticesStoreSchema.parse({});
    STORE = new Store<NoticesStore>({
      defaults,
      deserialize: (value) => {
        const parsed = NoticesStoreSchema.safeParse(storeJson(value));
        if (parsed.success) {
          return parsed.data;
        }
        logger.error("Failed to parse the notices", parsed.error);
        return defaults;
      },
      // The userData root, which electron-store picks itself inside
      // Electron; named so the store also opens where Electron isn't running.
      cwd: app.getPath("userData"),
      name: "notices",
    });

    STORE.onDidAnyChange(() => {
      publisher.publish("notices.updated", null);
    });
  }

  return STORE;
};

import { liveRead } from "@instrument-org/workspace/rpc";
import { ChatIdSchema } from "@instrument-org/workspace/schemas";
import { captureServerException } from "@/electron-main/lib/capture-server-exception";
import {
  clearPendingProblem,
  describeFeedback,
  describeProblem,
  FeedbackImageRefusedError,
  FeedbackTooLargeError,
  feedbackAsSent,
  feedbackReplyAddress,
  feedbackReportInput,
  listPendingProblems,
  pendingProblemsAsShown,
  readFeedbackImages,
  reportAccounts,
  reportTitleAsSent,
  sendPendingAutomatically,
  sendReport,
  writeupsAsSent,
} from "@/electron-main/lib/problem-reports";
import { MAX_FEEDBACK_IMAGES } from "@/shared/feedback-images";
import { findExceptionEvent } from "@/electron-main/lib/exception-store";
import { base } from "@/electron-main/rpc/base";
import { publisher } from "@/electron-main/rpc/publisher";
import { getMachinePreferences } from "@/electron-main/stores/machine/preferences";
import { describeCondition } from "@/electron-main/lib/notices";
import {
  ConditionSchema,
  FeedbackItemSchema,
  OnScreenSchema,
  ReportInputSchema,
} from "@/shared/problem-reports";
import { currentBuild } from "@/electron-main/lib/captures";
import {
  CAPTURES_REPORT_PATH,
  type CaptureMeta,
  CaptureMetaSchema,
  isSameBuild,
} from "@/shared/captures";
import { webContents } from "electron";
import { z } from "zod";

/**
 * The file a report carries beside its captures: the build that sent it, and
 * for each capture the build that took it and where, so whoever reads the
 * report sees at once a capture taken in another build than the one sending.
 */
function capturesReportFile(
  captures: readonly { image: string; meta: CaptureMeta }[],
) {
  const sentFrom = currentBuild();
  const content = JSON.stringify(
    {
      captures: captures.map(({ image, meta: { elements: _, ...meta } }) => ({
        image,
        sameBuild: isSameBuild(meta.build, sentFrom),
        ...meta,
      })),
      sentFrom,
    },
    null,
    2,
  );
  return { content, path: CAPTURES_REPORT_PATH };
}

const live = {
  // The problems from earlier sessions waiting in Help, read again when
  // an account signs in or out, since that changes what they leave out.
  pending: base.handler(async function* ({ signal }) {
    const changes = [
      "problems.updated",
      "session.apiBearerToken.updated",
      "chatgpt-account.updated",
      "grok-account.updated",
      "claude-account.updated",
    ] as const;
    yield* liveRead({
      changes: changes.map((name) => publisher.subscribe(name, { signal })),
      read: pendingProblemsAsShown,
    });
  }),
};

/**
 * What a report about the app carries, for the dialog to show before
 * anything is sent: the details text and the exception events behind it.
 * `exception` is the fingerprint of the captured exception the report is
 * about, which leads, and whose fingerprint becomes the report's, so every
 * report of it is one problem. `condition` is what the app found wrong
 * that a report is about instead, described as it stands now.
 */
const describe = base
  .input(
    z.object({
      condition: ConditionSchema.optional(),
      exception: z.string().optional(),
      surface: z.string(),
    }),
  )
  .handler(async ({ input }) => {
    const { accounts, people } = await reportAccounts();
    if (input.condition) {
      const { fingerprint, found } = await describeCondition(input.condition);
      return {
        ...(await describeProblem({
          accounts,
          found,
          people,
          surface: input.surface,
        })),
        fingerprint,
      };
    }
    const lead = input.exception
      ? findExceptionEvent(input.exception)
      : undefined;
    return {
      ...(await describeProblem({
        accounts,
        lead,
        people,
        surface: input.surface,
      })),
      fingerprint: lead ? `error:${lead.fingerprint}` : undefined,
    };
  });

/**
 * Sends a report. `pending` names the waiting problem it answers, which
 * leaves Help once it's sent; `alwaysSend` is the dialog's checkbox,
 * which sends crashes and app errors without asking from then on.
 */
const send = base
  .input(
    z.object({
      alwaysSend: z.boolean().optional(),
      pending: z.string().optional(),
      // Its title whole, since it is cut to length once it is redacted.
      report: ReportInputSchema.extend({ title: z.string().min(1) }),
    }),
  )
  .handler(async ({ errors, input }) => {
    try {
      const pending = listPendingProblems().find(
        (problem) => problem.fingerprint === input.pending,
      );
      const sent = await sendReport(
        {
          ...input.report,
          title: await reportTitleAsSent(input.report.title),
        },
        [],
        pending?.version,
      );
      if (input.pending) {
        clearPendingProblem(input.pending);
      }
      if (input.alwaysSend) {
        getMachinePreferences().set("sendErrorReportsAutomatically", true);
        void sendPendingAutomatically();
      }
      return sent;
    } catch (error) {
      captureServerException(error);
      // Said in words the dialog can show: too many reports at once, or the
      // service refusing it.
      throw errors.API_ERROR({
        cause: error,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });

/**
 * What feedback can carry, for the dialog to offer part by part: the chat
 * named, when there is one, and the diagnostics, each item with the files
 * it sends and their size.
 */
const describeFeedbackRoute = base
  .input(
    z.object({
      chatId: ChatIdSchema.optional(),
      onScreen: OnScreenSchema.optional(),
    }),
  )
  .handler(({ input }) => describeFeedback(input.chatId, input.onScreen));

/** Feedback's write-ups as they will be sent, for the dialog to show. */
const writeups = base
  .input(z.array(z.object({ text: z.string(), title: z.string() })))
  .handler(({ input }) => writeupsAsSent(input));

/** The address feedback offers for a reply while signed out, or null when signed in. */
const replyAddress = base
  .input(z.object({ chatId: ChatIdSchema.optional() }))
  .handler(({ input }) => feedbackReplyAddress(input.chatId));

/**
 * Sends feedback: the note and the items the dialog showed, as the
 * dialog was given them (its write-ups redacted here, for a Send pressed
 * before the dialog had them so), trimmed to the service's cap, and the
 * images they attached, as Blobs the RPC link carries as binary.
 */
const sendFeedback = base
  .input(
    z.object({
      answerTo: ReportInputSchema.shape.answer_to,
      images: z
        .array(
          z.object({
            data: z.instanceof(Blob),
            name: z.string().min(1).max(200),
          }),
        )
        .max(MAX_FEEDBACK_IMAGES)
        .optional(),
      /** What each attached capture says about itself, by the name its image goes under. */
      captures: z
        .array(z.object({ image: z.string(), meta: CaptureMetaSchema }))
        .max(MAX_FEEDBACK_IMAGES)
        .optional(),
      items: z.array(FeedbackItemSchema),
      note: z.string().max(5000).optional(),
      replyTo: ReportInputSchema.shape.reply_to,
      sendId: ReportInputSchema.shape.send_id,
      surface: ReportInputSchema.shape.surface,
      tag: ReportInputSchema.shape.tag,
      title: z.string().min(1),
    }),
  )
  .handler(async ({ errors, input }) => {
    try {
      const images = await readFeedbackImages(input.images ?? []);
      const report = feedbackReportInput(await feedbackAsSent(input));
      if (input.captures && input.captures.length > 0) {
        report.files = [
          ...(report.files ?? []),
          capturesReportFile(input.captures),
        ];
      }
      return await sendReport(report, images);
    } catch (error) {
      if (
        !(error instanceof FeedbackTooLargeError) &&
        !(error instanceof FeedbackImageRefusedError)
      ) {
        captureServerException(error);
      }
      // `fetch` throws a TypeError only when the request never got an answer.
      throw errors.API_ERROR({
        cause: error,
        message:
          error instanceof TypeError
            ? "Check your connection and try again."
            : error instanceof Error
              ? error.message
              : String(error),
      });
    }
  });

/**
 * A picture of the window that asked, as a PNG data URL, for feedback to
 * attach. The window hides its own dialog before asking.
 */
const screenshotWindow = base.handler(async ({ context }) => {
  const contents = webContents.fromId(context.webContentsId);
  if (!contents) {
    throw new Error("The window to capture is gone");
  }
  const image = await contents.capturePage();
  return image.toDataURL();
});

/** Takes a waiting problem out of Help without sending it. */
const dismiss = base
  .input(z.object({ fingerprint: z.string() }))
  .handler(({ input }) => {
    clearPendingProblem(input.fingerprint);
  });

const setSendAutomatically = base
  .input(z.object({ enabled: z.boolean() }))
  .handler(({ input }) => {
    getMachinePreferences().set("sendErrorReportsAutomatically", input.enabled);
    if (input.enabled) {
      void sendPendingAutomatically();
    }
  });

const setOfferFeedback = base
  .input(z.object({ enabled: z.boolean() }))
  .handler(({ input }) => {
    getMachinePreferences().set("offerFeedback", input.enabled);
  });

export const problems = {
  describe,
  describeFeedback: describeFeedbackRoute,
  dismiss,
  live,
  replyAddress,
  screenshotWindow,
  send,
  sendFeedback,
  setOfferFeedback,
  setSendAutomatically,
  writeups,
};

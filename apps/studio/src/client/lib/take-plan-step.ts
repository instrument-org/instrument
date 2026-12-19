import { openReportDialog } from "@/client/atoms/report-dialog";
import { type NoticeAction } from "@/client/lib/billing";
import {
  openAccount,
  openPlans,
  openWebsitePage,
} from "@/client/lib/billing-website";
import { feedbackReport } from "@/client/lib/problem-reports";
import { type ChatId } from "@instrument-org/workspace/client";

/**
 * Takes the step a refusal's button offers about the account's plan, from
 * the place in the conversation where something ran into it. Signing in and
 * going on once the refusal is gone are that place's own to do.
 */
export function takePlanStep(
  action: NoticeAction,
  {
    chatId,
    onContinue,
  }: {
    /** The chat a "Contact support" sends feedback about. */
    chatId?: ChatId;
    /** What the website's dialog goes on with once a plan lands. */
    onContinue?: () => void;
  } = {},
) {
  switch (action.kind) {
    case "choose-plan":
    case "start-trial":
    case "upgrade": {
      openPlans(action.plan, {
        isTrial: action.kind === "start-trial",
        onContinue,
      });
      break;
    }
    case "contact": {
      openReportDialog(
        feedbackReport({ chatId, surface: "usage-limit", tag: "other" }),
      );
      break;
    }
    case "continue":
    case "sign-in": {
      break;
    }
    case "update-card": {
      openAccount();
      break;
    }
    case "website": {
      if (action.page) {
        openWebsitePage(action.page, action.plan);
      }
      break;
    }
    default: {
      action.kind satisfies never;
    }
  }
}

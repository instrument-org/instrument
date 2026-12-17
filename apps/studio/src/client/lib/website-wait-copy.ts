import { type SignInPurpose, type WebsiteWait } from "@/shared/website-wait";
import { APP_NAME } from "@instrument-org/shared";

/** What each Google sign-in is for, said while the browser has it. */
const GOOGLE_LINES: Record<SignInPurpose, string> = {
  account: "Sign in with Google, then come back here.",
  dictation: `Sign in with Google to use dictation with a free ${APP_NAME} account.`,
  images: `Sign in with Google to make images with a free ${APP_NAME} account.`,
  models: `Sign in with Google to use ${APP_NAME}’s AI models.`,
  search: `Sign in with Google to search the web with a free ${APP_NAME} account.`,
};

/** Omits over each stage apart, so a stage keeps its own fields. */
type Stage = WebsiteWait extends infer Wait
  ? Wait extends WebsiteWait
    ? Omit<Wait, "id">
    : never
  : never;

/**
 * The words for where a trip to the browser stands, the same in the app-wide
 * dialog and on setup's page. `waiting` is what the spinner is for.
 */
export function websiteWaitCopy(wait: Stage): {
  line: string;
  title: string;
  waiting?: string;
} {
  switch (wait.stage) {
    case "google": {
      return {
        line: GOOGLE_LINES[wait.purpose],
        title: "Finish in your browser",
        waiting: "Waiting for Google",
      };
    }
    case "landed": {
      return {
        line: "Auto is ready to use in your chats.",
        title:
          wait.got === "trial"
            ? "Your free trial has started"
            : "You’re subscribed",
      };
    }
    case "no-plan": {
      return {
        line: "Choose a plan, or use your own AI subscription or API key.",
        title: "No plan yet",
      };
    }
    case "plans": {
      return wait.wants === "trial"
        ? {
            line: `Start your free trial on the ${APP_NAME} website, then come back here.`,
            title: "Finish in your browser",
            waiting: "Waiting for your free trial",
          }
        : {
            line: `Choose a plan on the ${APP_NAME} website, then come back here.`,
            title: "Finish in your browser",
            waiting: "Waiting for your plan",
          };
    }
  }
}

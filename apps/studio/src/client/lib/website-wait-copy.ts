import { type SignInPurpose, type WebsiteWait } from "@/shared/website-wait";
import { APP_NAME } from "@instrument-org/shared";

/** What each Google sign-in is for, said while the browser has it. */
const GOOGLE_LINES: Record<SignInPurpose, string> = {
  // copy: neil
  account: "Sign in with Google, then return here.",
  dictation: `Sign in with Google to use dictation with a free ${APP_NAME} account.`,
  // copy: neil
  images: `Sign in with Google to use image generation with a free ${APP_NAME} account.`,
  models: `Sign in with Google to use ${APP_NAME}’s AI models.`,
  search: `Sign in with Google to search the web with a free ${APP_NAME} account.`,
  trial: "Sign in with Google to start your free trial.",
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
        // copy: neil
        waiting: "Signing in with Google in your browser",
      };
    }
    case "landed": {
      return {
        // copy: neil
        line: `${APP_NAME} Auto is ready to use in your chats.`,
        title:
          wait.got === "trial"
            ? "Your free trial has started"
            : "You’re subscribed",
      };
    }
    case "no-plan": {
      return {
        // copy: neil
        line: "Choose a plan or bring your own paid AI subscription.",
        // copy: neil
        title: "You don’t have a plan yet",
      };
    }
    case "plans": {
      return wait.wants === "trial"
        ? {
            // copy: neil
            line: `Start your free trial on the ${APP_NAME} website, then return here.`,
            title: "Finish in your browser",
            // copy: neil
            waiting: "Starting your free trial in your browser",
          }
        : {
            // copy: neil
            line: `Choose a plan on the ${APP_NAME} website, then return here.`,
            title: "Finish in your browser",
            // copy: neil
            waiting: "Choosing a plan in your browser",
          };
    }
  }
}

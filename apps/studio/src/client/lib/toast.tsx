import { ORPCError } from "@orpc/client";
import { EyeIcon } from "@phosphor-icons/react/Eye";
import type { ReactElement, ReactNode } from "react";
import { recordWindowAction } from "./actions";
import { logger } from "./logger";
import { type ToastOptions, type ToastText, toastList } from "./toast-list";

// Every toast in the app goes through here, so how a toast behaves is decided
// in one place rather than by each call site.
//
// How long it stays comes from what it carries: long enough to read, longer
// with a second line, longer still with an action to reach for. An error stays
// as long as one with an action, since it may need reading twice; a problem
// that lasts belongs beside the work it affects, not in a toast. A caller that
// passes its own `duration` keeps it. The toaster holds the clock while the
// pointer is over a toast or pressing on one, while the keyboard is on one, or
// while the window is hidden.
//
// An error with a plain-text title and no `id` of its own takes the title as
// its id, so the same failure again replaces the one showing rather than
// stacking a copy.
//
// What an error says is for the person reading it. The title says what didn't
// happen, as "Couldn't …"; a second line is there only when it tells them
// something they can use, in words written for them. The error itself goes in
// `cause`: it is logged, and it is shown only in developer mode, marked as such.
//
// An error or a warning goes in the action log in the words the person read:
// the title, and a second line that is plain text.
//
// `toast.dev` is for code only developers reach. It shows nothing outside
// developer mode and is marked when it does show, so nobody mistakes it for
// something a person would see.

const BRIEF_MS = 4000;
const DESCRIBED_MS = 6000;
const ACTIONABLE_MS = 8000;

type Message = ToastText;
type ErrorToast = ToastOptions & { cause?: unknown };

let isDeveloperMode = false;

/** Kept in step with the preference by the Toaster, which can read it. */
export function setToastDeveloperMode(on: boolean) {
  isDeveloperMode = on;
}

/**
 * The message of an oRPC error whose code comes with a sentence written for
 * people, when it is one of `codes`; for anything else, nothing, so the caller
 * falls back to its own words.
 */
export function spokenMessage(
  error: unknown,
  codes: readonly string[],
): string | undefined {
  return error instanceof ORPCError &&
    typeof error.code === "string" &&
    codes.includes(error.code)
    ? error.message
    : undefined;
}

function withDuration(
  data: ToastOptions | undefined,
  // A toast that draws its own action says so here, since `data` has none.
  { actionable = !!data?.action, isError = false } = {},
): ToastOptions {
  if (data?.duration !== undefined) {
    return data;
  }
  const duration =
    isError || actionable
      ? ACTIONABLE_MS
      : data?.description
        ? DESCRIBED_MS
        : BRIEF_MS;
  return { ...data, duration };
}

// A toast is the theme's inverse, so its `dark:` shades are a light page's.
const DEV_MARK = (
  <EyeIcon className="size-5 text-dev-300 dark:text-dev-700" weight="fill" />
);
const DEV_TOAST = "ring-1 ring-dev-500 dark:ring-dev-700/40";

/** An error's own words, as only developer mode shows them. */
export function detailOf(cause: unknown): string | undefined {
  if (cause instanceof Error) {
    return cause.message || undefined;
  }
  return typeof cause === "string" && cause !== "" ? cause : undefined;
}

/**
 * The second line of an error: the caller's words, then in developer mode the
 * error's own, unless they are the caller's words already, as a spoken
 * message is.
 */
function errorDescription(
  description: ToastOptions["description"],
  cause: unknown,
): ToastOptions["description"] {
  const detail = isDeveloperMode ? detailOf(cause) : undefined;
  if (detail === undefined || detail === description) {
    return description;
  }
  const said: ReactNode =
    typeof description === "function" ? description() : description;
  return (
    <>
      {said}
      <CauseDetail detail={detail} />
    </>
  );
}

/** An error's own words under what a person reads, marked as developer mode's. */
export function CauseDetail({ detail }: { detail: string }) {
  return (
    <span className="mt-1 flex items-start gap-1 font-mono text-[11px] break-all text-dev-700 dark:text-dev-300">
      <EyeIcon className="mt-0.5 size-3 shrink-0" />
      {/* The whole error is in the log; a server's web page quoted in one
          would otherwise run past the window. */}
      <span className="line-clamp-6">{detail}</span>
    </span>
  );
}

/** An error or a warning a toast showed, as the person read it, when its title is text. */
function recordShown(
  message: Message,
  description: ToastOptions["description"],
) {
  if (typeof message !== "string" || message === "") {
    return;
  }
  const line = typeof description === "string" ? description : "";
  const title = /[.!?…]$/.test(message) ? message : `${message}.`;
  recordWindowAction({
    kind: "error",
    message: line === "" ? message : `${title} ${line}`,
  });
}

function showError(message: Message, data?: ErrorToast) {
  const { cause, ...rest } = data ?? {};
  if (cause !== undefined) {
    logger.error(typeof message === "string" ? message : "Toast", cause);
  }
  recordShown(message, rest.description);
  return toastList.show(
    "error",
    message,
    withDuration(
      {
        ...(typeof message === "string" && { id: message }),
        ...rest,
        description: errorDescription(rest.description, cause),
      },
      { isError: true },
    ),
  );
}

let workToasts = 0;

/**
 * Work the person has stepped away from, in one toast from start to finish: a
 * spinner while it runs, then what came of it, with Try again on a failure.
 */
function showWork({
  done,
  failed,
  onDone,
  run,
  running,
}: {
  done: string;
  failed: string;
  onDone?: () => void;
  run: () => Promise<void>;
  running: string;
}) {
  workToasts += 1;
  const id = `work-${workToasts}`;
  const attempt = () => {
    // A toast shown again under its id keeps what it had, so the failure's
    // action is taken off here.
    toastList.show("loading", running, { action: undefined, id });
    run().then(
      () => {
        toastList.show("success", done, withDuration({ id }));
        onDone?.();
      },
      (cause: unknown) => {
        showError(failed, {
          action: {
            label: "Try again",
            onClick: (event) => {
              // A toast closes after its action unless told not to,
              // and this one is about to show the new attempt.
              event.preventDefault();
              attempt();
            },
          },
          cause,
          id,
        });
      },
    );
  };
  attempt();
}

function showDev(message: Message, data?: ToastOptions) {
  if (!isDeveloperMode) {
    return undefined;
  }
  return toastList.show(
    "default",
    message,
    withDuration({
      ...data,
      classNames: { ...data?.classNames, toast: DEV_TOAST },
      icon: DEV_MARK,
    }),
  );
}

export const toast = Object.assign(
  (message: Message, data?: ToastOptions) =>
    toastList.show("default", message, withDuration(data)),
  {
    /**
     * A toast that draws its own card, so its words and whether it has an
     * action come along to time it like the rest; a `warning` one goes in
     * the action log, as `toast.warning` does.
     */
    drawn: (
      render: (id: number | string) => ReactElement,
      {
        actionable,
        title,
        warning,
        ...data
      }: ToastOptions & {
        actionable: boolean;
        title: string;
        warning: boolean;
      },
    ) => {
      if (warning) {
        recordShown(title, data.description);
      }
      // The card draws its own words, so the description only times the
      // toast and goes no further.
      const { description: _, ...shown } = withDuration(data, { actionable });
      return toastList.showDrawn(render, shown);
    },
    dev: showDev,
    dismiss: toastList.dismiss,
    error: showError,
    info: (message: Message, data?: ToastOptions) =>
      toastList.show("info", message, withDuration(data)),
    loading: (message: Message, data?: ToastOptions) =>
      toastList.show("loading", message, data),
    message: (message: Message, data?: ToastOptions) =>
      toastList.show("default", message, withDuration(data)),
    success: (message: Message, data?: ToastOptions) =>
      toastList.show("success", message, withDuration(data)),
    warning: (message: Message, data?: ToastOptions) => {
      recordShown(message, data?.description);
      return toastList.show("warning", message, withDuration(data));
    },
    work: showWork,
  },
);

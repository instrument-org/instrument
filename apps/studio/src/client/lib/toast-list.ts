import type { MouseEvent, ReactNode } from "react";

// The toasts the window has up, newest first, for the toasters
// (`components/ui/toaster.tsx`) to draw. Callers go through
// `client/lib/toast.tsx`, which decides how long each one stays.
//
// A toast shown again under the id of one still up takes its place in the
// list and keeps what the new one doesn't say, buttons included, and its
// clock starts again. One that says just what one still up says, with nothing
// to press on either, is that one shown again. One dismissed stays a moment longer, on its way out,
// so the toaster can play its exit.

/** A toast's title or sentence, or what draws it when it is shown. */
export type ToastText = (() => ReactNode) | ReactNode;

/**
 * One line under a toast's title, cut in its middle where it doesn't fit: the
 * name of what the toast is about, or a few words such as "12 of 40".
 */
export type ToastLine =
  | string
  | {
      /** Words after the name that are never cut, as "and 13 more". */
      after?: string;
      /** Keeps a file name's extension whole. */
      isFile?: boolean;
      /** A small picture of it (14px), for a toast led by its kind's mark. */
      icon?: ReactNode;
      text: string;
    };

/** A toast's line as one string, as the action log keeps it. */
export function lineText(line: ToastLine): string {
  return typeof line === "string"
    ? line
    : line.after === undefined
      ? line.text
      : `${line.text} ${line.after}`;
}

/** A button on a toast. The action's click may keep the toast up by preventing it. */
export type ToastButton = {
  label: ReactNode;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
};

export type ToastOptions = {
  /** A button, or anything else drawn in its place. */
  action?: ReactNode | ToastButton;
  cancel?: ReactNode | ToastButton;
  classNames?: { toast?: string };
  /** A sentence under the title and its line, which wraps and is never cut. */
  description?: ToastText;
  /** In ms; `Infinity` keeps it up until it is dismissed. */
  duration?: number;
  /** A mark in place of its kind's. */
  icon?: ReactNode;
  id?: number | string;
  /** Sets the line beside the title, all on one row, for a small confirmation. */
  isRow?: boolean;
  /** A picture of what the toast is about, 36px tall, in place of its mark (`components/toast-leads.tsx`). */
  lead?: ReactNode;
  line?: ToastLine;
  /** Called when its time runs out. */
  onAutoClose?: (toast: Toast) => void;
  /** Called when it is closed, swiped away or dismissed, but not when its action or cancel takes it away. */
  onDismiss?: (toast: Toast) => void;
  /** How far along its work is, from 0 to 100, as a bar under the words. */
  progress?: number;
};

export function isToastButton(
  button: ReactNode | ToastButton,
): button is ToastButton {
  return typeof button === "object" && button !== null && "onClick" in button;
}

export type ToastKind =
  | "default"
  | "error"
  | "info"
  | "loading"
  | "success"
  | "warning";

export type Toast = ToastOptions & {
  id: number | string;
  /** Tells this showing apart from an earlier one under the same id, still on its way out. */
  key: number;
  kind: ToastKind;
  /** Set once it is on its way out; it leaves the list once its exit has played. */
  leaving?: "dismissed" | "swiped";
  /** Counts each time it is shown under its id, which starts its clock again. */
  showings: number;
  title: ToastText;
};

/** How long a toast's exit plays, which the toaster hands its stylesheet. */
export const TOAST_EXIT_MS = 220;

/**
 * How long a toast on its way out stays in the list: its exit, and a few
 * frames more, since the exit starts on the frame after it is dismissed.
 */
const TOAST_LEAVES_MS = TOAST_EXIT_MS + 50;

let toasts: readonly Toast[] = [];
let lastKey = 0;
let lastId = 0;
const listeners = new Set<() => void>();

function publish(next: readonly Toast[]) {
  toasts = next;
  for (const listener of listeners) {
    listener();
  }
}

/**
 * What a toast says, where showing it twice at once would tell the person
 * nothing more: it is all plain words, nobody waits on it, and it has nothing
 * to press.
 */
function saidBy({
  action,
  cancel,
  description,
  kind,
  line,
  onAutoClose,
  onDismiss,
  progress,
  title,
}: Pick<Toast, "kind" | "title"> & ToastOptions): string | undefined {
  return kind === "loading" ||
    typeof title !== "string" ||
    (description !== undefined && typeof description !== "string") ||
    Boolean(action ?? cancel ?? onAutoClose ?? onDismiss) ||
    progress !== undefined
    ? undefined
    : JSON.stringify([kind, title, line && lineText(line), description]);
}

function show(
  kind: ToastKind,
  title: ToastText,
  data?: ToastOptions,
): number | string {
  const said =
    data?.id === undefined ? saidBy({ ...data, kind, title }) : undefined;
  const showing = toasts.find(
    (shown) =>
      shown.leaving === undefined &&
      (said === undefined ? shown.id === data?.id : saidBy(shown) === said),
  );
  const id = data?.id ?? showing?.id ?? ++lastId;
  if (showing) {
    const updated: Toast = {
      ...showing,
      ...data,
      id,
      kind,
      showings: showing.showings + 1,
      title,
    };
    publish(toasts.map((shown) => (shown === showing ? updated : shown)));
  } else {
    lastKey += 1;
    publish([
      { ...data, id, key: lastKey, kind, showings: 1, title },
      ...toasts,
    ]);
  }
  return id;
}

/**
 * Takes a toast that is up off the screen, playing its exit; `notify` names
 * which of its callbacks hears of it.
 */
function remove(
  id: number | string,
  {
    notify,
    swiped = false,
  }: { notify?: "onAutoClose" | "onDismiss"; swiped?: boolean } = {},
) {
  const going = toasts.find(
    (shown) => shown.id === id && shown.leaving === undefined,
  );
  if (!going) {
    return;
  }
  const left: Toast = { ...going, leaving: swiped ? "swiped" : "dismissed" };
  publish(toasts.map((shown) => (shown === going ? left : shown)));
  // oxlint-disable-next-line studio/no-loose-timers -- it takes out only this showing, by its key, whatever came since
  setTimeout(() => {
    publish(toasts.filter((shown) => shown.key !== left.key));
  }, TOAST_LEAVES_MS);
  if (notify) {
    going[notify]?.(going);
  }
}

export const toastList = {
  /** Takes the toast with `id` down, or every toast without one, telling each its `onDismiss`. */
  dismiss: (id?: number | string) => {
    const ids =
      id === undefined
        ? toasts.filter((shown) => !shown.leaving).map((shown) => shown.id)
        : [id];
    for (const each of ids) {
      remove(each, { notify: "onDismiss" });
    }
    return id;
  },
  /** Every toast in the list, newest first, those on their way out included. */
  getToasts: (): readonly Toast[] => toasts,
  /** Takes a toast down as its own action or cancel does, telling none of its callbacks. */
  remove: (id: number | string) => {
    remove(id);
  },
  /** Takes a toast down when its time is up, telling its `onAutoClose`. */
  runOut: (id: number | string) => {
    remove(id, { notify: "onAutoClose" });
  },
  show,
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  /** Takes a toast down that was swiped off, telling its `onDismiss`. */
  swipeAway: (id: number | string) => {
    remove(id, { notify: "onDismiss", swiped: true });
  },
};

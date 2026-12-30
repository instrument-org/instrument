import { openSettings } from "@/client/atoms/settings-modal";
import { AIProviderIcon } from "@/client/components/ai-provider-icon";
import { useWindow } from "@/client/components/window/context";
import { useTabGroupActions } from "@/client/components/window/tab-groups";
import { chatOfHref } from "@/shared/window/window-href";
import { toast } from "@/client/lib/toast";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { APP_NAME } from "@instrument-org/shared";
import {
  type BellNotice,
  isSignInAccountType,
  type SignInAccountType,
} from "@/shared/notices";
import { ExclamationMarkIcon } from "@phosphor-icons/react/ExclamationMark";
import { MegaphoneSimpleIcon } from "@phosphor-icons/react/MegaphoneSimple";
import { ShieldCheckIcon } from "@phosphor-icons/react/ShieldCheck";
import { ShieldWarningIcon } from "@phosphor-icons/react/ShieldWarning";
import { SparkleIcon } from "@phosphor-icons/react/Sparkle";
import { WarningIcon } from "@phosphor-icons/react/Warning";
import { UserCircleIcon } from "@phosphor-icons/react/UserCircle";
import { useMutation, useQuery } from "@tanstack/react-query";
import { atom, useAtomValue } from "jotai";
import {
  type ComponentType,
  useEffect,
  useRef,
  useSyncExternalStore,
} from "react";

/**
 * Does what a notice's action says, from its toast or its card in Help: a
 * page of Settings, a page of the app (a chat's notice at the chat's tab, where
 * it has one), a restart, or a link in the browser. Acting on a notice has shown it, so
 * the ?'s dot for it goes too.
 */
export function useNoticeAction() {
  const markSeen = useMutation(rpcClient.notices.markSeen.mutationOptions());
  const { openScreen } = useWindow();
  const groups = useTabGroupActions();
  return (notice: BellNotice) => {
    if (!notice.seen) {
      markSeen.mutate({ ids: [notice.id] });
    }
    if (notice.action && "restart" in notice.action) {
      rpcClient.notices.restart.call().catch((error: unknown) => {
        toast.error(`Couldn’t restart ${APP_NAME}`, { cause: error });
      });
      return;
    }
    if (notice.action && "settings" in notice.action) {
      openSettings({
        ...(notice.action.setting && { setting: notice.action.setting }),
        tab: notice.action.settings,
      });
      return;
    }
    if (notice.action && "href" in notice.action) {
      const chat = chatOfHref(notice.action.href);
      if (chat === undefined) {
        openScreen(notice.action.href, { gesture: "newTab" });
      } else {
        groups.revealChat(chat);
      }
      return;
    }
    void openNoticeLink(notice);
  };
}

/**
 * How many of Help's own pages are the tab up in this window (one per group
 * showing Help), where their cards say what the toasts would.
 */
export const helpPagesOnScreenAtom = atom(0);

/**
 * The window's notice toasts, drawing nothing of its own: a notice marked
 * important or critical toasts once with the window's other toasts, and Help
 * lists it after.
 */
export function NoticeToasts() {
  const { data: notices = [] } = useQuery(
    rpcClient.notices.live.list.experimental_liveOptions(),
  );
  const act = useNoticeAction();
  const { ask } = useWindow();
  const markSeen = useMutation(rpcClient.notices.markSeen.mutationOptions());
  const helpOnScreen = useAtomValue(helpPagesOnScreenAtom) > 0;
  useToastLoudNotices(
    notices,
    (notice) => {
      if (!notice.ask) {
        act(notice);
        return;
      }
      markSeen.mutate({ ids: [notice.id] });
      ask(notice.ask.prompt);
    },
    helpOnScreen,
  );
  return null;
}

/**
 * Toasts a notice marked important or critical, once: the main process says
 * whether this one may go (never toasted, nothing else toasted this launch)
 * and remembers that it did. A critical one stays until it's closed or its
 * notice leaves the list. While Help is up, the toasts go and none is asked
 * for, since its cards show the same notices.
 */
function useToastLoudNotices(
  notices: BellNotice[],
  onAction: (notice: BellNotice) => void,
  helpOnScreen: boolean,
) {
  const asked = useRef(new Set<string>());
  const shown = useRef(new Set<string>());
  const listed = useRef<BellNotice[]>([]);
  const helpUp = useRef(helpOnScreen);
  const focused = useWindowFocused();
  useEffect(() => {
    listed.current = notices;
    helpUp.current = helpOnScreen;
    // A notice whose cause went away (an account signed in again, a choice
    // made in Settings) leaves the list, and its toast goes with it.
    for (const id of shown.current) {
      if (!notices.some((notice) => notice.id === id)) {
        shown.current.delete(id);
        toast.dismiss(id);
      }
    }
    // A toast spent while the window is behind another app is never seen, as
    // when an update restart brings the window back without focus, so it
    // waits for the window to be focused.
    if (helpOnScreen) {
      for (const notice of notices) {
        toast.dismiss(notice.id);
      }
      shown.current.clear();
    }
    if (!focused) {
      return;
    }
    for (const notice of notices) {
      if (notice.severity === "info" || asked.current.has(notice.id)) {
        continue;
      }
      asked.current.add(notice.id);
      if (helpOnScreen) {
        continue;
      }
      void rpcClient.notices.claimToast
        .call({ id: notice.id })
        .then((granted) => {
          // Its cause may have gone, or Help come up, while the answer was
          // on its way.
          if (
            !granted ||
            helpUp.current ||
            !listed.current.some(({ id }) => id === notice.id)
          ) {
            return;
          }
          shown.current.add(notice.id);
          showNoticeToast(notice, () => {
            onAction(notice);
          });
        })
        .catch(() => {
          // A toast that couldn't be claimed waits in Help like the rest.
        });
    }
  }, [focused, helpOnScreen, notices, onAction]);
}

/**
 * Toasts a notice into the window's stack with its other toasts, a little
 * narrower, its icon tinted by how urgent it is: one that warns as a warning,
 * and a critical one staying until closed, kept as newer toasts come and go
 * as a loading one is. Closing it leaves the notice in Help; its action
 * closes it and does what it says. There is room for one: the request it
 * offers the agent, where it has one, and its other action waits in Help.
 */
export function showNoticeToast(notice: BellNotice, onAction: () => void) {
  const show = warns(notice) ? toast.warning : toast;
  const button = notice.ask ?? notice.action;
  show(notice.title, {
    action: button && {
      label: button.label,
      onClick: () => {
        toast.dismiss(notice.id);
        onAction();
      },
    },
    // Narrower than a toast's full width.
    classNames: { toast: "max-w-85" },
    description: notice.body,
    duration: notice.severity === "critical" ? Infinity : undefined,
    icon: <NoticeToastIcon {...noticeLook(notice)} />,
    id: notice.id,
  });
}

/** Whether this window has the keyboard, following it as it comes and goes. */
export function useWindowFocused() {
  return useSyncExternalStore(subscribeToWindowFocus, () =>
    document.hasFocus(),
  );
}

function subscribeToWindowFocus(onChange: () => void) {
  window.addEventListener("focus", onChange);
  window.addEventListener("blur", onChange);
  return () => {
    window.removeEventListener("focus", onChange);
    window.removeEventListener("blur", onChange);
  };
}

function openNoticeLink(notice: BellNotice) {
  if (!notice.action || !("url" in notice.action)) {
    return Promise.resolve();
  }
  return rpcClient.utils.openExternalLink
    .call({ url: notice.action.url })
    .catch((error: unknown) => {
      toast.error("Couldn’t open that link", { cause: error });
    });
}

/**
 * Whether a notice warns, tinted and toasted as a warning: a critical one,
 * and one about security or the disk loud enough to toast.
 */
function warns(notice: BellNotice): boolean {
  return (
    notice.severity === "critical" ||
    ((notice.kind === "security" || notice.kind === "disk") &&
      notice.severity === "important")
  );
}

const NOTICE_ICON = {
  account: UserCircleIcon,
  announcement: MegaphoneSimpleIcon,
  disk: WarningIcon,
  security: ShieldCheckIcon,
  slowdown: WarningIcon,
  update: SparkleIcon,
  "whats-new": MegaphoneSimpleIcon,
} satisfies Record<BellNotice["kind"], unknown>;

/**
 * How urgent a notice reads, in its icon's color: a problem or a critical
 * notice is red, one that warns or says the app is slow is amber, and the
 * rest are quiet.
 */
type NoticeTone = "danger" | "neutral" | "warning";

type Glyph = ComponentType<{
  className?: string;
  weight?: "bold" | "fill" | "regular";
}>;

/** How a notice looks at its left: its icon or an account's logo in the icon's place, its tone, and an amber badge. */
export interface NoticeLook {
  /** The account it is about, whose logo stands in the icon's place in its own colors. */
  account?: SignInAccountType;
  /** An amber badge on the icon, for a notice that needs the person now. */
  alert?: boolean;
  icon: Glyph;
  tone: NoticeTone;
}

/**
 * How a notice looks at its left: the icon for its kind, tinted by how
 * urgent it is. A signed-out account shows its provider's own mark instead,
 * so which account it is reads before the title does, with an amber badge
 * when signing back in is what the default model is waiting on.
 */
export function noticeLook(notice: BellNotice): NoticeLook {
  const setting =
    notice.action && "setting" in notice.action
      ? notice.action.setting
      : undefined;
  if (
    notice.kind === "account" &&
    setting !== undefined &&
    isSignInAccountType(setting)
  ) {
    return {
      account: setting,
      alert: notice.severity === "critical",
      icon: NOTICE_ICON.account,
      tone: "neutral",
    };
  }
  return {
    icon:
      notice.kind === "security" && warns(notice)
        ? ShieldWarningIcon
        : NOTICE_ICON[notice.kind],
    tone:
      notice.severity === "critical" && notice.kind !== "slowdown"
        ? "danger"
        : warns(notice)
          ? "warning"
          : "neutral",
  };
}

/** A toast is the theme's inverse, so its tones are its own colors. */
const TOAST_TONE_CLASS = {
  danger: "text-(--toast-error)",
  neutral: "text-(--toast-muted)",
  warning: "text-(--toast-warning)",
} satisfies Record<NoticeTone, string>;

/** A notice's icon in its toast, filled as the other toasts' are. */
function NoticeToastIcon({
  account,
  alert = false,
  icon: Icon,
  tone,
}: NoticeLook) {
  return (
    <span
      className={cn(
        "relative grid size-5 place-items-center",
        TOAST_TONE_CLASS[tone],
      )}
    >
      {account ? (
        <AIProviderIcon className="size-4" colored type={account} />
      ) : (
        <Icon className="size-5" weight="fill" />
      )}
      {alert && (
        <span className="absolute -right-1 -bottom-1 grid size-3 place-items-center rounded-full bg-warning-500 text-warning-900">
          <ExclamationMarkIcon className="size-2" weight="bold" />
        </span>
      )}
    </span>
  );
}

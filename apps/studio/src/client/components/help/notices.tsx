import { openSettings } from "@/client/atoms/settings-modal";
import { AIProviderIcon } from "@/client/components/ai-provider-icon";
import { Button } from "@/client/components/ui/button";
import { NOTICE_TOASTER } from "@/client/components/ui/toaster";
import { useWindow } from "@/client/components/window/context";
import { useTabGroupActions } from "@/client/components/window/tab-groups";
import { chatOfHref } from "@/client/components/window/window-href";
import { toast } from "@/client/lib/toast";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { type BellNotice, isSignInAccountType } from "@/shared/notices";
import { ExclamationMarkIcon } from "@phosphor-icons/react/ExclamationMark";
import { MegaphoneSimpleIcon } from "@phosphor-icons/react/MegaphoneSimple";
import { ShieldCheckIcon } from "@phosphor-icons/react/ShieldCheck";
import { ShieldWarningIcon } from "@phosphor-icons/react/ShieldWarning";
import { SparkleIcon } from "@phosphor-icons/react/Sparkle";
import { UserCircleIcon } from "@phosphor-icons/react/UserCircle";
import { XIcon } from "@phosphor-icons/react/X";
import { useMutation, useQuery } from "@tanstack/react-query";
import { atom, useAtomValue } from "jotai";
import {
  type ComponentType,
  type ReactNode,
  useEffect,
  useRef,
  useSyncExternalStore,
} from "react";

/**
 * Does what a notice's action says, from its toast or its card in Help: a
 * page of Settings, a page of the app (a chat's notice at the chat's tab, where
 * it has one), or a link in the browser. Acting on a notice has shown it, so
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
 * important or critical toasts once from the corner over the sidebar's foot,
 * where the ? is that opens Help, which lists it after.
 */
export function NoticeToasts() {
  const { data: notices = [] } = useQuery(
    rpcClient.notices.live.list.experimental_liveOptions(),
  );
  const act = useNoticeAction();
  const helpOnScreen = useAtomValue(helpPagesOnScreenAtom) > 0;
  useToastLoudNotices(notices, act, helpOnScreen);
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
 * Toasts a notice as a card of its own, from the corner over the ?: critical
 * ones stay until closed. Closing it leaves the notice in Help; its action
 * closes it and does what it says.
 */
export function showNoticeToast(notice: BellNotice, onAction: () => void) {
  toast.drawn(
    (id) => (
      <NoticeToastCard
        action={
          notice.action && {
            label: notice.action.label,
            onClick: () => {
              toast.dismiss(id);
              onAction();
            },
          }
        }
        body={notice.body}
        onClose={() => {
          toast.dismiss(id);
        }}
        title={notice.title}
        {...noticeLook(notice)}
      />
    ),
    {
      actionable: !!notice.action,
      description: notice.body,
      duration: notice.severity === "critical" ? Infinity : undefined,
      id: notice.id,
      title: notice.title,
      toasterId: NOTICE_TOASTER,
      warning: warns(notice),
    },
  );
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
 * Whether a notice warns, drawn with the warning shield and toasted as a
 * warning: a critical one, and a security one loud enough to toast.
 */
function warns(notice: BellNotice): boolean {
  return (
    notice.severity === "critical" ||
    (notice.kind === "security" && notice.severity === "important")
  );
}

const NOTICE_ICON = {
  account: UserCircleIcon,
  announcement: MegaphoneSimpleIcon,
  security: ShieldCheckIcon,
  update: SparkleIcon,
  "whats-new": MegaphoneSimpleIcon,
} satisfies Record<BellNotice["kind"], unknown>;

/**
 * How urgent a notice reads, in its icon's color: a problem or a critical
 * notice is red, one that warns is amber, and the rest are quiet.
 */
type NoticeTone = "danger" | "neutral" | "warning";

type Glyph = ComponentType<{
  className?: string;
  weight?: "bold" | "regular";
}>;

/** How a notice looks at its left: its icon or a mark in the icon's place, its tone, and an amber badge. */
export interface NoticeLook {
  /** An amber badge on the icon, for a notice that needs the person now. */
  alert?: boolean;
  icon: Glyph;
  /** Drawn in the icon's place, on the quiet tile, in its own colors. */
  mark?: ReactNode;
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
      alert: notice.severity === "critical",
      icon: NOTICE_ICON.account,
      mark: <AIProviderIcon className="size-4" colored type={setting} />,
      tone: "neutral",
    };
  }
  return {
    icon:
      notice.kind === "security" && warns(notice)
        ? ShieldWarningIcon
        : NOTICE_ICON[notice.kind],
    tone:
      notice.severity === "critical"
        ? "danger"
        : warns(notice)
          ? "warning"
          : "neutral",
  };
}

const TOAST_TONE_CLASS = {
  danger: "bg-destructive/10 text-destructive dark:bg-destructive/20",
  neutral: "bg-foreground/6 text-muted-foreground",
  warning:
    "bg-warning-500/15 text-warning-700 dark:bg-warning-500/15 dark:text-warning-300",
} satisfies Record<NoticeTone, string>;

/**
 * A notice as a toast: its icon tinted by how urgent it is, the title, the
 * line under it, its one action, and a close button that only closes the
 * toast, leaving the notice waiting in Help.
 */
function NoticeToastCard({
  action,
  alert = false,
  body,
  icon: Icon,
  mark,
  onClose,
  title,
  tone,
}: NoticeLook & {
  action?: { label: string; onClick: () => void };
  body: string;
  onClose: () => void;
  title: string;
}) {
  return (
    <div className="relative flex gap-3 rounded-lg p-2.5">
      <span
        className={cn(
          "relative grid size-7 shrink-0 place-items-center rounded-full",
          TOAST_TONE_CLASS[tone],
        )}
      >
        {mark ?? <Icon className="size-3.5" weight="bold" />}
        {alert && (
          <span className="absolute -right-0.5 -bottom-0.5 grid size-3.5 place-items-center rounded-full bg-warning-500 text-warning-900 ring-2 ring-popover">
            <ExclamationMarkIcon className="size-2.5" weight="bold" />
          </span>
        )}
      </span>
      <div className="min-w-0 flex-1">
        <div className="pr-6 text-[13px] leading-5 font-medium text-pretty">
          {title}
        </div>
        <p className="text-xs leading-4.5 text-pretty text-muted-foreground">
          {body}
        </p>
        {action && (
          <Button
            className="mt-2"
            onClick={action.onClick}
            size="xs"
            variant="secondary"
          >
            {action.label}
          </Button>
        )}
      </div>
      <Button
        aria-label="Close"
        // Centered on the title's first line.
        className="absolute top-2 right-2 size-6 text-muted-foreground/60 not-disabled:hover:text-muted-foreground"
        onClick={onClose}
        size="icon-sm"
        variant="ghost"
      >
        <XIcon className="size-3.5" />
      </Button>
    </div>
  );
}

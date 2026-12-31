import { FOLLOWS_SLIDE } from "@/client/lib/page-width-hold";
import { openReportDialog } from "@/client/atoms/report-dialog";
import { AIProviderIcon } from "@/client/components/ai-provider-icon";
import {
  helpPagesOnScreenAtom,
  type NoticeLook,
  noticeLook,
  useNoticeAction,
  useWindowFocused,
} from "@/client/components/help/notices";
import { MiddleTruncate } from "@/client/components/middle-truncate";
import { useDraftStaging } from "@/client/components/draft-staging";
import {
  PromptInput,
  type PromptInputRef,
} from "@/client/components/prompt-input";
import { ShortcutKeys } from "@/client/components/shortcut-keys";
import { InstrumentLead } from "@/client/components/toast-brand-leads";
import { Button } from "@/client/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/client/components/ui/tooltip";
import { useRestartToUpdate } from "@/client/components/update-status-indicator";
import {
  showsAsRestarting,
  useInstallAsksForPassword,
  useInstallsUnattended,
} from "@/client/components/use-install-update";
import { AskButton } from "@/client/components/window/app-page-parts";
import { WindowContext } from "@/client/components/window/context";
import { pressShortcut } from "@/client/components/window/drag/press-bookmark";
import {
  groupLastUp,
  openedGroupsAtom,
} from "@/client/components/window/group-return";
import { useGroupTab } from "@/client/components/window/group-tab";
import { windowTabGroupsAtom } from "@/client/components/window/open-groups";
import { useShell } from "@/client/components/window/shell-context";
import { chatOfTab, selectedTabIn } from "@/shared/window/tab-model";
import { windowTabsAtom } from "@/client/components/window/window-tabs";
import { createDraftAtom } from "@/client/drafts/store";
import { useIsActiveTab } from "@/client/hooks/use-active-tab";
import { useOpenExternalLink } from "@/client/hooks/use-open-external-link";
import { useOpenGestures } from "@/client/hooks/use-open-target";
import { MESSAGE_FOOTER_ICON_SIZE } from "@/client/lib/styles";
import { displayLocale } from "@/client/lib/display-locale";
import {
  feedbackReport,
  pendingProblemReport,
  problemTitle,
} from "@/client/lib/problem-reports";
import { formatAbsoluteTime } from "@/client/lib/relative-time";
import { type Release, versionLabel } from "@/client/lib/release-notes";
import { downloadLine } from "@/client/lib/update-progress";
import { toast } from "@/client/lib/toast";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { SCREENS } from "@/shared/instrument-screens";
import { type BellNotice } from "@/shared/notices";
import { type PendingProblem } from "@/shared/problem-reports";
import { WINDOW_SHORTCUTS } from "@/shared/window-shortcuts";
import { chatHref } from "@/shared/window/window-href";
import { APP_NAME, SUPPORT_URL } from "@instrument-org/shared";
import { type ChatId } from "@instrument-org/workspace/client";
import { ArrowBendDownRightIcon } from "@phosphor-icons/react/ArrowBendDownRight";
import { ArrowSquareOutIcon } from "@phosphor-icons/react/ArrowSquareOut";
import { ChatTeardropTextIcon } from "@phosphor-icons/react/ChatTeardropText";
import { ExclamationMarkIcon } from "@phosphor-icons/react/ExclamationMark";
import { KeyboardIcon } from "@phosphor-icons/react/Keyboard";
import { LifebuoyIcon } from "@phosphor-icons/react/Lifebuoy";
import { MegaphoneSimpleIcon } from "@phosphor-icons/react/MegaphoneSimple";
import { WarningCircleIcon } from "@phosphor-icons/react/WarningCircle";
import { XIcon } from "@phosphor-icons/react/X";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useSetAtom, useStore } from "jotai";
import {
  type MouseEvent,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
} from "react";
import { ulid } from "ulid";

/**
 * Help: a box to ask about the app, the ways to reach the Instrument team,
 * then what needs the person (an update ready, a crash to report, the
 * window's notices, the most urgent first), news from the Instrument team,
 * and the features of the version running. What's new, Keyboard shortcuts
 * and About open inside it, in its tab.
 */
export function HelpPage() {
  return (
    // The page is worked from its box, which the keys land in.
    <div
      className="h-full overflow-y-auto scroll-fade-y select-text"
      {...{ [FOLLOWS_SLIDE]: 768 }}
    >
      <div className="mx-auto w-full max-w-3xl px-4 pt-10 pb-12 @xl/app-content:px-6 @5xl/app-content:px-8 @5xl/app-content:pt-14">
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 pb-5">
          <h1 className="font-serif text-3xl leading-10 font-normal">Help</h1>
          <VersionLine />
        </div>
        <AskBox />
        <HelpLinks />
        <NeedsYou />
        <FromTheTeam />
        <WhatsNew />
      </div>
    </div>
  );
}

/**
 * The chat up in the group that comes up as Help closes, where Help was
 * opened as a group of its own: what feedback sent from Help is most likely
 * about.
 */
function chatHelpCameFrom(
  store: ReturnType<typeof useStore>,
  group: string | undefined,
): ChatId | undefined {
  if (group === undefined || !store.get(openedGroupsAtom).has(group)) {
    return undefined;
  }
  const state = store.get(windowTabsAtom);
  const listed = store.get(windowTabGroupsAtom) ?? [];
  const last = groupLastUp(
    state.groups,
    listed.filter((each) => each !== group),
  );
  const tab = last === undefined ? undefined : selectedTabIn(state, last);
  return tab && chatOfTab(tab);
}

/** A page inside Help, opened in Help's tab as a link opens: the clicks a button spreads. */
function useHelpPageGestures(href: string) {
  const { onAuxClick, onClick, onContextMenu } = useOpenGestures(
    { href, kind: "screen" },
    { isLink: true },
  );
  return { onAuxClick, onClick, onContextMenu };
}

/** The version running and where its updates stand, which opens About. */
function VersionLine() {
  const { data: appVersion } = useQuery(
    rpcClient.preferences.getAppVersion.queryOptions(),
  );
  const { data: updateState } = useQuery(
    rpcClient.updates.live.status.experimental_liveOptions(),
  );
  const about = useHelpPageGestures(SCREENS.about.href);
  if (appVersion === undefined) {
    return null;
  }
  const status =
    updateState?.type === "downloaded" && updateState.notifyUser
      ? "Update ready"
      : updateState?.type === "not-available"
        ? "Up to date"
        : updateState?.notifyUser &&
            (updateState.type === "available" ||
              updateState.type === "downloading")
          ? "Downloading update"
          : undefined;
  return (
    <button
      className="text-xs text-muted-foreground hover:text-foreground"
      onAuxClick={about.onAuxClick}
      onClick={about.onClick}
      onContextMenu={about.onContextMenu}
      type="button"
    >
      {APP_NAME} {versionLabel(appVersion.version).replace(/^Version /, "")}
      {status && ` · ${status}`}
    </button>
  );
}

/** Questions someone new to the app would ask, under the Ask box. */
const STARTER_QUESTIONS = [
  `What can ${APP_NAME} do for me?`,
  "How do I connect my apps?",
  "How do I bring in what another AI knows about me?",
] as const;

/**
 * A box to ask about the app in, with starter questions under it. Sending,
 * or pressing a question, turns Help's tab into the chat it starts, as New
 * Tab's box does, telling the chat it was asked in Help, and back or the ?
 * brings Help back.
 */
function AskBox() {
  const shell = useShell();
  const groupTab = useGroupTab();
  const appWindow = useContext(WindowContext);
  const createDraft = useSetAtom(createDraftAtom);
  const input = useRef<PromptInputRef>(null);
  const staging = useDraftStaging({ input });
  const ask = (sending: Parameters<typeof shell.startChat>[1]) => {
    if (!groupTab) {
      appWindow?.ask(sending.prompt, { isTyped: true });
      return;
    }
    const now = Date.now();
    const id = ulid();
    createDraft({
      createdAt: now,
      id,
      updatedAt: now,
      words: sending.prompt,
    });
    shell.startChat(id, sending, groupTab.id, {
      fromPage: true,
      withPage: true,
    });
  };
  return (
    <>
      <PromptInput
        addMenu={false}
        autoFocus
        draftKey={{
          id: `help:${groupTab?.id ?? "window"}`,
          scope: "transient",
        }}
        isLoading={groupTab !== null && shell.waitingTabIds.has(groupTab.id)}
        keyboardHome
        modelChoice={shell.defaultModelChoice}
        modelURI={shell.defaultModelURI}
        onModelChange={shell.setDefaultModelURI}
        onItemsChange={staging.keepItems}
        onModelChoiceChange={shell.setDefaultModelChoice}
        onSubmit={(sending) => {
          ask({ ...sending, files: staging.filesOf(sending.files) });
        }}
        placeholder={`Ask about ${APP_NAME}`}
        ref={input}
      />
      <div
        aria-label="Suggested questions"
        className="flex flex-col items-start pt-2"
        role="group"
      >
        {STARTER_QUESTIONS.map((question) => (
          <button
            className="group/question -mx-1 flex h-7 max-w-full items-center gap-1 text-left text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground"
            key={question}
            onClick={() => {
              const modelURI = shell.defaultModelURI;
              if (modelURI === undefined) {
                appWindow?.ask(question);
                return;
              }
              ask({
                modelChoice: shell.defaultModelChoice,
                modelURI,
                prompt: question,
              });
            }}
            type="button"
          >
            <span className="shrink-0 p-1 text-muted-foreground/60 group-hover/question:text-foreground/70">
              <ArrowBendDownRightIcon size={MESSAGE_FOOTER_ICON_SIZE} />
            </span>
            <span className="min-w-0 truncate rounded-md px-1.5 py-0.5 group-hover/question:bg-muted/50 group-focus-visible/question:bg-muted/50">
              {question}
            </span>
          </button>
        ))}
      </div>
    </>
  );
}

/** The ways to reach the Instrument team, and the shortcuts, under the box. */
function HelpLinks() {
  const openExternalLink = useOpenExternalLink();
  const store = useStore();
  const groupTab = useGroupTab();
  const shortcuts = useHelpPageGestures(SCREENS.shortcuts.href);
  const link =
    "inline-flex h-7.5 items-center gap-1.5 rounded-full px-3 text-[13px] text-foreground/80 ring-1 ring-foreground/10 ring-inset hover:bg-foreground/4 hover:text-foreground [&_svg]:size-3.5 [&_svg]:text-muted-foreground";
  return (
    <div className="flex flex-wrap gap-2 pt-3">
      <button
        className={link}
        onClick={() => {
          const chatId = chatHelpCameFrom(store, groupTab?.group);
          openReportDialog(
            feedbackReport({
              ...(chatId && { chatId }),
              surface: "help",
              tag: undefined,
            }),
          );
        }}
        type="button"
      >
        <ChatTeardropTextIcon />
        Send feedback
      </button>
      <button
        className={link}
        onClick={() => {
          openExternalLink(SUPPORT_URL);
        }}
        type="button"
      >
        <LifebuoyIcon />
        Support
        <ArrowSquareOutIcon />
      </button>
      <button
        className={link}
        onAuxClick={shortcuts.onAuxClick}
        onClick={shortcuts.onClick}
        onContextMenu={shortcuts.onContextMenu}
        type="button"
      >
        <KeyboardIcon />
        Keyboard shortcuts
        <span className="text-xs text-muted-foreground">
          <ShortcutKeys
            accelerator={WINDOW_SHORTCUTS.openShortcutGuide.accelerator}
          />
        </span>
      </button>
    </div>
  );
}

/** How urgent a card reads, in its icon's color. */
const ICON_TONE = {
  danger: "text-destructive",
  neutral: "text-muted-foreground",
  warning: "text-warning-500",
} satisfies Record<NoticeLook["tone"], string>;

/** What stands at a card's left: a picture of what it is about, or how a notice looks. */
type CardMark = { lead: ReactNode } | NoticeLook;

/**
 * One thing that needs the person, or news for them: a toast that stays, laid
 * out as the toaster lays one out (`ui/toaster.tsx`) on the page's faint gray.
 * At its left is a picture of what it is about or a filled icon in the color
 * of how urgent it is; then the title, the chat it is about on a line of its
 * own, the sentence, and the buttons under the words. The × is on every card
 * but an update's, and takes the card away for good.
 */
function HelpCard({
  actions,
  body,
  chatTitle,
  dismissing = false,
  extra,
  link,
  mark,
  onDismiss,
  time,
  title,
}: {
  actions?: ReactNode;
  body?: string;
  chatTitle?: string;
  dismissing?: boolean;
  extra?: ReactNode;
  link?: MoreLinkProps;
  mark: CardMark;
  onDismiss?: () => void;
  /** When it was published, for news. */
  time?: number;
  title: string;
}) {
  return (
    <div className="flex items-start gap-3 rounded-xl bg-foreground/4 py-4 pr-3 pl-4">
      <CardMarkIcon mark={mark} />
      <div className="min-w-0 flex-1">
        <div className="text-sm leading-5 font-semibold text-pretty">
          {title}
        </div>
        {chatTitle !== undefined && (
          <div className="flex min-w-0 text-[13px] leading-5 text-muted-foreground">
            <MiddleTruncate text={chatTitle} />
          </div>
        )}
        {body !== undefined && (
          <p
            className={cn(
              "text-[13px] leading-5 text-pretty text-foreground/80",
              chatTitle === undefined ? "mt-0.5" : "mt-1",
            )}
          >
            {body}
          </p>
        )}
        {extra}
        {actions === undefined ? (
          link && <MoreLink {...link} />
        ) : (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {actions}
            {link && <QuietLink {...link} />}
          </div>
        )}
      </div>
      {time !== undefined && (
        <span
          className="shrink-0 text-xs leading-5 text-muted-foreground"
          title={formatAbsoluteTime(new Date(time))}
        >
          {formatDay(time)}
        </span>
      )}
      {onDismiss && (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              aria-label="Dismiss"
              className="-my-1 size-7"
              disabled={dismissing}
              onClick={onDismiss}
              size="icon-sm"
              variant="ghost-muted"
            >
              <XIcon />
            </Button>
          </TooltipTrigger>
          <TooltipContent>Dismiss</TooltipContent>
        </Tooltip>
      )}
    </div>
  );
}

/** A card's picture or icon, in a slot as wide as a picture so the words line up down the page. */
function CardMarkIcon({ mark }: { mark: CardMark }) {
  if ("lead" in mark) {
    return <div className="shrink-0">{mark.lead}</div>;
  }
  const { account, alert, icon: Icon, tone } = mark;
  if (account === undefined) {
    return (
      <span className="grid h-5 w-9 shrink-0 place-items-center">
        <Icon className={cn("size-5.5", ICON_TONE[tone])} weight="fill" />
      </span>
    );
  }
  return (
    <span className="relative grid size-9 shrink-0 place-items-center rounded-lg bg-foreground/7">
      <AIProviderIcon className="size-5.5" colored type={account} />
      {alert && (
        <span className="absolute -right-1 -bottom-1 grid size-4 place-items-center rounded-full bg-warning-500 text-warning-900 shadow-(--shadow-badge) ring-1 ring-background">
          <ExclamationMarkIcon className="size-2.5" weight="bold" />
        </span>
      )}
    </span>
  );
}

/** A card's link to read more, in the one way every card says it, with the clicks a link answers to. */
type MoreLinkProps = {
  label: string;
  onAuxClick?: (event: MouseEvent) => void;
  onClick: (event: MouseEvent) => void;
  onContextMenu?: (event: MouseEvent) => void;
};

function MoreLink({ label, ...clicks }: MoreLinkProps) {
  return (
    <button
      className="mt-1.5 text-[13px] font-medium hover:underline"
      type="button"
      {...clicks}
    >
      {label} ›
    </button>
  );
}

/** A card's link beside its buttons, the quieter of them. */
function QuietLink({ label, ...clicks }: MoreLinkProps) {
  return (
    <Button size="sm" variant="ghost-muted" {...clicks}>
      {label}
    </Button>
  );
}

/** A version as words inside a sentence: `version 2.1.0`, or `2.0.0 beta 131`. */
function versionWords(version: string) {
  return versionLabel(version).replace(/^Version /, "version ");
}

/**
 * Everything that needs the person, most urgent first: an update ready, a
 * critical notice, a problem to report, then the rest of the notices
 * the app and the service have for them, news from the team aside. Help on
 * screen has shown them, so their dot and their toasts go.
 */
function NeedsYou() {
  const { data: problems = [] } = useQuery(
    rpcClient.problems.live.pending.experimental_liveOptions(),
  );
  const { data: notices = [] } = useQuery(
    rpcClient.notices.live.list.experimental_liveOptions(),
  );
  useMarkSeenWhileShown(notices);
  const cards = notices.filter((notice) => !isTeamNews(notice));
  const critical = cards.filter((notice) => notice.severity === "critical");
  const rest = cards
    .filter((notice) => notice.severity !== "critical")
    .toSorted(
      (a, b) =>
        Number(b.severity === "important") - Number(a.severity === "important"),
    );
  return (
    <div className="flex flex-col gap-2.5 empty:hidden [&:not(:empty)]:pt-7">
      <UpdateCard />
      {critical.map((notice) => (
        <NoticeCard key={notice.id} notice={notice} />
      ))}
      {problems.map((problem) => (
        <ProblemCard key={problem.fingerprint} problem={problem} />
      ))}
      {rest.map((notice) => (
        <NoticeCard key={notice.id} notice={notice} />
      ))}
    </div>
  );
}

/** News from the Instrument team that nothing has to be done about: its own section, apart from what needs the person. */
function isTeamNews(notice: BellNotice) {
  return notice.fromTeam === true && notice.severity === "info";
}

/**
 * Marks the notices seen while Help is the tab up in the window with the
 * keyboard, and holds back their toasts while it is the tab up, since they
 * would only say again what the page does.
 */
function useMarkSeenWhileShown(notices: readonly BellNotice[]) {
  const isShown = useIsActiveTab();
  const focused = useWindowFocused();
  const setHelpPagesOnScreen = useSetAtom(helpPagesOnScreenAtom);
  const markSeen = useMutation(rpcClient.notices.markSeen.mutationOptions());
  const unseen = notices
    .filter((notice) => !notice.seen)
    .map((notice) => notice.id);
  const unseenKey = unseen.join("\n");
  const { mutate } = markSeen;
  useEffect(() => {
    if (!isShown) {
      return;
    }
    setHelpPagesOnScreen((count) => count + 1);
    return () => {
      setHelpPagesOnScreen((count) => count - 1);
    };
  }, [isShown, setHelpPagesOnScreen]);
  useEffect(() => {
    if (!isShown || !focused || unseenKey === "") {
      return;
    }
    mutate({ ids: unseenKey.split("\n") });
  }, [focused, isShown, mutate, unseenKey]);
}

/**
 * An update downloaded and shown as ready (after its wait, where it installs
 * by itself), with the restart; or one on its way that the person asked for,
 * with how far along it is.
 */
function UpdateCard() {
  const { data: updateState } = useQuery(
    rpcClient.updates.live.status.experimental_liveOptions(),
  );
  const { restart, restarting } = useRestartToUpdate(updateState?.type);
  const installsUnattended = useInstallsUnattended();
  const asksForPassword = useInstallAsksForPassword();
  const whatsNew = useHelpPageGestures(SCREENS["release-notes"].href);
  const { data: canCancelDownload } = useQuery(
    rpcClient.updates.canCancelDownload.queryOptions({ staleTime: Infinity }),
  );
  const cancelDownload = useMutation(
    rpcClient.updates.cancelDownload.mutationOptions(),
  );
  if (!updateState?.notifyUser) {
    return null;
  }
  const version =
    "updateInfo" in updateState
      ? updateState.updateInfo?.version
      : updateState.type === "downloading"
        ? updateState.version
        : undefined;
  if (updateState.type === "available" || updateState.type === "downloading") {
    const percent =
      updateState.type === "downloading" ? updateState.progress.percent : 0;
    return (
      <HelpCard
        actions={
          canCancelDownload ? (
            <Button
              onClick={() => {
                cancelDownload.mutate(undefined);
              }}
              size="sm"
              variant="outline"
            >
              Cancel
            </Button>
          ) : undefined
        }
        body={
          updateState.type === "downloading"
            ? downloadLine(updateState)
            : undefined
        }
        extra={
          <div className="mt-2.5 h-1 max-w-90 overflow-hidden rounded-full bg-foreground/10">
            <div
              className="h-full rounded-full bg-brand-600 transition-[width]"
              style={{ width: `${Math.round(percent)}%` }}
            />
          </div>
        }
        mark={{ lead: <InstrumentLead /> }}
        title={
          version
            ? `Downloading ${versionWords(version)}`
            : "Downloading update"
        }
      />
    );
  }
  if (updateState.type !== "downloaded") {
    return null;
  }
  const busy = showsAsRestarting(restarting, updateState.type);
  return (
    <HelpCard
      actions={
        <Button
          disabled={busy}
          onClick={() => {
            void restart();
          }}
          size="sm"
          variant="brand"
        >
          {busy ? "Restarting…" : "Restart to update"}
        </Button>
      }
      body={
        asksForPassword
          ? "Your computer will ask for your password to install it."
          : installsUnattended
            ? `${APP_NAME} installs it by itself the next time you step away.`
            : "Your tabs come back after the restart."
      }
      link={{ label: "What’s new", ...whatsNew }}
      mark={{ lead: <InstrumentLead /> }}
      title={
        version ? `${versionLabel(version)} is ready` : "An update is ready"
      }
    />
  );
}

/**
 * A notice as a card: its action a button where it opens something in the
 * app, or a link where it leaves for the browser; the request it offers the
 * agent, which opens a chat on the other side of Help's group; and Dismiss,
 * except on a critical one, which goes when its cause does.
 */
function NoticeCard({ notice }: { notice: BellNotice }) {
  const act = useNoticeAction();
  const appWindow = useContext(WindowContext);
  const from = useGroupTab()?.id;
  const dismiss = useMutation({
    mutationFn: () => rpcClient.notices.dismiss.call({ id: notice.id }),
    onError: (error) => {
      toast.error("Couldn’t dismiss it", { cause: error });
    },
  });
  const { action, ask } = notice;
  const isLink = action !== undefined && "url" in action;
  const button = action && !isLink && (
    <Button
      onClick={() => {
        act(notice);
      }}
      size="sm"
    >
      {action.label}
    </Button>
  );
  const askButton = ask && appWindow && (
    <AskButton
      onClick={() => {
        appWindow.ask(ask.prompt, { from });
      }}
    >
      {ask.label}
    </AskButton>
  );
  return (
    <HelpCard
      actions={
        button || askButton ? (
          <>
            {button}
            {askButton}
          </>
        ) : undefined
      }
      body={notice.body}
      dismissing={dismiss.isPending}
      link={
        action && isLink
          ? {
              label: action.label,
              onClick: () => {
                act(notice);
              },
            }
          : undefined
      }
      mark={noticeLook(notice)}
      onDismiss={() => {
        dismiss.mutate();
      }}
      title={notice.title}
    />
  );
}

function OpenChatButton({ chat }: { chat: ChatId }) {
  const { onAuxClick, onClick } = useOpenGestures({
    href: chatHref(chat),
    kind: "screen",
  });
  return (
    <Button
      onAuxClick={onAuxClick}
      onClick={onClick}
      size="sm"
      variant="secondary"
    >
      Open chat
    </Button>
  );
}

/** A problem waiting in Help, to send a report about or let go. */
function ProblemCard({ problem }: { problem: PendingProblem }) {
  const dismiss = useMutation({
    mutationFn: () =>
      rpcClient.problems.dismiss.call({ fingerprint: problem.fingerprint }),
    onError: (error) => {
      toast.error("Couldn’t dismiss it", { cause: error });
    },
  });
  const crashed = problem.kind === "crash";
  const { shown } = problem;
  const openChat = shown?.chatId && <OpenChatButton chat={shown.chatId} />;
  const sendReport = !problem.sent && (
    <Button
      onClick={() => {
        openReportDialog(pendingProblemReport(problem));
      }}
      size="sm"
    >
      Send a report
    </Button>
  );
  return (
    <HelpCard
      actions={
        openChat || sendReport ? (
          <>
            {openChat}
            {sendReport}
          </>
        ) : undefined
      }
      body={
        shown
          ? `${shown.body} ${problem.sent ? `A report was sent to the ${APP_NAME} team.` : `A report helps the ${APP_NAME} team find out why.`}`
          : problem.slowOnly
            ? `A report helps the ${APP_NAME} team find out why.`
            : crashed
              ? `${problem.whileStarting ? "It stopped while starting last time. " : ""}A report helps the ${APP_NAME} team fix what went wrong.`
              : `It may have stopped responding before it was quit. A report helps the ${APP_NAME} team find out why.`
      }
      chatTitle={shown?.chatTitle}
      dismissing={dismiss.isPending}
      mark={{ icon: WarningCircleIcon, tone: "danger" }}
      onDismiss={() => {
        dismiss.mutate();
      }}
      title={problemTitle(problem)}
    />
  );
}

/** A section's head: small muted words over a hairline, and what it links to at its end. */
function SectionHead({ end, label }: { end?: ReactNode; label: string }) {
  return (
    <div className="flex items-center gap-3 pt-9 pb-3.5 text-xs text-muted-foreground">
      <h2>{label}</h2>
      <span className="h-px flex-1 bg-border" />
      {end}
    </div>
  );
}

/** News from the Instrument team, newest first. */
function FromTheTeam() {
  const { data: notices = [] } = useQuery(
    rpcClient.notices.live.list.experimental_liveOptions(),
  );
  const news = notices.filter((notice) => isTeamNews(notice));
  if (news.length === 0) {
    return null;
  }
  return (
    <section>
      <SectionHead label={`From the ${APP_NAME} team`} />
      <div className="flex flex-col gap-2.5">
        {news.map((notice) => (
          <TeamNews key={notice.id} notice={notice} />
        ))}
      </div>
    </section>
  );
}

function TeamNews({ notice }: { notice: BellNotice }) {
  const act = useNoticeAction();
  const dismiss = useMutation({
    mutationFn: () => rpcClient.notices.dismiss.call({ id: notice.id }),
    onError: (error) => {
      toast.error("Couldn’t dismiss it", { cause: error });
    },
  });
  const { action } = notice;
  return (
    <HelpCard
      body={notice.body}
      dismissing={dismiss.isPending}
      link={
        action && {
          label: action.label,
          onClick: () => {
            act(notice);
          },
        }
      }
      mark={{ icon: MegaphoneSimpleIcon, tone: "neutral" }}
      onDismiss={() => {
        dismiss.mutate();
      }}
      time={Date.parse(notice.publishedAt)}
      title={notice.title}
    />
  );
}

function formatDay(at: number) {
  const date = new Date(at);
  return date.toLocaleDateString(displayLocale, {
    day: "numeric",
    month: "short",
    ...(date.getFullYear() !== new Date().getFullYear() && {
      year: "numeric",
    }),
  });
}

/** How many of the newest releases What's new lists as cards. */
const RELEASES_SHOWN = 3;

/**
 * The newest releases, a card each side by side (stacked where Help is
 * narrow), and the way to every version's notes.
 */
function WhatsNew() {
  const { data: appVersion } = useQuery(
    rpcClient.preferences.getAppVersion.queryOptions(),
  );
  const { data: updateState } = useQuery(
    rpcClient.updates.live.status.experimental_liveOptions(),
  );
  const { data } = useQuery(rpcClient.releases.list.queryOptions());
  const all = useHelpPageGestures(SCREENS["release-notes"].href);
  const releases = (data?.releases ?? []).slice(0, RELEASES_SHOWN);
  if (releases.length === 0) {
    return null;
  }
  const staged =
    updateState?.type === "downloaded"
      ? updateState.updateInfo?.version
      : undefined;
  return (
    <section>
      <SectionHead
        end={
          <button
            className="hover:text-foreground"
            onAuxClick={all.onAuxClick}
            onClick={all.onClick}
            onContextMenu={all.onContextMenu}
            type="button"
          >
            See all ›
          </button>
        }
        label="What’s new"
      />
      <div className="grid gap-2.5 @2xl/app-content:grid-cols-3">
        {releases.map((release) => (
          <ReleaseCard
            key={release.version}
            mark={
              release.version === staged
                ? "ready"
                : release.version === appVersion?.version
                  ? "running"
                  : undefined
            }
            release={release}
          />
        ))}
      </div>
    </section>
  );
}

/**
 * A release as a card: its version and date, the mark for the version running
 * or an update ready, and its opening line. A press opens What's new at that
 * version, and a drag holds it as a link to What's new (`pressShortcut`),
 * whose address names no version, as Copy Link's does not.
 */
function ReleaseCard({
  mark,
  release,
}: {
  /** The version running, or the update waiting to be installed. */
  mark: "ready" | "running" | undefined;
  release: Release;
}) {
  const href = `${SCREENS["release-notes"].href}?version=${encodeURIComponent(release.version)}`;
  const open = useHelpPageGestures(href);
  const at = Date.parse(release.publishedAt);
  return (
    <button
      className="flex min-w-0 flex-col items-start gap-1 rounded-xl bg-foreground/4 px-4 py-3.5 text-left hover:bg-foreground/6"
      onAuxClick={open.onAuxClick}
      onClick={open.onClick}
      onContextMenu={open.onContextMenu}
      onPointerDown={(event) => {
        pressShortcut(event, { href, title: SCREENS["release-notes"].title });
      }}
      type="button"
    >
      <span className="flex w-full items-baseline gap-2">
        <span className="min-w-0 truncate text-sm leading-5 font-semibold">
          {versionWords(release.version)}
        </span>
        <span
          className="ml-auto shrink-0 text-xs text-muted-foreground"
          title={formatAbsoluteTime(new Date(at))}
        >
          {formatDay(at)}
        </span>
      </span>
      {mark && (
        <span
          className={cn(
            "rounded-full px-2 py-px text-[11px] font-medium",
            mark === "ready"
              ? "bg-brand-500/15 text-brand-text"
              : "bg-foreground/8 text-foreground/70",
          )}
        >
          {mark === "ready" ? "Update ready" : "This version"}
        </span>
      )}
      {release.summary && (
        <span className="line-clamp-3 text-[13px] leading-5 text-pretty text-foreground/80">
          {release.summary}
        </span>
      )}
    </button>
  );
}

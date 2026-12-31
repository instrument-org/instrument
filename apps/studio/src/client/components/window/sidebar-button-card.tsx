import { openBuiltInPage } from "@/client/atoms/page-requests";
import { capturedOf } from "@/client/components/developer-strip/developer-errors-model";
import { IconWithDot } from "@/client/components/icons/icon-with-dot";
import { ShortcutKeys } from "@/client/components/shortcut-keys";
import { type AppAlert } from "@/client/hooks/use-sidebar-alert";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { SCREENS } from "@/shared/instrument-screens";
import { WINDOW_SHORTCUTS } from "@/shared/window-shortcuts";
import { CloudSlashIcon } from "@phosphor-icons/react/CloudSlash";
import { WarningCircleIcon } from "@phosphor-icons/react/WarningCircle";
import { WifiSlashIcon } from "@phosphor-icons/react/WifiSlash";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { type ReactNode } from "react";

import { ChatMark } from "./chat-mark";
import { FadeTitle } from "./fade-title";
import { type WaitingChat } from "./group-leads";
import { TONE_INK } from "./row-half";
import { chatRowLines } from "./row-lines";
import { useShell } from "./shell-context";
import { useWindowTabs } from "./window-tabs";

/** How many chats it lists before it counts the rest, so it never stands in for the sidebar. */
const MOST_CHATS = 5;

/** What each of the app's own alerts is called, as the sidebar calls it. */
export const APP_ALERT_WORDS: Record<AppAlert, string> = {
  "cant-reach": "Can’t reach Instrument",
  "cant-update": "Can’t update",
  offline: "Offline",
  problem: "Problem to report",
};

/** Each alert's icon where it stands in the sidebar. */
const APP_ALERT_MARKS: Record<AppAlert, ReactNode> = {
  "cant-reach": <CloudSlashIcon className="size-4 text-warning-500" />,
  "cant-update": (
    <WarningCircleIcon className="size-4 text-warning-500" weight="fill" />
  ),
  offline: <WifiSlashIcon className="size-4 text-warning-500" />,
  problem: <IconWithDot dot="stopped" shape="help" size={16} />,
};

/**
 * What the sidebar's button opens on hover while the sidebar is away and
 * something waits in it: a row for each thing, under the icon it has in the
 * sidebar. A chat's row goes to the chat and leaves the sidebar away, Help's
 * opens Help, the errors' opens their list, and the rest bring the sidebar
 * back, where they say more.
 */
export function SidebarButtonCard({
  appAlerts,
  chats,
  errors,
  onClose,
  onShowErrors,
  onShowSidebar,
}: {
  appAlerts: readonly AppAlert[];
  chats: readonly WaitingChat[];
  /** The errors counted in developer mode, and where their live count stands. */
  errors: { total: number; version: number };
  onClose: () => void;
  onShowErrors: () => void;
  onShowSidebar: () => void;
}) {
  const { showGroup } = useShell();
  const { arriveAt } = useWindowTabs();
  const more = chats.length - MOST_CHATS;
  return (
    <>
      <button
        className="flex h-7 w-full items-center justify-between rounded-lg px-2 text-xs text-muted-foreground hover:bg-foreground/5"
        onClick={onShowSidebar}
        type="button"
      >
        Show the sidebar
        <ShortcutKeys
          accelerator={WINDOW_SHORTCUTS.toggleSidebar.accelerator}
        />
      </button>
      <CardRule />
      {appAlerts.map((alert) => (
        <CardRow
          key={alert}
          mark={APP_ALERT_MARKS[alert]}
          onClick={
            alert === "problem"
              ? () => {
                  onClose();
                  openBuiltInPage(SCREENS.help.href);
                }
              : onShowSidebar
          }
          title={APP_ALERT_WORDS[alert]}
        />
      ))}
      {chats.slice(0, MOST_CHATS).map(({ chat, group, tabId }) => {
        const { line, strong, title, tone } = chatRowLines(chat, chat.title);
        return (
          <CardRow
            isStrong={strong}
            key={chat.id}
            line={
              line !== "" && (
                <FadeTitle
                  className={TONE_INK[tone === "work" ? "quiet" : tone]}
                >
                  {line}
                </FadeTitle>
              )
            }
            mark={<ChatMark chat={chat} size={16} />}
            onClick={() => {
              onClose();
              arriveAt(tabId);
              showGroup(group);
            }}
            title={title}
          />
        );
      })}
      {more > 0 && (
        <button
          className="flex h-7 w-full items-center rounded-lg pr-2 pl-8 text-xs text-muted-foreground hover:bg-foreground/5"
          onClick={onShowSidebar}
          type="button"
        >
          {more} more in the sidebar
        </button>
      )}
      {errors.total > 0 && (
        <>
          {(appAlerts.length > 0 || chats.length > 0) && <CardRule />}
          <ErrorsRow errors={errors} onClick={onShowErrors} />
        </>
      )}
    </>
  );
}

/** The errors under the mode that counts them, with the newest in its own words. */
function ErrorsRow({
  errors: { total, version },
  onClick,
}: {
  errors: { total: number; version: number };
  onClick: () => void;
}) {
  const { data: events } = useQuery({
    ...rpcClient.utils.exceptionEvents.queryOptions({ input: { version } }),
    placeholderData: keepPreviousData,
  });
  const newest = events?.at(-1);
  const message = newest && capturedOf(newest)?.value;
  return (
    <>
      <h3 className="px-2 pt-1 text-[11px] leading-4 font-medium text-muted-foreground">
        Developer mode
      </h3>
      <CardRow
        line={
          message && (
            <span className="line-clamp-3 wrap-anywhere text-muted-foreground">
              {message}
            </span>
          )
        }
        mark={<WarningCircleIcon className="size-4 text-warning-500" />}
        onClick={onClick}
        title={`${total} ${total === 1 ? "error" : "errors"}`}
      />
    </>
  );
}

function CardRule() {
  return <div className="mx-2 my-1 h-px bg-border" />;
}

function CardRow({
  isStrong = false,
  line,
  mark,
  onClick,
  title,
}: {
  isStrong?: boolean;
  line?: ReactNode;
  mark: ReactNode;
  onClick: () => void;
  title: string;
}) {
  return (
    <button
      className="flex w-full gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-foreground/5"
      onClick={onClick}
      type="button"
    >
      <span className="grid h-5 w-4 shrink-0 place-items-center text-foreground/65">
        {mark}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <FadeTitle
          className={cn(
            "text-[13px] leading-5",
            isStrong
              ? "font-semibold text-foreground"
              : "font-medium text-foreground/85",
          )}
        >
          {title}
        </FadeTitle>
        {line && (
          <span className="flex min-w-0 text-xs leading-4.5">{line}</span>
        )}
      </span>
    </button>
  );
}

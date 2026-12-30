import { useScreenLink } from "@/client/hooks/use-screen-link";
import { displayLocale } from "@/client/lib/display-locale";
import { chatHref } from "@/shared/window/window-href";
import { runTimeWords } from "@/shared/run-time-words";
import { scheduleWords } from "@instrument-org/workspace/client";

import { ChatMark } from "./chat-mark";
import {
  type ScheduledChat,
  useOtherComputers,
  useScheduledChats,
} from "./scheduled-chats";

/** The Scheduled chats page: every chat with a schedule, soonest first and the paused ones last, each opening its chat. */
export function ScheduledPage() {
  const { now, scheduled } = useScheduledChats();
  const computerOf = useOtherComputers(
    scheduled.map(({ schedule }) => schedule),
  );
  return (
    <div
      className="h-full min-h-0 overflow-y-auto scroll-fade-b outline-none"
      data-keyboard-home
      tabIndex={-1}
    >
      <div className="mx-auto w-full max-w-5xl px-10 pt-12 pb-20">
        <h1 className="font-serif text-3xl leading-tight font-normal tracking-tight">
          Scheduled chats
        </h1>
        {scheduled.length === 0 ? (
          <div className="mt-6 grid h-40 place-items-center rounded-xl bg-card text-sm text-muted-foreground shadow-xs">
            No scheduled chats yet
          </div>
        ) : (
          <ul
            aria-label="Scheduled chats"
            className="mt-6 divide-y divide-border rounded-xl bg-card shadow-xs"
          >
            {scheduled.map((row) => (
              <ScheduledRow
                computer={computerOf(row.schedule)}
                key={row.chat.id}
                now={now}
                {...row}
              />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/** One scheduled chat: its mark, its name over its rule, and its next run. */
function ScheduledRow({
  chat,
  computer,
  next,
  now,
  schedule,
}: ScheduledChat & {
  /** The other computer's name; nothing when it runs on this one. */
  computer: string | undefined;
  now: number;
}) {
  const link = useScreenLink(chatHref(chat.id), { title: chat.title });
  const rule = scheduleWords(schedule.rule, displayLocale, {
    at: next,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  });
  return (
    <li className="first:rounded-t-xl last:rounded-b-xl hover:bg-foreground/3">
      <button
        className="flex min-h-15 w-full items-center gap-3.5 rounded-[inherit] py-2.5 pr-3.5 pl-4 text-left outline-hidden focus-visible:ring-2 focus-visible:ring-ring/50"
        type="button"
        {...link}
      >
        <span className="grid size-5 shrink-0 place-items-center text-foreground/65">
          <ChatMark chat={chat} size={16} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">
            {chat.title}
          </span>
          <span className="block truncate text-xs leading-5 text-muted-foreground">
            {schedule.paused
              ? "Paused"
              : computer === undefined
                ? rule
                : `${rule} on ${computer}`}
          </span>
        </span>
        {!schedule.paused && (
          <span className="shrink-0 text-[13px] text-muted-foreground tabular-nums">
            {runTimeWords(next, now, displayLocale)}
          </span>
        )}
      </button>
    </li>
  );
}

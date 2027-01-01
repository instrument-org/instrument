import { openLogin } from "@/client/atoms/login-modal";
import { Button } from "@/client/components/ui/button";
import { Checkbox } from "@/client/components/ui/checkbox";
import { useLiveUser } from "@/client/hooks/use-live-user";
import { useNow } from "@/client/hooks/use-now";
import { useSignInAgain } from "@/client/hooks/use-sign-in-again";
import { hasRunLeft } from "@/client/lib/schedule-times";
import { useSignInAccounts } from "@/client/hooks/use-sign-in-accounts";
import { accountLabel } from "@/client/lib/sign-in-accounts";
import {
  runsOnce,
  unfinishedRunWords,
} from "@/client/lib/unfinished-run-words";
import { cn } from "@/client/lib/utils";
import { rpcClient } from "@/client/rpc/client";
import { isSignInAccountType } from "@/shared/notices";
import { chatHref } from "@/shared/window/window-href";
import { OUR_PROVIDER_CONFIG } from "@instrument-org/shared";
import {
  type ChatId,
  type Schedule,
  type UnfinishedRun,
} from "@instrument-org/workspace/client";
import { PlayIcon } from "@phosphor-icons/react/Play";
import { StopIcon } from "@phosphor-icons/react/Stop";
import { useMutation, useQuery } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";

import { chatListOptions } from "./chat-list-query";
import { type Chat } from "./chats";
import { useWindow } from "./context";
import { chatRowLines } from "./row-lines";
import { useScheduleComputers } from "./schedule-computers";
import { useMoveSchedules } from "./scheduled-chats";
import {
  ROW_CONTROLS,
  RowButton,
  SCHEDULED_CARD,
  ScheduledRowLink,
  ScheduledSection,
} from "./scheduled-parts";
import { unfinishedRunsOptions } from "./unfinished-runs-query";

/** How often a row reads the clock again, so "today" moves on. */
const CLOCK_MS = 60_000;

/** A scheduled chat with a run that didn't finish. */
export interface UnfinishedChat {
  chat: Chat;
  run: UnfinishedRun;
  schedule: Schedule;
}

/** Every listed chat with a run that didn't finish, the latest first. */
export function useUnfinishedChats(): UnfinishedChat[] {
  const { data: runs = [] } = useQuery(unfinishedRunsOptions());
  const { data: chats = [] } = useQuery(chatListOptions());
  return runs
    .flatMap((run) => {
      const chat = chats.find((each) => each.id === run.chatId);
      return chat?.schedule && !chat.archived
        ? [{ chat, run, schedule: chat.schedule }]
        : [];
    })
    .toSorted((a, b) => b.run.last - a.run.last);
}

/**
 * What a run needs before running it again is any use, other than the person
 * saying so: signing in to what it runs on, or its schedule on this computer.
 */
type Fix = "move" | "signIn";

/** Whether the account a run is on is signed in to; nothing for one that runs on a key. */
function useIsSignedIn(): (run: UnfinishedRun) => boolean | undefined {
  const { data: signedOut = [] } = useQuery(
    rpcClient.notices.live.signedOut.experimental_liveOptions(),
  );
  const { data: user } = useLiveUser();
  return ({ provider }) => {
    if (provider?.type === OUR_PROVIDER_CONFIG.type) {
      return Boolean(user);
    }
    return provider && isSignInAccountType(provider.type)
      ? !signedOut.some(({ id }) => id === provider.id)
      : undefined;
  };
}

/**
 * The runs that didn't finish, each with why, on top of the Scheduled chats
 * page. The person checks the ones to run, the repeating ones checked to
 * begin with, and Run or Skip All settles them. Once any has been asked for,
 * the ones left each have their own buttons, and the ones that run stay,
 * saying where they stand, until they are done. Nothing starts by itself.
 */
export function UnfinishedRuns({
  unfinished,
}: {
  unfinished: UnfinishedChat[];
}) {
  const now = useNow(CLOCK_MS);
  const isSignedIn = useIsSignedIn();
  const accounts = useSignInAccounts();
  const computerOf = useScheduleComputers(
    unfinished.map(({ schedule }) => schedule),
  );
  /** The boxes the person checked or cleared, which stand over how each began. */
  const [chosen, setChosen] = useState<ReadonlyMap<ChatId, boolean>>(new Map());
  const { mutate: run } = useMutation(
    rpcClient.workspace.chats.runMissed.mutationOptions(),
  );
  const { mutate: skip } = useMutation(
    rpcClient.workspace.chats.skipUnfinished.mutationOptions(),
  );
  // Listed here, they need no message about them (`MissedRunsToast`).
  const { mutate: answerMessage } = useMutation(
    rpcClient.missedRuns.answer.mutationOptions(),
  );
  useEffect(() => {
    answerMessage({ answer: "close" });
  }, [answerMessage]);

  const rows = unfinished
    .map((each) => {
      const isOnce = runsOnce(each.schedule.rule);
      const fix = fixOf(each.run, isSignedIn(each.run));
      return {
        ...each,
        fix,
        isChecked:
          fix === undefined &&
          (chosen.get(each.chat.id) ??
            (!isOnce && isWorthRunning(each, isSignedIn(each.run)))),
        reason: unfinishedRunWords(each.run, {
          account: accountLabel(accounts, each.run.provider?.id),
          computer: computerOf(each.schedule)?.name,
          isOnce,
          isSignedIn: isSignedIn(each.run) === true,
          now,
        }),
      };
    })
    .toSorted(
      (a, b) => Number(a.fix !== undefined) - Number(b.fix !== undefined),
    );
  const left = rows.filter(({ run: { progress } }) => progress === undefined);
  const checked = left.filter(({ isChecked }) => isChecked);
  // Chosen all at once until a run is asked for, then one at a time.
  const isChoosing =
    left.length === rows.length && left.some(({ fix }) => fix === undefined);

  return (
    <ScheduledSection title="Didn’t finish">
      <div className={SCHEDULED_CARD}>
        <ul className="divide-y divide-border">
          {rows.map((row) => (
            <UnfinishedRow
              {...row}
              {...(isChoosing && {
                onCheck: (isChecked: boolean) => {
                  setChosen(new Map(chosen).set(row.chat.id, isChecked));
                },
              })}
              hasRunLeft={hasRunLeft(row.schedule, now)}
              key={row.chat.id}
              onRun={() => {
                run({ ids: [row.chat.id] });
              }}
              onSkip={() => {
                skip({ ids: [row.chat.id] });
              }}
            />
          ))}
        </ul>
        {isChoosing && (
          <div className="flex flex-wrap items-center justify-end gap-2 bg-foreground/2 px-3.5 py-2.5">
            <Button
              onClick={() => {
                skip({ ids: left.map(({ chat }) => chat.id) });
              }}
              size="sm"
              variant="ghost"
            >
              {left.length > 1 ? "Skip All" : "Skip"}
            </Button>
            <Button
              disabled={checked.length === 0}
              onClick={() => {
                run({ ids: checked.map(({ chat }) => chat.id) });
              }}
              size="sm"
              variant="brand"
            >
              {checked.length === 0
                ? "Run Chats"
                : checked.length === 1
                  ? "Run 1 Chat"
                  : `Run ${checked.length.toString()} Chats`}
            </Button>
          </div>
        )}
      </div>
    </ScheduledSection>
  );
}

function fixOf(
  { reason, refusal }: UnfinishedRun,
  isSignedIn: boolean | undefined,
): Fix | undefined {
  if (reason === "otherComputer") {
    return "move";
  }
  return refusal === "sign-in" && isSignedIn === false ? "signIn" : undefined;
}

/** Whether running it again is likely to end otherwise: not for one refused by what may still stand. */
function isWorthRunning(
  { chat, run }: UnfinishedChat,
  isSignedIn: boolean | undefined,
): boolean {
  switch (run.refusal) {
    case "content":
    case "disk":
    case "model":
    case "payment":
    case "plan":
    case "too-long":
    case "unsendable": {
      return false;
    }
    case "sign-in": {
      return isSignedIn === true;
    }
    case "usage": {
      return chat.status !== "limited";
    }
    case undefined: {
      return true;
    }
  }
}

/** Where a row has its box, kept clear on a row with none so the marks line up. */
const BOX_COLUMN = "grid w-10.5 shrink-0 place-items-center self-stretch pl-2";

/** One run that didn't finish: why, or where it stands once asked for, and its buttons. */
function UnfinishedRow({
  chat,
  fix,
  hasRunLeft: canMove,
  isChecked,
  onCheck,
  onRun,
  onSkip,
  reason,
  run,
}: UnfinishedChat & {
  fix: Fix | undefined;
  hasRunLeft: boolean;
  isChecked: boolean;
  /** Set while the rows are being chosen all at once. */
  onCheck?: (isChecked: boolean) => void;
  onRun: () => void;
  onSkip: () => void;
  reason: string;
}) {
  const appWindow = useWindow();
  const move = useMoveSchedules();
  const signInAgain = useSignInAgain();
  const { mutate: stop } = useMutation(
    rpcClient.workspace.session.stop.mutationOptions(),
  );
  const { mutate: runHere } = useMutation(
    rpcClient.workspace.chats.runScheduleNow.mutationOptions(),
  );
  const open = () => {
    appWindow.openScreen(chatHref(chat.id));
  };
  const button = (label: string, onClick: () => void, icon?: ReactNode) => (
    <RowButton chat={chat} icon={icon} label={label} onClick={onClick} />
  );

  // A card puts a run under way on hold, so it asks before it is over.
  const isAsking =
    run.progress === "asking" ||
    (run.progress === "running" && chat.status === "waiting");
  const line = isAsking
    ? chatRowLines(chat, chat.title).line
    : run.progress === "running"
      ? "Running"
      : run.progress === "starting"
        ? "Waiting to run"
        : reason;

  const { provider } = run;
  const signIn = () => {
    if (provider === undefined || !isSignInAccountType(provider.type)) {
      return button("Sign In", () => {
        openLogin({ instrumentOnly: true });
      });
    }
    const { id, type } = provider;
    return signInAgain.waiting(type)
      ? button("Cancel", () => {
          signInAgain.cancel(type);
        })
      : button("Sign In", () => {
          signInAgain.signIn(type, id);
        });
  };

  const buttons = isAsking ? (
    button("Open", open)
  ) : run.progress === "running" ? (
    button(
      "Stop",
      () => {
        stop({ id: chat.id });
      },
      <StopIcon />,
    )
  ) : run.progress === "starting" ? (
    button("Skip", onSkip)
  ) : (
    <>
      {!onCheck && button("Skip", onSkip)}
      {fix === "signIn"
        ? signIn()
        : fix === "move"
          ? canMove
            ? button("Move Here", () => {
                move([chat.id]);
              })
            : button("Run Once on This Computer", () => {
                runHere({ id: chat.id });
              })
          : onCheck
            ? run.reason !== "appClosed" && button("Open", open)
            : button("Run Now", onRun, <PlayIcon />)}
    </>
  );

  // In a narrow pane, two buttons go under the words, which need the width.
  const goesUnder = !onCheck && run.progress === undefined;

  return (
    <li
      className={cn(
        "relative flex min-h-15 items-center gap-1.5 pr-3.5 hover:bg-foreground/3",
        !onCheck && "pl-4",
        goesUnder && "@max-md/app-content:flex-wrap",
      )}
    >
      {onCheck &&
        (fix === undefined ? (
          // The box's own width and the room around it take the press.
          <label className={cn(BOX_COLUMN, ROW_CONTROLS, "cursor-default")}>
            <Checkbox
              aria-label={`Run ${chat.title}`}
              checked={isChecked}
              onCheckedChange={(checked) => {
                onCheck(checked === true);
              }}
            />
          </label>
        ) : (
          <span className={BOX_COLUMN} />
        ))}
      <ScheduledRowLink chat={chat} line={line} wraps />
      <span
        className={cn(
          "flex shrink-0 flex-wrap items-center justify-end gap-1.5",
          ROW_CONTROLS,
          goesUnder && "@max-md/app-content:w-full @max-md/app-content:pb-2.5",
        )}
      >
        {buttons}
      </span>
    </li>
  );
}

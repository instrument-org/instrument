import { formatNumber } from "@/client/lib/format-number";
import { rpcClient, type RPCOutput } from "@/client/rpc/client";
import { cn } from "@/client/lib/utils";
import { type AIGatewayModel } from "@instrument-org/ai-gateway/client";
import { type ChatId, type StoreId } from "@instrument-org/workspace/client";
import { ArrowLeftIcon } from "@phosphor-icons/react/ArrowLeft";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { PlusIcon } from "@phosphor-icons/react/Plus";
import { skipToken, useQuery } from "@tanstack/react-query";
import { format } from "date-fns/format";
import { isToday } from "date-fns/isToday";
import { useState } from "react";

import { runWindowCommand } from "./window/use-window-commands";
import { Button } from "./ui/button";

type Breakdown = RPCOutput["workspace"]["session"]["contextBreakdown"];
type PartKind = NonNullable<Breakdown["parts"]>[number]["kind"];

const PARTS: Record<PartKind, { color: string; label: string }> = {
  instructions: { color: "bg-gray-700", label: "Instructions" },
  tools: { color: "bg-gray-500", label: "Tools" },
  setup: { color: "bg-gray-300", label: "Apps, skills and folders" },
  memories: { color: "bg-warning-300", label: "Memories" },
  messages: { color: "bg-brand-500", label: "Messages" },
  toolResults: { color: "bg-dev-400", label: "Tool results" },
  images: { color: "bg-error-300", label: "Images" },
};

/** The parts a row opens a list of. */
type View = "messages" | "toolResults" | "parts";

/** At or past this share of the limit the ring turns red and the popover offers a new chat. */
export const NEARLY_FULL = 0.9;

/**
 * What the chat's next request is made of, read while the popover is open:
 * the parts against the limit, and the tool results and turns behind two of
 * them.
 */
export function SessionContextBreakdown({
  estimated,
  id,
  limit,
  model,
  selectedSessionId,
  tokens,
}: {
  /** Whether the limit is a guess, the provider sharing none. */
  estimated: boolean;
  id: ChatId;
  limit: number;
  model?: AIGatewayModel.Type;
  selectedSessionId: StoreId.Session;
  tokens: number;
}) {
  const [view, setView] = useState<View>("parts");
  const { data } = useQuery(
    rpcClient.workspace.session.live.contextBreakdown.experimental_liveOptions({
      input:
        model === undefined
          ? skipToken
          : { id, modelURI: model.uri, sessionId: selectedSessionId },
    }),
  );

  if (view === "toolResults" && data) {
    return (
      <DrillIn
        label={PARTS.toolResults.label}
        onBack={() => {
          setView("parts");
        }}
      >
        {data.toolResults.map((result, index) => (
          <Row
            // The same file can be read twice, so the order is the key.
            key={index}
            label={result.about ?? result.toolName}
            note={result.about === undefined ? undefined : result.toolName}
            value={formatNumber(result.tokens)}
          />
        ))}
      </DrillIn>
    );
  }

  if (view === "messages" && data) {
    return (
      <DrillIn
        label={PARTS.messages.label}
        onBack={() => {
          setView("parts");
        }}
      >
        {data.turns.map((turn, index) => (
          <Row
            // Turns have no id of their own here.
            key={index}
            label={turn.label ?? "Started by the app"}
            muted={turn.label === undefined}
            value={formatNumber(turn.tokens)}
          />
        ))}
      </DrillIn>
    );
  }

  const ratio = Math.min(tokens / limit, 1);
  const percent = `${Math.round(ratio * 100)}%`;
  const parts = (data?.parts ?? []).filter((part) => part.tokens > 0);
  const free = Math.max(0, limit - tokens);
  const nearlyFull = !estimated && ratio >= NEARLY_FULL;
  const opensList = (kind: PartKind): View | undefined => {
    if (kind === "toolResults" && (data?.toolResults.length ?? 0) > 0) {
      return "toolResults";
    }
    if (kind === "messages" && (data?.turns.length ?? 0) > 0) {
      return "messages";
    }
    return undefined;
  };

  return (
    <div className="flex flex-col text-sm">
      <div className="flex items-baseline justify-between gap-3">
        <span className="font-medium">Context</span>
        <span className="font-medium tabular-nums">
          {estimated ? `About ${percent}` : percent}
        </span>
      </div>
      <div className="mt-0.5 text-xs text-muted-foreground tabular-nums">
        {formatNumber(tokens)} of {estimated && "about "}
        {formatNumber(limit)} · as of the last reply
      </div>

      <div className="mt-3 flex h-3 gap-px overflow-hidden rounded-full bg-foreground/6">
        {parts.length > 0 ? (
          parts.map((part) => (
            <span
              className={cn("block h-full", PARTS[part.kind].color)}
              key={part.kind}
              style={{ width: `${(part.tokens / limit) * 100}%` }}
            />
          ))
        ) : (
          <span
            className="block h-full bg-foreground/40"
            style={{ width: `${ratio * 100}%` }}
          />
        )}
      </div>

      <div className="mt-3">
        {parts.map((part) => {
          const list = opensList(part.kind);
          const row = (
            <Row
              color={PARTS[part.kind].color}
              label={PARTS[part.kind].label}
              opens={list !== undefined}
              value={formatNumber(part.tokens)}
            />
          );
          return list === undefined ? (
            <div key={part.kind}>{row}</div>
          ) : (
            <button
              className="-mx-2 block w-[calc(100%+1rem)] rounded-md px-2 text-left hover:bg-foreground/6"
              key={part.kind}
              onClick={() => {
                setView(list);
              }}
              type="button"
            >
              {row}
            </button>
          );
        })}
        <Row
          color="bg-foreground/10"
          label="Free"
          muted
          value={formatNumber(free)}
        />
      </div>

      <Lines
        estimated={estimated}
        nearlyFull={nearlyFull}
        next={data?.next}
        rollover={data?.rollover}
      />
    </div>
  );
}

/** What happened to the window and what happens next, under the rows. */
function Lines({
  estimated,
  nearlyFull,
  next,
  rollover,
}: {
  estimated: boolean;
  nearlyFull: boolean;
  next: Breakdown["next"];
  rollover: Breakdown["rollover"];
}) {
  const lines = [
    rollover && rolloverLine(rollover),
    next === "rollover" &&
      "Older replies will be left out when you send your next message, to make room.",
    next === "clearing" &&
      "Older tool results will be cleared when you send your next message, to make room.",
    next === undefined &&
      nearlyFull &&
      "When it fills, older replies are left out to make room.",
    estimated &&
      "This provider doesn’t share model limits, so this is an estimate. The real limit may be higher.",
  ].filter((line) => typeof line === "string");
  const offersNewChat = nearlyFull || next === "rollover";

  if (lines.length === 0 && !offersNewChat) {
    return null;
  }
  return (
    <>
      <div className="-mx-4 my-3 border-t border-foreground/8" />
      <div className="space-y-1.5">
        {lines.map((line) => (
          <p className="text-[13px] leading-5 text-muted-foreground" key={line}>
            {line}
          </p>
        ))}
      </div>
      {offersNewChat && (
        <div className="mt-3">
          <Button
            onClick={() => {
              runWindowCommand("newTab");
            }}
            size="xs"
            variant="outline"
          >
            <PlusIcon />
            New chat
          </Button>
        </div>
      )}
    </>
  );
}

function rolloverLine({
  at,
  droppedMessages,
  retainedUserMessages,
}: NonNullable<Breakdown["rollover"]>): string {
  const when = isToday(at) ? `at ${format(at, "p")}` : `on ${format(at, "PP")}`;
  const dropped =
    droppedMessages === 1
      ? "1 earlier message was"
      : `${droppedMessages} earlier messages were`;
  return `${dropped} left out ${when}, and ${retainedUserMessages} of yours carried over.`;
}

/** A list in place of the parts, with the way back to them. */
function DrillIn({
  children,
  label,
  onBack,
}: {
  children: React.ReactNode;
  label: string;
  onBack: () => void;
}) {
  return (
    <div className="flex min-h-0 flex-col text-sm">
      <button
        className="-mx-2 flex h-7 items-center gap-2 rounded-md px-2 text-left text-muted-foreground hover:bg-foreground/6 hover:text-foreground"
        onClick={onBack}
        type="button"
      >
        <ArrowLeftIcon className="size-4" />
        {label}
      </button>
      <div className="-mx-4 mt-1 min-h-0 overflow-y-auto scroll-fade-y px-4">
        {children}
      </div>
    </div>
  );
}

function Row({
  color,
  label,
  muted = false,
  note,
  opens = false,
  value,
}: {
  color?: string;
  label: string;
  muted?: boolean;
  /** A word after the label, in gray. */
  note?: string | undefined;
  /** Whether pressing the row opens a list. */
  opens?: boolean;
  value: string;
}) {
  return (
    <div className="flex h-6 items-center gap-2 text-[13px]">
      {color && (
        <span className={cn("size-2.5 shrink-0 rounded-[3px]", color)} />
      )}
      <span
        className={cn(
          "min-w-0 flex-1 truncate",
          muted && "text-muted-foreground",
        )}
      >
        {label}
        {note && (
          <span className="ml-1.5 text-xs text-muted-foreground">{note}</span>
        )}
      </span>
      <span className="text-muted-foreground tabular-nums">{value}</span>
      {opens && (
        <CaretRightIcon className="-mr-0.5 size-3 shrink-0 text-muted-foreground" />
      )}
    </div>
  );
}

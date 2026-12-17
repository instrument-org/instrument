import { formatNumber } from "@/client/lib/format-number";
import { rpcClient } from "@/client/rpc/client";
import { cn } from "@/client/lib/utils";
import { type AIGatewayModelURI } from "@instrument-org/ai-gateway/client";
import { type ChatId, type StoreId } from "@instrument-org/workspace/client";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { CaretRightIcon } from "@phosphor-icons/react/CaretRight";
import { CheckIcon } from "@phosphor-icons/react/Check";
import { CopyIcon } from "@phosphor-icons/react/Copy";
import { useQuery } from "@tanstack/react-query";
import { group } from "radashi";
import { useState } from "react";

import {
  CONTEXT_PARTS,
  ContextBar,
  type ContextBreakdown,
  type ContextPartKind,
  EVERY_MESSAGE_PARTS,
  limitLine,
  nextLine,
  nextModelLine,
  percentOf,
  rolloverLine,
} from "./session-context-breakdown";
import { Button } from "./ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";

type Input = {
  id: ChatId;
  modelURI?: AIGatewayModelURI.Type;
  sessionId: StoreId.Session;
};

/** A piece of the request whose text the page reads when it is opened. */
type Target =
  | { kind: TextPart }
  | { callId: string; kind: "toolResult" }
  | { index: number; kind: "turn" };

type TextPart = "instructions" | "memories" | "setup" | "tools";

/** Whether a part opens to its text as one piece. */
function isTextPart(kind: ContextPartKind): kind is TextPart {
  return (
    kind === "instructions" ||
    kind === "memories" ||
    kind === "setup" ||
    kind === "tools"
  );
}

/**
 * A chat's Context page (Labs): what the session's next request is made of,
 * each reply's size against where the agent makes room, and the text of any
 * piece of the request, read when it is opened.
 */
export function ContextPage(input: Input) {
  const [hovered, setHovered] = useState<ContextPartKind>();
  const { data, error } = useQuery(
    rpcClient.workspace.session.live.contextBreakdown.experimental_liveOptions({
      input,
    }),
  );

  if (data === undefined) {
    return (
      <p className="p-8 text-sm text-muted-foreground">
        {error ? "Couldn’t read this chat’s context." : "Reading…"}
      </p>
    );
  }

  const { inputTokens, limit } = data;
  const parts = (data.parts ?? []).filter((part) => part.tokens > 0);
  const ratio = limit === undefined ? undefined : inputTokens / limit.tokens;

  return (
    <div className="h-full overflow-y-auto scroll-fade-y">
      <div className="mx-auto flex w-full max-w-3xl flex-col px-6 py-5 text-sm">
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-base font-medium tabular-nums">
            {data.estimated && "About "}
            {limit === undefined
              ? formatNumber(inputTokens)
              : `${formatNumber(inputTokens)} of ${formatNumber(limit.tokens)}`}
          </span>
          {ratio !== undefined && (
            <span
              className={cn(
                "text-base font-medium tabular-nums",
                ratio >= 0.9 && "text-destructive",
              )}
            >
              {percentOf(ratio)}
            </span>
          )}
        </div>
        <div className="mt-0.5 text-xs text-muted-foreground">
          {data.modelName
            ? `${data.modelName} · ${data.estimated ? "estimated" : "as of the last reply"}`
            : data.estimated
              ? "Estimated"
              : "As of the last reply"}
        </div>
        <ContextBar
          className="mt-3 h-2.5"
          hovered={hovered}
          onHover={setHovered}
          parts={parts}
          scale={limit?.tokens ?? inputTokens}
          tokens={inputTokens}
        />
        <p className="mt-3 text-[13px] leading-5 text-muted-foreground">
          {limit
            ? limitLine(limit, data.modelName)
            : "This provider doesn’t share model limits."}
          {data.nextModel && ` ${nextModelLine(data.nextModel)}`}
        </p>

        {data.replies.length > 0 && (
          <>
            <h2 className="mt-6 text-xs font-medium text-muted-foreground">
              Each reply
            </h2>
            <ReplyChart
              limit={limit?.tokens}
              replies={data.replies}
              repliesBefore={data.repliesBefore}
            />
          </>
        )}
        {(data.rollover || data.next) && (
          <div className="mt-4 space-y-1.5 text-[13px] leading-5 text-muted-foreground">
            {data.rollover && <p>{rolloverLine(data.rollover)}</p>}
            {data.next && <p>{nextLine(data.next)}</p>}
          </div>
        )}

        {parts.length > 0 && (
          <Tabs className="mt-6 gap-3" defaultValue="part">
            <TabsList className="h-7 rounded-lg bg-foreground/8 p-0.5">
              <TabsTrigger className="h-6 px-2.5 text-[13px]" value="part">
                By part
              </TabsTrigger>
              <TabsTrigger className="h-6 px-2.5 text-[13px]" value="reply">
                By reply
              </TabsTrigger>
            </TabsList>
            <TabsContent value="part">
              <ByPart
                breakdown={data}
                hovered={hovered}
                input={input}
                onHover={setHovered}
                parts={parts}
              />
            </TabsContent>
            <TabsContent value="reply">
              <ByReply breakdown={data} input={input} parts={parts} />
            </TabsContent>
          </Tabs>
        )}
      </div>
    </div>
  );
}

/**
 * Each reply's reported input tokens, oldest first, against the limit: a
 * dashed line where room is made, and a word over a reply where it was.
 */
function ReplyChart({
  limit,
  replies,
  repliesBefore,
}: {
  limit: number | undefined;
  replies: ContextBreakdown["replies"];
  repliesBefore: number;
}) {
  const top =
    Math.max(limit ?? 0, ...replies.map((reply) => reply.inputTokens)) * 1.1;
  const height = (count: number) => `${(count / top) * 100}%`;
  return (
    // As wide as its bars at their widest (24px and a 1px gap), so the reply
    // numbers under it sit under the first and last bar.
    <div
      className="mt-6"
      style={{ maxWidth: `${Math.max(replies.length, 6) * 25}px` }}
    >
      <div className="relative h-32">
        <div className="flex h-full items-end gap-px">
          {replies.map((reply, index) => (
            <div
              className="relative flex h-full max-w-6 min-w-0 flex-1 flex-col justify-end"
              // Replies have no id here, and the list only grows at its end.
              key={index}
              title={`Reply ${repliesBefore + index + 1}: ${formatNumber(reply.inputTokens)}`}
            >
              {reply.madeRoom && (
                <span className="absolute -top-5 left-1/2 -translate-x-1/2 text-[11px] whitespace-nowrap text-muted-foreground">
                  {reply.madeRoom === "summarized" ? "Summarized" : "Cleared"}
                </span>
              )}
              <span
                className={cn(
                  "block rounded-t-[3px]",
                  index === replies.length - 1
                    ? "bg-foreground/55"
                    : "bg-foreground/20",
                )}
                style={{ height: height(reply.inputTokens) }}
              />
            </div>
          ))}
        </div>
        {limit !== undefined && (
          <div
            className="pointer-events-none absolute inset-x-0 border-t border-dashed border-destructive/50"
            style={{ bottom: height(limit) }}
          >
            <span className="absolute right-0 bottom-0.5 text-[11px] text-destructive/80 tabular-nums">
              {formatNumber(limit)}
            </span>
          </div>
        )}
      </div>
      <div className="mt-1.5 flex justify-between text-[11px] text-muted-foreground tabular-nums">
        <span>Reply {repliesBefore + 1}</span>
        {replies.length > 1 && (
          <span>Reply {repliesBefore + replies.length}</span>
        )}
      </div>
    </div>
  );
}

/** Every part, each opening to what it is made of. */
function ByPart({
  breakdown,
  hovered,
  input,
  onHover,
  parts,
}: {
  breakdown: ContextBreakdown;
  hovered: ContextPartKind | undefined;
  input: Input;
  onHover: (kind: ContextPartKind | undefined) => void;
  parts: NonNullable<ContextBreakdown["parts"]>;
}) {
  const toolGroups = Object.entries(
    group(breakdown.toolResults, (result) => result.toolName),
  )
    .map(([toolName, results = []]) => ({
      results,
      tokens: results.reduce((sum, result) => sum + result.tokens, 0),
      toolName,
    }))
    .toSorted((a, b) => b.tokens - a.tokens);

  return (
    <div onMouseLeave={() => onHover(undefined)}>
      {parts.map((part) => {
        const head = {
          count: countOf(part.kind, breakdown),
          kind: part.kind,
          lit: hovered === part.kind,
          onHover: () => {
            onHover(part.kind);
          },
          tokens: part.tokens,
        };
        const { kind } = part;
        if (isTextPart(kind)) {
          return (
            <Opens head={<KindHead {...head} />} key={kind}>
              <PieceText input={input} target={{ kind }} />
            </Opens>
          );
        }
        if (part.kind === "toolResults") {
          return (
            <Opens head={<KindHead {...head} />} key={part.kind} open>
              {toolGroups.map((tool) => (
                <div className="ml-6" key={tool.toolName}>
                  <div className="flex h-7 items-center gap-2 px-2 text-xs font-medium text-muted-foreground">
                    <span className="flex-1 truncate">
                      {tool.toolName} · {tool.results.length}
                    </span>
                    <span className="w-14 text-right tabular-nums">
                      {formatNumber(tool.tokens)}
                    </span>
                  </div>
                  {tool.results.map((result) => (
                    <ToolResultRow
                      input={input}
                      key={result.callId}
                      result={result}
                      // With one turn, every result came in it.
                      turnLabel={
                        breakdown.turns.length > 1
                          ? turnLabelOf(breakdown.turns[result.turn])
                          : undefined
                      }
                    />
                  ))}
                </div>
              ))}
            </Opens>
          );
        }
        if (part.kind === "messages") {
          return (
            <Opens head={<KindHead {...head} />} key={part.kind}>
              <div className="ml-6">
                {breakdown.turns.map((turn, index) => (
                  <Opens
                    head={
                      <ItemHead
                        label={turnLabelOf(turn)}
                        muted={turn.label === undefined}
                        tokens={turn.tokens}
                      />
                    }
                    // Turns have no id of their own; their order is fixed.
                    key={index}
                  >
                    <PieceText input={input} target={{ index, kind: "turn" }} />
                  </Opens>
                ))}
              </div>
            </Opens>
          );
        }
        return (
          <div key={part.kind}>
            <KindHead {...head} />
          </div>
        );
      })}
    </div>
  );
}

/**
 * Each turn with what it added: its words and calls, and the tool results
 * that came in it, largest first.
 */
function ByReply({
  breakdown,
  input,
  parts,
}: {
  breakdown: ContextBreakdown;
  input: Input;
  parts: NonNullable<ContextBreakdown["parts"]>;
}) {
  const everyMessage = parts
    .filter((part) => EVERY_MESSAGE_PARTS.has(part.kind))
    .reduce((sum, part) => sum + part.tokens, 0);
  return (
    <div>
      {breakdown.turns.map((turn, index) => {
        const results = breakdown.toolResults.filter(
          (result) => result.turn === index,
        );
        const added =
          turn.tokens + results.reduce((sum, result) => sum + result.tokens, 0);
        return (
          <Opens
            head={
              <ItemHead
                label={turnLabelOf(turn)}
                muted={turn.label === undefined}
                tokens={added}
              />
            }
            // Turns have no id of their own; their order is fixed.
            key={index}
          >
            <div className="ml-6">
              {results.map((result) => (
                <ToolResultRow
                  input={input}
                  key={result.callId}
                  result={result}
                  showTool
                />
              ))}
              <Opens
                head={
                  <ItemHead
                    color={CONTEXT_PARTS.messages.color}
                    label="Words and calls"
                    tokens={turn.tokens}
                  />
                }
              >
                <PieceText input={input} target={{ index, kind: "turn" }} />
              </Opens>
            </div>
          </Opens>
        );
      })}
      <div className="-mx-6 my-3 border-t border-foreground/8" />
      <p className="text-xs text-muted-foreground">
        Every message starts with {formatNumber(everyMessage)} of instructions,
        tools, apps and memories.
      </p>
    </div>
  );
}

function ToolResultRow({
  input,
  result,
  showTool = false,
  turnLabel,
}: {
  input: Input;
  result: ContextBreakdown["toolResults"][number];
  /** Whether to name the tool after what it was about. */
  showTool?: boolean;
  /** The words of the turn it came in, when the row is not under that turn. */
  turnLabel?: string | undefined;
}) {
  return (
    <Opens
      head={
        <ItemHead
          color={showTool ? CONTEXT_PARTS.toolResults.color : undefined}
          label={result.about ?? result.toolName}
          note={
            showTool
              ? result.about === undefined
                ? undefined
                : result.toolName
              : turnLabel
          }
          tokens={result.tokens}
        />
      }
    >
      <PieceText
        input={input}
        target={{ callId: result.callId, kind: "toolResult" }}
      />
    </Opens>
  );
}

/** What a person knows a turn by: their first line, or the note the app started it with. */
function turnLabelOf(
  turn: ContextBreakdown["turns"][number] | undefined,
): string {
  return turn?.label ?? turn?.note ?? "Started by the app";
}

/** How many of a part's pieces there are, for its heading. */
function countOf(kind: ContextPartKind, breakdown: ContextBreakdown) {
  if (kind === "toolResults") {
    const count = breakdown.toolResults.length;
    return count === 1 ? "1 result" : `${count} results`;
  }
  if (kind === "messages") {
    const count = breakdown.turns.length;
    return count === 1 ? "1 turn" : `${count} turns`;
  }
  return undefined;
}

/** A row that opens to what is under it, closed until pressed unless `open`. */
function Opens({
  children,
  head,
  open: openAtFirst = false,
}: {
  children: React.ReactNode;
  head: React.ReactElement;
  open?: boolean;
}) {
  const [open, setOpen] = useState(openAtFirst);
  return (
    <div>
      <button
        aria-expanded={open}
        className="flex w-full items-center gap-1.5 rounded-md pl-1 text-left hover:bg-foreground/5"
        onClick={() => {
          setOpen(!open);
        }}
        type="button"
      >
        {open ? (
          <CaretDownIcon className="size-3 shrink-0 text-muted-foreground" />
        ) : (
          <CaretRightIcon className="size-3 shrink-0 text-muted-foreground" />
        )}
        <div className="min-w-0 flex-1">{head}</div>
      </button>
      {open && children}
    </div>
  );
}

function KindHead({
  count,
  kind,
  lit,
  onHover,
  tokens,
}: {
  count: string | undefined;
  kind: ContextPartKind;
  lit: boolean;
  onHover: () => void;
  tokens: number;
}) {
  return (
    <div
      className={cn(
        "mt-1 flex h-8 items-center gap-2.5 rounded-md px-1.5 text-[13px] font-medium",
        lit && "bg-foreground/6",
      )}
      onMouseEnter={onHover}
    >
      <span
        className={cn(
          "size-2.5 shrink-0 rounded-[3px]",
          CONTEXT_PARTS[kind].color,
        )}
      />
      <span className="min-w-0 flex-1 truncate">
        {CONTEXT_PARTS[kind].label}
        {count && (
          <span className="ml-1.5 text-xs font-normal text-muted-foreground">
            {count}
          </span>
        )}
      </span>
      <span className="w-14 text-right font-normal text-muted-foreground tabular-nums">
        {formatNumber(tokens)}
      </span>
    </div>
  );
}

function ItemHead({
  color,
  label,
  muted = false,
  note,
  tokens,
}: {
  color?: string | undefined;
  label: string;
  muted?: boolean;
  note?: string | undefined;
  tokens: number;
}) {
  return (
    <div className="flex h-8 items-center gap-2.5 px-1.5 text-[13px]">
      {color && <span className={cn("size-2 shrink-0 rounded-full", color)} />}
      <span
        className={cn(
          "min-w-0 flex-1 truncate",
          muted && "text-muted-foreground",
        )}
      >
        {label}
      </span>
      {note && (
        <span className="max-w-40 shrink-0 truncate text-xs text-muted-foreground">
          {note}
        </span>
      )}
      <span className="w-14 shrink-0 text-right text-muted-foreground tabular-nums">
        {formatNumber(tokens)}
      </span>
    </div>
  );
}

/** The text the request sends for one piece, read when it is opened. */
function PieceText({ input, target }: { input: Input; target: Target }) {
  const [copied, setCopied] = useState(false);
  const { data, isError, isPending } = useQuery(
    rpcClient.workspace.session.contextText.queryOptions({
      input: { ...input, target },
    }),
  );
  if (isPending) {
    return <p className="mb-2 ml-6 text-xs text-muted-foreground">Reading…</p>;
  }
  if (isError || data === null) {
    return (
      <p className="mb-2 ml-6 text-xs text-muted-foreground">
        Couldn’t read this part.
      </p>
    );
  }
  return (
    <div className="mt-1 mb-3 ml-6">
      <div className="rounded-lg bg-foreground/4">
        <pre className="max-h-96 overflow-auto scroll-fade-y p-3 font-mono text-xs leading-5 break-words whitespace-pre-wrap text-foreground/80">
          {data.text}
        </pre>
      </div>
      <div className="mt-1.5 flex items-center gap-2">
        <Button
          onClick={() => {
            void navigator.clipboard.writeText(data.text).then(() => {
              setCopied(true);
            });
          }}
          size="xs"
          variant="ghost"
        >
          {copied ? <CheckIcon /> : <CopyIcon />}
          {copied ? "Copied" : "Copy"}
        </Button>
        {data.truncated && (
          <span className="text-xs text-muted-foreground">
            Showing the first {formatNumber(data.text.length)} characters.
          </span>
        )}
      </div>
    </div>
  );
}

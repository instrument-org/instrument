import { ListAnswersContext } from "@/client/components/list-answers";
import { MarkdownChatContext } from "@/client/components/markdown-chat-context";
import { ReplyPartContext } from "@/client/components/reply-part-context";
import {
  useChecklistTicks,
  useTickChecklistItem,
} from "@/client/hooks/use-checklist-ticks";
import { cn } from "@/client/lib/utils";
import {
  type ChatId,
  type DecideList,
  parseDecide,
  type SessionMessageDataPart,
  type StoreId,
} from "@instrument-org/workspace/client";
import { CheckIcon } from "@phosphor-icons/react/Check";
import { PencilSimpleIcon } from "@phosphor-icons/react/PencilSimple";
import { atom, useAtom } from "jotai";
import { useContext, useId, useState } from "react";

import { ChatBox, ChatBoxActions } from "../chat-box";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { decideAnswerText } from "./decide-answer-text";
import { completeLines } from "./parse-body";
import { plainTextOf } from "./plain-text";
import { useReplyMarkdown } from "./reply-markdown-context";

type AnswerLine = SessionMessageDataPart.ListAnswerDataPart["lines"][number];

/** A longer list than this opens on its first {@link FOLDED_TO} lines. */
const FOLDS_PAST = 12;
const FOLDED_TO = 10;

/**
 * What the person wrote on lines of lists they have not answered yet, by the
 * reply's part and the line, so a list scrolled away and back still has it.
 */
const notesAtom = atom<Readonly<Record<string, string>>>({});

/**
 * A list the person has the say on line by line: ticked where the reply
 * suggests it, with a few words of their own on any line, and one button that
 * sends what they settled on as their message. Ticks are kept with the chat,
 * as a checklist's are, so the list can wait for days and on any computer.
 * Outside a chat's own conversation it is only read.
 */
export function DecideBlock({
  code,
  isArriving,
}: {
  code: string;
  isArriving: boolean;
}) {
  const markdown = useReplyMarkdown();
  const part = useContext(ReplyPartContext);
  const answers = useContext(ListAnswersContext);
  const { chatId, isStreaming } = useContext(MarkdownChatContext);
  const list = parseDecide(completeLines(code, isArriving));
  if (list.lines.length === 0) {
    return isArriving || list.rest.length === 0 ? null : (
      <>{markdown.block(list.rest.join("\n"))}</>
    );
  }
  const written = list.lines.map(({ checked, markdown: line }) => ({
    checked,
    item: plainTextOf(line),
  }));
  const partId = part?.metadata.id;
  const of = { partId: partId ?? "", title: list.title ?? list.button };
  const answer =
    partId === undefined
      ? undefined
      : answers?.answerTo({ partId, title: of.title });
  if (
    answers &&
    answer === undefined &&
    chatId !== undefined &&
    partId !== undefined &&
    !isArriving &&
    isStreaming !== true
  ) {
    return (
      <OpenList
        chatId={chatId}
        list={list}
        partId={partId}
        send={answers.send}
        title={of.title}
        written={written}
      />
    );
  }
  return (
    <ListBox
      foot={
        answer && (
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            <CheckIcon className="size-3.5" />
            Answered
          </span>
        )
      }
      lines={written.map(
        (line) => answer?.lines.find(({ item }) => item === line.item) ?? line,
      )}
      list={list}
    />
  );
}

/** A list the person can still answer. */
function OpenList({
  chatId,
  list,
  partId,
  send,
  title,
  written,
}: {
  chatId: ChatId;
  list: DecideList;
  partId: StoreId.Part;
  send: NonNullable<React.ContextType<typeof ListAnswersContext>>["send"];
  title: string;
  written: readonly AnswerLine[];
}) {
  const ticks = useChecklistTicks(chatId);
  const [notes, setNotes] = useAtom(notesAtom);
  const [isSent, setIsSent] = useState(false);
  // Shown at once, and only while the records still hold what each was set
  // over, as a checklist's are (`TickableBox`).
  const [pending, setPending] = useState<
    Readonly<Record<string, { checked: boolean; over: boolean | undefined }>>
  >({});
  const tick = useTickChecklistItem({
    onError: () => {
      setPending({});
    },
  });
  const noteKey = (item: string) => `${partId}\n${item}`;
  const storedFor = (item: string) =>
    ticks?.find((each) => each.part === partId && each.item === item)?.checked;
  const lines = written.map(({ checked, item }): AnswerLine => {
    const stored = storedFor(item);
    const set = pending[item];
    const note = notes[noteKey(item)]?.trim();
    return {
      checked: set && set.over === stored ? set.checked : (stored ?? checked),
      item,
      ...(note && { note }),
    };
  });
  const count = lines.filter(({ checked }) => checked).length;
  return (
    <ListBox
      foot={
        <span className="text-xs text-faint-foreground">
          {count} of {lines.length} selected
        </span>
      }
      button={
        <Button
          disabled={isSent || count === 0}
          onClick={() => {
            setIsSent(
              send({
                answer: { lines, list: { partId, title } },
                onFailed: () => {
                  setIsSent(false);
                },
                prompt: decideAnswerText(list.button, lines, list.lines),
              }),
            );
          }}
          size="compact"
          variant="brand"
        >
          {list.button}
        </Button>
      }
      lines={lines}
      list={list}
      onNote={
        isSent
          ? undefined
          : (item, note) => {
              const key = noteKey(item);
              setNotes((all) => ({ ...all, [key]: note }));
            }
      }
      onTick={
        isSent
          ? undefined
          : (item, checked) => {
              setPending((all) => ({
                ...all,
                [item]: { checked, over: storedFor(item) },
              }));
              tick({
                checked,
                id: chatId,
                item,
                part: partId,
                written:
                  written.find((each) => each.item === item)?.checked ?? false,
              });
            }
      }
    />
  );
}

function ListBox({
  button,
  foot,
  lines,
  list,
  onNote,
  onTick,
}: {
  button?: React.ReactNode;
  /** What stands at the left under the lines. */
  foot?: React.ReactNode;
  lines: readonly AnswerLine[];
  list: DecideList;
  onNote?: ((item: string, note: string) => void) | undefined;
  onTick?: ((item: string, checked: boolean) => void) | undefined;
}) {
  const markdown = useReplyMarkdown();
  const [isUnfolded, setIsUnfolded] = useState(false);
  const isFolded = !isUnfolded && lines.length > FOLDS_PAST;
  const shown = isFolded ? lines.slice(0, FOLDED_TO) : lines;
  return (
    <ChatBox
      className="not-prose my-2 px-0 pb-0 text-card-foreground first:mt-0 last:mb-0"
      data-slot="decide-list"
    >
      {list.title && (
        <div className="px-3.5 pb-1 text-sm leading-5 font-medium" dir="auto">
          {list.title}
        </div>
      )}
      <ul>
        {shown.map((line, index) => (
          <Line
            key={line.item}
            line={line}
            onNote={onNote && ((note) => onNote(line.item, note))}
            onTick={onTick && ((checked) => onTick(line.item, checked))}
            words={markdown.inline(list.lines[index]?.markdown ?? line.item)}
          />
        ))}
      </ul>
      {isFolded && (
        <button
          className="px-3.5 py-1.5 pl-10 text-[13px] text-muted-foreground hover:text-foreground"
          onClick={() => {
            setIsUnfolded(true);
          }}
          type="button"
        >
          Show {lines.length - FOLDED_TO} more
        </button>
      )}
      {list.rest.length > 0 && (
        <div className="px-3.5 py-1.5 text-[13px] text-muted-foreground">
          {markdown.inline(list.rest.join(" "))}
        </div>
      )}
      {foot ? (
        <ChatBoxActions
          className="mt-1.5 ml-0 border-t border-border/60 px-3.5 py-2.5"
          start={foot}
        >
          {button}
        </ChatBoxActions>
      ) : (
        <div className="h-2.5" />
      )}
    </ChatBox>
  );
}

function Line({
  line: { checked, item, note },
  onNote,
  onTick,
  words,
}: {
  line: AnswerLine;
  onNote?: ((note: string) => void) | undefined;
  onTick?: ((checked: boolean) => void) | undefined;
  words: React.ReactNode;
}) {
  const boxId = useId();
  const [writing, setWriting] = useState<string>();
  const keep = () => {
    if (writing !== undefined) {
      onNote?.(writing);
      setWriting(undefined);
    }
  };
  return (
    <li className="group/line flex items-start gap-2.5 px-3.5 py-1.5 hover:bg-foreground/2.5">
      <span className="grid h-5.5 place-items-center">
        <Checkbox
          aria-label={item}
          checked={checked}
          className={cn(onTick === undefined && "disabled:cursor-default")}
          disabled={onTick === undefined}
          id={boxId}
          onCheckedChange={(next) => {
            onTick?.(next === true);
          }}
        />
      </span>
      <div className="min-w-0 flex-1 text-sm/5.5">
        <label
          className="block text-muted-foreground [&_strong]:font-medium [&_strong]:text-foreground"
          dir="auto"
          htmlFor={boxId}
        >
          {words}
        </label>
        {writing === undefined ? (
          note && (
            <button
              className="flex items-baseline gap-1.5 text-left text-[13px]"
              disabled={onNote === undefined}
              onClick={() => {
                setWriting(note);
              }}
              type="button"
            >
              <PencilSimpleIcon className="size-3.25 shrink-0 translate-y-0.5 text-muted-foreground" />
              {note}
            </button>
          )
        ) : (
          <input
            aria-label={`Note on ${item}`}
            autoFocus
            className="mt-0.5 h-7 w-full rounded-md border border-input bg-background px-2 text-[13px] outline-none placeholder:text-muted-foreground focus-visible:border-ring"
            onBlur={keep}
            onChange={(event) => {
              setWriting(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) {
                return;
              }
              if (event.key === "Enter") {
                event.preventDefault();
                keep();
              } else if (event.key === "Escape") {
                event.stopPropagation();
                setWriting(undefined);
              }
            }}
            placeholder="Add a note"
            value={writing}
          />
        )}
      </div>
      {onNote && !note && writing === undefined && (
        <Button
          aria-label={`Add a note to ${item}`}
          className="-my-0.5 size-6.5 opacity-0 group-hover/line:opacity-100 focus-visible:opacity-100"
          onClick={() => {
            setWriting("");
          }}
          size="icon-sm"
          variant="ghost"
        >
          <PencilSimpleIcon />
        </Button>
      )}
    </li>
  );
}

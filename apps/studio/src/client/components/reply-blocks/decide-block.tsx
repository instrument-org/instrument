import { listKey, ListAnswersContext } from "@/client/components/list-answers";
import { MarkdownChatContext } from "@/client/components/markdown-chat-context";
import { ReplyPartContext } from "@/client/components/reply-part-context";
import {
  useChecklistTicks,
  useTickChecklistItem,
} from "@/client/hooks/use-checklist-ticks";
import { cn } from "@/client/lib/utils";
import {
  type ChatId,
  decideLineDetail,
  decideLineName,
  type DecideList,
  parseDecide,
  type SessionMessageDataPart,
  type StoreId,
} from "@instrument-org/workspace/client";
import { CheckIcon } from "@phosphor-icons/react/Check";
import { useContext, useEffect, useEffectEvent, useId, useState } from "react";

import { ChatBox, ChatBoxActions } from "../chat-box";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { decideAnswerText, NONE_OF_THESE } from "./decide-answer-text";
import { completeLines } from "./parse-body";
import { plainTextOf } from "./plain-text";
import { useReplyMarkdown } from "./reply-markdown-context";

type AnswerLine = SessionMessageDataPart.ListAnswerDataPart["lines"][number];

/** A change shown at once, only while the records still hold what it was made over. */
type Pending<T> = Readonly<Record<string, { over: T | undefined; value: T }>>;

/** A line's note as it is being written. */
interface Writing {
  item: string;
  text: string;
}

/**
 * A list the person has the say on line by line: ticked where the reply
 * suggests it, with a few words of their own on any line, and one button that
 * sends what they settled on as their message. Every line shows however many
 * there are, since the button acts on all of them. Ticks are kept with the chat,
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
  const title = list.title ?? list.button;
  const answer =
    partId === undefined ? undefined : answers?.answerTo({ partId, title });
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
        title={title}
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
      listed={partId === undefined ? undefined : listKey({ partId, title })}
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
  const [isSent, setIsSent] = useState(false);
  const [writing, setWriting] = useState<Writing>();
  const [lastTicked, setLastTicked] = useState<string>();
  // A tick never flickers back while its write is on its way, and another
  // device's after it still shows, as a checklist's do (`TickableBox`).
  const [pendingTicks, setPendingTicks] = useState<Pending<boolean>>({});
  const [pendingNotes, setPendingNotes] = useState<Pending<string>>({});
  const save = useTickChecklistItem({
    onError: () => {
      setPendingTicks({});
      setPendingNotes({});
    },
  });
  const storedFor = (item: string) =>
    ticks?.find((each) => each.part === partId && each.item === item);
  const suggested = (item: string) =>
    written.find((each) => each.item === item)?.checked ?? false;
  const checkedOf = (item: string) => {
    const stored = storedFor(item)?.checked;
    const pending = pendingTicks[item];
    return pending && pending.over === stored
      ? pending.value
      : (stored ?? suggested(item));
  };
  const noteOf = (item: string) => {
    const stored = storedFor(item)?.note;
    const pending = pendingNotes[item];
    return (pending && pending.over === stored ? pending.value : stored) ?? "";
  };
  const lines = written.map(({ item }): AnswerLine => {
    const note = noteOf(item);
    return { checked: checkedOf(item), item, ...(note && { note }) };
  });

  const tick = (item: string, checked: boolean) => {
    setLastTicked(item);
    setPendingTicks((all) => ({
      ...all,
      [item]: { over: storedFor(item)?.checked, value: checked },
    }));
    save({ checked, id: chatId, item, part: partId, written: suggested(item) });
  };
  const saveNote = ({ item, text }: Writing) => {
    const note = text.trim();
    if (note === noteOf(item)) {
      return;
    }
    setPendingNotes((all) => ({
      ...all,
      [item]: { over: storedFor(item)?.note, value: note },
    }));
    save({
      checked: checkedOf(item),
      id: chatId,
      item,
      note,
      part: partId,
      written: suggested(item),
    });
  };
  const finishNote = () => {
    if (writing) {
      saveNote(writing);
      setWriting((now) => (now?.item === writing.item ? undefined : now));
    }
  };
  // A field taken away while it is written in, as by another tab, gives no blur.
  const saveUnfinished = useEffectEvent(() => {
    if (writing) {
      saveNote(writing);
    }
  });
  useEffect(
    () => () => {
      saveUnfinished();
    },
    [],
  );

  const press = () => {
    const note = writing?.text.trim();
    const answered = lines.map(
      (line): AnswerLine =>
        line.item === writing?.item
          ? { checked: line.checked, item: line.item, ...(note && { note }) }
          : line,
    );
    setIsSent(
      send({
        answer: { lines: answered, list: { partId, title } },
        onFailed: () => {
          setIsSent(false);
        },
        prompt: decideAnswerText(list.button, answered, list.lines),
      }),
    );
  };
  const count = lines.filter(({ checked }) => checked).length;
  return (
    <ListBox
      foot={
        <span className="text-xs text-faint-foreground">
          {count > 0 && `${String(count)} of ${String(lines.length)} selected`}
        </span>
      }
      button={
        <Button
          data-list-send=""
          disabled={isSent}
          onClick={press}
          size="compact"
          variant={count > 0 ? "brand" : "secondary"}
        >
          {count > 0 ? list.button : NONE_OF_THESE}
        </Button>
      }
      lines={lines}
      list={list}
      listed={listKey({ partId, title })}
      onTick={isSent ? undefined : tick}
      notes={
        isSent
          ? undefined
          : {
              finish: finishNote,
              isOffered: (item) =>
                item === lastTicked && checkedOf(item) !== suggested(item),
              set: setWriting,
              writing,
            }
      }
    />
  );
}

/** What lets the person write on a list's lines, one at a time. */
interface NoteWriting {
  /** Saves the note being written and closes its field. */
  finish: () => void;
  /** Whether a line shows that a note can be added with no pointer over it. */
  isOffered: (item: string) => boolean;
  set: (writing: undefined | Writing) => void;
  writing: undefined | Writing;
}

function ListBox({
  button,
  foot,
  lines,
  list,
  listed,
  notes,
  onTick,
}: {
  button?: React.ReactNode;
  /** What stands at the left under the lines. */
  foot?: React.ReactNode;
  lines: readonly AnswerLine[];
  list: DecideList;
  /** What the chip of its answer finds it by (`listKey`). */
  listed: string | undefined;
  notes?: NoteWriting | undefined;
  onTick?: ((item: string, checked: boolean) => void) | undefined;
}) {
  const markdown = useReplyMarkdown();
  const isWriting = notes?.writing !== undefined;
  const isInField = (target: EventTarget) =>
    target instanceof HTMLTextAreaElement;
  return (
    <ChatBox
      className="not-prose my-2 px-0 pb-0 text-card-foreground first:mt-0 last:mb-0"
      data-decide-list={listed}
      data-slot="decide-list"
      onClickCapture={(event) => {
        if (isWriting && !isInField(event.target)) {
          notes.finish();
        }
      }}
      // A field that closed on the way down would move what is under the
      // pointer before the press is let go, so the click closes it instead.
      onMouseDown={(event) => {
        if (isWriting && !isInField(event.target)) {
          event.preventDefault();
        }
      }}
    >
      {list.title && (
        <div className="px-3.5 pb-1 text-sm leading-5 font-medium" dir="auto">
          {list.title}
        </div>
      )}
      <ul>
        {lines.map((line, index) => {
          const said = list.lines[index];
          const detail = said && decideLineDetail(said);
          return (
            <Line
              detail={detail ? markdown.inline(detail) : undefined}
              key={line.item}
              line={line}
              name={markdown.inline(said ? decideLineName(said) : line.item)}
              notes={notes}
              onTick={onTick && ((checked) => onTick(line.item, checked))}
            />
          );
        })}
      </ul>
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
  detail,
  line: { checked, item, note },
  name,
  notes,
  onTick,
}: {
  detail: React.ReactNode;
  line: AnswerLine;
  name: React.ReactNode;
  notes: NoteWriting | undefined;
  onTick: ((checked: boolean) => void) | undefined;
}) {
  const boxId = useId();
  const writing =
    notes?.writing?.item === item ? notes.writing.text : undefined;
  return (
    <li className="group/line flex items-start gap-2.5 px-3.5 py-1.5 hover:bg-foreground/2.5">
      <span className="grid h-5 place-items-center">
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
      <div className="min-w-0 flex-1 text-[13px] leading-5">
        <div className="flex items-start gap-3">
          <label
            className="min-w-0 flex-1 text-sm leading-5 font-medium text-foreground"
            dir="auto"
            htmlFor={boxId}
          >
            {name}
          </label>
          {notes && !note && writing === undefined && (
            <button
              aria-label={`Add a note to ${item}`}
              className={cn(
                "shrink-0 rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring/50",
                !notes.isOffered(item) &&
                  "opacity-0 group-hover/line:opacity-100 focus-visible:opacity-100",
              )}
              onClick={() => {
                notes.set({ item, text: "" });
              }}
              type="button"
            >
              Add a note
            </button>
          )}
        </div>
        {detail !== undefined && (
          <label
            className="block text-muted-foreground"
            dir="auto"
            htmlFor={boxId}
          >
            {detail}
          </label>
        )}
        {/* The field and the note are the same box, so words stay where they
            were as one becomes the other. */}
        {writing !== undefined ? (
          <textarea
            aria-label={`Note on ${item}`}
            autoFocus
            className="mt-1 block field-sizing-content w-full resize-none rounded-md border border-input bg-background px-2 py-1 outline-none placeholder:text-muted-foreground focus-visible:border-ring"
            dir="auto"
            onBlur={notes?.finish}
            onChange={(event) => {
              notes?.set({ item, text: event.target.value });
            }}
            onFocus={({ currentTarget }) => {
              currentTarget.setSelectionRange(
                currentTarget.value.length,
                currentTarget.value.length,
              );
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) {
                return;
              }
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                notes?.finish();
              } else if (event.key === "Escape") {
                event.stopPropagation();
                notes?.set(undefined);
              }
            }}
            placeholder="Add a note"
            rows={1}
            value={writing}
          />
        ) : (
          note && (
            <button
              className="mt-1 block w-full cursor-text border-l-2 border-foreground/20 py-1.25 pr-2.25 pl-1.75 text-left wrap-break-word whitespace-pre-wrap text-foreground disabled:cursor-default"
              dir="auto"
              disabled={notes === undefined}
              onClick={() => {
                notes?.set({ item, text: note });
              }}
              type="button"
            >
              {note}
            </button>
          )
        )}
      </div>
    </li>
  );
}

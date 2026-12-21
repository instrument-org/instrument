import {
  type ComponentProps,
  createContext,
  type ReactNode,
  useContext,
  useId,
  useState,
} from "react";
import { type ExtraProps } from "react-markdown";

import { type ChatId, StoreId } from "@instrument-org/workspace/client";

import {
  useChecklistTicks,
  useTickChecklistItem,
} from "@/client/hooks/use-checklist-ticks";
import { MarkdownChatContext } from "../markdown-chat-context";

/**
 * The task list item a box is in: its words, as its reply wrote them, and the
 * id its box and its label share.
 */
const ItemContext = createContext<{ boxId: string; words: string } | undefined>(
  undefined,
);

type Element = NonNullable<ExtraProps["node"]>;

/** An item's own words, leaving out any list nested in it. */
function itemWords(node: Element | Element["children"][number]): string {
  if (node.type === "text") {
    return node.value;
  }
  if (
    node.type !== "element" ||
    node.tagName === "ul" ||
    node.tagName === "ol"
  ) {
    return "";
  }
  return node.children.map(itemWords).join("");
}

/** A list item, which names itself to a task list box and label inside it. */
export function ChecklistItem({
  children,
  node,
  ...props
}: ComponentProps<"li"> & ExtraProps) {
  const boxId = useId();
  const words =
    node && props.className?.split(" ").includes("task-list-item")
      ? itemWords(node).trim()
      : undefined;
  return (
    <li {...props}>
      {words === undefined ? (
        children
      ) : (
        <ItemContext value={{ boxId, words }}>{children}</ItemContext>
      )}
    </li>
  );
}

/**
 * What a tick on the surrounding item is kept under, or undefined where the
 * item's box is the author's mark and not the person's to tick.
 */
function useTickable() {
  const item = useContext(ItemContext);
  const { assetVersion, chatId, isStreaming } = useContext(MarkdownChatContext);
  // A message's text part names its reply; anything else drawn in a chat
  // (a task's brief, a file) has no reply to keep a tick with.
  const part = StoreId.PartSchema.safeParse(assetVersion);
  return item === undefined ||
    chatId === undefined ||
    !part.success ||
    isStreaming === true
    ? undefined
    : { boxId: item.boxId, chatId, item: item.words, part: part.data };
}

/**
 * A task list's box: one the person ticks in a reply of a chat, kept with the
 * chat across devices; the author's mark anywhere else.
 */
export function ChecklistBox({
  node: _node,
  ...props
}: ComponentProps<"input"> & ExtraProps): ReactNode {
  const tickable = useTickable();
  if (props.type !== "checkbox" || tickable === undefined) {
    return <input {...props} />;
  }
  return <TickableBox {...tickable} written={props.checked === true} />;
}

/** A task list item's words, which tick its box where the person can. */
export function ChecklistLabel({
  children,
}: ComponentProps<"label"> & ExtraProps): ReactNode {
  const tickable = useTickable();
  return tickable === undefined ? (
    children
  ) : (
    <label htmlFor={tickable.boxId}>{children}</label>
  );
}

function TickableBox({
  boxId,
  chatId,
  item,
  part,
  written,
}: {
  boxId: string;
  chatId: ChatId;
  item: string;
  part: StoreId.Part;
  written: boolean;
}) {
  const stored = useChecklistTicks(chatId)?.find(
    (tick) => tick.part === part && tick.item === item,
  )?.checked;
  // Shown at once, and only while the records still hold what it was set
  // over: a tick never flickers back while its write is on its way, and
  // another device's tick after it still shows.
  const [pending, setPending] = useState<{
    checked: boolean;
    over: boolean | undefined;
  }>();
  const tick = useTickChecklistItem({ onError: () => setPending(undefined) });
  const checked =
    pending && pending.over === stored ? pending.checked : (stored ?? written);
  return (
    <input
      aria-label={item}
      checked={checked}
      data-tickable=""
      id={boxId}
      onChange={(event) => {
        const next = event.currentTarget.checked;
        setPending({ checked: next, over: stored });
        tick({ checked: next, id: chatId, item, part, written });
      }}
      type="checkbox"
    />
  );
}

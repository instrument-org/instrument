import {
  type SessionMessageDataPart,
  type UntoldEdits,
} from "@instrument-org/workspace/client";
import { PencilSimpleIcon } from "@phosphor-icons/react/PencilSimple";
import { XIcon } from "@phosphor-icons/react/X";

import { messageCardKey } from "../message-card-sends";
import { Button } from "../ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";

type EditedMessage = SessionMessageDataPart.EditedMessage;

/**
 * One thing the person changed in the chat's replies that the agent has not
 * been told of: a message card edited in place, or a checklist item ticked or
 * unticked. `key` names the change as it stands, so a further one is another.
 */
export type UntoldEdit = { key: string } & (
  | { card: EditedMessage; kind: "card" }
  | {
      kind: "tick";
      tick: SessionMessageDataPart.ChecklistTicksDataPart["items"][number];
    }
);

const cardEditKey = ({
  bcc,
  body,
  card,
  cc,
  from,
  subject,
  to,
}: EditedMessage) =>
  JSON.stringify([messageCardKey(card), from, to, cc, bcc, subject, body]);

/** Each edit the next message is the first to tell of, the cards ahead of the ticks. */
export function editsOf({
  cards,
  ticks,
}: Pick<UntoldEdits, "cards" | "ticks">): UntoldEdit[] {
  return [
    ...cards.map((card) => ({
      card,
      key: cardEditKey(card),
      kind: "card" as const,
    })),
    ...ticks.map((tick) => ({
      key: JSON.stringify([tick.part, tick.item, tick.checked]),
      kind: "tick" as const,
      tick,
    })),
  ];
}

/** What the agent calls each kind of card, as the person reads it. */
const CARD_NAME: Record<EditedMessage["kind"], string> = {
  chat: "message",
  comment: "comment",
  email: "email",
  other: "draft",
  post: "post",
  prompt: "prompt",
  text: "text",
};

/** The edits in a sentence: the first by name, and the rest counted, a checklist's ticks as one. */
export function editsLine(edits: readonly UntoldEdit[]): string {
  const cards = edits.flatMap((edit) =>
    edit.kind === "card" ? [`the ${CARD_NAME[edit.card.kind]}`] : [],
  );
  const [first, second, ...rest] = [
    ...cards,
    ...(edits.length > cards.length ? ["the checklist"] : []),
  ];
  if (second === undefined) {
    return `Includes your edits to ${first ?? "the chat"}`;
  }
  return rest.length === 0 && first !== second
    ? `Includes your edits to ${first ?? ""} and ${second}`
    : `Includes your edits to ${first ?? ""} and ${String(rest.length + 1)} more`;
}

function editLine(edit: UntoldEdit): string {
  if (edit.kind === "tick") {
    return `${edit.tick.checked ? "Checked" : "Unchecked"} “${edit.tick.item}”`;
  }
  const { kind, subject, to } = edit.card;
  const name = CARD_NAME[kind];
  const title = `${name.charAt(0).toUpperCase()}${name.slice(1)}`;
  const who = to?.replace(/\s*<[^>]*>/g, "");
  return who ? `${title} to ${who}` : subject ? `${title}, ${subject}` : title;
}

/** The line at the top of the reply box saying the person's edits go with the message, each listed under the pointer. */
export function EditsGoingAlong({
  edits,
  onLeaveOut,
}: {
  edits: readonly UntoldEdit[];
  onLeaveOut: () => void;
}) {
  return (
    <div className="flex h-5 min-w-0 basis-full items-center gap-1.5 text-[13px] text-muted-foreground">
      <Tooltip>
        <TooltipTrigger asChild>
          <span className="flex min-w-0 items-center gap-1.5" tabIndex={0}>
            <PencilSimpleIcon className="size-3.5 shrink-0" />
            <span className="truncate">{editsLine(edits)}</span>
          </span>
        </TooltipTrigger>
        <TooltipContent align="start">
          <ul>
            {edits.map((edit) => (
              <li className="max-w-80 truncate" key={edit.key}>
                {editLine(edit)}
              </li>
            ))}
          </ul>
        </TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            aria-label="Leave out"
            className="-mr-1 ml-auto size-6 shrink-0"
            onClick={onLeaveOut}
            size="icon-sm"
            variant="ghost-muted"
          >
            <XIcon />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Leave out</TooltipContent>
      </Tooltip>
    </div>
  );
}

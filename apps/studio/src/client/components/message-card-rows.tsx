import { CopyButton } from "@/client/components/copy-button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/client/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/client/components/ui/tooltip";
import { useTimedFlag } from "@/client/hooks/use-timed-flag";
import { cn } from "@/client/lib/utils";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { Fragment, type ReactNode, useState } from "react";

import { ChatBoxIcon } from "./chat-box";
import { WithBlanks } from "./message-blanks";

// An address, in the angle brackets that set it apart from the name before it
// or standing alone.
const NAMED_OR_BARE =
  /\s*<(?<named>[\w.+-]+@[\w-]+(?:\.[\w-]+)+)>|(?<bare>[\w.+-]+@[\w-]+(?:\.[\w-]+)+)/g;

/**
 * One field of a message card, as a mail app heads an email: what it is, then
 * its value, over a rule. `copy` puts a control for the value in its corner
 * while the row is hovered.
 */
export function MailRow({
  children,
  copy,
  end,
  label,
}: {
  children: ReactNode;
  copy?: { label: string; onCopy: () => Promise<void> };
  end?: ReactNode;
  label: string;
}) {
  return (
    <div
      className="group/part relative flex items-start gap-3 border-b border-border/60 py-2.5 text-[15px]/5"
      data-slot="mail-row"
    >
      {/* A pixel down, onto the value's baseline: a field has none to line up on. */}
      <span className="relative top-px w-14 shrink-0 text-sm/5 text-muted-foreground">
        {label}
      </span>{" "}
      <div className="flex min-w-0 flex-1 items-start">{children}</div>
      {copy && <PartCopyButton className="top-2" {...copy} />}
      {end}
    </div>
  );
}

/** A copy control in the corner of a `group/part`, shown while that is hovered. */
export function PartCopyButton({
  className,
  label,
  onCopy,
}: {
  className?: string;
  /** What it copies, as its name: "Copy subject". */
  label: string;
  onCopy: () => Promise<void>;
}) {
  return (
    <CopyButton
      className={cn(
        "absolute top-0 right-0 rounded-sm bg-card p-1 text-muted-foreground opacity-0 shadow-xs ring-1 ring-border group-hover/part:opacity-100 hover:text-foreground focus-visible:opacity-100",
        className,
      )}
      iconSize={13}
      label={label}
      onCopy={onCopy}
    />
  );
}

/**
 * The head of a card for anything but mail: a mark, who or what it is for in
 * bold, and what of the app and account it goes through beside that.
 */
export function LineHead({
  details,
  end,
  icon,
  title,
}: {
  details: ReactNode[];
  end?: ReactNode;
  icon: ReactNode;
  title: ReactNode;
}) {
  const shown = details.filter(Boolean);
  return (
    <div className="mx-4 flex items-start gap-3 border-b border-border/60 py-3">
      <ChatBoxIcon>{icon}</ChatBoxIcon>
      <div className="flex min-w-0 flex-1 flex-wrap items-start gap-x-3 gap-y-0.5 wrap-break-word">
        <div className="flex max-w-full min-w-0 text-[15px]/5 font-semibold">
          {title}
        </div>
        {shown.length > 0 && (
          <div className="flex max-w-full min-w-0 items-start text-sm/5 text-muted-foreground">
            {shown.map((detail, index) => (
              <Fragment key={index}>
                {index > 0 && <span className="mx-1.5 shrink-0">·</span>}
                <div className="flex min-w-0">{detail}</div>
              </Fragment>
            ))}
          </div>
        )}
      </div>
      {end}
    </div>
  );
}

/**
 * People or accounts as written, the names set apart from the addresses. Only
 * an address copies (`copies`): it is the one part the person would paste
 * somewhere. A blank among them is a field while `onFill` is given.
 */
export function NamesAndAddresses({
  copies = false,
  isPlain = false,
  onFill,
  text,
}: {
  copies?: boolean;
  /** In the weight of the words around it, where those already set it apart. */
  isPlain?: boolean;
  onFill?: ((text: string) => void) | undefined;
  text: string;
}) {
  const pieces: ReactNode[] = [];
  let from = 0;
  for (const match of text.matchAll(NAMED_OR_BARE)) {
    // The space the pattern took, back where a line can break after the name.
    pieces.push(
      `${text.slice(from, match.index)}${match.groups?.named ? " " : ""}`,
    );
    from = match.index + match[0].length;
    const address = match.groups?.named ?? match.groups?.bare ?? "";
    // Its own line height would make a line holding both sizes taller.
    const className = match.groups?.named
      ? "text-sm/none font-normal text-muted-foreground"
      : undefined;
    pieces.push(
      copies ? (
        <CopyableAddress
          address={address}
          className={className}
          key={match.index}
        />
      ) : (
        <span className={className} key={match.index}>
          {address}
        </span>
      ),
    );
  }
  pieces.push(text.slice(from));
  return (
    <span className="min-w-0 wrap-break-word" dir="auto">
      {pieces.map((piece, index) =>
        typeof piece === "string" ? (
          <span
            className={cn(
              !isPlain && "font-medium",
              piece.endsWith(" ") && "mr-1",
            )}
            key={`name:${String(index)}`}
          >
            <WithBlanks
              // The whole text is what a filled blank gives back.
              onFill={pieces.length === 1 ? onFill : undefined}
              text={piece}
            />
          </span>
        ) : (
          piece
        ),
      )}
    </span>
  );
}

/** An address that copies when clicked, saying so in its tooltip. */
function CopyableAddress({
  address,
  className,
}: {
  address: string;
  className?: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  const { active: copied, trigger } = useTimedFlag();
  return (
    // A press closes a tooltip, so it is held open while it says the copy
    // happened.
    <Tooltip onOpenChange={setOpen} open={open || copied}>
      <TooltipTrigger asChild>
        <button
          className={cn(
            "text-left decoration-muted-foreground decoration-dotted underline-offset-2 hover:underline",
            className,
          )}
          data-slot="message-address"
          onClick={() => {
            void navigator.clipboard.writeText(address).then(trigger);
          }}
          type="button"
        >
          {address}
        </button>
      </TooltipTrigger>
      <TooltipContent>{copied ? "Copied" : "Copy address"}</TooltipContent>
    </Tooltip>
  );
}

/**
 * The account a message goes from. Where the agent listed several and the card
 * can still change, it is a menu of exactly those, `onPick` taking the one the
 * person chose.
 */
export function AccountName({
  account,
  accounts = [],
  isPlain = false,
  onPick,
}: {
  account: string;
  accounts?: readonly string[] | undefined;
  isPlain?: boolean;
  onPick?: ((account: string) => void) | undefined;
}) {
  if (!onPick || accounts.length < 2) {
    return <NamesAndAddresses isPlain={isPlain} text={account} />;
  }
  return (
    // Not modal, for the same reason as the Send menu.
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          aria-label={`From ${account}`}
          className="-mx-1.5 -my-0.5 flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left hover:bg-foreground/6 data-[state=open]:bg-foreground/8"
          type="button"
        >
          <NamesAndAddresses isPlain={isPlain} text={account} />
          <CaretDownIcon className="size-3 shrink-0 text-muted-foreground" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="bottom">
        {[...new Set([...accounts, account])].map((each) => (
          <DropdownMenuCheckboxItem
            checked={each === account}
            key={each}
            onSelect={() => {
              onPick(each);
            }}
          >
            <NamesAndAddresses text={each} />
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

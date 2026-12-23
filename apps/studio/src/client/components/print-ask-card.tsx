import { displayLocale } from "@/client/lib/display-locale";
import { rpcClient } from "@/client/rpc/client";
import { toast } from "@/client/lib/toast";
import { cn } from "@/client/lib/utils";
import {
  type ChatId,
  type PrintAsk,
  type PrintSettings,
  type SessionMessageDataPart,
} from "@instrument-org/workspace/client";
import { CaretDownIcon } from "@phosphor-icons/react/CaretDown";
import { CheckIcon } from "@phosphor-icons/react/Check";
import { PrinterIcon } from "@phosphor-icons/react/Printer";
import { WarningCircleIcon } from "@phosphor-icons/react/WarningCircle";
import { XCircleIcon } from "@phosphor-icons/react/XCircle";
import { useMutation, useQuery } from "@tanstack/react-query";
import { type ReactNode, useRef, useState } from "react";

import { Button } from "./ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";
import { Input } from "./ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { Spinner } from "./ui/spinner";

/** How often the card looks at the printer while its job prints. */
const PRINTER_LOOK_MS = 3000;

/** The most copies the card offers. */
const MAX_COPIES = 10;

const PAGES_PATTERN = /^\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*$/;

/** The file's name, as the card's title says it. */
function printFileName(file: string): string {
  return file.split(/[\\/]/).pop() ?? file;
}

/** The pages a range picks, 1-based, out of `count`; every page for none. */
function pickedPages(pages: string | undefined, count: number): Set<number> {
  if (!pages) {
    return new Set(Array.from({ length: count }, (_, index) => index + 1));
  }
  const picked = new Set<number>();
  for (const part of pages.split(",")) {
    const [from = 0, to = from] = part.split("-").map(Number);
    for (let page = from; page <= Math.min(to, count); page++) picked.add(page);
  }
  return picked;
}

/** A range as the card writes it: 1–3 with an en dash. */
function pagesLabel(pages: string | undefined): string {
  return pages ? `Pages ${pages.replaceAll("-", "–")}` : "All pages";
}

const SIDES_LABELS: Record<NonNullable<PrintSettings["sides"]>, string> = {
  long: "Two-sided",
  one: "One-sided",
  short: "Two-sided, flip on short edge",
};

/** What a stopped printer needs, as a short title and what happens once it's fixed; undefined for nothing to fix. */
function stuckStatus(
  reasons: readonly string[],
): { note?: string; title: string } | undefined {
  if (reasons.some((reason) => reason.startsWith("media-empty"))) {
    return {
      note: "Printing continues once it’s loaded.",
      title: "Out of paper",
    };
  }
  if (reasons.some((reason) => reason.startsWith("media-jam"))) {
    return {
      note: "Printing continues once it’s cleared.",
      title: "Paper jam",
    };
  }
  if (reasons.some((reason) => reason.startsWith("toner-empty"))) {
    return { title: "Out of toner" };
  }
  if (reasons.some((reason) => reason.startsWith("door-open"))) {
    return { title: "A door is open" };
  }
  return undefined;
}

/** Whether a printer can't take a job now: stopped, offline, or turning jobs away. */
function isOffline(printer: {
  accepting: boolean;
  reasons?: readonly string[];
  state: string;
}): boolean {
  return (
    !printer.accepting ||
    printer.state === "stopped" ||
    (printer.reasons ?? []).some((reason) => reason.startsWith("offline"))
  );
}

/** Picked pages written as a range, 1-3 or 1,3-4; undefined when every page is picked. */
function pagesRange(picked: Set<number>, count: number): string | undefined {
  const pages = [...picked]
    .filter((page) => page <= count)
    .sort((a, b) => a - b);
  if (pages.length === count) return undefined;
  const runs: string[] = [];
  let index = 0;
  while (index < pages.length) {
    const from = pages[index] ?? 0;
    let to = from;
    while (pages[index + 1] === to + 1) {
      to++;
      index++;
    }
    runs.push(from === to ? String(from) : `${from}-${to}`);
    index++;
  }
  return runs.join(",");
}

/** A page count as the card writes it: 4 pages. */
function pageCountLabel(count: number): string {
  return `${count.toLocaleString(displayLocale)} ${count === 1 ? "page" : "pages"}`;
}

/** A copy count as the card writes it: 2 copies. */
function copiesLabel(copies: number): string {
  return `${copies.toLocaleString(displayLocale)} ${copies === 1 ? "copy" : "copies"}`;
}

/** A setting on the card: its value as quiet text with a caret, opening what it can be. */
function SettingButton({
  children,
  disabled,
}: {
  children: string;
  disabled: boolean;
}) {
  return (
    <Button
      className="h-7 gap-1 px-1.5 text-caption font-normal"
      disabled={disabled}
      size="sm"
      variant="ghost"
    >
      {children}
      <CaretDownIcon className="size-3 text-muted-foreground" />
    </Button>
  );
}

/** The dot between the card's settings. */
function SettingsDot() {
  return (
    <span aria-hidden className="text-muted-foreground/50">
      ·
    </span>
  );
}

/**
 * Where the job or the printer stands, drawn as About draws an update's
 * status: a bar over it while a job is out, the icon (the only part in the
 * state's color), a title in full ink with a gray detail after it, a gray
 * note under it, and the one button the state needs at the right.
 */
function PrintStatus({
  action,
  bad = false,
  bar,
  detail,
  icon,
  note,
  title,
}: {
  action?: ReactNode;
  bad?: boolean;
  /** A job is out: `working` while it prints, `waiting` while the printer is stopped. */
  bar?: "waiting" | "working";
  detail?: string;
  icon: ReactNode;
  note?: string;
  title: string;
}) {
  return (
    <div className="mt-3 px-1 text-caption">
      {bar ? (
        <div className="mt-1 mb-2 h-1.5 overflow-hidden rounded-full bg-foreground/8">
          <div
            className={cn(
              "h-full rounded-full",
              bar === "waiting"
                ? "bg-muted-foreground/40"
                : "animate-pulse bg-brand-500 motion-reduce:animate-none",
            )}
          />
        </div>
      ) : null}
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex min-h-8 items-center gap-1.5">
            <span className="flex shrink-0 text-muted-foreground [&_svg]:size-4">
              {icon}
            </span>
            <span className="min-w-0 truncate">
              <span className={cn("font-medium", bad && "text-destructive")}>
                {title}
              </span>
              {detail ? (
                <span className="text-muted-foreground">
                  <span aria-hidden className="px-1">
                    ·
                  </span>
                  {detail}
                </span>
              ) : null}
            </span>
          </div>
          {note ? (
            <p className="-mt-0.5 pl-5.5 text-pretty wrap-anywhere text-muted-foreground">
              {note}
            </p>
          ) : null}
        </div>
        {action}
      </div>
    </div>
  );
}

const warningIcon = (
  <WarningCircleIcon
    className="text-warning-700 dark:text-warning-300"
    weight="fill"
  />
);

/**
 * The card the agent's `instrument printers print` puts up: the printer and
 * its state under the question, a picture of every page as it goes to the
 * printer with a tick to leave a page out, Print naming how many pages go
 * out, and the settings as one line of menus beside Options…, which opens
 * the system Print dialog on the same pages. Only the computer that asked
 * prints, so another folds to where it can be printed. While the job prints
 * the settings give way to one status line with Cancel Printing, which says
 * what the printer reports when it stops.
 */
export function PrintAskCard({
  ask,
  chatId,
  stackControls,
}: {
  ask: PrintAsk;
  chatId: ChatId;
  /** The count of cards waiting and the no to all, when there are several. */
  stackControls: ReactNode;
}) {
  const [settings, setSettings] = useState<PrintSettings>(ask.settings);
  const printing = ask.printing;
  const sent = printing?.settings ?? settings;
  // The agent's paper is its printer's; another printer takes its own default.
  const paper =
    sent.printer === ask.settings.printer ? ask.settings.paper : undefined;
  const preview = useQuery({
    ...rpcClient.workspace.printing.preview.queryOptions({
      input: {
        askId: ask.id,
        ...(sent.fit ? { fit: sent.fit } : {}),
        id: chatId,
        ...(paper ? { paper } : {}),
        printer: sent.printer,
      },
    }),
    enabled: ask.here,
  });
  const printers = useQuery({
    ...rpcClient.workspace.printing.printers.queryOptions(),
    enabled: ask.here && printing === undefined,
  });
  const printerNow = useQuery({
    ...rpcClient.workspace.printing.printer.queryOptions({
      input: { name: sent.printer },
    }),
    enabled: ask.here && printing !== undefined,
    refetchInterval: PRINTER_LOOK_MS,
  });
  const onError = (error: Error) => {
    toast.error("Couldn’t print", { cause: error });
  };
  const answer = useMutation(
    rpcClient.workspace.printing.answer.mutationOptions({ onError }),
  );
  const cancel = useMutation(
    rpcClient.workspace.printing.cancel.mutationOptions({ onError }),
  );
  // What a card waiting on another computer offers in place of the answers,
  // since that computer may never come back to take one.
  const dismiss = useMutation(
    rpcClient.workspace.permissions.dismiss.mutationOptions({ onError }),
  );
  const options = useMutation({
    mutationFn: async () => {
      const { path } = await rpcClient.workspace.printing.pdf.call({
        askId: ask.id,
        id: chatId,
        settings: { ...settings, ...(paper ? { paper } : {}) },
      });
      return rpcClient.utils.printFile.call({ filepath: path });
    },
    onError,
    onSuccess: (printed) => {
      if (printed === "printed") {
        answer.mutate({ askId: ask.id, decision: "in-dialog", id: chatId });
      }
    },
  });
  const busy = answer.isPending || options.isPending || cancel.isPending;
  const printer = preview.data?.printer;
  const label = printer?.label ?? sent.printer.replaceAll("_", " ");
  const offline = printer !== undefined && isOffline(printer);
  const pageCount = preview.data?.pageCount ?? ask.pageCount;
  const picked = pickedPages(sent.pages, pageCount);
  const pickedCount = [...picked].filter((page) => page <= pageCount).length;
  const change = (next: Partial<PrintSettings>) => {
    setSettings((now) => ({ ...now, ...next }));
  };
  const locked = !ask.here || printing !== undefined || busy;
  const jobOffline = printerNow.data ? isOffline(printerNow.data) : false;
  const stuck =
    printing && printerNow.data
      ? jobOffline
        ? {
            note: "Printing continues once it’s back.",
            title: `${printerNow.data.label} is offline`,
          }
        : stuckStatus(printerNow.data.reasons)
      : undefined;
  const printerState = printing
    ? jobOffline
      ? "Offline"
      : (stuck?.title ?? "Printing")
    : printer
      ? offline
        ? "Offline"
        : printer.state === "printing"
          ? "Printing"
          : "Ready"
      : undefined;
  const cancelButton = printing ? (
    <Button
      disabled={printing.job === undefined || cancel.isPending}
      onClick={() => {
        cancel.mutate({ askId: ask.id, id: chatId });
      }}
      size="sm"
    >
      Cancel Printing
    </Button>
  ) : null;
  const status = printing ? (
    stuck ? (
      <PrintStatus
        action={cancelButton}
        bar="waiting"
        icon={warningIcon}
        title={stuck.title}
        {...(stuck.note ? { note: stuck.note } : {})}
      />
    ) : (
      <PrintStatus
        action={cancelButton}
        bar="working"
        detail={`${pageCountLabel(pickedCount)}, ${copiesLabel(sent.copies)}`}
        icon={<Spinner className="size-4" delay={0} />}
        title={printing.job ? "Printing…" : "Sending to the printer…"}
      />
    )
  ) : ask.failed ? (
    <PrintStatus
      bad
      icon={<XCircleIcon className="text-destructive" weight="fill" />}
      note={ask.failed.message}
      title="Couldn’t print"
    />
  ) : offline ? (
    <PrintStatus
      icon={warningIcon}
      note="Turn it on or choose another printer."
      title={`${label} is offline`}
    />
  ) : preview.isError ? (
    <PrintStatus
      icon={warningIcon}
      note={preview.error.message}
      title="Couldn’t show the pages"
    />
  ) : null;
  const togglePage = (page: number) => {
    const next = new Set(picked);
    if (next.has(page)) next.delete(page);
    else next.add(page);
    change({ pages: pagesRange(next, pageCount) });
  };
  return (
    <div
      className={cn(
        "relative animate-in rounded-2xl border border-border bg-card p-3 shadow-xs duration-200 ease-out fade-in-0 fill-mode-both slide-in-from-bottom-2 motion-reduce:animate-none",
      )}
      data-print-ask={ask.id}
    >
      <div className="flex items-start gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-border bg-background">
          <PrinterIcon className="size-4.5 text-muted-foreground" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex min-h-7 items-center justify-between gap-3">
            <p className="min-w-0 truncate text-sm font-medium">
              {`Print “${printFileName(ask.file)}”?`}
            </p>
            {stackControls}
          </div>
          {ask.here ? (
            <div className="-mt-0.5 -ml-1.5 flex min-w-0 items-center gap-1 text-caption text-muted-foreground">
              <DropdownMenu>
                <DropdownMenuTrigger asChild disabled={locked}>
                  <span className="min-w-0">
                    <SettingButton disabled={locked}>{label}</SettingButton>
                  </span>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="min-w-56">
                  <DropdownMenuRadioGroup
                    onValueChange={(name) => {
                      change({ printer: name, sides: undefined });
                    }}
                    value={settings.printer}
                  >
                    {(printers.data ?? []).map((each) => (
                      <DropdownMenuRadioItem key={each.name} value={each.name}>
                        <span className="flex-1">{each.label}</span>
                        <span className="text-xs text-muted-foreground">
                          {isOffline(each)
                            ? "Offline"
                            : each.state === "printing"
                              ? "Printing"
                              : "Ready"}
                        </span>
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
              {printerState ? (
                <>
                  <span aria-hidden>·</span>
                  <span className="shrink-0">{printerState}</span>
                </>
              ) : null}
            </div>
          ) : (
            <p className="text-caption text-muted-foreground">
              {`You can print this on ${ask.computer}.`}
            </p>
          )}
        </div>
        {ask.here ? null : (
          <Button
            className="self-center"
            disabled={dismiss.isPending}
            onClick={() => {
              dismiss.mutate({ askId: ask.id, id: chatId });
            }}
            size="sm"
            variant="ghost-muted"
          >
            Dismiss
          </Button>
        )}
      </div>
      {ask.here ? (
        <div
          className={cn(
            "mt-3 rounded-xl bg-muted/50",
            printing && "opacity-70",
          )}
        >
          <div className="flex items-end gap-3 overflow-x-auto scroll-fade-x px-3 pt-3 pb-2">
            {preview.data
              ? preview.data.pages.map((page, index) => {
                  const number = index + 1;
                  const prints = picked.has(number);
                  return (
                    <figure
                      className="flex shrink-0 flex-col items-center gap-1"
                      key={page.picture}
                    >
                      <span className="relative">
                        <img
                          alt={`Page ${number}`}
                          className={cn(
                            "h-34 w-auto rounded-[3px] bg-white shadow-xs ring-1 ring-black/10",
                            !prints && "opacity-35",
                          )}
                          src={page.picture}
                        />
                        {printing ? null : (
                          <button
                            aria-label={`Print page ${number}`}
                            aria-pressed={prints}
                            className={cn(
                              "absolute top-1.5 right-1.5 grid size-4.5 place-items-center rounded-full disabled:opacity-60",
                              prints
                                ? "bg-brand-600 text-white"
                                : "bg-white ring-1 ring-black/25",
                            )}
                            // The last page left can't be left out too.
                            disabled={busy || (prints && pickedCount === 1)}
                            onClick={() => {
                              togglePage(number);
                            }}
                            type="button"
                          >
                            {prints ? (
                              <CheckIcon className="size-2.5" weight="bold" />
                            ) : null}
                          </button>
                        )}
                      </span>
                      <figcaption className="text-[11px] text-muted-foreground tabular-nums">
                        {number.toLocaleString(displayLocale)}
                      </figcaption>
                    </figure>
                  );
                })
              : Array.from(
                  { length: Math.min(ask.pageCount, 3) || 1 },
                  (_, index) => (
                    <div
                      className="h-34 w-[105px] shrink-0 animate-pulse rounded-[3px] bg-background ring-1 ring-black/5"
                      key={index}
                    />
                  ),
                )}
            {preview.data &&
            preview.data.pageCount > preview.data.pages.length ? (
              <p className="shrink-0 self-center text-[13px] text-muted-foreground">
                {`${(preview.data.pageCount - preview.data.pages.length).toLocaleString(displayLocale)} more pages`}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
      {status}
      {ask.here && !printing ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button
            disabled={offline || busy || preview.isPending}
            onClick={() => {
              answer.mutate({
                askId: ask.id,
                decision: "print",
                id: chatId,
                settings: {
                  ...settings,
                  ...(paper ? { paper } : { paper: undefined }),
                },
              });
            }}
            size="sm"
            variant="brand"
          >
            {`Print ${pageCountLabel(pickedCount)}`}
          </Button>
          <Button
            disabled={busy}
            onClick={() => {
              answer.mutate({
                askId: ask.id,
                decision: "declined",
                id: chatId,
              });
            }}
            size="sm"
            variant="ghost-muted"
          >
            Don’t print
          </Button>
          <div className="ml-auto flex flex-wrap items-center gap-0.5">
            <PagesSetting
              disabled={locked}
              onChange={(pages) => {
                change({ pages });
              }}
              pages={sent.pages}
            />
            <SettingsDot />
            <DropdownMenu>
              <DropdownMenuTrigger asChild disabled={locked}>
                <span>
                  <SettingButton disabled={locked}>
                    {copiesLabel(sent.copies)}
                  </SettingButton>
                </span>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuRadioGroup
                  onValueChange={(copies) => {
                    change({ copies: Number(copies) });
                  }}
                  value={String(settings.copies)}
                >
                  {Array.from({ length: MAX_COPIES }, (_, index) => (
                    <DropdownMenuRadioItem
                      key={index}
                      value={String(index + 1)}
                    >
                      {copiesLabel(index + 1)}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            {printer && printer.sides.length > 1 ? (
              <>
                <SettingsDot />
                <DropdownMenu>
                  <DropdownMenuTrigger asChild disabled={locked}>
                    <span>
                      <SettingButton disabled={locked}>
                        {sent.sides
                          ? SIDES_LABELS[sent.sides]
                          : "Printer’s default sides"}
                      </SettingButton>
                    </span>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuRadioGroup
                      onValueChange={(sides) => {
                        if (
                          sides === "one" ||
                          sides === "long" ||
                          sides === "short"
                        ) {
                          change({ sides });
                        }
                      }}
                      value={settings.sides ?? ""}
                    >
                      {printer.sides.flatMap((sides) =>
                        sides === "one" || sides === "long" || sides === "short"
                          ? [
                              <DropdownMenuRadioItem key={sides} value={sides}>
                                {SIDES_LABELS[sides]}
                              </DropdownMenuRadioItem>,
                            ]
                          : [],
                      )}
                    </DropdownMenuRadioGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
            ) : null}
            <SettingsDot />
            <Button
              className="h-7 px-1.5 text-caption font-normal"
              disabled={busy}
              onClick={() => {
                options.mutate();
              }}
              size="sm"
              variant="ghost-muted"
            >
              Options…
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** The pages setting: all pages, or a range typed as 1-3 or 1,3-4. */
function PagesSetting({
  disabled,
  onChange,
  pages,
}: {
  disabled: boolean;
  onChange: (pages: string | undefined) => void;
  pages: string | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState(pages ?? "");
  const field = useRef<HTMLInputElement>(null);
  const range = typed.replaceAll(/\s|–/g, (match) =>
    match === "–" ? "-" : "",
  );
  const valid = range === "" || PAGES_PATTERN.test(range);
  return (
    <Popover
      onOpenChange={(next) => {
        // The ticks on the pages change the range while the field is closed.
        if (next) setTyped(pages ?? "");
        setOpen(next);
      }}
      open={open}
    >
      <PopoverTrigger asChild disabled={disabled}>
        <span>
          <SettingButton disabled={disabled}>{pagesLabel(pages)}</SettingButton>
        </span>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-56 p-2"
        onOpenAutoFocus={(event) => {
          // The field, so what is typed goes in it rather than the reply box.
          event.preventDefault();
          field.current?.select();
        }}
      >
        <div className="flex flex-col gap-2">
          <Input
            aria-invalid={!valid || undefined}
            aria-label="Pages"
            onChange={(event) => {
              setTyped(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) {
                return;
              }
              if (event.key === "Enter" && valid) {
                event.preventDefault();
                onChange(range === "" ? undefined : range);
                setOpen(false);
              }
            }}
            placeholder="All pages"
            ref={field}
            value={typed}
          />
          <p className="text-xs text-muted-foreground">
            {valid ? "Such as 1–3 or 1, 4" : "Type pages as 1–3 or 1, 4"}
          </p>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** The line a print card folds to once it is answered, among the turn's rows. */
export function PrintAnswerNote({
  data,
}: {
  data: SessionMessageDataPart.PrintAnswerDataPart;
}) {
  const name = `“${printFileName(data.file)}”`;
  const line = {
    canceled: `Printing ${name} was canceled.`,
    declined: `You chose not to print ${name}.`,
    failed: `Couldn’t print ${name}${data.message ? `: ${data.message}` : ""}.`,
    "in-dialog": `You printed ${name} from the Print dialog.`,
    interrupted: `Printing ${name} was interrupted. It may have printed.`,
    printed: `Printed ${name}`,
  }[data.result];
  return (
    <p className="flex min-h-7 min-w-0 items-center gap-2 text-sm text-muted-foreground">
      <span className="flex size-5 shrink-0 items-center justify-center">
        <PrinterIcon className="size-3.5" />
      </span>
      <span className="min-w-0 truncate">
        {line}
        {data.result === "printed" && data.settings
          ? ` · ${data.settings}`
          : ""}
      </span>
    </p>
  );
}

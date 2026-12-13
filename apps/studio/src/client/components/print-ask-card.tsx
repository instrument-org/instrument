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
import { PrinterIcon } from "@phosphor-icons/react/Printer";
import { WarningIcon } from "@phosphor-icons/react/Warning";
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

/** What a printer's state reasons say a person can fix, in a sentence; undefined for none. */
function stuckLine(
  label: string,
  reasons: readonly string[],
): string | undefined {
  if (reasons.some((reason) => reason.startsWith("media-empty"))) {
    return `${label} is out of paper. Printing continues once it’s loaded.`;
  }
  if (reasons.some((reason) => reason.startsWith("media-jam"))) {
    return `${label} has a paper jam. Printing continues once it’s cleared.`;
  }
  if (reasons.some((reason) => reason.startsWith("toner-empty"))) {
    return `${label} is out of toner.`;
  }
  if (reasons.some((reason) => reason.startsWith("door-open"))) {
    return `${label} has a door open.`;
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

/** A setting on the card: a small button that opens what it can be. */
function SettingButton({
  children,
  disabled,
  icon,
  warn = false,
}: {
  children: string;
  disabled: boolean;
  icon?: ReactNode;
  warn?: boolean;
}) {
  return (
    <Button
      className={cn(
        "h-7 gap-1.5 px-2.5 text-[13px] font-normal",
        warn &&
          "border-warning-300 text-warning-700 dark:border-warning-700 dark:text-warning-300",
      )}
      disabled={disabled}
      size="sm"
      variant="outline"
    >
      {icon}
      {children}
      <CaretDownIcon className="size-3 text-muted-foreground" />
    </Button>
  );
}

/**
 * The card the agent's `instrument printers print` puts up: a picture of
 * every page as it goes to the printer, the pages the settings leave out
 * dimmed, the settings to change in place, and Print, Don’t print and
 * Options…, which opens the system Print dialog on the same pages. Only the
 * computer that asked prints, so another shows where it can be printed.
 * While the job prints the card says so, with Cancel Printing, and what
 * the printer reports when it stops.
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
  const change = (next: Partial<PrintSettings>) => {
    setSettings((now) => ({ ...now, ...next }));
  };
  const stuck =
    printing && printerNow.data
      ? isOffline(printerNow.data)
        ? `${printerNow.data.label} is offline. Printing continues once it’s back.`
        : stuckLine(printerNow.data.label, printerNow.data.reasons)
      : undefined;
  const status = printing ? (
    stuck ? (
      <p className="mt-2.5 flex items-center gap-2 text-[13px] text-warning-700 dark:text-warning-300">
        <WarningIcon className="size-3.5" />
        {stuck}
      </p>
    ) : (
      <p className="mt-2.5 flex items-center gap-2 text-[13px] text-muted-foreground">
        <Spinner className="size-3.5" delay={0} />
        {printing.job ? "Printing…" : "Sending to the printer…"}
      </p>
    )
  ) : ask.failed ? (
    <p className="mt-2.5 text-[13px] text-warning-700 dark:text-warning-300">
      {`Couldn’t print: ${ask.failed.message}`}
    </p>
  ) : offline ? (
    <p className="mt-2.5 text-[13px] text-warning-700 dark:text-warning-300">
      {`${label} is offline. Turn it on or choose another printer.`}
    </p>
  ) : preview.isError ? (
    <p className="mt-2.5 text-[13px] text-warning-700 dark:text-warning-300">
      {`Couldn’t show the pages: ${preview.error.message}`}
    </p>
  ) : null;
  const locked = !ask.here || printing !== undefined || busy;
  return (
    <div
      className={cn(
        "relative animate-in rounded-2xl border border-border bg-card p-3 shadow-xs duration-200 ease-out fade-in-0 fill-mode-both slide-in-from-bottom-2 motion-reduce:animate-none",
      )}
      data-print-ask={ask.id}
    >
      <div className="flex min-h-7 items-center justify-between gap-3">
        <p className="min-w-0 truncate text-sm font-medium">
          {`Print “${printFileName(ask.file)}”?`}
        </p>
        {stackControls}
      </div>
      {ask.here ? null : (
        <p className="text-[13px] text-muted-foreground">
          {`You can print this on ${ask.computer}.`}
        </p>
      )}
      {ask.here ? (
        <div className="mt-2.5 rounded-xl bg-muted/50">
          <div className="flex items-end gap-3 overflow-x-auto scroll-fade-x px-3 pt-3 pb-2">
            {preview.data
              ? preview.data.pages.map((page, index) => {
                  const prints = picked.has(index + 1);
                  return (
                    <figure
                      className="flex shrink-0 flex-col items-center gap-1"
                      key={page.picture}
                    >
                      <img
                        alt={`Page ${index + 1}`}
                        className={cn(
                          "h-28 w-auto rounded-[3px] bg-white shadow-xs ring-1 ring-black/10",
                          !prints && "opacity-35",
                        )}
                        src={page.picture}
                      />
                      <figcaption className="text-[11px] text-muted-foreground">
                        {prints ? `Page ${index + 1}` : "Not printed"}
                      </figcaption>
                    </figure>
                  );
                })
              : Array.from(
                  { length: Math.min(ask.pageCount, 3) || 1 },
                  (_, index) => (
                    <div
                      className="h-28 w-[87px] shrink-0 animate-pulse rounded-[3px] bg-background ring-1 ring-black/5"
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
      <div
        className={cn(
          "mt-2.5 flex flex-wrap items-center gap-1.5",
          printing && "opacity-60",
        )}
      >
        <DropdownMenu>
          <DropdownMenuTrigger asChild disabled={locked}>
            <span>
              <SettingButton
                disabled={locked}
                icon={
                  <PrinterIcon className="size-3.5 text-muted-foreground" />
                }
                warn={offline}
              >
                {offline ? `${label} · offline` : label}
              </SettingButton>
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
        <PagesSetting
          disabled={locked}
          onChange={(pages) => {
            change({ pages });
          }}
          pages={sent.pages}
        />
        <DropdownMenu>
          <DropdownMenuTrigger asChild disabled={locked}>
            <span>
              <SettingButton disabled={locked}>
                {`${sent.copies} ${sent.copies === 1 ? "copy" : "copies"}`}
              </SettingButton>
            </span>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuRadioGroup
              onValueChange={(copies) => {
                change({ copies: Number(copies) });
              }}
              value={String(settings.copies)}
            >
              {Array.from({ length: MAX_COPIES }, (_, index) => (
                <DropdownMenuRadioItem key={index} value={String(index + 1)}>
                  {`${index + 1} ${index === 0 ? "copy" : "copies"}`}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        {printer && printer.sides.length > 1 ? (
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
            <DropdownMenuContent align="start">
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
        ) : null}
      </div>
      {status}
      <div className="mt-3 flex items-center gap-2">
        {printing ? (
          <Button
            className="text-muted-foreground"
            disabled={printing.job === undefined || cancel.isPending}
            onClick={() => {
              cancel.mutate({ askId: ask.id, id: chatId });
            }}
            size="sm"
            variant="ghost"
          >
            Cancel Printing
          </Button>
        ) : (
          <>
            <Button
              disabled={!ask.here || offline || busy || preview.isPending}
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
              Print
            </Button>
            {ask.here ? (
              <Button
                className="text-muted-foreground"
                disabled={busy}
                onClick={() => {
                  answer.mutate({
                    askId: ask.id,
                    decision: "declined",
                    id: chatId,
                  });
                }}
                size="sm"
                variant="ghost"
              >
                Don’t print
              </Button>
            ) : (
              <Button
                className="text-muted-foreground"
                disabled={dismiss.isPending}
                onClick={() => {
                  dismiss.mutate({ askId: ask.id, id: chatId });
                }}
                size="sm"
                variant="ghost"
              >
                Dismiss
              </Button>
            )}
            {ask.here ? (
              <Button
                className="ml-auto"
                disabled={busy}
                onClick={() => {
                  options.mutate();
                }}
                size="sm"
                variant="ghost"
              >
                Options…
              </Button>
            ) : null}
          </>
        )}
      </div>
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
    <Popover onOpenChange={setOpen} open={open}>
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

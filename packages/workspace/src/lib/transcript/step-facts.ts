import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { type SessionMessagePart } from "../../schemas/session/message-part";
import { StoreId } from "../../schemas/store-id";
import { type ChatId } from "../../schemas/chat-id";
import { ChatWrites } from "../chat-writes";
import { getWorkspaceConfig } from "../workspace-config";
import { type FileTouch } from "./file-changes";
import { addImageModels } from "./image-models";
import { withoutWww } from "@instrument-org/shared";
import { noop } from "radashi";
import { z } from "zod";

type StepFacts = SessionMessageDataPart.StepFactsDataPart;
type AppRow = StepFacts["apps"][number];

/** How often a running call's facts are sent on, however fast its script goes. */
const WRITE_EVERY_MS = 250;
/** Rows one call keeps; a pathological script's further ones are dropped. */
const MAX_APP_ROWS = 32;

/**
 * Fewer changed files than this are a script and its notes, not the work a
 * `counts` label is about.
 */
const MIN_FILES_COUNTED = 5;

/** A label's last word when what it counts is reading. */
const READ_WORDS =
  /\b(?:checked|fetched|found|listed|loaded|looked|read|reviewed|scanned|searched)$/i;

interface Ledger {
  apps: Map<string, AppRow>;
  chatId: ChatId;
  createdAt: Date;
  files: FileTouch[];
  hosts: Set<string>;
  imageModels: SessionMessageDataPart.ImageModelCount[];
  label: string | undefined;
  messageId: StoreId.Message;
  moreFiles: number | undefined;
  page: StepFacts["page"];
  partId: StoreId.Part;
  sessionId: StoreId.Session;
  step: StoreId.Part;
  timer: ReturnType<typeof setTimeout> | undefined;
  /** Resolves once the call's facts are settled and their write has landed or failed. */
  written: Promise<void>;
  markWritten: (landed: Promise<void> | undefined) => void;
}

/**
 * Keyed by the shell call's part, which every capability call it makes already
 * knows, so a script's calls count from any process and after the call has
 * moved to the background.
 */
const ledgers = new Map<StoreId.Part, Ledger>();

/** Starts keeping what a shell call does. */
export function openStepFacts({
  chatId,
  label,
  messageId,
  sessionId,
  step,
}: {
  chatId: ChatId;
  /** What the agent said each thing it works through counts as, for `counts`. */
  label: string | undefined;
  messageId: StoreId.Message;
  sessionId: StoreId.Session;
  step: StoreId.Part;
}): void {
  let markWritten: Ledger["markWritten"] = noop;
  const written = new Promise<void>((resolve) => {
    markWritten = resolve;
  });
  ledgers.set(step, {
    apps: new Map(),
    chatId,
    createdAt: new Date(),
    files: [],
    hosts: new Set(),
    imageModels: [],
    label: label?.trim() || undefined,
    markWritten,
    messageId,
    moreFiles: undefined,
    page: undefined,
    partId: StoreId.newPartId(),
    sessionId,
    step,
    timer: undefined,
    written,
  });
}

export function recordAppCall(
  step: StoreId.Part,
  {
    app,
    failed,
    ms,
    tool,
  }: { app: string; failed: boolean; ms: number; tool: string },
): void {
  const ledger = ledgers.get(step);
  if (!ledger) {
    return;
  }
  const key = `${app}\0${tool}`;
  const row = ledger.apps.get(key);
  if (row) {
    row.calls += 1;
    row.failed += failed ? 1 : 0;
    row.ms += ms;
  } else if (ledger.apps.size < MAX_APP_ROWS) {
    ledger.apps.set(key, { app, calls: 1, failed: failed ? 1 : 0, ms, tool });
  }
  soon(ledger);
}

/**
 * What a shell call has already changed through its apps: each tool that is
 * not known to only read, with how many of its calls went through.
 */
export function appChangesMade(
  step: StoreId.Part,
): { app: string; calls: number; tool: string }[] {
  return [...(ledgers.get(step)?.apps.values() ?? [])]
    .map(({ app, calls, failed, tool }) => ({
      app,
      calls: calls - failed,
      tool,
    }))
    .filter((row) => row.calls > 0 && !onlyReads(row));
}

/** Images a script's call made, by the model that made them. */
export function recordImagesMade(
  step: StoreId.Part,
  made: SessionMessageDataPart.ImageModelCount,
): void {
  const ledger = ledgers.get(step);
  if (!ledger) {
    return;
  }
  ledger.imageModels = addImageModels(ledger.imageModels, [made]);
  soon(ledger);
}

/**
 * A browser command of the call's starting on a page, as the browser bridge
 * dispatches it: whether it changes what the page shows, and where it goes.
 * Written at once, so the call's page card is up while the command runs.
 */
export function recordStepPage(
  step: StoreId.Part,
  command: { changesPage: boolean; url: string | undefined },
): void {
  const ledger = ledgers.get(step);
  if (!ledger) {
    return;
  }
  const before = ledger.page;
  const url = command.url ?? before?.url;
  const page = {
    changesPage: command.changesPage || before?.changesPage === true,
    ...(url !== undefined && { url }),
  };
  if (before?.changesPage === page.changesPage && before.url === page.url) {
    return;
  }
  ledger.page = page;
  clearTimeout(ledger.timer);
  ledger.timer = undefined;
  void write(ledger, false);
}

/** The pages each session's tabs were last seen on. */
const pagesSeen = new Map<StoreId.Session, Set<string>>();

/**
 * The sites a call's browser commands reached: the pages among its session's
 * tabs that this call moved to. A task holding eight tabs is not on all eight
 * sites at every step.
 */
export function recordStepPages(
  step: StoreId.Part,
  sessionId: StoreId.Session,
  urls: readonly string[],
) {
  const seen = pagesSeen.get(sessionId) ?? new Set<string>();
  pagesSeen.set(sessionId, new Set(urls));
  const ledger = ledgers.get(step);
  if (!ledger) {
    return;
  }
  const before = ledger.hosts.size;
  for (const url of urls) {
    const host = seen.has(url) ? undefined : hostOf(url);
    if (host) {
      ledger.hosts.add(host);
    }
  }
  if (ledger.hosts.size !== before) {
    soon(ledger);
  }
}

function hostOf(url: string): string | undefined {
  try {
    const { hostname, protocol } = new URL(url);
    return protocol === "http:" || protocol === "https:"
      ? withoutWww(hostname)
      : undefined;
  } catch {
    return undefined;
  }
}

/** Ends what a call's facts can still gain, and writes them. */
export function settleStepFacts(
  step: StoreId.Part,
  {
    files,
    moreFiles,
  }: { files?: readonly FileTouch[]; moreFiles?: number } = {},
): void {
  const ledger = ledgers.get(step);
  if (!ledger) {
    return;
  }
  clearTimeout(ledger.timer);
  ledgers.delete(step);
  ledger.files = [...(files ?? [])];
  ledger.moreFiles = moreFiles;
  ledger.markWritten(write(ledger, true));
}

/**
 * Resolves once the facts of every shell call open now are settled and
 * written, for the quit to wait on before it disposes the records: a call
 * the quit's stop of the shell ended settles its facts only once that end
 * reaches it, after the stop.
 */
export async function stepFactsWritten(): Promise<void> {
  await Promise.all([...ledgers.values()].map(({ written }) => written));
}

function soon(ledger: Ledger) {
  ledger.timer ??= setTimeout(() => {
    ledger.timer = undefined;
    if (ledgers.get(ledger.step) === ledger) {
      void write(ledger, false);
    }
  }, WRITE_EVERY_MS);
  ledger.timer.unref();
}

function write(ledger: Ledger, settled: boolean): Promise<void> | undefined {
  const apps = [...ledger.apps.values()].map((row) => ({ ...row }));
  const hosts = [...ledger.hosts];
  const counts = countedAs(ledger.label, apps, ledger.files);
  const imageModels = ledger.imageModels.map((each) => ({ ...each }));
  const page = ledger.page && { ...ledger.page };
  // Most shell calls did nothing to report, and write no record to say so.
  if (
    page === undefined &&
    apps.length === 0 &&
    hosts.length === 0 &&
    counts.length === 0 &&
    ledger.files.length === 0 &&
    imageModels.length === 0
  ) {
    return;
  }
  const part: SessionMessagePart.DataPart = {
    data: {
      apps,
      counts,
      files: ledger.files,
      hosts,
      ...(imageModels.length > 0 && { imageModels }),
      ...(ledger.moreFiles !== undefined && { moreFiles: ledger.moreFiles }),
      ...(page && { page }),
      settled,
      step: ledger.step,
    },
    metadata: {
      createdAt: ledger.createdAt,
      id: ledger.partId,
      messageId: ledger.messageId,
      sessionId: ledger.sessionId,
    },
    type: "data-stepFacts",
  };
  return ChatWrites.savePart(part, ledger.chatId).match(
    () => undefined,
    (error) => {
      getWorkspaceConfig().captureException(error);
    },
  );
}

const readOnlyTools = new Map<string, Set<string>>();

/** Whether an app's tools still need listing for which of them only read. */
export function knowsReadOnlyTools(app: string): boolean {
  return readOnlyTools.has(app);
}

export function noteReadOnlyTools(app: string, tools: readonly string[]): void {
  readOnlyTools.set(app, new Set(tools));
}

/** Whether a call only read: a server's own mark, or a GET. */
export function onlyReads({
  app,
  tool,
}: {
  app: string;
  tool: string;
}): boolean {
  return tool === "GET" || (readOnlyTools.get(app)?.has(tool) ?? false);
}

/**
 * What a call's `counts` label comes to, from what it really did. The number
 * is never the agent's. It draws only where one tool's calls can stand for
 * the label: the one tool that changes something, the busiest read for a
 * label about reading, or with no app call the files it changed. A label
 * nothing backs draws nothing.
 */
export function countedAs(
  label: string | undefined,
  apps: readonly AppRow[],
  files: readonly FileTouch[],
): StepFacts["counts"] {
  if (label === undefined) {
    return [];
  }
  const done = (rows: readonly AppRow[]) =>
    Math.max(0, ...rows.map((row) => row.calls - row.failed));
  const writes = apps.filter((row) => !onlyReads(row));
  const changed = files.filter((file) => file.change !== "read").length;
  let count = 0;
  if (writes.length === 1) {
    count = done(writes);
  } else if (writes.length === 0 && apps.length > 0) {
    count = READ_WORDS.test(label) ? done(apps) : 0;
  } else if (apps.length === 0 && changed >= MIN_FILES_COUNTED) {
    count = changed;
  }
  return count > 0 ? [{ count, label }] : [];
}

/** What of `images.generate`'s output says what it made. */
const ImagesGenerated = z.object({
  images: z.array(z.unknown()),
  model: z.string(),
});

/**
 * The images an `images.generate` call's output says it made, by the model
 * that made them; none for any other capability.
 */
export function imagesMadeOf(
  capability: string,
  output: unknown,
): SessionMessageDataPart.ImageModelCount | undefined {
  if (capability !== "images.generate") {
    return undefined;
  }
  const parsed = ImagesGenerated.safeParse(output);
  return parsed.success && parsed.data.images.length > 0
    ? { count: parsed.data.images.length, model: parsed.data.model }
    : undefined;
}

/** Which app call a capability's input is, for the two that reach an app. */
export function appCallOf(
  capability: string,
  input: Readonly<Record<string, unknown>>,
): undefined | { app: string; tool: string } {
  const { app, method, tool } = input;
  if (typeof app !== "string") {
    return undefined;
  }
  if (capability === "apps.call" && typeof tool === "string") {
    return { app, tool };
  }
  if (capability === "apps.request" && typeof method === "string") {
    return { app, tool: method };
  }
  return undefined;
}

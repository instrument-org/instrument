import { type ChatMessageSent } from "../../schemas/chat-message-sent";
import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { type SessionMessagePart } from "../../schemas/session/message-part";
import { StoreId } from "../../schemas/store-id";
import { type ChatId } from "../../schemas/chat-id";
import { ChatWrites } from "../chat-writes";
import { report } from "../reporter";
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

interface Ledger {
  apps: Map<string, AppRow>;
  chatId: ChatId;
  chatMessagesSent: ChatMessageSent[];
  createdAt: Date;
  files: FileTouch[];
  hosts: Set<string>;
  imageModels: SessionMessageDataPart.ImageModelCount[];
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
  messageId,
  sessionId,
  step,
}: {
  chatId: ChatId;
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
    chatMessagesSent: [],
    createdAt: new Date(),
    files: [],
    hosts: new Set(),
    imageModels: [],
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
 * A message the call sent to another chat that its output will not hold.
 * Recorded as it is sent, since the other chat has it from then on and a
 * command in the background can run for hours more.
 */
export function recordStepMessageSent(
  step: StoreId.Part,
  message: ChatMessageSent,
): void {
  const ledger = ledgers.get(step);
  if (!ledger) {
    return;
  }
  ledger.chatMessagesSent.push(message);
  clearTimeout(ledger.timer);
  ledger.timer = undefined;
  void write(ledger, "recorded");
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
  void write(ledger, "held");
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
  ledger.markWritten(write(ledger, "settled"));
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
      void write(ledger, "held");
    }
  }, WRITE_EVERY_MS);
  ledger.timer.unref();
}

/**
 * Sends a call's facts on: `held` in the turn's memory while the call runs,
 * `recorded` in the chat's log while it does, or `settled` there for good.
 */
function write(
  ledger: Ledger,
  as: "held" | "recorded" | "settled",
): Promise<void> | undefined {
  const apps = [...ledger.apps.values()].map((row) => ({ ...row }));
  const chatMessagesSent = [...ledger.chatMessagesSent];
  const hosts = [...ledger.hosts];
  const imageModels = ledger.imageModels.map((each) => ({ ...each }));
  const page = ledger.page && { ...ledger.page };
  // Most shell calls did nothing to report, and write no record to say so.
  if (
    page === undefined &&
    apps.length === 0 &&
    chatMessagesSent.length === 0 &&
    hosts.length === 0 &&
    ledger.files.length === 0 &&
    imageModels.length === 0
  ) {
    return;
  }
  const part: SessionMessagePart.DataPart = {
    data: {
      apps,
      ...(chatMessagesSent.length > 0 && { chatMessagesSent }),
      counts: [],
      files: ledger.files,
      hosts,
      ...(imageModels.length > 0 && { imageModels }),
      ...(ledger.moreFiles !== undefined && { moreFiles: ledger.moreFiles }),
      ...(page && { page }),
      settled: as === "settled",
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
  const save =
    as === "recorded" ? ChatWrites.savePartSoFar : ChatWrites.savePart;
  return save(part, ledger.chatId).match(
    () => undefined,
    (error) => {
      report(error);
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

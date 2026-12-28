import { createMemoryAppsConfig } from "../../lib/apps/memory-config";
import { AIGatewayModelURI } from "@instrument-org/ai-gateway";
import { call } from "@orpc/server";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { setChatModel } from "../../lib/chat-settings";
import { changeAsk, recordPrint, thisDevice } from "../../lib/chat/asks";
import { driveAsks } from "../../lib/chat/drive-asks";
import { openAsks } from "../../lib/chat/open-asks";
import { canonicalizeThroughMissing } from "../../lib/host-path";
import { sessionOfChat } from "../../lib/record-folders";
import { workDir } from "../../lib/work-dir";
import { getWorkspaceConfig } from "../../lib/workspace-config";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { printing } from "./printing";
import {
  recordingWorkspace,
  type WorkspaceCall,
} from "../../test/helpers/recording-workspace";
import { usePlaces } from "../../test/helpers/use-places";
import { createMockServices } from "../../test/helpers/mock-services";
import { createStubBrowserConfig } from "../../test/helpers/stub-browser-config";
import { NO_MODELS } from "../../test/helpers/no-models";

const browser = createStubBrowserConfig();

const apps = createMemoryAppsConfig();

// What the printer does with a job, which a test sets: no paper is sent.
const printer = vi.hoisted(() => ({
  sendFails: undefined as string | undefined,
  sent: [] as { copies: number; pages?: string; sides?: string }[],
}));
vi.mock(import("../../lib/printing/print-job"), async (importOriginal) => ({
  ...(await importOriginal()),
  jobDone: () => Promise.resolve({ result: "printed" as const }),
  sendPrint: (_chatId, _askId, _file, settings) => {
    if (printer.sendFails) {
      return Promise.reject(new Error(printer.sendFails));
    }
    printer.sent.push(settings);
    return Promise.resolve({
      id: "Office_Laser-12",
      line: "Office Laser · Letter · 1 copy · two-sided (long edge) · true size",
      printerLabel: "Office Laser",
    });
  },
}));

vi.mock(import("@instrument-org/ai-gateway"), async (importOriginal) => ({
  ...(await importOriginal()),
  fetchModel: () => Promise.resolve({ ok: true, value: {} } as never),
}));

beforeEach(() => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "printing-route-"));
  usePlaces({
    rootDir: WorkspaceDirSchema.parse(rootDir),
    workspaceMachineDir: AbsolutePathSchema.parse(`${rootDir}-machine`),
  });
  printer.sendFails = undefined;
  printer.sent = [];
});

/**
 * How long a test waits for an answered card to be carried out: several record
 * writes one after another, which take over a second on Windows CI's disk.
 */
const CARRIED_OUT = { timeout: 4000 };

describe("the print card", () => {
  const sent: WorkspaceCall[] = [];
  const context = () => ({
    hasStarted: true,
    services: createMockServices({
      models: NO_MODELS,
      browser,
      tabHost: {},
      apps,
      printing: undefined,
      workspace: recordingWorkspace({
        onCall: (event) => {
          sent.push(event);
        },
      }),
    }),
    workspaceConfig: getWorkspaceConfig(),
    // A wake asks only `addMessage`, which hands a session its note.
    workspaceRef: recordingWorkspace({
      onCall: (event) => {
        sent.push(event);
      },
    }),
  });

  /** The print answers the chat's session was woken with since the `before`th event. */
  function printAnswersSince(before: number) {
    return sent
      .slice(before)
      .filter((event) => event.type === "addMessage")
      .flatMap((event) =>
        (event.value.message?.parts ?? []).flatMap((part) =>
          part.type === "data-printAnswer" ? [part.data] : [],
        ),
      );
  }

  async function chatWithCard() {
    const chatId = await chatFor(StoreId.newSessionId());
    const written = await setChatModel(
      chatId,
      AIGatewayModelURI.Schema.parse(
        "zai-org/glm-5.3-flash?provider=openrouter&providerConfigId=mock-provider-config-id",
      ),
    );
    if (written.isErr()) {
      throw written.error;
    }
    const own = sessionOfChat(chatId);
    if (!own) {
      throw new Error("expected the chat's session");
    }
    // In the chat's work folder, which its rules let it read on every OS,
    // with links followed, as `reachedPath` hands a card its file.
    const file = canonicalizeThroughMissing(
      path.join(workDir(chatId), "labels.pdf"),
    );
    if (file === null) {
      throw new Error("expected the work folder's path to resolve");
    }
    const askId = await recordPrint(
      { chatId, sessionId: own, signal: undefined },
      {
        file,
        pageCount: 3,
        settings: { copies: 1, pages: "1-2", printer: "Office_Laser" },
      },
    );
    return { askId, chatId, file };
  }

  it("prints with what the person changed and tells the agent so", async () => {
    const { askId, chatId, file } = await chatWithCard();
    const before = sent.length;

    await call(
      printing.answer,
      {
        askId,
        decision: "print",
        id: chatId,
        settings: {
          copies: 1,
          pages: "1-3",
          printer: "Office_Laser",
          sides: "long",
        },
      },
      { context: context() },
    );

    await vi.waitFor(() => {
      expect(printAnswersSince(before)).toHaveLength(1);
    }, CARRIED_OUT);
    expect(printer.sent).toEqual([
      { copies: 1, pages: "1-3", printer: "Office_Laser", sides: "long" },
    ]);
    expect(printAnswersSince(before)[0]).toEqual({
      ask: askId,
      changed: ["pages 1-3", "two-sided"],
      file,
      job: "Office_Laser-12",
      result: "printed",
      settings:
        "Office Laser · Letter · 1 copy · two-sided (long edge) · true size",
    });
    expect(await openAsks(chatId)).toEqual([]);
  });

  it("sends nothing on Don’t print", async () => {
    const { askId, chatId } = await chatWithCard();
    const before = sent.length;

    await call(
      printing.answer,
      { askId, decision: "declined", id: chatId },
      { context: context() },
    );

    await vi.waitFor(() => {
      expect(printAnswersSince(before)).toHaveLength(1);
    }, CARRIED_OUT);
    expect(printer.sent).toEqual([]);
    expect(printAnswersSince(before)[0]?.result).toBe("declined");
  });

  it("answers only the cards for a file printed from its own tab", async () => {
    const printed = await chatWithCard();
    const other = await chatWithCard();
    const before = sent.length;

    await call(
      printing.printedFile,
      {
        file: AbsolutePathSchema.parse(
          path.join(workDir(printed.chatId), "labels.pdf"),
        ),
      },
      { context: context() },
    );

    await vi.waitFor(() => {
      expect(printAnswersSince(before)).toHaveLength(1);
    }, CARRIED_OUT);
    expect(printAnswersSince(before)[0]).toMatchObject({
      ask: printed.askId,
      result: "in-dialog",
    });
    expect(printer.sent).toEqual([]);
    expect(await openAsks(printed.chatId)).toEqual([]);
    expect(await openAsks(other.chatId)).toHaveLength(1);
  });

  it("never sends again a Print an earlier run took and may have sent", async () => {
    const { askId, chatId } = await chatWithCard();
    const before = sent.length;
    // What a crash between sending the job and writing it down leaves: the
    // Print taken and marked as on its way, with no job.
    const given = { at: new Date(), device: thisDevice() };
    await changeAsk(chatId, askId, ({ ask }) =>
      ask.kind === "print"
        ? {
            ...ask,
            sending: given,
            stage: {
              answer: { ...given, decision: "print", kind: "print" },
              is: "taken",
            },
          }
        : undefined,
    );

    await driveAsks(
      chatId,
      createMockServices({
        models: NO_MODELS,
        browser,
        tabHost: {},
        apps,
        workspace: context().workspaceRef,
      }),
    );

    expect(printer.sent).toEqual([]);
    expect(printAnswersSince(before)[0]?.result).toBe("interrupted");
    expect(await openAsks(chatId)).toEqual([]);
  });

  it("keeps the card up, saying why, when the job can't be sent", async () => {
    const { askId, chatId } = await chatWithCard();
    printer.sendFails = "Office Laser is not accepting jobs";

    await call(
      printing.answer,
      { askId, decision: "print", id: chatId },
      { context: context() },
    );

    await vi.waitFor(async () => {
      const [card] = await openAsks(chatId);
      expect(card?.kind === "print" ? card.failed : undefined).toEqual({
        message: "Office Laser is not accepting jobs",
      });
    }, CARRIED_OUT);
    // Answerable again: a second Print is taken.
    printer.sendFails = undefined;
    await call(
      printing.answer,
      { askId, decision: "print", id: chatId },
      { context: context() },
    );
    await vi.waitFor(async () => {
      expect(await openAsks(chatId)).toEqual([]);
    }, CARRIED_OUT);
  });
});

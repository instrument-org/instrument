import { AIGatewayModelURI } from "@instrument-org/ai-gateway";
import { call } from "@orpc/server";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { cardRun } from "../../lib/capabilities/card";
import { type CapabilityContext } from "../../lib/capabilities/define";
import { ChatReads } from "../../lib/chat-reads";
import { setChatModel } from "../../lib/chat-settings";
import { changeAsk, chatAskStates, thisDevice } from "../../lib/chat/asks";
import { driveAsks } from "../../lib/chat/drive-asks";
import { openAsks } from "../../lib/chat/open-asks";
import { stopChat } from "../../lib/chat/stop-chat";
import { sessionOfChat } from "../../lib/record-folders";
import { workDir } from "../../lib/work-dir";
import {
  getWorkspaceConfig,
  setWorkspaceConfig,
} from "../../lib/workspace-config";
import { type WorkspaceActorRef } from "../../machines/workspace";
import { type ChatId } from "../../schemas/chat-id";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { type SessionMessage } from "../../schemas/session/message";
import { StoreId } from "../../schemas/store-id";
import { chatFor } from "../../test/helpers/chat-record";
import { runCards } from "./run-cards";

vi.mock(import("@instrument-org/ai-gateway"), async (importOriginal) => ({
  ...(await importOriginal()),
  fetchModel: () => Promise.resolve({ ok: true, value: {} } as never),
}));

// A workspace with no session of any chat running in this process, which
// the chat's Stop reads.
vi.mock(import("../../lib/workspace-actor-ref"), () => ({
  getWorkspaceActorRef: () =>
    ({
      getSnapshot: () => ({ context: { sessionRefsByChatId: new Map() } }),
      send: () => {},
    }) as never,
  setWorkspaceActorRef: vi.fn(),
}));

beforeEach(() => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "run-cards-route-"));
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    rootDir: WorkspaceDirSchema.parse(rootDir),
    workspaceMachineDir: AbsolutePathSchema.parse(`${rootDir}-machine`),
  });
});

/**
 * How long a run of the real shell is waited for: its first start loads the
 * sandbox, which takes past `vi.waitFor`'s default second on a busy machine.
 */
const RUN_SETTLES = { timeout: 10_000 };

describe("the run card", () => {
  const sent: {
    type: string;
    value: { message?: SessionMessage.UserWithParts; sessionId?: string };
  }[] = [];
  const context = () => ({
    workspaceConfig: getWorkspaceConfig(),
    // A wake reads only `send`, which hands a session its note; a Stop
    // reads the sessions running, of which there are none.
    workspaceRef: {
      getSnapshot: () => ({ context: { sessionRefsByChatId: new Map() } }),
      send: (event: (typeof sent)[number]) => {
        sent.push(event);
      },
    } as unknown as WorkspaceActorRef,
  });

  /** The run answers the chat's session was woken with since the `before`th event. */
  function runAnswersSince(before: number) {
    return sent
      .slice(before)
      .filter((event) => event.type === "addMessage")
      .flatMap((event) =>
        (event.value.message?.parts ?? []).flatMap((part) =>
          part.type === "data-runAnswer" ? [part.data] : [],
        ),
      );
  }

  async function chat() {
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
    fs.mkdirSync(workDir(chatId), { recursive: true });
    return { chatId, own };
  }

  /** Puts up a card the way `instrument card run` does, from the chat's own session. */
  function putUp(
    { chatId, own }: { chatId: ChatId; own: StoreId.Session },
    command: string,
    { action, detail }: { action?: string; detail?: string } = {},
  ) {
    // The capability reads only who asks; the rest of a shell's context
    // would need a whole bash call around it.
    const ctx = {
      asker: { chatId, sessionId: own },
      chatId,
      sessionId: own,
    } as unknown as CapabilityContext;
    return cardRun.run(
      {
        ...(action !== undefined && { action }),
        command,
        ...(detail !== undefined && { detail }),
        reason: "Adds the items to the cart.",
        title: "Add to cart",
      },
      ctx,
    );
  }

  /** The note a session holds for a card, written whether or not it woke the session. */
  async function noteOf(
    { chatId, own }: { chatId: ChatId; own: StoreId.Session },
    askId: string,
  ) {
    const history = await ChatReads.history({ chatId, sessionId: own });
    return (history.isOk() ? history.value.messages : [])
      .flatMap((message) => message.parts)
      .flatMap((part) =>
        part.type === "data-runAnswer" && part.data.ask === askId
          ? [part.data]
          : [],
      )[0];
  }

  async function cardId(chatId: ChatId): Promise<string> {
    const [card] = await openAsks(chatId);
    if (card?.kind !== "run") {
      throw new Error("expected a run card");
    }
    return card.id;
  }

  it("keeps what the card showed from the card to the note it closes with", async () => {
    const at = await chat();
    const detail = "| Item | Price |\n| --- | --- |\n| Oat milk | $4 |";
    await putUp(at, "true", { detail });
    const [card] = await openAsks(at.chatId);
    expect(card).toMatchObject({ detail, kind: "run" });
    const askId = await cardId(at.chatId);

    await call(
      runCards.answer,
      { askId, decision: "declined", id: at.chatId },
      { context: context() },
    );

    await vi.waitFor(async () => {
      expect(await noteOf(at, askId)).toMatchObject({
        detail,
        result: "declined",
      });
    }, RUN_SETTLES);
  });

  it("refuses a detail longer than a card shows, and puts up nothing", async () => {
    const at = await chat();
    await expect(
      putUp(at, "true", { detail: "a".repeat(20_001) }),
    ).rejects.toThrow("the detail is 20001 characters");
    expect(await openAsks(at.chatId)).toEqual([]);
  });

  it("runs the command in the chat's shell on Run and wakes the agent with its output", async () => {
    const at = await chat();
    await putUp(at, "printf added > cart.txt && cat cart.txt");
    const askId = await cardId(at.chatId);
    const before = sent.length;

    await call(
      runCards.answer,
      { askId, decision: "run", id: at.chatId },
      { context: context() },
    );

    await vi.waitFor(() => {
      expect(runAnswersSince(before)).toHaveLength(1);
    }, RUN_SETTLES);
    expect(runAnswersSince(before)[0]).toMatchObject({
      ask: askId,
      exitCode: 0,
      output: "added",
      result: "ran",
      title: "Add to cart",
    });
    expect(
      fs.readFileSync(path.join(workDir(at.chatId), "cart.txt"), "utf8"),
    ).toBe("added");
    expect(await openAsks(at.chatId)).toEqual([]);
  });

  it("names its button with the agent's action, and tells the agent which it pressed", async () => {
    const at = await chat();
    expect(await putUp(at, "printf sent", { action: "Send" })).toContain(
      "Send and Not now",
    );
    const [card] = await openAsks(at.chatId);
    expect(card?.kind === "run" && card.action).toBe("Send");
    const before = sent.length;

    await call(
      runCards.answer,
      { askId: card?.id ?? "", decision: "run", id: at.chatId },
      { context: context() },
    );

    await vi.waitFor(() => {
      expect(runAnswersSince(before)).toHaveLength(1);
    }, RUN_SETTLES);
    expect(runAnswersSince(before)[0]).toMatchObject({
      action: "Send",
      result: "ran",
    });
  });

  it("stops a running command with the chat's Stop, leaving its note for the next turn", async () => {
    const at = await chat();
    await putUp(
      at,
      "printf started > cart.txt; sleep 30; printf done >> cart.txt",
    );
    const askId = await cardId(at.chatId);
    const before = sent.length;
    await call(
      runCards.answer,
      { askId, decision: "run", id: at.chatId },
      { context: context() },
    );
    await vi.waitFor(() => {
      expect(
        fs.readFileSync(path.join(workDir(at.chatId), "cart.txt"), "utf8"),
      ).toBe("started");
    }, RUN_SETTLES);

    await stopChat(at.chatId, {
      captureException: () => {},
      workspaceRef: context().workspaceRef,
    });

    await vi.waitFor(async () => {
      expect(await noteOf(at, askId)).toMatchObject({ result: "stopped" });
    }, RUN_SETTLES);
    expect(runAnswersSince(before)).toEqual([]);
    expect(
      fs.readFileSync(path.join(workDir(at.chatId), "cart.txt"), "utf8"),
    ).toBe("started");
  });

  it("runs nothing on Not now", async () => {
    const at = await chat();
    await putUp(at, "printf added > cart.txt");
    const askId = await cardId(at.chatId);
    const before = sent.length;

    await call(
      runCards.answer,
      { askId, decision: "declined", id: at.chatId },
      { context: context() },
    );

    await vi.waitFor(() => {
      expect(runAnswersSince(before)).toHaveLength(1);
    });
    expect(runAnswersSince(before)[0]?.result).toBe("declined");
    expect(fs.existsSync(path.join(workDir(at.chatId), "cart.txt"))).toBe(
      false,
    );
  });

  it("never runs again a Run an earlier launch started", async () => {
    const at = await chat();
    await putUp(at, "printf again >> cart.txt");
    const askId = await cardId(at.chatId);
    const before = sent.length;
    // What a quit while the command ran leaves: Run taken and marked running.
    const given = { at: new Date(), device: thisDevice() };
    await changeAsk(at.chatId, askId, ({ ask }) =>
      ask.kind === "run"
        ? {
            ...ask,
            running: given,
            stage: {
              answer: { ...given, decision: "run", kind: "run" },
              is: "taken",
            },
          }
        : undefined,
    );

    await driveAsks(at.chatId, context().workspaceRef);

    expect(runAnswersSince(before)[0]?.result).toBe("interrupted");
    expect(fs.existsSync(path.join(workDir(at.chatId), "cart.txt"))).toBe(
      false,
    );
  });

  it("refuses a second card while one is up", async () => {
    const at = await chat();
    await putUp(at, "printf one");

    await expect(putUp(at, "printf two")).rejects.toThrow(
      /a run card is already up/,
    );
  });

  it("refuses a command the person chose Not now for", async () => {
    const at = await chat();
    await putUp(at, "printf added");
    const askId = await cardId(at.chatId);
    await call(
      runCards.answer,
      { askId, decision: "declined", id: at.chatId },
      { context: context() },
    );
    await vi.waitFor(async () => {
      expect((await chatAskStates(at.chatId)).every(({ live }) => !live)).toBe(
        true,
      );
    });

    await expect(putUp(at, "printf added")).rejects.toThrow(
      /already chose Not now/,
    );
  });
});

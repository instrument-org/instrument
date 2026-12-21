import { AIGatewayModelURI } from "@instrument-org/ai-gateway";
import { call } from "@orpc/server";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { cardRun } from "../../lib/capabilities/card";
import { type CapabilityContext } from "../../lib/capabilities/define";
import { setChatModel } from "../../lib/chat-settings";
import { changeAsk, chatAskStates, thisDevice } from "../../lib/chat/asks";
import { driveAsks } from "../../lib/chat/drive-asks";
import { openAsks } from "../../lib/chat/open-asks";
import { sessionOfChat } from "../../lib/record-folders";
import { noteTabCommand } from "../../lib/tab-activity";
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
import { browserTargetOf } from "../../types";
import { runCards } from "./run-cards";

vi.mock(import("@instrument-org/ai-gateway"), async (importOriginal) => ({
  ...(await importOriginal()),
  fetchModel: () => Promise.resolve({ ok: true, value: {} } as never),
}));

beforeEach(() => {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "run-cards-route-"));
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    rootDir: WorkspaceDirSchema.parse(rootDir),
    workspaceMachineDir: AbsolutePathSchema.parse(`${rootDir}-machine`),
  });
});

describe("the run card", () => {
  const sent: {
    type: string;
    value: { message?: SessionMessage.UserWithParts; sessionId?: string };
  }[] = [];
  const context = () => ({
    workspaceConfig: getWorkspaceConfig(),
    // A wake reads only `send`, which hands a session its note.
    workspaceRef: {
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
  ) {
    // The capability reads only who asks; the rest of a shell's context
    // would need a whole bash call around it.
    const ctx = {
      asker: { chatId, sessionId: own },
      chatId,
      sessionId: own,
    } as unknown as CapabilityContext;
    return cardRun.run(
      { command, reason: "Adds the items to the cart.", title: "Add to cart" },
      ctx,
    );
  }

  async function cardId(chatId: ChatId): Promise<string> {
    const [card] = await openAsks(chatId);
    if (card?.kind !== "run") {
      throw new Error("expected a run card");
    }
    return card.id;
  }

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
    });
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

  it("runs nothing on Don’t run", async () => {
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

  it("shows a file the command names, and refuses the run once it changed", async () => {
    const at = await chat();
    const items = path.join(workDir(at.chatId), "items.txt");
    fs.writeFileSync(items, "oat milk\n");
    await putUp(at, "cat items.txt > cart.txt");
    const [card] = await openAsks(at.chatId);
    expect(card?.kind === "run" && card.files).toEqual([
      expect.objectContaining({ path: items, text: "oat milk\n" }),
    ]);
    fs.writeFileSync(items, "oat milk\nlobster\n");
    const before = sent.length;

    await call(
      runCards.answer,
      { askId: card?.id ?? "", decision: "run", id: at.chatId },
      { context: context() },
    );

    await vi.waitFor(() => {
      expect(runAnswersSince(before)).toHaveLength(1);
    });
    expect(runAnswersSince(before)[0]).toMatchObject({
      message: items,
      result: "changed",
    });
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

  it("refuses a command the person chose Don’t run for", async () => {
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
      /already chose Don't run/,
    );
  });

  it("refuses a card that drives the browser while the chat's tab shows a human check", async () => {
    const at = await chat();
    const tab = browserTargetOf(StoreId.newTabId());
    noteTabCommand(
      { tabId: tab, targetId: tab },
      { chatId: at.chatId, sessionId: at.own },
    );
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      browser: {
        ...getWorkspaceConfig().browser,
        humanCheck: () =>
          Promise.resolve({
            reason: "challenge" as const,
            url: "https://shop.example.com/verify",
          }),
      },
    });

    await expect(
      putUp(at, `agent-browser --tab ${tab} click @e3`),
    ).rejects.toThrow(/human-verification check.*instrument window wait/s);
    expect(await openAsks(at.chatId)).toEqual([]);
  });
});

import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import { openAsks } from "../lib/chat/open-asks";
import { grantFolder } from "../lib/chat/grants";
import { setDenied } from "../lib/permissions/denials";
import { ChatWrites } from "../lib/chat-writes";
import { sessionOfChat } from "../lib/record-folders";
import { ChatIdSchema } from "../schemas/chat-id";
import { StoreId } from "../schemas/store-id";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import { createMockChatConfig } from "../test/helpers/mock-chat-config";
import { shellPath } from "../lib/workspace-fs-layout";
import { runTool } from "../test/helpers/run-tool";
import { AskPermission } from "./ask-permission";
import { type ChatId } from "../schemas/chat-id";

const model = createMockAIGatewayModel();
// A home of its own, with the folders a Mac's has, so every computer the
// suite runs on decides the same.
const home = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ask-home-")));
for (const folder of ["Desktop", "Music"]) {
  mkdirSync(path.join(home, folder));
}
writeFileSync(path.join(home, "notes.md"), "");
vi.spyOn(os, "homedir").mockReturnValue(home);

// The folders macOS refuses the app.
const macosPrivate = vi.hoisted(() => new Set<string>());
vi.mock(
  import("../lib/permissions/account-can-write"),
  async (importOriginal) => ({
    ...(await importOriginal()),
    macosKeepsOut: (folder: string) => macosPrivate.has(folder),
  }),
);
// What a look inside a folder waits on, by the folder, and every folder
// looked inside, since macOS can show the person a notice for one.
const looks = vi.hoisted(() => new Map<string, () => Promise<"system">>());
const lookedInside = vi.hoisted(() => new Set<string>());
vi.mock(import("../lib/chat/folder-look"), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    listFolder: (folderPath: string) => {
      lookedInside.add(folderPath);
      return looks.get(folderPath)?.() ?? original.listFolder(folderPath);
    },
  };
});

// Vitest's fake timers leave this module's own alone, so its wait goes through
// the global one, which a test can move along.
vi.mock(import("node:timers/promises"), async (importOriginal) => ({
  ...(await importOriginal()),
  setTimeout: <T>(delay?: number, value?: T) =>
    new Promise<T>((resolve) => {
      // oxlint-disable-next-line studio/no-real-wait -- the product's own wait, passed through
      setTimeout(() => {
        resolve(value as T);
      }, delay);
    }),
}));

/** `value` with the home folder written `~`, as the host or the shell spells it. */
function inHome(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value), (_key, field: unknown) =>
    typeof field === "string" &&
    (field.includes(home) || field.includes(shellPath(home)))
      ? field
          .replaceAll(home, "~")
          .replaceAll(shellPath(home), "~")
          .replaceAll(path.sep, "/")
      : field,
  );
}

/** A chat with its own session started, whose log its cards are written to. */
async function chatNamed(name: string) {
  const { chatId } = createMockChatConfig(ChatIdSchema.parse(name), { model });
  const sessionId = sessionOfChat(chatId);
  if (sessionId === undefined) {
    throw new Error("expected the chat's session");
  }
  await ChatWrites.startSession(chatId, {
    createdAt: new Date(),
    id: sessionId,
  });
  return chatId;
}

async function ask(
  chatId: ChatId,
  kind: "app" | "folder",
  target: string,
  partId = StoreId.newPartId(),
  sessionId = StoreId.newSessionId(),
) {
  const result = await runTool(AskPermission, {
    chatId,
    input: { kind, reason: "So I can put the copy there.", target },
    model,
    partId,
    sessionId,
    signal: AbortSignal.timeout(10_000),
  });
  return result._unsafeUnwrap();
}

describe("ask_permission", () => {
  it("decides what to ask for", async () => {
    const chatId = await chatNamed("ask-permission-decides");
    const decided: Record<string, unknown> = {};
    for (const target of [
      "~/Desktop/copy.md",
      "~/Desktop/Trips/2026",
      "~/Music/Loops",
      "~",
      "~/notes.md",
      // Not there, as a folder, a file or something inside one.
      "~/Invoices",
      "~/new.md",
      "~/Invoices/2026/a.pdf",
      "Desktop",
    ]) {
      decided[target] = await ask(chatId, "folder", target);
    }
    expect(inHome(decided)).toMatchInlineSnapshot(`
      {
        "Desktop": {
          "message": ""Desktop" is not a full path. Ask for the folder by its full path.",
          "state": "refused",
        },
        "~": {
          "message": ""~" is the home folder, which can't be asked for whole. You can already list it and read the files directly in it; to change one of those files, ask for that file. To look inside one of its folders that asks first, such as "~/Documents", "~/Desktop" or "~/Downloads", ask for that one. If none of them is likely, call pick_files.",
          "state": "refused",
          "why": "Instrument never asks for your whole home folder or a whole disk.",
        },
        "~/Desktop/Trips/2026": {
          "agentTarget": "~/Desktop",
          "kind": "folder",
          "state": "asked",
          "target": "~/Desktop",
        },
        "~/Desktop/copy.md": {
          "agentTarget": "~/Desktop",
          "kind": "folder",
          "state": "asked",
          "target": "~/Desktop",
        },
        "~/Invoices": {
          "message": ""~/Invoices" does not exist, so no card can ask for it. List "~" to check the name. For something new, make a folder in "~" with \`mkdir\`, which needs no yes, and work in it.",
          "state": "refused",
          "why": "That file or folder doesn’t exist.",
        },
        "~/Invoices/2026/a.pdf": {
          "message": ""~/Invoices" does not exist, so no card can ask for it. List "~" to check the name. For something new, make a folder in "~" with \`mkdir\`, which needs no yes, and work in it.",
          "state": "refused",
          "why": "That file or folder doesn’t exist.",
        },
        "~/Music/Loops": {
          "agentTarget": "~/Music",
          "kind": "folder",
          "state": "asked",
          "target": "~/Music",
        },
        "~/new.md": {
          "message": ""~/new.md" does not exist, so no card can ask for it. List "~" to check the name. For something new, make a folder in "~" with \`mkdir\`, which needs no yes, and work in it.",
          "state": "refused",
          "why": "That file or folder doesn’t exist.",
        },
        "~/notes.md": {
          "agentTarget": "~/notes.md",
          "kind": "folder",
          "state": "asked",
          "target": "~/notes.md",
        },
      }
    `);
  });

  it("puts the card up once, with the reason and the call that asked", async () => {
    const chatId = await chatNamed("ask-permission-card");
    const partId = StoreId.newPartId();
    const sessionId = StoreId.newSessionId();
    await ask(chatId, "folder", "~/Desktop/a.md", partId, sessionId);
    await ask(chatId, "folder", "~/Desktop/b.md", undefined, sessionId);
    expect(await openAsks(chatId)).toEqual([
      expect.objectContaining({
        askers: [
          expect.objectContaining({
            partId,
            reason: "So I can put the copy there.",
          }),
        ],
        kind: "folder",
        status: "open",
        target: path.join(home, "Desktop"),
      }),
    ]);
  });

  it("puts up a card for one file directly in the home folder", async () => {
    const chatId = await chatNamed("ask-permission-home-file");
    await ask(chatId, "folder", "~/notes.md");
    expect(await openAsks(chatId)).toEqual([
      expect.objectContaining({
        file: true,
        kind: "folder",
        target: path.join(home, "notes.md"),
      }),
    ]);
  });

  it("raises no card for a folder the chat already has", async () => {
    const { chatId } = createMockChatConfig(
      ChatIdSchema.parse("ask-permission-granted"),
      { model },
    );
    await grantFolder({
      chatId,
      path: path.join(home, "Desktop"),
      source: "card",
    });
    expect((await ask(chatId, "folder", "~/Desktop/a.md")).state).toBe(
      "allowed",
    );
    expect(await openAsks(chatId)).toEqual([]);
  });

  it.runIf(process.platform === "darwin")(
    "asks once for a folder named by each spelling of its accents, and not again once allowed",
    async () => {
      const chatId = await chatNamed("ask-permission-accents");
      mkdirSync(path.join(home, "Desktop", "Cafe\u0301"), { recursive: true });
      await ask(chatId, "folder", "~/Desktop/Cafe\u0301");
      await ask(chatId, "folder", "~/Desktop/Caf\u00E9");
      expect(await openAsks(chatId)).toHaveLength(1);

      await setDenied(
        chatId,
        "folder",
        path.join(home, "Desktop", "Cafe\u0301"),
        true,
      );
      expect((await ask(chatId, "folder", "~/Desktop/Caf\u00E9")).state).toBe(
        "refused",
      );

      // A card's yes takes back the not now, whichever way each is spelled.
      const target = path.join(home, "Desktop", "Caf\u00E9");
      await setDenied(chatId, "folder", target, false);
      await grantFolder({ chatId, path: target, source: "card" });
      expect(
        (await ask(chatId, "folder", "~/Desktop/Cafe\u0301/a.md")).state,
      ).toBe("allowed");
    },
  );

  it("refuses an app this computer does not have", async () => {
    const { chatId } = createMockChatConfig(
      ChatIdSchema.parse("ask-permission-app"),
      {
        model,
      },
    );
    expect(await ask(chatId, "app", "No Such App Here")).toEqual({
      message: 'No app called "No Such App Here" is on this computer.',
      state: "refused",
    });
  });

  it.runIf(process.platform === "darwin")(
    "asks for a Mac app by its name",
    async () => {
      const chatId = await chatNamed("ask-permission-shortcuts");
      expect(await ask(chatId, "app", "Shortcuts")).toEqual({
        kind: "app",
        state: "asked",
        target: "Shortcuts",
      });
    },
  );

  // Connecting one of these in Apps covers every chat, so a chat has nothing
  // of its own to ask for.
  it.runIf(process.platform === "darwin")(
    "sends one of the Mac apps in Apps to its app",
    async () => {
      const { chatId } = createMockChatConfig(
        ChatIdSchema.parse("ask-permission-messages"),
        { model },
      );
      expect(await ask(chatId, "app", "Messages")).toMatchObject({
        message: expect.stringContaining(
          "`instrument app call apple-messages`",
        ),
        state: "refused",
      });
    },
  );

  it.runIf(process.platform === "darwin")(
    "refuses a folder only its own app opens before any card goes up",
    async () => {
      const chatId = await chatNamed("ask-permission-trash");
      const trash = path.join(home, ".Trash");
      mkdirSync(trash);
      macosPrivate.add(trash);
      expect(inHome(await ask(chatId, "folder", "~/.Trash"))).toEqual({
        message:
          'macOS keeps "~/.Trash" to the app it belongs to, and nothing the person allows in Instrument opens it, so no card can ask for it. Instrument moves things to the Trash itself.',
        state: "refused",
        why: "Your Mac keeps this folder private. You can attach the file instead.",
      });
      expect(await openAsks(chatId)).toEqual([]);
    },
  );

  it.runIf(process.platform === "darwin")(
    "asks for another app's container, which the person can open",
    async () => {
      const chatId = await chatNamed("ask-permission-container");
      const container = path.join(
        home,
        "Library/Group Containers/A1B2C3.recipes",
      );
      mkdirSync(container, { recursive: true });
      macosPrivate.add(container);
      lookedInside.clear();
      expect(await ask(chatId, "folder", container)).toMatchObject({
        state: "asked",
        target: container,
      });
      expect([...lookedInside]).toEqual([]);
    },
  );

  it("looks inside no folder the person has not allowed", async () => {
    const chatId = await chatNamed("ask-permission-no-look");
    lookedInside.clear();
    expect((await ask(chatId, "folder", "~/Music")).state).toBe("asked");
    expect([...lookedInside]).toEqual([]);
  });

  // The person allowed Music, so the app looks inside for macOS's own
  // refusal, which takes a card of its own.
  describe.runIf(process.platform === "darwin")(
    "while the look inside the folder waits",
    () => {
      const MUSIC = {
        activity: "Asking for Music",
        explanation: "To sort the loops",
        kind: "folder" as const,
        reason: "So I can sort the loops.",
        target: "~/Music",
      };

      /** Asks for Music, whose look waits on `answer`, once the look began. */
      async function askWhileLooking(name: string, signal: AbortSignal) {
        const chatId = await chatNamed(name);
        await grantFolder({
          chatId,
          path: path.join(home, "Music"),
          source: "card",
        });
        let answer = (_: "system") => {};
        let began = () => {};
        const looking = new Promise<void>((resolve) => {
          began = resolve;
        });
        const music = path.join(home, "Music");
        looks.set(music, () => {
          began();
          return new Promise((resolve) => {
            answer = resolve;
          });
        });
        onTestFinished(() => {
          looks.delete(music);
        });
        const asked = runTool(AskPermission, {
          chatId,
          input: MUSIC,
          model,
          signal,
        });
        await looking;
        return {
          answer: () => {
            answer("system");
          },
          asked,
          chatId,
        };
      }

      it("puts no card up once the call is stopped", async () => {
        const stopped = new AbortController();
        const { answer, asked, chatId } = await askWhileLooking(
          "ask-permission-stopped",
          stopped.signal,
        );
        stopped.abort();
        answer();
        await expect(asked).rejects.toBe(stopped.signal.reason);
        expect(await openAsks(chatId)).toEqual([]);
      });

      it("answers within the call's limit when the look never does", async () => {
        vi.useFakeTimers({
          toFake: ["setTimeout", "clearTimeout"],
        });
        onTestFinished(() => {
          vi.useRealTimers();
        });
        const { asked, chatId } = await askWhileLooking(
          "ask-permission-slow-look",
          new AbortController().signal,
        );
        let output: unknown;
        const settled = asked.then((result) => {
          output = result._unsafeUnwrap();
        });
        await vi.advanceTimersByTimeAsync(
          AskPermission.timeoutMs({ chatId, input: MUSIC }) - 1,
        );
        await settled;
        expect(output).toMatchObject({ state: "allowed" });
        expect(await openAsks(chatId)).toEqual([]);
      });
    },
  );

  it("ends the turn with the model told the card is up", () => {
    expect(
      AskPermission.toModelOutput({
        input: { kind: "folder", reason: "To copy it.", target: "~/Desktop" },
        output: {
          kind: "folder",
          state: "asked",
          target: "/Users/sam/Desktop",
        },
        toolCallId: "test",
      }),
    ).toMatchInlineSnapshot(`
      {
        "type": "text",
        "value": "The user now sees a card above the reply box asking for "/Users/sam/Desktop". Their answer reaches you as a message of its own.",
      }
    `);
  });
});

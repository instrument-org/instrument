import fs from "node:fs/promises";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";

import { type Environment } from "../schemas/environment";
import { type SessionMessage } from "../schemas/session/message";
import { StoreId } from "../schemas/store-id";
import { type ChatId } from "../schemas/chat-id";
import { thisDevice } from "./chat/asks";
import { ensureChat } from "./chat/chat-records";
import { ChatWrites } from "./chat-writes";
import { sessionOfChat } from "./record-folders";
import { recordChatFolderMoves } from "./chats-folder/folder-moves";
import {
  computersHolding,
  resolveWorkspaceFilePaths,
} from "./resolve-workspace-file-path";
import { AbsolutePathSchema } from "../schemas/paths";
import { writeDeviceFile } from "./records/device-file";
import { newDeviceId } from "./records/device-id";
import { localRecordsLayout } from "./local-records/local-layout";
import { type DeviceId } from "../schemas/device-id";
import { assistantMessage } from "./records/test-records";
import { workDir } from "./work-dir";
import { usePlaces } from "../test/helpers/use-places";
import { workspacePlaces } from "./workspace-places";

// A chat that ran on another computer and is read on this one: its messages
// keep paths as that computer spelled them, under its home and its place for
// the workspace, and in the chat's folder under `Chats/` an earlier build
// kept, under the name it had then, which a launch moved into `Files/`.

/** Puts a file where the chat's folder `name` went, and records the move. */
async function movedToFiles(name: string, chat: ChatId, file: string) {
  const { deviceId, rootDir } = workspacePlaces();
  const folder = path.join(rootDir, "Files", name);
  await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(path.join(folder, file), "made");
  await recordChatFolderMoves({
    moves: [{ chat, from: name, to: name }],
    place: { device: deviceId, rootDir },
  });
  return folder;
}

beforeEach(() => {
  // A workspace the person picked, which is where finished work goes.
  const places = workspacePlaces();
  usePlaces({
    outputDir: AbsolutePathSchema.parse(places.rootDir),
  });
});

const OTHER_HOME = "/Users/other-mac-user";
const OTHER_ROOT = `${OTHER_HOME}/Library/Mobile Documents/com~apple~CloudDocs/Instrument`;
const OTHER_WINDOWS_ROOT = "/c/Users/windows-user/Instrument";

function toldOn(
  environment: Environment,
  sessionId: StoreId.Session,
): SessionMessage.ContextWithParts {
  const id = StoreId.newMessageId();
  const createdAt = new Date();
  return {
    id,
    metadata: {
      agentName: "instrument",
      createdAt,
      environment,
      realRole: "user",
      sessionId,
    },
    parts: [
      {
        metadata: {
          createdAt,
          id: StoreId.newPartId(),
          messageId: id,
          sessionId,
        },
        state: "done",
        text: "<system_info>…</system_info>",
        type: "text",
      },
    ],
    role: "session-context",
  };
}

/** The note a branch's copied history ends on, naming the chat it came from. */
function branchedFrom(
  chat: ChatId,
  sessionId: StoreId.Session,
): SessionMessage.WithParts {
  const id = StoreId.newMessageId();
  const createdAt = new Date();
  return {
    id,
    metadata: { createdAt, sessionId },
    parts: [
      {
        data: { chat, records: "/records", title: "Original", work: "/work" },
        metadata: {
          createdAt,
          id: StoreId.newPartId(),
          messageId: id,
          sessionId,
        },
        type: "data-branchedFrom",
      },
    ],
    role: "user",
  };
}

const OTHER_MAC: Environment = {
  computer: "Other Mac, macOS 27.0.1",
  homeFolder: OTHER_HOME,
  outputFolder: `${OTHER_ROOT}/Chats/Is there something new`,
  platform: "darwin",
  timeZone: "America/Chicago",
  workspaceSkillsFolder: `${OTHER_ROOT}/Skills`,
};

const WINDOWS_PC: Environment = {
  computer: "Windows PC, Windows 11",
  homeFolder: "/c/Users/windows-user",
  outputFolder: `${OTHER_WINDOWS_ROOT}/Chats/Is there something new`,
  platform: "win32",
  timeZone: "America/Chicago",
  workspaceSkillsFolder: `${OTHER_WINDOWS_ROOT}/Skills`,
};

describe("a chat written on another computer", () => {
  let chatId: ChatId;
  let ownFolder: string;
  let rootDir: string;

  beforeEach(async () => {
    const sessionId = StoreId.newSessionId();
    chatId = await ensureChat(sessionId, "Caffeinated water enhancers");
    rootDir = workspacePlaces().rootDir;
    ownFolder = await movedToFiles(
      "Caffeinated water enhancers",
      chatId,
      "explained.md",
    );
    await fs.mkdir(path.join(rootDir, "Projects", "Drinks"), {
      recursive: true,
    });
    await fs.writeFile(
      path.join(rootDir, "Projects", "Drinks", "notes.md"),
      "notes",
    );
    const session = sessionOfChat(chatId);
    if (!session) {
      throw new Error("the chat has no session");
    }
    for (const told of [OTHER_MAC, WINDOWS_PC]) {
      await ChatWrites.saveMessageWithParts(toldOn(told, session), chatId);
    }
  });

  it.each([
    [
      "a file in the chat's folder, under the name it had there",
      `${OTHER_ROOT}/Chats/Is there something new/explained.md`,
      () => path.join(ownFolder, "explained.md"),
    ],
    [
      "a file elsewhere in its workspace",
      `${OTHER_ROOT}/Projects/Drinks/notes.md`,
      () => path.join(rootDir, "Projects", "Drinks", "notes.md"),
    ],
    [
      "a file in the chat's folder, spelled the Windows way",
      "C:\\Users\\windows-user\\Instrument\\Chats\\Is there something new\\explained.md",
      () => path.join(ownFolder, "explained.md"),
    ],
  ])("finds %s here", async (_label, given, expected) => {
    const resolved = await resolveWorkspaceFilePaths({
      filePaths: [given],
      chatId,
    });

    expect(resolved.get(given)).toBe(expected());
  });

  it("names the computer that has a file it kept outside the workspace", async () => {
    const desktop = `${OTHER_HOME}/Desktop/draft.md`;
    const inWorkspace = `${OTHER_ROOT}/Projects/Drinks/gone.md`;
    const nowhere = "/Volumes/Nobody/file.md";

    const filePaths = [desktop, inWorkspace, nowhere];
    const resolved = await resolveWorkspaceFilePaths({ filePaths, chatId });
    const holding = await computersHolding({ filePaths, chatId });

    expect(resolved.get(desktop)).toBeNull();
    expect(Object.fromEntries(holding)).toEqual({ [desktop]: "Other Mac" });
  });
});

describe("a branch of a chat written on another computer", () => {
  // The branch's copied history was told the original chat's folder, on the
  // computer it ran on, so a file a copied reply named there is the
  // original's, where its folder went.
  it("finds a copied reply's file in the original's folder", async () => {
    const original = await ensureChat(StoreId.newSessionId(), "Original chat");
    const branchSession = StoreId.newSessionId();
    const branch = await ensureChat(branchSession, "Branch of it");
    const originalFolder = await movedToFiles(
      "Original chat",
      original,
      "made.md",
    );
    const session = sessionOfChat(branch);
    if (!session) {
      throw new Error("the branch has no session");
    }
    await ChatWrites.saveMessageWithParts(toldOn(OTHER_MAC, session), branch);
    await ChatWrites.saveMessageWithParts(
      branchedFrom(original, session),
      branch,
    );

    const given = `${OTHER_ROOT}/Chats/Is there something new/made.md`;
    const resolved = await resolveWorkspaceFilePaths({
      filePaths: [given],
      chatId: branch,
    });

    expect(resolved.get(given)).toBe(path.join(originalFolder, "made.md"));
  });
});

describe("a file a reply recorded as it handed it over", () => {
  let chatId: ChatId;

  beforeEach(async () => {
    chatId = await ensureChat(StoreId.newSessionId(), "Research");
  });

  /** A reply's record of `written`, a file it handed over on `device` at `hostPath`. */
  async function recorded(device: DeviceId, written: string, hostPath: string) {
    const sessionId = sessionOfChat(chatId);
    if (!sessionId) {
      throw new Error("the chat has no session");
    }
    const messageId = StoreId.newMessageId();
    const createdAt = new Date();
    (
      await ChatWrites.saveMessage(
        assistantMessage(sessionId, messageId, createdAt, {
          finishedAt: createdAt,
        }),
        chatId,
      )
    )._unsafeUnwrap();
    (
      await ChatWrites.savePart(
        {
          data: {
            device,
            files: [
              {
                hash: "0".repeat(64),
                hostPath: AbsolutePathSchema.parse(hostPath),
                path: written,
                size: 1,
              },
            ],
          },
          metadata: {
            createdAt,
            id: StoreId.newPartId(),
            messageId,
            sessionId,
          },
          type: "data-fileVersions",
        },
        chatId,
      )
    )._unsafeUnwrap();
  }

  async function kitchenMac(): Promise<DeviceId> {
    const device = newDeviceId();
    await writeDeviceFile({
      device,
      devicesDir: localRecordsLayout(workspacePlaces().workspaceMachineDir)
        .devicesDir,
      file: { name: "Kitchen Mac", platform: "darwin" },
    });
    return device;
  }

  const inItsWorkFolder = (relative: string) =>
    `${OTHER_HOME}/.instrument/work/instrument-abcd/${chatId}/${relative}`;
  const on = async (...filePaths: string[]) =>
    Object.fromEntries(await computersHolding({ chatId, filePaths }));

  it("is on the computer whose work folder it was in", async () => {
    await recorded(
      await kitchenMac(),
      "research/findings.md",
      inItsWorkFolder("research/findings.md"),
    );

    expect(
      await on("research/findings.md", "./research/findings.md", "other.md"),
    ).toEqual({
      "./research/findings.md": "Kitchen Mac",
      "research/findings.md": "Kitchen Mac",
    });
  });

  it("is on the computer that had it on a disk of its own", async () => {
    await recorded(
      await kitchenMac(),
      "/Volumes/Archive/plan.md",
      "/Volumes/Archive/plan.md",
    );

    expect(await on("/Volumes/Archive/plan.md")).toEqual({
      "/Volumes/Archive/plan.md": "Kitchen Mac",
    });
  });

  it("is here when this computer has one by that path", async () => {
    await recorded(
      await kitchenMac(),
      "findings.md",
      inItsWorkFolder("findings.md"),
    );
    const here = path.join(workDir(chatId), "findings.md");
    await fs.mkdir(path.dirname(here), { recursive: true });
    await fs.writeFile(here, "found");

    expect(await on("findings.md")).toEqual({});
    expect(
      (
        await resolveWorkspaceFilePaths({ chatId, filePaths: ["findings.md"] })
      ).get("findings.md"),
    ).toBe(here);
  });

  it("is missing when this computer had it", async () => {
    await recorded(
      thisDevice(),
      "findings.md",
      path.join(workDir(chatId), "findings.md"),
    );

    expect(await on("findings.md")).toEqual({});
  });

  it("is missing from the workspace when it was there", async () => {
    const shared = path.join(workspacePlaces().rootDir, "Files", "plan.md");
    await recorded(await kitchenMac(), shared, shared);

    expect(await on(shared)).toEqual({});
  });
});

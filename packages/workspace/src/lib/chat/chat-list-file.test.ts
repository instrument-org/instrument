import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { publisher } from "../../rpc/publisher";
import { ChatIdSchema } from "../../schemas/chat-id";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { type JsonRecord, updateJsonRecord } from "../json-record-file";
import { CHAT_LIST_FILE_NAME } from "../local-records/device-files";
import {
  closeRecordsCopies,
  runningDevicesFolder,
} from "../local-records/held-copies";
import { DEVICE_FILE_NAME } from "../records/device-file";
import { newDeviceId } from "../records/device-id";
import { spyOnReports } from "../../test/helpers/report-spy";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { startChatListFile } from "./chat-list-file";
import { type Chat } from "./chats";
import { liveChatList } from "./live-chat-list";
import { recordingWorkspace } from "../../test/helpers/recording-workspace";
import { createMockServices } from "../../test/helpers/mock-services";

vi.mock("./live-chat-list", () => ({
  liveChatList: vi.fn(async function* () {
    yield [];
  }),
}));
vi.mock(import("../json-record-file"), async (importOriginal) => {
  const original = await importOriginal();
  return { ...original, updateJsonRecord: vi.fn(original.updateJsonRecord) };
});

const services = createMockServices({ workspace: recordingWorkspace() });
const previous = getWorkspaceConfig();
const device = newDeviceId();
let root: string;
let stop: AbortController;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "chat-list-file-"));
  setWorkspaceConfig({
    ...previous,
    deviceId: device,
    rootDir: WorkspaceDirSchema.parse(root),
    workspaceMachineDir: AbsolutePathSchema.parse(path.join(root, "machine")),
  });
  stop = new AbortController();
});

afterEach(() => {
  stop.abort();
  closeRecordsCopies();
  setWorkspaceConfig(previous);
  fs.rmSync(root, { force: true, recursive: true });
});

/** Puts a device's `device.json` in the local copy, as the copier takes it in. */
function says(id: string, platform: string) {
  const dir = path.join(runningDevicesFolder().devicesDir, id);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, DEVICE_FILE_NAME),
    JSON.stringify({ name: "A device", platform }),
  );
}

const file = () =>
  path.join(runningDevicesFolder().devicesDir, device, CHAT_LIST_FILE_NAME);

it("reads no chat on a workspace no phone has used", async () => {
  says(device, "darwin");

  startChatListFile(services, { signal: stop.signal });
  await new Promise((resolve) => setTimeout(resolve, 50));

  expect(liveChatList).not.toHaveBeenCalled();
  expect(fs.existsSync(file())).toBe(false);
});

it("follows the list and writes the file once a phone has used it", async () => {
  says(device, "darwin");
  says(newDeviceId(), "ios");

  startChatListFile(services, { signal: stop.signal });

  await vi.waitFor(() => {
    expect(fs.existsSync(file())).toBe(true);
  });
  expect(liveChatList).toHaveBeenCalledTimes(1);
});

describe("how long a move waits", () => {
  const atWork: Chat = {
    archived: false,
    createdAt: 0,
    firstAsk: "plan a weekend hike",
    holds: { apps: [], files: [], sites: [] },
    id: ChatIdSchema.parse("2026-01-05-weekend-hike-k3v9q2"),
    lastUserMessageAt: 0,
    latest: { at: 1, kind: "step", text: "Reading trail notes" },
    messageCount: 1,
    ownWorking: true,
    runningTasks: [],
    sessionId: StoreId.newSessionId(),
    starred: false,
    status: "working",
    title: "Weekend hike",
    titleByApp: true,
    titled: true,
    unread: false,
    unreadByUser: false,
    updatedAt: 1,
    working: true,
  };
  /** The chat a step on, with everything a step moves moved. */
  const nextStep: Chat = {
    ...atWork,
    holds: { apps: [], files: [], sites: ["trails.example"] },
    lastReplyAt: 2,
    latest: { at: 2, kind: "step", text: "Comparing trails" },
    updatedAt: 2,
  };

  /** What each write wrote, in order. */
  let writes: JsonRecord[];

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    writes = [];
    vi.mocked(updateJsonRecord).mockImplementation((_file, change) => {
      const written = change({}) ?? {};
      writes.push(written);
      return Promise.resolve(written);
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.mocked(updateJsonRecord).mockReset();
  });

  /** Follows a list whose first rows are written, and answers with a way to move it. */
  async function followed(chats: Chat[]) {
    const lists = [chats];
    let wake: (() => void) | undefined;
    vi.mocked(liveChatList).mockImplementationOnce(async function* () {
      while (true) {
        const next = lists.shift();
        if (next) {
          yield next;
        } else {
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
        }
      }
    });
    startChatListFile(services, {
      signal: stop.signal,
      whenPhone: () => Promise.resolve(true),
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(writes).toHaveLength(1);
    return async (moved: Chat[]) => {
      lists.push(moved);
      wake?.();
      await vi.advanceTimersByTimeAsync(0);
    };
  }

  it("writes what a step moved a minute later", async () => {
    const move = await followed([atWork]);

    await move([nextStep]);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(writes).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(writes).toHaveLength(2);
    expect(writes[1]).toMatchObject({
      chats: [
        {
          holds: nextStep.holds,
          lastReplyAt: 2,
          latest: nextStep.latest,
          updatedAt: 2,
        },
      ],
    });
  });

  it.each<[string, Chat[], Chat[]]>([
    ["a new title", [atWork], [{ ...nextStep, title: "Hike on Saturday" }]],
    [
      "a question asked while a task works",
      [atWork],
      [{ ...atWork, latest: { at: 2, kind: "question", text: "Which day?" } }],
    ],
    [
      "the newest chat's removal",
      [atWork, { ...atWork, id: ChatIdSchema.parse("2026-01-06-tent-x8m2p4") }],
      [atWork],
    ],
    [
      "what a chat at rest has used",
      [{ ...atWork, status: "idle", working: false }],
      [{ ...nextStep, status: "idle", working: false }],
    ],
  ])("writes %s ten seconds later", async (_what, before, after) => {
    const move = await followed(before);

    await move(after);
    await vi.advanceTimersByTimeAsync(9999);
    expect(writes).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(writes).toHaveLength(2);
  });

  it("writes a step with what moves beside it, and once", async () => {
    const move = await followed([atWork]);

    await move([nextStep]);
    await vi.advanceTimersByTimeAsync(20_000);
    await move([{ ...nextStep, unread: true }]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(writes).toHaveLength(2);
    expect(writes[1]).toMatchObject({
      chats: [{ latest: nextStep.latest, unread: true }],
    });

    // Measured from the write: the minute the first step began is over.
    await move([{ ...nextStep, unread: true, updatedAt: 3 }]);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(writes).toHaveLength(2);
  });

  it("writes a step a second after a turn ends", async () => {
    const move = await followed([atWork]);

    await move([nextStep]);
    publisher.publish("session.done", {
      id: atWork.id,
      sessionId: atWork.sessionId,
    });
    await vi.advanceTimersByTimeAsync(1000);

    expect(writes).toHaveLength(2);
  });

  it("writes again soon after a write that failed", async () => {
    const reported = spyOnReports();
    const move = await followed([atWork]);
    vi.mocked(updateJsonRecord).mockRejectedValueOnce(new Error("disk full"));

    await move([{ ...atWork, title: "Hike on Saturday" }]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(reported).toHaveBeenCalledTimes(1);

    await move([{ ...nextStep, title: "Hike on Saturday" }]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(writes).toHaveLength(2);
    expect(writes[1]).toMatchObject({ chats: [{ title: "Hike on Saturday" }] });
  });
});

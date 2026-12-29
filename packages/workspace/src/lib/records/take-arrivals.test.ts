import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { publisher } from "../../rpc/publisher";
import { type ChatId, ChatIdSchema } from "../../schemas/chat-id";
import { AbsolutePathSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import {
  keptInMemory,
  markChat,
  purgeChat,
  readWhole,
} from "../../test/helpers/chat-marks";
import {
  deletingServices,
  stoppingWorkspace,
} from "../../test/helpers/stopping-workspace";
import { withTempDir } from "../../test/helpers/temp-dir";
import { archiveChat } from "../chat/chats";
import { ChatReads } from "../chat-reads";
import { ChatWrites } from "../chat-writes";
import { chatStopped } from "../delete-chat";
import { initializeChat } from "../initialize-chat";
import { CopierClient } from "../local-records/copier-client";
import { channelPair, type ToCopier } from "../local-records/copier-protocol";
import { installRecordsCopier } from "../local-records/held-copies";
import { localRecordsLayout } from "../local-records/local-layout";
import {
  chatDir,
  chatIds,
  chatsFoundDeleted,
  deletedChats,
  forgetChatFolders,
  loadChatIndex,
} from "../record-folders";
import { syncedFileName } from "../synced-store/synced-record";
import { workspacePlaces } from "../workspace-places";
import { chatRecords } from "./chat-records";
import {
  onChatArrival,
  startRecordArrivals,
  stopRecordArrivals,
} from "./take-arrivals";
import { DeviceIdSchema } from "./device-id";
import { logFileName, settingsFileName } from "./file-names";
import { recordLine } from "./record";
import { DEVICE_B, header, messageRecord, userMessage } from "./test-records";
import { usePlaces } from "../../test/helpers/use-places";

const dir = withTempDir("take-arrivals");
const CHAT = ChatIdSchema.parse("2026-12-01-trip-plans-7k3q");

const local = () => localRecordsLayout(path.join(dir.path, "machine"));
const stops: (() => void)[] = [];
/** What was said of the chat, in order. */
let said: string[];

beforeEach(async () => {
  usePlaces({
    chatsDir: AbsolutePathSchema.parse(local().chatsDir),
    workspaceMachineDir: AbsolutePathSchema.parse(
      path.join(dir.path, "machine"),
    ),
  });
  forgetChatFolders();
  await fs.mkdir(local().chatsDir, { recursive: true });
  const session = StoreId.newSessionId();
  (await initializeChat({ chatId: CHAT, sessionId: session }))._unsafeUnwrap();
  await says(session);
  await loadChatIndex();
  said = [];
  stops.push(
    publisher.subscribe("record.changed", ({ id, kind }) => {
      if (id === CHAT) {
        said.push(kind);
      }
    }),
    onChatArrival(() => {
      said.push("arrived");
    }),
  );
});

afterEach(async () => {
  vi.restoreAllMocks();
  stopRecordArrivals();
  for (const stop of stops.splice(0)) {
    stop();
  }
  await chatRecords().close(CHAT);
  forgetChatFolders();
});

/** The person writing a message here. */
function says(session: StoreId.Session) {
  return ChatWrites.saveMessage(
    userMessage(session, StoreId.newMessageId(), new Date()),
    CHAT,
  );
}

function start(services = deletingServices()) {
  const { chatsDir, deviceId } = workspacePlaces();
  return startRecordArrivals({ chatsDir, device: deviceId, services });
}

/** Main's client with a copier the test plays: what main tells it, and what it says to main. */
function playedCopier() {
  const { copier, main } = channelPair();
  const told: ToCopier[] = [];
  copier.onMessage((message) => {
    told.push(message);
  });
  const client = new CopierClient({
    connect: () => ({
      ...main,
      kill: () => undefined,
      onExit: () => undefined,
    }),
    device: workspacePlaces().deviceId,
    folderDataDir: path.join(dir.path, "workspace", ".instrument"),
    machineDir: path.join(dir.path, "machine"),
  });
  client.start();
  stops.push(installRecordsCopier(client), () => client.stop());
  return { copier, told };
}

/** Another computer's purge, which had read all there is of the chat. */
async function purgeAsRead() {
  const { read } = await readWhole(chatDir(CHAT));
  await purgeChat(local().devicesDir, CHAT, read);
}

const where = () => ({ deleted: deletedChats(), listed: chatIds() });
const DELETED = { deleted: [CHAT], listed: [] as ChatId[] };
const LISTED = { deleted: [] as ChatId[], listed: [CHAT] };

describe("a delete another computer made", () => {
  it("takes the chat out of the lists as it arrives, and a put back brings it in again", async () => {
    const folder = chatDir(CHAT);
    const arrivals = await start();

    await markChat(folder, "delete");
    await arrivals.look();
    expect(where()).toEqual({ deleted: [], listed: [] });
    await chatStopped(CHAT);
    expect(where()).toEqual(DELETED);
    expect(said.splice(0)).toEqual(["removed"]);

    // More of a chat that stays deleted is nothing to anyone.
    await markChat(folder, "delete");
    await arrivals.look();
    expect(where()).toEqual(DELETED);
    expect(said).toEqual([]);

    await markChat(folder, "putBack");
    await arrivals.look();
    expect(where()).toEqual(LISTED);
    expect(said).toContain("session");
    expect(said.at(-1)).toBe("arrived");
    expect(said).not.toContain("removed");
  });

  it("is undone by a reply that had not seen it, which finds the chat where it was rather than archived", async () => {
    const folder = chatDir(CHAT);
    const arrivals = await start();
    const { own, read } = await readWhole(folder);
    await markChat(folder, "delete");
    await arrivals.look();
    const device = DeviceIdSchema.parse("dev_CCCCCCCC");
    const isArchived = async () => {
      const answer = await ChatReads.session({
        chatId: CHAT,
        sessionId: own.id,
      });
      const session = answer._unsafeUnwrap();
      return session.parentId === undefined && session.archivedAt !== undefined;
    };

    await fs.writeFile(
      path.join(folder, logFileName(own.id, device, 1)),
      recordLine(
        header(0, { chat: CHAT, continues: read, device, id: own.id }),
      ) +
        recordLine(
          messageRecord(
            1,
            userMessage(own.id, StoreId.newMessageId(), new Date()),
          ),
        ),
    );
    await arrivals.look();

    expect(where()).toEqual(LISTED);
    expect(await isArchived()).toBe(false);
    await archiveChat(CHAT);
    expect(await isArchived()).toBe(true);
  });

  it("is forgotten once the chat's folder is gone, having left the lists already", async () => {
    const folder = chatDir(CHAT);
    const arrivals = await start();
    await markChat(folder, "delete");
    await arrivals.look();
    await chatStopped(CHAT);

    await fs.rm(folder, { recursive: true });
    await arrivals.look();

    expect(where()).toEqual({ deleted: [], listed: [] });
    // Once for the lists, and once for what lists the deleted ones.
    expect(said).toEqual(["removed", "removed"]);
  });

  it("takes the chat out of the lists before it stops the chat's work here", async () => {
    let running = true;
    const sent: string[] = [];
    const arrivals = await start(
      deletingServices({
        workspace: stoppingWorkspace({ running: () => running, sent }),
      }),
    );
    await markChat(chatDir(CHAT), "delete");

    await arrivals.look();
    expect(sent).toEqual(["prepareToTrashChat"]);
    expect(where()).toEqual({ deleted: [], listed: [] });
    running = false;
    await chatStopped(CHAT);

    expect(where()).toEqual(DELETED);
    expect(sent).toEqual(["prepareToTrashChat", "removeChatBeingTrashed"]);
  });

  it("stops nothing where a message here that it had not read keeps the chat", async () => {
    const sent: string[] = [];
    const folder = chatDir(CHAT);
    const arrivals = await start(
      deletingServices({ workspace: stoppingWorkspace({ sent }) }),
    );
    const { own } = await readWhole(folder);
    await markChat(folder, "delete");
    await says(own.id);

    await arrivals.look();

    expect(where()).toEqual(LISTED);
    expect(sent).toEqual([]);
  });

  it("is archived for older builds at the next launch where the app went before that line was written", async () => {
    const folder = chatDir(CHAT);
    const { own } = await readWhole(folder);
    await chatRecords().deleted(CHAT, own.id);
    const settings = path.join(folder, settingsFileName(chatRecords().device));
    const whole = await fs.readFile(settings, "utf8");
    const archived = whole.trimEnd().split("\n").at(-1) ?? "";
    expect(JSON.parse(archived)).toMatchObject({
      field: "archived",
      value: true,
    });
    await fs.writeFile(settings, whole.slice(0, -archived.length - 1));
    await chatRecords().close(CHAT);
    const { kept, rows } = keptInMemory();
    await loadChatIndex(undefined, { kept });
    expect(chatsFoundDeleted()).toEqual([CHAT]);

    await start();

    await vi.waitFor(async () => {
      const lines = (await fs.readFile(settings, "utf8")).trimEnd().split("\n");
      expect(JSON.parse(lines.at(-1) ?? "")).toMatchObject({
        at: JSON.parse(archived).at,
        field: "archived",
        value: true,
      });
    });
    expect(where()).toEqual(DELETED);

    await vi.waitFor(() => {
      expect(rows.size).toBe(1);
    });
    await loadChatIndex(undefined, { kept });
    expect(where()).toEqual(DELETED);
    expect(chatsFoundDeleted()).toEqual([]);
  });

  it("is taken in where it, or a put back, came after the index was read and before arrivals were noticed", async () => {
    const folder = chatDir(CHAT);
    await markChat(folder, "delete");
    expect(where()).toEqual(LISTED);

    await start();
    await vi.waitFor(() => {
      expect(said.splice(0)).toEqual(["removed"]);
    });
    expect(where()).toEqual(DELETED);
    stopRecordArrivals();
    await markChat(folder, "putBack");

    await start();
    await vi.waitFor(() => {
      expect(said).toEqual(["session"]);
    });
    expect(where()).toEqual(LISTED);
  });

  // The delete arrives while the person's message is on its way to the log,
  // which it reaches as the arrival waits on this computer's writes.
  it.each(["landed", "close"] as const)(
    "leaves the chat listed where a message sent here is in its log only by %s",
    async (step) => {
      const folder = chatDir(CHAT);
      const arrivals = await start();
      const { own, read } = await readWhole(folder);
      const [log = ""] = await fs.readdir(folder);
      const line = recordLine(
        messageRecord(
          Math.max(...Object.values(read)) + 1,
          userMessage(own.id, StoreId.newMessageId(), new Date()),
        ),
      );
      const records = chatRecords();
      const land = records[step].bind(records);
      vi.spyOn(records, step).mockImplementationOnce(async (chat) => {
        await fs.appendFile(path.join(folder, log), line);
        await land(chat);
      });

      await markChat(folder, "delete");
      await arrivals.look();
      await chatStopped(CHAT);

      expect(where()).toEqual(LISTED);
    },
  );

  it("costs no read of the chat at a launch that knows it is deleted", async () => {
    await markChat(chatDir(CHAT), "delete");
    await loadChatIndex();
    expect(where()).toEqual(DELETED);
    const readFile = vi.spyOn(fs, "readFile");

    const arrivals = await start();
    await arrivals.look();

    expect(
      readFile.mock.calls.filter(([file]) => String(file).includes(CHAT)),
    ).toEqual([]);
  });
});

describe("a purge another computer made", () => {
  it("takes the chat out of the lists once the copier has it", async () => {
    const { copier } = playedCopier();
    await start();
    await purgeAsRead();

    copier.send({
      files: [`${DEVICE_B}/${syncedFileName("purged")}`],
      t: "changed",
    });

    await vi.waitFor(() => {
      expect(where()).toEqual(DELETED);
    });
    expect(said).toEqual(["removed"]);
  });

  it.each([
    { hadRead: "all of it here", stays: false },
    { hadRead: "all but a message here", stays: true },
  ])(
    "has the copier told its copy stays, or takes it away, where the purge had read $hadRead",
    async ({ stays }) => {
      const { copier, told } = playedCopier();
      await start();
      await purgeAsRead();
      if (stays) {
        await says((await readWhole(chatDir(CHAT))).own.id);
      }

      copier.send({ chats: [CHAT, "2026-12-02-not-here-4m8x"], t: "held" });

      // A removal starts with one more look at the workspace folder.
      await vi.waitFor(() => {
        expect(told).toContainEqual(
          stays
            ? { chat: CHAT, stays, t: "judged" }
            : expect.objectContaining({ call: { chat: CHAT, op: "lookAt" } }),
        );
      });
      expect(told.filter(({ t }) => t === "judged")).toHaveLength(
        stays ? 1 : 0,
      );
      expect(where()).toEqual(stays ? LISTED : DELETED);
    },
  );

  it.each(["arrivingDir", "removedDir"] as const)(
    "has the copier told of a copy only its %s has",
    async (at) => {
      const { copier, told } = playedCopier();
      await start();
      await purgeChat(local().devicesDir, CHAT);
      await fs.mkdir(local()[at], { recursive: true });
      await fs.rename(chatDir(CHAT), path.join(local()[at], CHAT));

      copier.send({ chats: [CHAT], t: "held" });

      await vi.waitFor(() => {
        expect(told).toContainEqual({ chat: CHAT, stays: true, t: "judged" });
      });
    },
  );
});

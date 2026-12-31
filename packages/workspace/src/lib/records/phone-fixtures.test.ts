// land: every landing
// turn end: packages/workspace/src/lib/records/fixtures/phone/**
import { type AIGatewayModel } from "@instrument-org/ai-gateway";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { AbsolutePathSchema, WorkspaceDirSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { ChatReads } from "../chat-reads";
import { chatComputer } from "../chat-settings";
import { MOVE_WAIT_MS } from "../chat/moved-turn";
import { type AskActions, answerAsksHere } from "../chat/tasks-elsewhere";
import { turnElsewhere } from "../chat/turns-elsewhere";
import {
  chatDir,
  chatIds,
  forgetChatFolders,
  isChatDeleted,
  loadChatIndex,
} from "../record-folders";
import { usePlaces } from "../../test/helpers/use-places";
import { ChatRecords } from "./chat-records";
import { DeviceIdSchema } from "./device-id";
import { parseRecordFileName } from "./file-names";
import { ChatFold } from "./fold";
import { installChatRecords, writingChatRecords } from "./installed-records";
import { localPart } from "./part-paths";
import { parseLogLine, parseSettingLine, recordLine } from "./record";
import { asksModelNote } from "../../model-text/notes/asks-model-text";
import { editedMessageNote } from "../../model-text/notes/edited-message-model-text";
import { type SessionTurn, sessionTurns } from "./session-turns";
import { viewContextModelNote } from "../../model-text/notes/view-context-model-text";
import { recordingWorkspace } from "../../test/helpers/recording-workspace";

const workspace = recordingWorkspace();

/**
 * The logs a phone build writes to have a computer run a chat's turn or
 * stop it, and those it reads (`fixtures/phone/`): the phone app's writer is a second writer of
 * the record format, in Swift, and its tests check it writes these same
 * lines from `cases.json`. This side checks each line reads as written, and
 * that a computer folding the folder takes the phone's asks as it takes
 * another computer's. A change to the format updates the fixtures and the
 * phone's writer together.
 */

const FIXTURES = path.join(import.meta.dirname, "fixtures", "phone");

/** A turn of the case's chat as every reader must read it, `note` saying which kind it is. */
type CaseTurn = Pick<SessionTurn, "ask" | "device" | "message" | "standing"> & {
  how?: string;
  note: string;
  replies: string[];
};
type Case = {
  at: string;
  chat: string;
  /** Whether every reader must take the chat for deleted, where the case is about that. */
  deleted?: boolean;
  /** Whether two of its logs were written without either having read the other. */
  forked?: boolean;
  turns?: CaseTurn[];
};
type Manifest = {
  app: string;
  cases: Record<string, Case>;
  computer: string;
  phone: string;
};

const manifest = JSON.parse(
  await fs.readFile(path.join(FIXTURES, "cases.json"), "utf8"),
) as Manifest; // the fixture this file reads, whose shape it names

const COMPUTER = DeviceIdSchema.parse(manifest.computer);

// The model the computer runs a turn on; the actions only hand it on.
const RUNNABLE = {
  uri: "anthropic/claude-sonnet-5-5",
} as unknown as AIGatewayModel.Type;

function actionsFor() {
  const ran: string[] = [];
  const ranOn: unknown[] = [];
  const told: string[] = [];
  const stopped: string[] = [];
  const actions: AskActions = {
    failTurn: () => Promise.resolve(),
    runTurn: (_chatId, message) => {
      ran.push(message.id);
      // What the model is told of what the person put on the message, with
      // each path as this computer reads it.
      for (const stored of message.parts) {
        const part = localPart(stored, rootDir);
        if (part.type === "data-viewContext") {
          told.push(viewContextModelNote(part.data));
        }
        if (part.type === "data-asks") {
          told.push(asksModelNote(part.data));
        }
      }
      return Promise.resolve();
    },
    startTask: () => Promise.resolve(),
    stop: (_chatId, sessionId) => {
      stopped.push(sessionId);
      return Promise.resolve();
    },
    stoppable: () => Promise.resolve(true),
    turnModel: (_chatId, listed) => {
      ranOn.push(listed);
      return Promise.resolve(RUNNABLE);
    },
  };
  return { actions, ran, ranOn, stopped, told };
}

// This process reads and answers as the computer the fixtures name.
let saved: ReturnType<typeof writingChatRecords>;
let computer: ChatRecords;
let rootDir: string;

beforeAll(() => {
  saved = writingChatRecords();
  computer = new ChatRecords({
    app: "0.0.0-test",
    device: COMPUTER,
    dirOf: chatDir,
    fsync: false,
  });
  installChatRecords(computer);
});

afterAll(async () => {
  installChatRecords(saved);
  await computer.dispose();
});

beforeEach(async () => {
  rootDir = await fs.mkdtemp(path.join(os.tmpdir(), "phone-fixtures-"));
  usePlaces({
    chatsDir: AbsolutePathSchema.parse(path.join(rootDir, "chats")),
    deviceId: COMPUTER,
    rootDir: WorkspaceDirSchema.parse(rootDir),
  });
  forgetChatFolders();
});

afterEach(async () => {
  forgetChatFolders();
  await fs.rm(rootDir, { force: true, recursive: true });
});

/** The case's chat in this computer's chats folder, with its session. */
async function placed(name: string) {
  const { at, chat } = manifest.cases[name] ?? {};
  if (at === undefined || chat === undefined) {
    throw new Error(`No case ${name} in cases.json`);
  }
  const chatsDir = path.join(rootDir, "chats");
  await fs.cp(path.join(FIXTURES, name, chat), path.join(chatsDir, chat), {
    recursive: true,
  });
  await loadChatIndex(chatsDir);
  const chatId = ChatIdSchema.parse(chat);
  const fold = await folded(path.join(FIXTURES, name, chat));
  const sessionId = StoreId.SessionSchema.parse(fold.chat.sessions[0]?.id);
  return { at: new Date(at), chatId, fold, sessionId };
}

/** The case's folder folded, with what its reading passed over. */
async function folded(dir: string) {
  const fold = new ChatFold();
  for (const name of (await fs.readdir(dir)).toSorted()) {
    if (parseRecordFileName(name)) {
      fold.add(name, await fs.readFile(path.join(dir, name)), 0);
    }
  }
  return { chat: fold.chat(), problems: fold.problems() };
}

/** Each ask of the chat with where it stands, by kind: the fold keeps them in the order it read their files. */
async function states(chat: Awaited<ReturnType<typeof placed>>) {
  return (await ChatReads.deviceAsks(chat))
    ._unsafeUnwrap()
    .map((state) => ({
      kind: state.ask.kind,
      reason: state.status === "refused" ? state.reason : undefined,
      status: state.status,
    }))
    .toSorted((a, b) => a.kind.localeCompare(b.kind));
}

describe("the phone's fixture logs", () => {
  it.each(Object.keys(manifest.cases))(
    "%s reads every line as written",
    async (name) => {
      const dir = path.join(FIXTURES, name, manifest.cases[name]?.chat ?? "");
      for (const file of await fs.readdir(dir)) {
        const kind = parseRecordFileName(file)?.kind;
        if (kind === undefined) {
          continue;
        }
        const lines = (await fs.readFile(path.join(dir, file), "utf8"))
          .split("\n")
          .filter(Boolean);
        for (const line of lines) {
          const record =
            kind === "log" ? parseLogLine(line) : parseSettingLine(line);
          expect(record, `${file}: ${line}`).toBeDefined();
          // Nothing the schema drops or fills in: the line is what this
          // build would write for the record it reads.
          expect(JSON.parse(recordLine(record!))).toEqual(JSON.parse(line));
        }
      }
      const { chat, problems } = await folded(dir);
      expect(problems).toEqual([]);
      expect(chat.sessions.map((session) => session.forked)).toEqual([
        manifest.cases[name]?.forked ?? false,
      ]);
    },
  );
});

describe("a computer reading the phone's logs", () => {
  it("takes a new chat's turn with its file", async () => {
    const chat = await placed("new-chat");
    const session = (await ChatReads.session(chat))._unsafeUnwrap();
    expect(session.title).toBe("Untitled chat");
    expect(chat.fold.chat.sessions[0]?.settings.project?.value).toBe(
      "prj_01KXB5K5ZSQNZ8NQJPQRYRAAS1",
    );
    // Kept as the phone's pick, which this computer doesn't follow.
    expect(
      Object.values(chat.fold.chat.sessions[0]?.settings.computerBy ?? {}).map(
        ({ value }) => value,
      ),
    ).toEqual([COMPUTER]);
    expect(await chatComputer(chat.chatId)).toBeUndefined();
    const [message] = (await ChatReads.history(chat))._unsafeUnwrap().messages;
    const attachments = message?.parts.find(
      (part) => part.type === "data-attachments",
    );
    expect(
      attachments?.type === "data-attachments" && attachments.data.files,
    ).toMatchObject([
      {
        filePath: `attachments/${message?.id}/packing list.txt`,
        size: 20,
      },
    ]);
    expect(await states(chat)).toEqual([
      { kind: "turn", reason: undefined, status: "pending" },
    ]);

    const { actions, ran } = actionsFor();
    await answerAsksHere(
      workspace,
      chat.chatId,
      actions,
      new Date(chat.at.getTime() + 5000),
    );

    expect(ran).toEqual([message?.id]);
    expect(await states(chat)).toEqual([
      { kind: "turn", reason: undefined, status: "taken" },
    ]);
  });

  it("tells the model of the places marked in a new chat's files, where they are on this computer", async () => {
    const chat = await placed("new-chat-asks");
    const { actions, told } = actionsFor();

    await answerAsksHere(
      workspace,
      chat.chatId,
      actions,
      new Date(chat.at.getTime() + 5000),
    );

    const menu = path.join(rootDir, "Files", "Menu", "spring menu.md");
    const hours = path.join(rootDir, "Files", "Menu", "opening hours.pdf");
    expect(told.at(-1)).toContain(
      [
        `1. \`spring menu.md\`, lines 12-13 (\`${menu}\`; you reach it at \`${menu}\`)`,
        "   > Lemon tart  4.50",
        "   > Plum cake  4.00",
        "   In the list under Desserts.",
        "   Asked: Raise both by 50 cents",
        `2. \`opening hours.pdf\`, page 1 (\`${hours}\`; you reach it at \`${hours}\`)`,
      ].join("\n"),
    );
  });

  it("puts a reply's message after the reply it read and runs its turn on the model and with the chat and page it names", async () => {
    const chat = await placed("reply");
    const messages = (await ChatReads.history(chat))._unsafeUnwrap().messages;
    expect(messages.map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "user",
    ]);
    const asked = messages.at(-1)?.id;
    expect(
      messages.at(-1)?.parts.find((part) => part.type === "data-suggestions")
        ?.data,
    ).toEqual({
      lines: [
        "Make a planting calendar for them.",
        "Which ones can share a bed?",
      ],
      picked: 0,
    });

    const { actions, ran, ranOn, told } = actionsFor();
    await answerAsksHere(
      workspace,
      chat.chatId,
      actions,
      new Date(chat.at.getTime() + 5000),
    );

    expect(ran).toEqual([asked]);
    expect(ranOn.at(-1)).toEqual({
      id: "claude-sonnet-5-5",
      name: "Claude Sonnet 5.5",
      provider: "claude-account",
    });
    expect(told.join("")).toContain("They attached the chat [Seed order]");
    expect(told.join("")).toContain("https://example.com/frost-dates");
  });

  it("takes a chat the phone branched, its copied turns over, and says where the chat it came from is", async () => {
    const chat = await placed("branch");
    const { messages } = (await ChatReads.history(chat))._unsafeUnwrap();
    expect(messages.map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "user",
    ]);
    const session = (await ChatReads.session(chat))._unsafeUnwrap();
    expect(session).toMatchObject({
      project: "prj_01KXB5K5ZSQNZ8NQJPQRYRAAS1",
      title: "Garden beds 2",
    });
    expect(
      sessionTurns(chat.fold.chat, chat.sessionId).map(
        ({ standing }) => standing,
      ),
    ).toEqual(["over"]);
    const [written] = messages.at(-1)?.parts ?? [];
    const note = written && localPart(written, rootDir);
    if (note?.type !== "data-branchedFrom") {
      throw new Error("The branch doesn't end with its note");
    }
    const from = "2026-12-19-garden-beds-7m2c";
    expect(note.data).toEqual({
      chat: from,
      records: path.join(rootDir, ".instrument", "chats", from),
      title: "Garden beds",
      work: `~/.instrument/work/*/${from}`,
    });

    const { actions, ran } = actionsFor();
    await answerAsksHere(
      workspace,
      chat.chatId,
      actions,
      new Date(chat.at.getTime() + 5000),
    );
    expect(ran).toEqual([]);
  });

  it("takes a message the phone edited in place of the earlier one, which it keeps with its reply", async () => {
    const chat = await placed("edit");
    const edited = StoreId.MessageSchema.parse(
      "msg_01MAA9D7H0A3A3A3A3A3A3A3A3",
    );
    const { messages } = (await ChatReads.history(chat))._unsafeUnwrap();
    expect(messages.map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "user",
    ]);
    const sent = messages.at(-1);
    if (sent?.role !== "user") {
      throw new Error("The edited message isn't the chat's last");
    }
    expect(sent.metadata.earlierVersions).toEqual([edited]);
    expect(
      sent.parts.flatMap((part) =>
        part.type === "data-intent" ? [part.data.text] : [],
      ),
    ).toEqual([editedMessageNote([])]);
    const earlier = (
      await ChatReads.versionTranscript({ ...chat, edited })
    )._unsafeUnwrap();
    expect(earlier.map((message) => message.id)).toEqual([
      edited,
      "msg_01MAA9D7H0A4A4A4A4A4A4A4A4",
    ]);

    // Its file is still the earlier message's copy, which this computer has.
    const { actions, ran } = actionsFor();
    await answerAsksHere(
      workspace,
      chat.chatId,
      actions,
      new Date(chat.at.getTime() + 5000),
    );
    expect(ran).toEqual([sent.id]);
  });

  it("stops the turn it runs for the phone", async () => {
    const chat = await placed("stop");
    expect(await states(chat)).toEqual([
      { kind: "stop", reason: undefined, status: "pending" },
      { kind: "turn", reason: undefined, status: "taken" },
    ]);

    const { actions, stopped } = actionsFor();
    await answerAsksHere(
      workspace,
      chat.chatId,
      actions,
      new Date(chat.at.getTime() + 5000),
    );

    expect(stopped).toEqual([chat.sessionId]);
    expect(await states(chat)).toEqual([
      { kind: "stop", reason: undefined, status: "taken" },
      { kind: "turn", reason: undefined, status: "taken" },
    ]);
  });

  it("stops a turn of its own by the message the phone names", async () => {
    const chat = await placed("stop-by-message");

    const { actions, stopped } = actionsFor();
    await answerAsksHere(
      workspace,
      chat.chatId,
      actions,
      new Date(chat.at.getTime() + 5000),
    );

    expect(stopped).toEqual([chat.sessionId]);
    expect(await states(chat)).toEqual([
      { kind: "stop", reason: undefined, status: "taken" },
    ]);
  });

  it("starts a message the phone moved here once it has waited for the computer before it", async () => {
    const chat = await placed("move");
    const { actions, ran } = actionsFor();
    const looksAfter = (ms: number) =>
      answerAsksHere(
        workspace,
        chat.chatId,
        actions,
        new Date(chat.at.getTime() + ms),
      );

    await looksAfter(MOVE_WAIT_MS - 1000);
    expect(ran).toEqual([]);
    await looksAfter(MOVE_WAIT_MS);

    expect(ran).toEqual(["msg_01MAA6APM08K8K8K8K8K8K8K8T"]);
    // The stop is the other computer's to answer.
    expect(await states(chat)).toEqual([
      { kind: "stop", reason: undefined, status: "pending" },
      { kind: "turn", reason: undefined, status: "taken" },
      { kind: "turn", reason: undefined, status: "taken" },
    ]);
  });

  it("reads each turn the logs hold as the case says the phone must", async () => {
    const { fold, sessionId } = await placed("turns");
    const { turns = [] } = manifest.cases.turns ?? {};
    expect(
      sessionTurns(fold.chat, sessionId).map(
        ({ ask, device, ended, message, replies, standing }) => ({
          ...(ask === undefined ? {} : { ask }),
          device,
          ...(ended && { how: ended.how }),
          message,
          replies: replies.map(({ id }) => id),
          standing,
        }),
      ),
    ).toEqual(turns.map(({ note: _note, ...turn }) => turn));
  });

  it.each(
    Object.entries(manifest.cases).flatMap(([name, { deleted }]) =>
      deleted === undefined ? [] : [{ deleted, name }],
    ),
  )("takes $name for deleted: $deleted", async ({ deleted, name }) => {
    const { chatId } = await placed(name);

    expect(isChatDeleted(chatId)).toBe(deleted);
    expect(chatIds()).toEqual(deleted ? [] : [chatId]);
  });

  it("reads its own refusal of the phone's turn", async () => {
    const chat = await placed("refused");
    expect(await states(chat)).toEqual([
      { kind: "turn", reason: "no-model", status: "refused" },
    ]);
    // Asked by the phone, so not this computer's to show.
    expect(await turnElsewhere(workspace, chat.chatId)).toBeUndefined();
  });
});

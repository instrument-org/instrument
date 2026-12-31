import { createMemoryAppsConfig } from "../apps/memory-config";
import { afterEach, describe, expect, it } from "vitest";

import { ChatReads } from "../chat-reads";
import { ChatIdSchema } from "../../schemas/chat-id";
import { type SessionMessage } from "../../schemas/session/message";
import { StoreId } from "../../schemas/store-id";
import { createMockChatConfig } from "../../test/helpers/mock-chat-config";
import { actionsModelNote } from "../../model-text/notes/actions-model-text";
import { ChatWrites } from "../chat-writes";
import { type PreferenceReads } from "../settings/preference-reads";
import { PERSON_ALLOWS } from "../../test/helpers/person-allows";
import { actionsNoteRows, createActionsPart } from "./actions-part";
import {
  forgetRecordedActions,
  RECORDED_HISTORY,
  type RecordedAction,
  recordActions,
} from "../../test/helpers/recorded-actions";
import { type Action } from "./schema";

const appsConfig = createMemoryAppsConfig();

const MIN = 60_000;
const SENT = new Date("2026-11-05T20:30:00Z");
const chatId = ChatIdSchema.parse("actions-part");

/** Any action without its time. */
type Untimed = Action extends infer A
  ? A extends { at: string }
    ? Omit<A, "at">
    : never
  : never;

/** An action as a reader gives it back, `minutes` before the message. */
function at(minutes: number, input: Untimed): Action {
  return {
    ...input,
    at: new Date(SENT.getTime() - minutes * MIN).toISOString(),
  };
}

describe("actionsNoteRows", () => {
  it("merges a run of one kind into a count, at the newest one's minutes", () => {
    expect(
      actionsNoteRows(
        [
          at(12, { kind: "folder", path: "/Users/mac-user/Downloads" }),
          at(9, { kind: "file", path: "/Users/mac-user/a.txt" }),
          at(8, { kind: "file", path: "/Users/mac-user/b.txt" }),
          at(7.5, { kind: "file", path: "/Users/mac-user/c.txt" }),
          at(6, {
            from: "/Users/mac-user/Downloads",
            kind: "move",
            names: ["a.pdf", "b.pdf"],
            to: "/Users/mac-user/Archive",
          }),
          at(5, {
            from: "/Users/mac-user/Downloads",
            kind: "move",
            names: ["c.pdf"],
            to: "/Users/mac-user/Archive",
          }),
          at(0.5, { kind: "trash", paths: ["/Users/mac-user/old.txt"] }),
        ],
        { chatId, sentAt: SENT },
      ),
    ).toEqual([
      { count: 1, kind: "folder", minutes: 12 },
      { count: 3, kind: "file", minutes: 7 },
      { count: 3, kind: "move", minutes: 5 },
      { count: 1, kind: "trash", minutes: 0 },
    ]);
  });

  it("says which account of a service an app row was about", () => {
    const mercury = {
      hasAccount: true,
      isNamedByPerson: false,
      isUnnamed: false,
      name: "Mercury",
      service: "mercury",
      shared: true,
      slug: "mercury",
      title: "Mercury",
    };
    const second = { ...mercury, slug: "mercury-second" };
    const action = (slug?: string) =>
      at(3, { did: "signed in", kind: "app", name: "Mercury", slug });
    const apps = (slug: string | undefined, here: (typeof mercury)[]) =>
      actionsNoteRows([action(slug)], {
        chatId,
        sentAt: SENT,
        titles: new Map(here.map((app) => [app.slug, app])),
      })[0]?.apps;

    const both = [mercury, second];
    expect(apps("mercury-second", both)).toEqual([
      "another Mercury account (mercury-second)",
    ]);
    expect(apps("mercury", both)).toEqual(["Mercury (mercury)"]);
    expect(apps("mercury", [{ ...mercury, shared: false }])).toEqual([
      "Mercury",
    ]);
    // Removed since, beside one still here, and with none.
    expect(apps("mercury-second", [mercury])).toEqual([
      "Mercury (mercury-second)",
    ]);
    expect(apps("mercury-second", [])).toEqual(["Mercury"]);
    // From before the slug was recorded.
    expect(apps(undefined, both)).toEqual(["Mercury"]);
  });

  it("leaves out what a cap dropped and reading this very chat", () => {
    expect(
      actionsNoteRows(
        [
          at(9, { kind: "file", path: "/Users/mac-user/a.txt" }),
          at(8, { id: chatId, kind: "chat", title: "This one" }),
          at(7, { dropped: 12, kind: "capped", of: "file" }),
          at(6, { kind: "file", path: "/Users/mac-user/b.txt" }),
          at(5, { id: "another", kind: "chat", title: "Kitchen" }),
        ],
        { chatId, sentAt: SENT },
      ),
    ).toEqual([
      { count: 2, kind: "file", minutes: 6 },
      { count: 1, kind: "chat", minutes: 5 },
    ]);
  });

  it("says what was done with an app or a permission as the row's kind", () => {
    const permission = {
      id: "kitchen",
      kind: "permission" as const,
      title: "Kitchen remodel quotes",
    };
    expect(
      actionsNoteRows(
        [
          at(9, { did: "signed in", kind: "app", name: "Gmail" }),
          at(8, { did: "sign-in failed", kind: "app", name: "Linear" }),
          at(7, { did: "disconnected", kind: "app", name: "Gmail" }),
          at(6, { from: "2.0.13", kind: "update", to: "2.0.14" }),
          at(5, {
            ...permission,
            did: "allowed",
            path: "/Users/mac-user/Downloads",
          }),
          at(4, {
            ...permission,
            did: "allowed",
            path: "/Users/mac-user/Documents",
          }),
          at(3, { ...permission, app: "Mail", did: "allowed" }),
          at(2, { ...permission, did: "refused", path: "/Users/mac-user" }),
          at(1, { ...permission, app: "Music", did: "refused" }),
        ],
        { chatId, sentAt: SENT },
      ).map(
        (row) =>
          `${row.kind} ×${row.count}${row.apps ? ` ${row.apps.join("+")}` : ""}`,
      ),
    ).toEqual([
      "app-signed-in ×1 Gmail",
      "app-sign-in-failed ×1 Linear",
      "app-disconnected ×1 Gmail",
      "update ×1",
      "permission-allowed-folder ×2",
      "permission-allowed-app ×1",
      "permission-refused-folder ×1",
      "permission-refused-app ×1",
    ]);
  });

  it("leaves out what the app changed on its own, and reads a rule for every chat as a setting", () => {
    expect(
      actionsNoteRows(
        [
          at(4, {
            by: "app",
            did: "signed out",
            kind: "account",
            name: "Instrument",
          }),
          at(3, {
            by: "app",
            kind: "setting",
            name: "Default model",
            value: "openai/gpt-6 via ChatGPT",
          }),
          at(2, {
            did: "allowed",
            kind: "permission",
            path: "/Users/mac-user/Documents",
          }),
          at(1, {
            did: "archived",
            id: "kitchen",
            kind: "change",
            name: "Kitchen remodel quotes",
            thing: "chat",
          }),
          at(0, {
            did: "added",
            kind: "change",
            name: "/Users/mac-user/Sites/garden",
            thing: "folder",
            to: "Garden",
          }),
        ],
        { chatId, sentAt: SENT },
      ).map((row) => row.kind),
    ).toEqual(["setting", "change-chat", "change-project"]);
  });

  it("names each app of a run of app rows once", () => {
    expect(
      actionsNoteRows(
        [
          at(9, { did: "signed in", kind: "app", name: "GitHub" }),
          at(8, { did: "signed in", kind: "app", name: "Linear" }),
          at(7, { did: "signed in", kind: "app", name: "GitHub" }),
        ],
        { chatId, sentAt: SENT },
      ),
    ).toEqual([
      {
        apps: ["GitHub", "Linear"],
        count: 3,
        kind: "app-signed-in",
        minutes: 7,
      },
    ]);
  });

  it("keeps the newest 8 rows", () => {
    const rows = actionsNoteRows(
      Array.from({ length: 12 }, (_, index) =>
        index % 2 === 0
          ? at(20 - index, { kind: "file", path: `/f${index}` })
          : at(20 - index, { kind: "folder", path: `/d${index}` }),
      ),
      { chatId, sentAt: SENT },
    );
    expect(rows).toHaveLength(8);
    expect(rows[0]).toEqual({ count: 1, kind: "file", minutes: 16 });
    expect(rows.at(-1)).toEqual({ count: 1, kind: "folder", minutes: 9 });
  });

  it("leaves out the app's own screens, which run on between what is kept", () => {
    expect(
      actionsNoteRows(
        [
          at(9, { kind: "file", path: "/Users/mac-user/a.txt" }),
          at(8, { kind: "screen", name: "Settings › Models" }),
          at(7, { kind: "file", path: "/Users/mac-user/b.txt" }),
        ],
        { chatId, sentAt: SENT },
      ),
    ).toEqual([{ count: 2, kind: "file", minutes: 7 }]);
  });
});

describe("actionsModelNote", () => {
  it("says what was done with apps and permissions, and an update", () => {
    expect(
      actionsModelNote({
        rows: [
          { apps: ["GitHub"], count: 1, kind: "app-signed-in", minutes: 31 },
          { count: 1, kind: "app-signed-in", minutes: 30 },
          {
            apps: ["Gmail", "Linear"],
            count: 2,
            kind: "app-disconnected",
            minutes: 29,
          },
          {
            apps: ["Gmail", "Linear", "Notion"],
            count: 3,
            kind: "app-sign-in-failed",
            minutes: 28,
          },
          { count: 1, kind: "update", minutes: 27 },
          { count: 1, kind: "permission-allowed-folder", minutes: 4 },
          { count: 1, kind: "permission-allowed-app", minutes: 3 },
          { count: 2, kind: "permission-refused-folder", minutes: 2 },
          { count: 1, kind: "permission-refused-app", minutes: 1 },
        ],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      Background, not something they sent: what the user did in this app before this message. When their words point at one of these, \`instrument activity\` gives its name and path.
      - 31m ago · signed in to GitHub
      - 30m ago · signed in to an app
      - 29m ago · disconnected Gmail and Linear
      - 28m ago · couldn't sign in to Gmail, Linear and Notion
      - 27m ago · updated Instrument
      - 4m ago · allowed a chat to use a folder
      - 3m ago · allowed a chat to use an app
      - 2m ago · refused chats 2 folders
      - 1m ago · refused a chat an app
      </instrument-system-note>"
    `);
  });

  it("says the kinds of things done, without their names, and where the names are", () => {
    expect(
      actionsModelNote({
        rows: [
          { count: 1, kind: "folder", minutes: 12 },
          { count: 3, kind: "file", minutes: 9 },
          { count: 3, kind: "move", minutes: 6 },
          { count: 1, kind: "chat", minutes: 2 },
          { count: 1, kind: "error", minutes: 0 },
        ],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      Background, not something they sent: what the user did in this app before this message. When their words point at one of these, \`instrument activity\` gives its name and path.
      - 12m ago · opened a folder in Files
      - 9m ago · opened 3 files
      - 6m ago · moved 3 files
      - 2m ago · read another chat
      - now · saw an error
      </instrument-system-note>"
    `);
  });

  it("says bookmarks changed, whether the user added them or undid an agent's changes", () => {
    const rows = actionsNoteRows(
      [
        at(9, {
          did: "added",
          kind: "change",
          name: "Harbor timetable",
          thing: "bookmark",
        }),
        at(6, {
          did: "removed",
          kind: "change",
          name: "3 bookmarks",
          thing: "bookmarks",
        }),
        at(5, { kind: "file", path: "/Users/mac-user/a.txt" }),
        at(2, {
          did: "undone",
          kind: "change",
          name: "2 bookmarks",
          thing: "bookmarks",
        }),
      ],
      { chatId, sentAt: SENT },
    );
    expect(actionsModelNote({ rows })).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      Background, not something they sent: what the user did in this app before this message. When their words point at one of these, \`instrument activity\` gives its name and path.
      - 6m ago · changed bookmarks
      - 5m ago · opened a file
      - 2m ago · changed bookmarks
      </instrument-system-note>"
    `);
  });
});

describe("createActionsPart", () => {
  async function setup() {
    createMockChatConfig(chatId);
    const sessionId = StoreId.newSessionId();
    await ChatWrites.startSession(chatId, {
      createdAt: new Date(0),
      id: sessionId,
    });

    /** Records each action `ago` minutes before the message. */
    function logged(actions: [ago: number, RecordedAction][]) {
      recordActions(
        actions.map(([ago, action]) => [SENT.getTime() - ago * MIN, action]),
      );
    }

    /** A message the user typed in the chat, `ago` minutes before this one. */
    async function typed(ago: number, text = "Hello") {
      const createdAt = new Date(SENT.getTime() - ago * MIN);
      const messageId = StoreId.newMessageId();
      await ChatWrites.saveMessageWithParts(
        {
          id: messageId,
          metadata: { createdAt, sessionId },
          parts: [
            {
              metadata: {
                createdAt,
                id: StoreId.newPartId(),
                messageId,
                sessionId,
              },
              text,
              type: "text",
            },
          ],
          role: "user",
        } satisfies SessionMessage.UserWithParts,
        chatId,
      );
    }

    /** A task finishing, which wakes the chat on the user's role with no words. */
    async function wake(ago: number) {
      const createdAt = new Date(SENT.getTime() - ago * MIN);
      const messageId = StoreId.newMessageId();
      await ChatWrites.saveMessageWithParts(
        {
          id: messageId,
          metadata: { createdAt, sessionId },
          parts: [
            {
              data: { events: [] },
              metadata: {
                createdAt,
                id: StoreId.newPartId(),
                messageId,
                sessionId,
              },
              type: "data-taskEvent",
            },
          ],
          role: "user",
        } satisfies SessionMessage.UserWithParts,
        chatId,
      );
    }

    const rows = async (preferences: PreferenceReads = PERSON_ALLOWS) => {
      const part = await createActionsPart({
        apps: appsConfig,
        history: (
          await ChatReads.history({ chatId, sessionId })
        )._unsafeUnwrap().messages,
        chatId,
        createdAt: SENT,
        messageId: StoreId.newMessageId(),
        personData: RECORDED_HISTORY,
        preferences,
        sessionId,
      });
      return part?.type === "data-actions" ? part.data : part;
    };

    return { logged, rows, typed, wake };
  }

  afterEach(() => {
    forgetRecordedActions();
  });

  it("reaches 30 minutes back on the chat's first message", async () => {
    const { logged, rows } = await setup();
    logged([
      [45, { kind: "folder", path: "/Users/mac-user/Old" }],
      [20, { kind: "file", path: "/Users/mac-user/a.txt" }],
      [2, { kind: "page", url: "https://example.com/" }],
    ]);

    expect(await rows()).toEqual({
      rows: [
        { count: 1, kind: "file", minutes: 20 },
        { count: 1, kind: "page", minutes: 2 },
      ],
    });
  });

  it("starts after the last message the user typed, past a task's wake", async () => {
    const { logged, rows, typed, wake } = await setup();
    logged([
      [20, { kind: "file", path: "/Users/mac-user/before.txt" }],
      [5, { kind: "folder", path: "/Users/mac-user/Taxes" }],
      [1, { kind: "file", path: "/Users/mac-user/Taxes/1099.txt" }],
    ]);
    await typed(10);
    await wake(3);

    expect(await rows()).toEqual({
      rows: [
        { count: 1, kind: "folder", minutes: 5 },
        { count: 1, kind: "file", minutes: 1 },
      ],
    });
  });

  it("adds nothing when nothing was done since", async () => {
    const { logged, rows, typed } = await setup();
    logged([[20, { kind: "file", path: "/Users/mac-user/a.txt" }]]);
    await typed(10);

    expect(await rows()).toBeUndefined();
  });

  it("adds nothing while the user keeps what they do to themselves", async () => {
    const { logged, rows } = await setup();
    logged([[2, { kind: "file", path: "/Users/mac-user/a.txt" }]]);

    expect(
      await rows({ ...PERSON_ALLOWS, mayShareActions: () => false }),
    ).toBeUndefined();
  });
});

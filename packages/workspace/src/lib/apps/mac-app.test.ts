import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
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
  onTestFinished,
  vi,
} from "vitest";
import { z } from "zod";

import { type WorkspaceAppsConfig } from "../../types";
import { ChatIdSchema } from "../../schemas/chat-id";
import { AbsolutePathSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import {
  connectMacApp,
  macAppsStandIn,
} from "../../test/helpers/mac-apps-launch";
import { writeMessagesDatabase } from "../../test/helpers/messages-database";
import { createMockChatConfig } from "../../test/helpers/mock-chat-config";
import { openPermissionAsks } from "../chat/asks";
import { listFolder } from "../chat/folder-look";
import { ChatWrites } from "../chat-writes";
import { createLocalBashEnv } from "../create-bash-env";
import { publisher } from "../../rpc/publisher";
import {
  lookAgainAtMacApp,
  lookAgainAtMacApps,
  noteMacAppAnswer,
} from "../permissions/macos";
import { installMacosAccess } from "../permissions/macos-access";
import { updatePermissionSettings } from "../permissions/rules";
import { chatDir, sessionOfChat } from "../record-folders";
import { workDir } from "../work-dir";
import { withRaisedAsks } from "../shell-commands/raised-asks";
import { createMemoryAppsConfig } from "./memory-config";
import {
  askMacosForBundledApp,
  connectionAsMacosSays,
  folderToChooseFor,
  lookAgainAtBundledMacApps,
  macAppFoldersToChoose,
  macosRefusalCard,
} from "./mac-app";
import { bundledMacApp } from "./bundled-mac-app";
import { AppManifestSchema, AppSlugSchema } from "./manifest";
import { setUpFromDirectory } from "./set-up";
import { recordConnection } from "./connection";
import { loadApp, readAppGuide, writeApp, writeAppGuide } from "./store";
import { SETTINGS_ARE_THE_CHATS } from "../../model-text/commands/settings-command";
import {
  beginSettingChangeTracking,
  consumeSettingChanges,
  settingValues,
  undoSettingChanges,
} from "../setting-changes";
import { beginTurn, withTurnContext } from "../turn-context";
import { usePlaces } from "../../test/helpers/use-places";

// These are about where a call goes; the guide before a first call is the
// app-call and app-request-guide tests' to cover.
vi.mock("./guide-hand-off", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./guide-hand-off")>()),
  anyAppGuideHandedOver: () => true,
  appGuideHandedOver: () => true,
}));

// No look inside this computer's own Messages folder.
vi.mock(import("../chat/folder-look"), () => ({
  listFolder: vi.fn(() => Promise.resolve("missing" as const)),
}));

const PHOTOS = { bundleId: "com.apple.Photos", name: "Photos" };

let scratch: string;
let standIn: ReturnType<typeof macAppsStandIn>;
let apps: WorkspaceAppsConfig;

beforeAll(async () => {
  scratch = await mkdtemp(path.join(os.tmpdir(), "mac-apps-"));
});

afterAll(async () => {
  await rm(scratch, { force: true, recursive: true });
});

beforeEach(() => {
  apps = createMemoryAppsConfig();
  standIn = macAppsStandIn(path.join(scratch, String(Date.now())));
});

afterEach(async () => {
  await updatePermissionSettings((rules) => ({ ...rules, apps: [] }));
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/**
 * A chat with the Mac apps' stand-in server for the workspace and `server`
 * connected, and what `exec` answers in its shell, with the cards its
 * commands raised. The chat's places are a workspace of its own, so the app
 * is connected once it is made.
 */
async function chatWith(
  name: string,
  server: string,
  access: Parameters<typeof installMacosAccess>[0] = {},
) {
  const { chatId, services } = createMockChatConfig(ChatIdSchema.parse(name));
  ({ apps } = services);
  usePlaces({
    // The stand-in answers for the helper, which is only named here.
    macHelperBinPath: AbsolutePathSchema.parse("/app/bin/instrument-mac"),
    macAppsServer: standIn.launch,
  });
  onTestFinished(installMacosAccess(access));
  await mkdir(chatDir(chatId), { recursive: true });
  await mkdir(workDir(chatId), { recursive: true });
  await connectMacApp(apps, server);
  // The chat's own session, whose log a card is written to.
  const sessionId = sessionOfChat(chatId) ?? StoreId.newSessionId();
  await ChatWrites.startSession(chatId, {
    createdAt: new Date(),
    id: sessionId,
  });
  return {
    chatId,
    exec: async (
      command: string,
      role: "chat" | "task" = "chat",
      signal?: AbortSignal,
    ) => {
      const bash = await createLocalBashEnv({
        chatId,
        role,
        services,
        sessionId,
      });
      const asks: string[] = [];
      const result = await withRaisedAsks(asks, () =>
        bash.exec(command, { signal }),
      );
      return { asks, result };
    },
    sessionId,
  };
}

/** Each screen's picture in the stand-in's store. */
async function wallpapers(): Promise<unknown[]> {
  const stored: unknown = JSON.parse(await readFile(standIn.store, "utf8"));
  return z.object({ wallpapers: z.array(z.unknown()) }).parse(stored)
    .wallpapers;
}

// The Mac's own program, which only a Mac has.
describe.runIf(process.platform === "darwin")(
  "the shortcuts command beside the connected Shortcuts app",
  () => {
    it("points to the app's tools, unless Settings never allows Shortcuts", async () => {
      const chat = await chatWith("mac-app-shortcuts-command", "shortcuts");
      const connected = await chat.exec("shortcuts list");
      expect(connected.result.exitCode).toBe(1);
      expect(connected.result.stderr).toMatchInlineSnapshot(`
        "shortcuts: refused: Shortcuts is connected, so use its tools and don't ask again: \`instrument app tools shortcuts\` lists them. Only work they can't do, like handing over a file, needs \`shortcuts\` itself: ask for Shortcuts with ask_permission then.
        "
      `);

      await updatePermissionSettings((rules) => ({
        ...rules,
        apps: [{ addedAt: new Date(), level: "never", name: "Shortcuts" }],
      }));
      const never = await chat.exec("shortcuts list");
      expect(never.result.stderr).toMatchInlineSnapshot(`
        "shortcuts: refused: Shortcuts is marked Not allowed in Settings › Permissions, so Instrument won't use it. Only they can change that setting.
        "
      `);
    }, 30_000);
  },
);

describe("a call to a Mac app", () => {
  it("is refused once Settings marks the app Not allowed", async () => {
    const chat = await chatWith("mac-app-never", "apple-reminders");
    await updatePermissionSettings((rules) => ({
      ...rules,
      apps: [{ addedAt: new Date(), level: "never", name: "Reminders" }],
    }));
    const { asks, result } = await chat.exec(
      `instrument app call apple-reminders add_reminder '{"title": "Call the roofer"}'`,
    );
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toMatchInlineSnapshot(`
      "instrument app: Reminders is marked Not allowed in Settings › Permissions, so Instrument won't use it. Only they can change that setting.
      "
    `);
    expect(asks).toEqual([]);
    expect(standIn.calls()).toEqual([]);
  });

  it("is refused for an app whose own developer wrote the server", async () => {
    const chat = await chatWith("mac-app-never-developers", "apple-reminders");
    const slug = AppSlugSchema.parse("planner");
    const manifest = AppManifestSchema.parse({
      auth: { kind: "none" },
      macApp: "com.example.planner",
      package: "Contents/MacOS/PlannerMCP",
      runtime: "app",
      type: "mcp-local",
    });
    await writeApp({ guide: "Planner", manifest, name: "Planner", slug });
    const { manifestHash } = (await loadApp(slug))._unsafeUnwrap();
    await recordConnection(apps, slug, {
      approvedManifestHash: manifestHash,
      manifestHash,
      status: "connected",
    });
    await updatePermissionSettings((rules) => ({
      ...rules,
      apps: [{ addedAt: new Date(), level: "never", name: "Planner" }],
    }));
    const { result } = await chat.exec(
      `instrument app call planner add_task '{"title": "Call the roofer"}'`,
    );
    expect(result.stderr).toContain(
      "Planner is marked Not allowed in Settings",
    );
  });

  it("has a settings change on the turn's card, which Undo takes back", async () => {
    const chat = await chatWith("mac-app-settings", "system-settings");
    const turn = { id: chat.chatId, sessionId: chat.sessionId };
    beginTurn(turn);
    beginSettingChangeTracking(turn);
    const set = await withTurnContext(turn, () =>
      chat.exec(
        `instrument app call system-settings set_settings '{"dark_mode": true, "hide_dock": false, "stay_awake_until": "2099-01-01T12:00:00Z"}'`,
      ),
    );
    expect(set.result.stderr).toBe("");
    expect(JSON.parse(set.result.stdout)).toMatchObject({
      notChanged: [{ id: "hide_dock", why: "Already Off." }],
    });
    const changes = consumeSettingChanges(turn);
    expect(changes).toEqual([
      {
        after: { label: "On", value: "true" },
        before: { label: "Off", value: "false" },
        id: "computer:dark_mode",
        title: "Dark mode",
      },
      {
        after: {
          label: expect.any(String),
          value: '"2099-01-01T12:00:00.000Z"',
        },
        before: { label: "Off", value: "false" },
        id: "computer:stay_awake_until",
        title: "Stay awake",
      },
    ]);

    const values = await settingValues({}, ["computer:dark_mode"]);
    expect(values.get("computer:dark_mode")).toBe("true");
    const undo = () => undoSettingChanges({}, changes);
    // The app starts the server itself here, and finds what the chat's call
    // left running.
    expect(await undo()).toMatchObject({ skipped: 0, undone: 2 });
    // Off again, so neither holds what the change set.
    expect(await undo()).toMatchObject({ skipped: 2, undone: 0 });
  }, 60_000);

  it("has what a stopped call had changed on the turn's card", async () => {
    const chat = await chatWith("mac-app-settings-stop", "system-settings");
    const turn = { id: chat.chatId, sessionId: chat.sessionId };
    beginTurn(turn);
    beginSettingChangeTracking(turn);
    const stop = new AbortController();
    const set = withTurnContext(turn, () =>
      chat.exec(
        `instrument app call system-settings set_settings '{"dark_mode": true, "display_arrangement": "mirror"}'`,
        "chat",
        stop.signal,
      ),
    );
    await vi.waitFor(
      () => {
        expect(
          standIn.calls().some(({ helper }) => helper?.[0] === "try-displays"),
        ).toBe(true);
      },
      { timeout: 30_000 },
    );
    stop.abort();
    await set;
    expect(consumeSettingChanges(turn)).toMatchObject([
      { before: { value: "false" }, id: "computer:dark_mode" },
    ]);
  }, 60_000);

  it("isn't undone over a wallpaper the person gave another screen since", async () => {
    const chat = await chatWith("mac-app-wallpaper", "system-settings");
    const picture = path.join(workDir(chat.chatId), "new.png");
    await writeFile(picture, "image");
    const turn = { id: chat.chatId, sessionId: chat.sessionId };
    beginTurn(turn);
    beginSettingChangeTracking(turn);
    const set = await withTurnContext(turn, () =>
      chat.exec(
        `instrument app call system-settings set_settings '{"wallpaper": "new.png"}'`,
      ),
    );
    expect(set.result.stderr).toBe("");
    const changes = consumeSettingChanges(turn);
    expect(changes).toMatchObject([{ id: "computer:wallpaper" }]);

    const [main] = await wallpapers();
    await writeFile(
      standIn.store,
      JSON.stringify({ wallpapers: [main, "/a/holiday.jpg"] }),
    );
    expect(await undoSettingChanges({}, changes)).toMatchObject({ undone: 0 });
    expect(await wallpapers()).toEqual([main, "/a/holiday.jpg"]);

    await writeFile(
      standIn.store,
      JSON.stringify({ wallpapers: [main, main] }),
    );
    expect(await undoSettingChanges({}, changes)).toMatchObject({ undone: 1 });
    expect(await wallpapers()).toEqual(["/a/old.jpg", "/a/old.jpg"]);
  }, 60_000);

  it("leaves a task's settings change to the chat", async () => {
    const chat = await chatWith("mac-app-settings-task", "system-settings");
    const { result } = await chat.exec(
      `instrument app call system-settings set_settings '{"dark_mode": true}'`,
      "task",
    );
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain(SETTINGS_ARE_THE_CHATS);
    expect(standIn.calls()).toEqual([]);
  });

  it("goes to the app's own server and answers its tool's text", async () => {
    const chat = await chatWith("mac-app-reminder", "apple-reminders");
    const { asks, result } = await chat.exec(
      `instrument app call apple-reminders add_reminder '{"title": "Call the roofer", "due": "tomorrow"}'`,
    );
    expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout)).toEqual({
      reminder: {
        completed: false,
        due: "tomorrow",
        id: "R1",
        link: "x-apple-reminderkit://REMCDReminder/R1",
        list: "Reminders",
        notes: null,
        priority: null,
        title: "Call the roofer",
      },
    });
    expect(asks).toEqual([]);
    expect(standIn.calls()).toEqual([
      {
        helper: [
          "add-reminder",
          "--due",
          "tomorrow",
          "--title",
          "Call the roofer",
        ],
        server: "apple-reminders",
      },
    ]);
  }, 30_000);

  it("changes and deletes a reminder by the id it was added with", async () => {
    const chat = await chatWith("mac-app-reminder-change", "apple-reminders");
    const call = async (tool: string, args: object) => {
      const { result } = await chat.exec(
        `instrument app call apple-reminders ${tool} '${JSON.stringify(args)}'`,
      );
      expect(result.stderr).toBe("");
      return JSON.parse(result.stdout) as unknown;
    };
    await call("add_reminder", { title: "Call the roofer" });
    await call("complete_reminder", { id: "R1" });
    await call("update_reminder", { id: "R1", notes: "", priority: "high" });
    expect(await call("list_reminders", { all: true })).toMatchObject({
      reminders: [{ completed: true, id: "R1", notes: null, priority: "high" }],
    });
    expect(await call("delete_reminder", { id: "R1" })).toEqual({
      deleted: "Call the roofer",
      id: "R1",
    });
    expect(await call("list_reminders", { all: true })).toEqual({
      reminders: [],
    });
    const missing = await chat.exec(
      `instrument app call apple-reminders delete_reminder '{"id": "R1"}'`,
    );
    expect(missing.result.exitCode).not.toBe(0);
    expect(missing.result.stderr).toContain("R1");
  }, 30_000);

  it("adds an urgent reminder with an image from the chat's folder", async () => {
    const chat = await chatWith("mac-app-reminder-image", "apple-reminders");
    const file = path.join(workDir(chat.chatId), "leak.png");
    await writeFile(file, "image");
    const add = (args: object) =>
      chat.exec(
        `instrument app call apple-reminders add_reminder '${JSON.stringify(args)}'`,
      );
    const { result } = await add({
      due: "2026-11-10T09:00",
      images: ["leak.png"],
      title: "Call the roofer",
      urgent: true,
    });
    expect(result.stderr).toBe("");
    expect(JSON.parse(result.stdout)).toMatchObject({
      reminder: { images: 1, urgent: true },
    });
    expect(standIn.calls().at(-1)?.helper).toContain(await realpath(file));
    const untimed = await add({
      due: "2026-11-10",
      title: "Call the roofer",
      urgent: true,
    });
    expect(untimed.result.exitCode).not.toBe(0);
    expect(untimed.result.stderr).toContain("has no time");
  }, 30_000);

  it("puts contacts in a group, making it, and deletes one", async () => {
    const chat = await chatWith("mac-app-contacts-group", "apple-contacts");
    const call = async (tool: string, args: object) => {
      const { result } = await chat.exec(
        `instrument app call apple-contacts ${tool} '${JSON.stringify(args)}'`,
      );
      expect(result.stderr).toBe("");
      return JSON.parse(result.stdout) as unknown;
    };
    expect(
      await call("add_contact", {
        emails: [{ label: "work", value: "maya@example.com" }],
        family_name: "Lee",
        given_name: "Maya",
      }),
    ).toMatchObject({
      contact: {
        emails: [{ label: "work", value: "maya@example.com" }],
        id: "C4:ABPerson",
        link: "addressbook://C4%3AABPerson",
        name: "Maya Lee",
      },
    });
    await call("update_contact", { id: "C4:ABPerson", job_title: "Editor" });
    expect(
      await call("add_to_group", {
        group: "Old",
        ids: ["A1:ABPerson", "C4:ABPerson"],
      }),
    ).toMatchObject({ group: { count: 2, name: "Old" } });
    expect(await call("search_contacts", { search: "maya" })).toMatchObject({
      contacts: [{ jobTitle: "Editor", name: "Maya Lee" }],
    });
    expect(await call("delete_contact", { id: "C4:ABPerson" })).toEqual({
      deleted: "Maya Lee",
      id: "C4:ABPerson",
    });
  }, 30_000);

  // The denial the server names is macOS's own, so it becomes the card
  // that opens the setting, and the bash call ends the turn on it.
  it("raises the macOS card when macOS refuses, and exits 2", async () => {
    // macOS can't say ahead of the call, as for an app it answers about
    // only while it runs, so the call is what finds out.
    const chat = await chatWith("mac-app-refused", "apple-calendar", {
      macAppAccess: () => Promise.resolve("unknown"),
    });
    standIn.refuse(["apple-calendar"]);
    const { asks, result } = await chat.exec(
      `instrument app call apple-calendar add_event '{"title": "Dinner with Sam", "start": "2026-11-06T19:00"}'`,
    );
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain(
      "macOS itself keeps Instrument out of Calendar",
    );
    const cards = await openPermissionAsks(chat.chatId);
    expect(cards).toMatchObject([
      { kind: "app", status: "macos-refused", target: "Calendar" },
    ]);
    expect(asks).toEqual(cards.map((card) => card.id));
    // A second call, as a script that caught the first one makes, meets
    // macOS's last answer, joins the card that is up and reaches nothing.
    const again = await chat.exec(
      `instrument app call apple-calendar list_calendars '{}'`,
    );
    expect(again.result.exitCode).toBe(2);
    expect(again.asks).toEqual(asks);
    expect(standIn.calls()).toHaveLength(1);
    noteMacAppAnswer(
      { bundleId: "com.apple.iCal", name: "Calendar" },
      "allowed",
    );
  }, 30_000);

  // A script meets the same card through the dispatcher's card kind, and
  // its bash call ends the turn on it, whatever the script does after.
  it("hands a script CardShown when macOS refuses", async () => {
    const chat = await chatWith("mac-app-script-refused", "apple-calendar", {
      macAppAccess: () => Promise.resolve("unknown"),
    });
    standIn.refuse(["apple-calendar"]);
    const { asks, result } = await chat.exec(
      `node -e 'instrument.apps["apple-calendar"].add_event({ title: "Lunch", start: "today" }).catch((error) => console.log(error.name))'`,
    );
    expect(result.stdout).toBe("CardShown\n");
    expect(asks).toHaveLength(1);
    noteMacAppAnswer(
      { bundleId: "com.apple.iCal", name: "Calendar" },
      "allowed",
    );
  }, 30_000);

  // macOS saying no before anything runs is the same card, and nothing
  // reaches the server.
  it("raises the card before the call when macOS already says no", async () => {
    const chat = await chatWith("mac-app-standing", "apple-contacts", {
      macAppAccess: () => Promise.resolve("denied"),
    });
    const { asks, result } = await chat.exec(
      `instrument app call apple-contacts search_contacts '{"search": "Maya"}'`,
    );
    expect(result.exitCode).toBe(2);
    expect(asks).toHaveLength(1);
    expect(standIn.calls()).toEqual([]);
    noteMacAppAnswer(
      { bundleId: "com.apple.AddressBook", name: "Contacts" },
      "allowed",
    );
  }, 30_000);

  // Reading Messages' history reads its folder, which macOS guards apart
  // from controlling Messages, so no Automation card goes up before it.
  it("asks macOS nothing before reading Messages' history", async () => {
    const chat = await chatWith("mac-app-messages-history", "apple-messages", {
      macAppAccess: () => Promise.resolve("denied"),
    });
    const { asks, result } = await chat.exec(
      `instrument app call apple-messages list_conversations '{}'`,
    );
    expect(asks).toEqual([]);
    expect(`${result.stdout}${result.stderr}`).toContain(
      "never been signed in",
    );
  }, 30_000);

  // A folder where the database should be is refused the way macOS refuses
  // the real one: found, and not opened.
  it("raises a card for Voice Memos' folder when macOS refuses it, giving the chat no folder", async () => {
    await mkdir(path.join(standIn.recordings, "CloudRecordings.db"), {
      recursive: true,
    });
    const chat = await chatWith("mac-app-voice-memos", "apple-voice-memos", {
      macAppAccess: () => Promise.resolve("denied"),
    });
    const { asks, result } = await chat.exec(
      `instrument app call apple-voice-memos find_recordings '{}'`,
    );
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain(
      "the folder Voice Memos stores its data in",
    );
    const cards = await openPermissionAsks(chat.chatId);
    expect(cards).toMatchObject([
      {
        kind: "folder",
        status: "macos-refused",
        target: path.dirname(standIn.recordings),
      },
    ]);
    expect(asks).toEqual(cards.map((card) => card.id));
  }, 30_000);

  // Messages' own folder open and Attachments closed is how macOS 27.3
  // stands once the person has chosen Messages.
  it.skipIf(process.platform === "win32")(
    "raises a card for Messages' attachments alone, whose yes finishes the copy",
    async () => {
      const attachments = path.join(standIn.messages, "Attachments");
      const photo = path.join(attachments, "IMG_1.heic");
      await mkdir(attachments, { recursive: true });
      await writeFile(photo, "a photo");
      writeMessagesDatabase(path.join(standIn.messages, "chat.db"), {
        chats: [{ handles: [1] }],
        handles: ["+16155550100"],
        messages: [
          {
            at: "2026-11-02T09:00:00Z",
            attachments: [
              { file: photo, mime: "image/heic", name: "IMG_1.heic" },
            ],
            chat: 1,
            from: 1,
          },
        ],
      });
      await chmod(attachments, 0o000);
      const chat = await chatWith("mac-app-attachments", "apple-messages");
      const copy = `instrument app call apple-messages export_attachments '{"ids": [1], "to": "."}'`;
      try {
        const { asks, result } = await chat.exec(copy);
        expect(result.exitCode).toBe(2);
        expect(result.stderr).toContain(
          "the folder Messages stores the photos and files of its conversations in",
        );
        const cards = await openPermissionAsks(chat.chatId);
        expect(cards).toMatchObject([
          { kind: "folder", status: "macos-refused", target: attachments },
        ]);
        expect(asks).toEqual(cards.map((card) => card.id));
      } finally {
        await chmod(attachments, 0o700);
      }
      const { result } = await chat.exec(copy);
      expect(result.stderr).toBe("");
      expect(
        await readFile(path.join(workDir(chat.chatId), "IMG_1.heic"), "utf8"),
      ).toBe("a photo");
    },
    30_000,
  );

  // Photos' search controls Photos, which macOS asks about under Automation
  // apart from the library, so its card goes up before the search runs.
  it.each([
    ["not-asked", "macos-asking"],
    ["denied", "macos-refused"],
  ] as const)(
    "raises Automation's card before a Photos search left %s",
    async (answer, status) => {
      const asked: unknown[] = [];
      const chat = await chatWith(`mac-app-photos-${answer}`, "apple-photos", {
        macAppAccess: (_app, options) => {
          asked.push(options);
          return Promise.resolve(options.automation ? answer : "allowed");
        },
      });
      const { asks, result } = await chat.exec(
        `instrument app call apple-photos find_photos '{"search": "boarding pass"}'`,
      );
      expect(result.exitCode).toBe(2);
      expect(result.stderr).toContain("control");
      expect(asked).toEqual([
        { request: false },
        { automation: true, request: false },
        // Its prompt, where nobody has answered it.
        ...(answer === "not-asked"
          ? [{ automation: true, request: true }]
          : []),
      ]);
      expect(standIn.calls()).toEqual([]);
      const cards = await openPermissionAsks(chat.chatId);
      expect(cards).toMatchObject([
        { automation: true, kind: "app", status, target: "Photos" },
      ]);
      expect(asks).toEqual(cards.map((card) => card.id));
      // Finding by date needs the library alone, which macOS allows.
      const byDate = await chat.exec(
        `instrument app call apple-photos find_photos '{"from": "today"}'`,
      );
      expect(byDate.result.exitCode).toBe(0);
      expect(byDate.asks).toEqual([]);
      noteMacAppAnswer(PHOTOS, "allowed", { automation: true });
    },
    30_000,
  );

  // macOS couldn't say ahead of the search, so the search is what finds
  // out, and its refusal names Automation.
  it("raises Automation's card when a Photos search is refused", async () => {
    const chat = await chatWith("mac-app-photos-refused", "apple-photos", {
      macAppAccess: () => Promise.resolve("unknown"),
    });
    standIn.refuse(["apple-photos"]);
    const { result } = await chat.exec(
      `instrument app call apple-photos find_photos '{"search": "boarding pass"}'`,
    );
    expect(result.exitCode).toBe(2);
    expect(await openPermissionAsks(chat.chatId)).toMatchObject([
      {
        automation: true,
        kind: "app",
        status: "macos-refused",
        target: "Photos",
      },
    ]);
    noteMacAppAnswer(PHOTOS, "allowed", { automation: true });
  }, 30_000);

  /** A chat whose first message macOS asks about, and the person's answer to its prompt. */
  async function chatAskedToSend(name: string) {
    let answer: (said: "allowed" | "denied") => void = () => {};
    const prompt = vi.fn(
      () =>
        new Promise<"allowed" | "denied">((resolve) => {
          answer = resolve;
        }),
    );
    const chat = await chatWith(name, "apple-messages", {
      macAppAccess: (_app, { request }) =>
        request ? prompt() : Promise.resolve("not-asked"),
    });
    const stop = new AbortController();
    const sent = chat.exec(
      `instrument app call apple-messages send_message '{"to": "+16155550100", "text": "On my way"}'`,
      "chat",
      stop.signal,
    );
    await vi.waitFor(
      () => {
        expect(prompt).toHaveBeenCalled();
      },
      { timeout: 30_000 },
    );
    return { allow: () => answer("allowed"), chat, sent, stop };
  }

  it("sends the message in the same call once the person allows it, with no card", async () => {
    const { allow, chat, sent } = await chatAskedToSend("mac-app-send-held");
    expect(standIn.calls()).toEqual([]);
    expect(await openPermissionAsks(chat.chatId)).toEqual([]);

    allow();
    const { asks, result } = await sent;
    expect(result.stderr).toBe("");
    expect(asks).toEqual([]);
    expect(standIn.calls().length).toBeGreaterThan(0);
  }, 60_000);

  it("sends nothing when the chat was stopped before the person allowed it", async () => {
    const { allow, chat, sent, stop } = await chatAskedToSend(
      "mac-app-send-stopped",
    );
    stop.abort();
    await sent;
    allow();
    // A later call that does run shows nothing of the stopped one came first.
    await chat.exec(`instrument app call apple-messages list_chats '{}'`);
    expect(
      standIn.calls().filter((made) => made.values?.includes("On my way")),
    ).toEqual([]);
    expect(await openPermissionAsks(chat.chatId)).toEqual([]);
  }, 60_000);

  // Sending controls Messages, which macOS alone is asked about then.
  it("raises Automation's card before a message is sent", async () => {
    const asked: unknown[] = [];
    const chat = await chatWith("mac-app-messages-send", "apple-messages", {
      macAppAccess: (_app, options) => {
        asked.push(options);
        return Promise.resolve("denied");
      },
    });
    const { result } = await chat.exec(
      `instrument app call apple-messages send_message '{"to": "+16155550100", "text": "On my way"}'`,
    );
    expect(result.exitCode).toBe(2);
    expect(asked).toEqual([{ automation: true, request: false }]);
    expect(standIn.calls()).toEqual([]);
    expect(await openPermissionAsks(chat.chatId)).toMatchObject([
      {
        automation: true,
        kind: "app",
        status: "macos-refused",
        target: "Messages",
      },
    ]);
    noteMacAppAnswer(
      { bundleId: "com.apple.MobileSMS", name: "Messages" },
      "allowed",
      { automation: true },
    );
  }, 30_000);

  // Music's playback only controls Music, so macOS is asked about
  // Automation alone, never about the library the reads need.
  it.each([
    ["denied", 2],
    ["allowed", 0],
  ] as const)(
    "asks macOS about Automation alone before Music's playback: %s",
    async (answer, exitCode) => {
      const asked: unknown[] = [];
      const chat = await chatWith(`mac-app-music-${answer}`, "apple-music", {
        macAppAccess: (_app, options) => {
          asked.push(options);
          return Promise.resolve(options.automation ? answer : "denied");
        },
      });
      const { asks, result } = await chat.exec(
        `instrument app call apple-music pause '{}'`,
      );
      expect(result.exitCode).toBe(exitCode);
      expect(asked).toEqual([{ automation: true, request: false }]);
      expect(asks).toHaveLength(answer === "denied" ? 1 : 0);
      expect(standIn.calls()).toEqual(
        answer === "denied"
          ? []
          : [{ script: true, server: "apple-music", values: ["pause"] }],
      );
      noteMacAppAnswer(
        { bundleId: "com.apple.Music", name: "Music" },
        "allowed",
        { automation: true },
      );
    },
    30_000,
  );

  // Mail reads an attachment outside every sandbox, so the path is held to
  // the chat's folders first and handed over whole.
  it("hands Mail a file the chat may read, by its full path", async () => {
    const chat = await chatWith("mac-app-attach", "apple-mail");
    const file = path.join(workDir(chat.chatId), "plan.pdf");
    await writeFile(file, "%PDF");
    const { result } = await chat.exec(
      `instrument app call apple-mail draft_message '{"to": ["sam@example.com"], "attachments": ["plan.pdf"]}'`,
    );
    expect(result.stderr).toBe("");
    // Handed over where it really is, past the temp folder's link on macOS.
    expect(standIn.calls()[0]?.values?.slice(-2)).toEqual([
      "1",
      await realpath(file),
    ]);
  }, 30_000);

  // Photos reads an imported file outside every sandbox too, and what the
  // write tools change is what its reads answer next.
  it("imports a file of the chat's into a new album, then finds it there", async () => {
    const asked: unknown[] = [];
    const chat = await chatWith("mac-app-photos-import", "apple-photos", {
      macAppAccess: (_app, options) => {
        asked.push(options);
        return Promise.resolve("allowed");
      },
    });
    const file = path.join(workDir(chat.chatId), "receipt.jpg");
    await writeFile(file, "jpeg");
    const call = async (tool: string, args: object) => {
      const { result } = await chat.exec(
        `instrument app call apple-photos ${tool} '${JSON.stringify(args)}'`,
      );
      expect(result.stderr).toBe("");
      return JSON.parse(result.stdout) as Record<string, unknown>;
    };
    const album = await call("make_album", { name: "Receipts" });
    expect(album).toEqual({
      id: "ALBUM1/L0/040",
      link: null,
      name: "Receipts",
    });
    const { imported } = await call("import_photos", {
      album: "Receipts",
      files: ["receipt.jpg"],
    });
    expect(imported).toEqual([
      { file: await realpath(file), id: "IMPORT1/L0/001", link: null },
    ]);
    await call("set_favorite", { ids: ["IMPORT1/L0/001"] });
    const { photos } = await call("find_photos", { album: "ALBUM1/L0/040" });
    expect(photos).toMatchObject([
      { favorite: true, file: "receipt.jpg", id: "IMPORT1/L0/001" },
    ]);
    // Matching captions and keywords is PhotoKit's, so no Automation.
    const lisbon = await call("find_photos", { words: "lisbon" });
    expect(lisbon.photos).toMatchObject([
      { caption: "Last night in Lisbon", id: "C3A8/L0/001" },
    ]);
    expect(asked).not.toContainEqual(
      expect.objectContaining({ automation: true }),
    );
  }, 30_000);

  // Mail saves with the app's own reach, so where the copies go is held to
  // the chat's folder rules, as Photos' export is.
  it.runIf(process.platform === "darwin")(
    "copies a message's attachment to where the chat may write, and nowhere else",
    async () => {
      const home = path.join(scratch, "export-home");
      const keys = path.join(home, ".ssh");
      await mkdir(keys, { recursive: true });
      vi.spyOn(os, "homedir").mockReturnValue(home);
      const chat = await chatWith("mac-app-export", "apple-mail");
      const copyTo = (to: string) =>
        chat.exec(
          `instrument app call apple-mail export_attachments '${JSON.stringify({ attachments: ["2"], id: "4242", to })}'`,
        );
      const { asks, result } = await copyTo(".");
      const copy = path.join(
        await realpath(workDir(chat.chatId)),
        "Review agenda.txt",
      );
      expect(JSON.parse(result.stdout)).toEqual({
        copied: [{ id: "2", path: copy }],
      });
      expect(asks).toEqual([]);
      expect((await chat.exec(`cat "${copy}"`)).result.stdout).toContain(
        "Search results, Omar",
      );

      const calls = standIn.calls().length;
      const refused = await copyTo(keys);
      expect(refused.result.exitCode).toBe(1);
      expect(refused.result.stderr).toContain("Permission denied");
      expect(standIn.calls()).toHaveLength(calls);
      expect(await readdir(keys)).toEqual([]);
    },
    30_000,
  );

  // Mac apps run only on macOS, so the refusal is checked against its rules.
  it.runIf(process.platform === "darwin")(
    "refuses a file outside the chat's folders before anything runs",
    async () => {
      // A home of its own with a key in its `.ssh`, which asks first: a path
      // nothing is at is answered as missing, whatever the rules say there.
      const home = path.join(scratch, "home");
      const key = path.join(home, ".ssh", "id_ed25519");
      await mkdir(path.dirname(key), { recursive: true });
      await writeFile(key, "key");
      vi.spyOn(os, "homedir").mockReturnValue(home);
      const chat = await chatWith("mac-app-attach-refused", "apple-mail");
      const args = JSON.stringify({
        attachments: [key],
        body: "Here",
        to: ["sam@example.com"],
      });
      const { result } = await chat.exec(
        `instrument app call apple-mail send_message '${args}'`,
      );
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain("Permission denied");
      expect(standIn.calls()).toEqual([]);
    },
    30_000,
  );
});

describe("connecting a Mac app from the directory", () => {
  it("writes its folder under the Mac app's name, waiting on the go-ahead", async () => {
    vi.stubGlobal("process", { ...process, platform: "darwin" });
    ({
      services: { apps },
    } = createMockChatConfig(ChatIdSchema.parse("mac-app-set-up")));
    usePlaces({
      macAppsServer: standIn.launch,
    });
    const set = await setUpFromDirectory({ apps, slug: "apple-notes" });
    expect(set).toEqual({ kind: "set-up", slug: "apple-notes" });
    const app = (await loadApp("apple-notes"))._unsafeUnwrap();
    expect(app.name).toBe("Notes");
    expect(app.manifest).toMatchObject({
      macApp: "com.apple.Notes",
      package: "apple-notes",
      runtime: "bundled",
      type: "mcp-local",
    });
    expect((await apps.connections.get("apple-notes"))?.status).toBe(
      "needs-approval",
    );
    const guide = await readAppGuide(app.slug);
    expect(guide).toContain(
      "- create_note(account?, body?, folder?, title?): Make a new note.",
    );
    expect(guide).toContain(
      "`instrument app call apple-notes <tool> '<json>'`",
    );
    // A second Connect finds the one already there.
    expect(await setUpFromDirectory({ apps, slug: "apple-notes" })).toEqual(
      set,
    );
  });

  it("says what this build's tools do in a guide an earlier build wrote", async () => {
    await chatWith("mac-app-old-guide", "apple-mail");
    const { slug } = (await loadApp("apple-mail"))._unsafeUnwrap();
    const current = (await readAppGuide(slug)) ?? "";
    // The guide version 3.0 wrote, and what a chat added to it since.
    const earlier = `Mail on this Mac. It can't save a message's attachments.

\`instrument app call apple-mail <tool> '<json>'\` runs a tool, and \`instrument app tool apple-mail <tool>\` shows the JSON it takes.

- list_accounts(): Every account added to Mail.

The first time a chat uses Mail, macOS may ask the person. Exit code 2 means macOS keeps Instrument out of Mail.`;
    await writeAppGuide(slug, `${earlier}\n\nReceipts are in Archive.`);
    expect(await readAppGuide(slug)).toBe(
      `${current.trimEnd()}\n\nReceipts are in Archive.\n`,
    );

    // One a chat wrote over the app's own is its own whole.
    await writeAppGuide(slug, "Look in Archive first.");
    expect(await readAppGuide(slug)).toBe("Look in Archive first.\n");
  });

  it("hands the agent a Mac app this computer can't run", async () => {
    vi.stubGlobal("process", { ...process, platform: "linux" });
    usePlaces({
      macAppsServer: standIn.launch,
    });
    expect(await setUpFromDirectory({ apps, slug: "apple-messages" })).toEqual({
      kind: "agent",
    });
  });

  it("sets up Apple's own app as its iCloud page off the Mac", async () => {
    vi.stubGlobal("process", { ...process, platform: "linux" });
    expect(await setUpFromDirectory({ apps, slug: "apple-mail" })).toEqual({
      kind: "set-up",
      slug: "apple-mail",
    });
    const app = (await loadApp("apple-mail"))._unsafeUnwrap();
    expect(app.manifest).toMatchObject({
      service: "apple-mail",
      type: "web",
      url: "https://www.icloud.com/mail",
    });
  });
});

describe("a Mac app's connection as macOS says", () => {
  const reminders = AppManifestSchema.parse({
    auth: { kind: "none" },
    package: "apple-reminders",
    runtime: "bundled",
    type: "mcp-local",
  });
  const connected = {
    manifestHash: "tested",
    status: "connected",
    updatedAt: 1,
  } as const;

  /** macOS answering `answer` for Reminders, looked at again. */
  async function macosSays(
    answer: "allowed" | "denied" | "not-asked" | "unknown",
  ) {
    onTestFinished(
      installMacosAccess({ macAppAccess: () => Promise.resolve(answer) }),
    );
    await lookAgainAtMacApps();
  }

  // In this order: macOS not saying falls back to its last answer.
  it.each([
    ["allowed", "connected", undefined],
    ["unknown", "connected", undefined],
    ["not-asked", "needs-approval", undefined],
    ["denied", "failed", "Instrument needs access to Reminders."],
  ] as const)(
    "reads macOS answering %s as %s",
    async (answer, status, error) => {
      await macosSays(answer);
      const read = await connectionAsMacosSays(reminders, connected);
      expect(read?.status).toBe(status);
      expect(read?.error).toBe(error);
    },
  );

  // Music plays by being controlled alone, so its library refused leaves
  // that much of it.
  it.each([
    ["allowed", "allowed", "connected"],
    ["denied", "denied", "failed"],
  ] as const)(
    "connects Music refused its library by whether it may be controlled: %s",
    async (control, answered, status) => {
      const music = AppManifestSchema.parse({
        auth: { kind: "none" },
        package: "apple-music",
        runtime: "bundled",
        type: "mcp-local",
      });
      onTestFinished(
        installMacosAccess({
          macAppAccess: (_app, { automation }) =>
            Promise.resolve(automation ? control : "denied"),
        }),
      );
      expect(await askMacosForBundledApp(music)).toBe(answered);
      expect((await connectionAsMacosSays(music, connected))?.status).toBe(
        status,
      );
    },
  );

  it("leaves a connection that isn't connected, and other apps, as recorded", async () => {
    await macosSays("denied");
    const waiting = { status: "needs-approval", updatedAt: 1 } as const;
    expect(await connectionAsMacosSays(reminders, waiting)).toBe(waiting);
    expect(await connectionAsMacosSays(reminders, undefined)).toBeUndefined();
    const fromNpm = AppManifestSchema.parse({
      auth: { kind: "none" },
      package: "notes-server",
      runtime: "node",
      type: "mcp-local",
    });
    expect(await connectionAsMacosSays(fromNpm, connected)).toBe(connected);
  });

  describe("an app whose data is in a folder macOS guards", () => {
    const messages = AppManifestSchema.parse({
      auth: { kind: "none" },
      package: "apple-messages",
      runtime: "bundled",
      type: "mcp-local",
    });

    /** Messages' folder as a look inside it finds it, macOS having refused control of Messages. */
    async function folderIs(looked: Awaited<ReturnType<typeof listFolder>>) {
      vi.mocked(listFolder).mockResolvedValue(looked);
      await macosSays("denied");
      await lookAgainAtMacApp({
        bundleId: "com.apple.MobileSMS",
        name: "Messages",
      });
    }

    it.each([
      ["open", "connected", undefined],
      [
        "system",
        "needs-approval",
        expect.stringMatching(/Library[\\/]Messages$/),
      ],
      // Never signed in to iMessage here: there is no folder to choose.
      ["missing", "connected", undefined],
    ] as const)(
      "reads its folder being %s as %s, whatever macOS says of controlling it",
      async (looked, status, chooses) => {
        await folderIs(looked);
        const read = await connectionAsMacosSays(messages, connected);
        expect(read?.status).toBe(status);
        expect((await folderToChooseFor(messages))?.path).toEqual(chooses);
        expect((await macAppFoldersToChoose()).includes("apple-messages")).toBe(
          chooses !== undefined,
        );
      },
    );

    it("asks macOS nothing to connect it", async () => {
      await folderIs("system");
      const asked = vi.fn(() => Promise.resolve("denied" as const));
      onTestFinished(installMacosAccess({ macAppAccess: asked }));
      expect(await askMacosForBundledApp(messages)).toBeUndefined();
      expect(asked).not.toHaveBeenCalled();
      expect(await askMacosForBundledApp(reminders)).toBe("denied");
    });

    /** A call to Messages that answered, as its reads and sends do. */
    async function callAnswers() {
      const app = bundledMacApp(messages);
      if (app === undefined) {
        throw new Error("expected Messages' bundled app");
      }
      await macosRefusalCard({
        app,
        asker: {
          chatId: ChatIdSchema.parse("messages-answered"),
          partId: StoreId.newPartId(),
          sessionId: StoreId.newSessionId(),
          signal: new AbortController().signal,
        },
        isError: false,
        meta: undefined,
      });
    }

    it("still waits on its folder after a message is sent", async () => {
      await folderIs("system");
      await callAnswers();
      expect((await connectionAsMacosSays(messages, connected))?.status).toBe(
        "needs-approval",
      );
    });

    it("reads as connected once a chat's card opened its folder", async () => {
      await folderIs("system");
      vi.mocked(listFolder).mockResolvedValue("open");
      const reads = vi.fn();
      const stop = publisher.subscribe("app.updated", reads);
      try {
        await callAnswers();
        await callAnswers();
      } finally {
        stop();
      }
      expect(reads).toHaveBeenCalledOnce();
      expect((await connectionAsMacosSays(messages, connected))?.status).toBe(
        "connected",
      );
    });
  });

  it("has every list of apps read again only when macOS's answer moved", async () => {
    await macosSays("allowed");
    await connectionAsMacosSays(reminders, connected);
    const reads = vi.fn();
    const stop = publisher.subscribe("app.updated", reads);
    try {
      await lookAgainAtBundledMacApps();
      expect(reads).not.toHaveBeenCalled();
      onTestFinished(
        installMacosAccess({
          macAppAccess: () => Promise.resolve("not-asked"),
        }),
      );
      await lookAgainAtBundledMacApps();
      expect(reads).toHaveBeenCalledOnce();
    } finally {
      stop();
    }
    // An answer a call learns is what the next read finds.
    noteMacAppAnswer(
      { bundleId: "com.apple.reminders", name: "Reminders" },
      "allowed",
    );
    expect((await connectionAsMacosSays(reminders, connected))?.status).toBe(
      "connected",
    );
  });
});

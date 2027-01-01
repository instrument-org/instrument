// turn end, regenerating: packages/workspace/src/{model-text,agents,tools}/**, packages/directory/services/**
import { createMemoryAppsConfig } from "../lib/apps/memory-config";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  onTestFinished,
} from "vitest";
import { stubPlatform } from "../test/helpers/stub-platform";

import { instrumentAgent } from "../agents/instrument";
import { getSystemInfoText, getUserText } from "./context/context-message";
import { STOPPED_TOOL_CALL_ERROR_TEXT } from "../constants";
import * as agentBrowserFocus from "./commands/agent-browser-focus-model-text";
import * as agentBrowserGuide from "./guides/agent-browser-guide";
import * as agentBrowserRoleFind from "./commands/agent-browser-role-find-model-text";
import * as adminCommand from "./notes/admin-command-model-text";
import * as appEvent from "./notes/app-event-model-text";
import * as asks from "./notes/asks-model-text";
import * as availableSkillsContext from "./context/available-skills-context";
import * as backgroundProcesses from "./notes/background-processes-model-text";
import * as branchedFrom from "./notes/branched-from-model-text";
import * as browserStatus from "./notes/browser-status-model-text";
import * as buildFoldersText from "./context/build-folders-text";
import * as dateChange from "./notes/date-change-model-text";
import * as diskSpace from "./notes/disk-space-model-text";
import * as unshownRefusals from "./notes/unshown-refusals-model-text";
import * as changedFile from "./notes/changed-file-model-text";
import * as environmentModelText from "./context/environment-model-text";
import * as folderChanges from "./notes/folder-changes-model-text";
import * as fromChat from "./notes/from-chat-model-text";
import * as handOff from "./notes/hand-off-model-text";
import * as humanCheck from "./notes/human-check-model-text";
import * as ignoredBuildsNote from "./commands/ignored-builds-note";
import * as jobEvent from "./notes/job-event-model-text";
import { MAC_APPS } from "../lib/mac-apps/apps";
import * as macAppGuide from "./guides/mac-app-guide";
import * as maxSteps from "./notes/max-steps-model-text";
import * as memory from "./notes/memory-model-text";
import * as messageGap from "./notes/message-gap-model-text";
import * as movedFrom from "./notes/moved-from-model-text";
import * as modelChange from "./notes/model-change-model-text";
import * as nativeSandboxRefusals from "./commands/package-scope-note";
import * as outputLimit from "./notes/output-limit-model-text";
import * as pageRequests from "./notes/page-requests-model-text";
import * as pageTakeover from "./notes/page-takeover-model-text";
import * as permissionAnswer from "./notes/permission-answer-model-text";
import * as pickedFiles from "./notes/picked-files-model-text";
import * as project from "./notes/project-model-text";
import * as repoInstructions from "./notes/repo-instructions-model-text";
import * as questionAnswer from "./notes/question-answer-model-text";
import { ChatWrites } from "../lib/chat-writes";
import { cutOffElsewhereNote } from "./notes/cut-off-elsewhere-model-text";
import { contextRolloverNotice } from "./request/context-rollover-notice";
import { sessionOfChat } from "../lib/record-folders";
import { turnNoteFor } from "../lib/turn-note";
import * as setupNews from "./notes/setup-news-model-text";
import * as appCommand from "./commands/app-command";
import * as computersCommand from "./commands/computers-command";
import * as darklineCommand from "./commands/darkline-command";
import * as instrumentCommand from "./commands/instrument-command";
import * as locationCommand from "./commands/location-command";
import * as mapsCommand from "./commands/maps-command";
import * as locationModelText from "./commands/location-model-text";
import * as memoryCommand from "./commands/memory-command";
import * as messageCommand from "./commands/message-command";
import * as officeCommand from "./commands/office-command";
import * as scheduleCommand from "./commands/schedule-command";
import * as taskCommand from "./commands/task-command";
import * as windowCommand from "./commands/window-command";
import * as xGuide from "./guides/x-guide";
import * as signInProgress from "./notes/sign-in-progress-model-text";
import * as signedIn from "./notes/signed-in-model-text";
import * as skillChanges from "./notes/skill-changes-model-text";
import * as startedFromChat from "./notes/started-from-chat-model-text";
import * as stoppedToolCall from "./notes/stopped-tool-call-model-text";
import * as systemNote from "./notes/system-note";
import * as tabSound from "./notes/tab-sound-model-text";
import * as taskEvent from "./notes/task-event-model-text";
import { scheduleModelNote } from "./notes/schedule-model-text";
import { editedCardModelNote } from "./notes/edited-card-model-text";
import { stoppedPressModelNote } from "./notes/stopped-press-model-text";
import * as undoneChanges from "./notes/undone-changes-model-text";
import { DATA_PART_SAMPLES } from "../lib/transcript/developer-note-samples";
import * as runCheckInstructions from "./request/run-check-instructions";
import * as summaryInstruction from "./request/summary-instruction";
import * as timeNotice from "./request/time-notice";
import * as turnNotes from "./request/turn-notes";
import * as videoEvent from "./notes/video-event-model-text";
import * as viewContext from "./notes/view-context-model-text";
import * as workspaceInstructions from "./notes/workspace-instructions-model-text";
import { ChatIdSchema } from "../schemas/chat-id";
import { DeviceIdSchema } from "../schemas/device-id";
import { type Environment } from "../schemas/environment";
import { type MountedFolder as Folder } from "../schemas/mounted-folder";
import { SessionMessage } from "../schemas/session/message";
import { SessionMessageDataPart } from "../schemas/session/message-data-part";
import { SessionMessagePart } from "../schemas/session/message-part";
import { AbsolutePathSchema } from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { initializeTestChat } from "../test/helpers/initialize-test-chat";
import { createMockAIGatewayModel } from "../test/helpers/mock-ai-gateway-model";
import { NO_MODELS } from "../test/helpers/no-models";
import { type ModelAccess } from "../lib/model-access/model-access";
import { createMockChatConfigForDir } from "../test/helpers/mock-chat-config";
import { MOCK_WORKSPACE_ROOT } from "../test/helpers/mock-workspace-root";
import {
  createMockServices,
  NO_APP,
  WHOLE_APP,
} from "../test/helpers/mock-services";
import { type AvailabilityServices } from "../lib/capabilities/define";

const apps = createMemoryAppsConfig();

/**
 * The bytes the model reads, pinned whole: the system prompt, the session's
 * context message, every note a stored data part renders onto the history,
 * the one-request notes, the guides and command descriptions, and every
 * exported text constant of the modules that hold model text. A provider
 * caches the request prefix, so any byte that moves here misses that cache
 * for every chat on its next turn; a change to this file's snapshot has to
 * be one that was meant. The tool definitions are pinned by
 * `tools/tool-definitions.test.ts`.
 */

// Shell paths are spelled the Windows way there (`/c/Users/...`), which the
// fixtures' paths would come out in; the text around them is the same.
const WINDOWS = process.platform === "win32";

const state = vi.hoisted(() => ({
  folders: true,
  pythonReady: true,
}));

vi.mock(import("../lib/get-current-date"), () => ({
  getCurrentDate: () => new Date("2026-11-08T15:04:00.000Z"),
}));

vi.mock(import("../lib/python-base"), async (original) => ({
  ...(await original()),
  pythonBaseReady: () => state.pythonReady,
}));

vi.mock(import("../lib/environment"), async (original) => ({
  ...(await original()),
  currentEnvironment: () => Promise.resolve(ENVIRONMENT),
}));

vi.mock(import("../lib/chat/folder-reach"), async (original) => {
  const { MountedFolder } = await import("../schemas/mounted-folder");
  return {
    ...(await original()),
    folderReach: () =>
      Promise.resolve<Record<string, Folder.Type>>(
        state.folders
          ? {
              home: MountedFolder.Schema.parse({
                access: "read-write",
                id: "home",
                path: "/Users/mac-user",
              }),
              notes: MountedFolder.Schema.parse({
                access: "read-only",
                id: "notes",
                path: "/Users/mac-user/Notes",
              }),
            }
          : {},
      ),
  };
});

vi.mock(import("../lib/skills"), async (original) => ({
  ...(await original()),
  findSkills: () => Promise.resolve(SKILLS),
}));

const ENVIRONMENT: Environment = {
  commands: "Your shell on this computer also has `ps`.",
  computer: "A test Mac (macOS 27.0)",
  homeFolder: "/Users/mac-user",
  imageOptions: "Sizes: 1024x1024.",
  outputFolder: "/Users/mac-user/Instrument/Files",
  platform: "darwin",
  region: "US",
  timeZone: "America/Los_Angeles",
  videoOptions: "- duration: 3 to 15 seconds",
  workspaceSkillsFolder: "/Users/mac-user/Instrument/Skills",
};

const skill = (name: string, description: string) => ({
  aliases: [name],
  compatibility: undefined,
  content: `# ${name}`,
  description,
  id: `workspace:${name}`,
  modelInvocable: true,
  name,
  qualifiedName: name,
  skillDir: AbsolutePathSchema.parse(
    `/Users/mac-user/Instrument/Skills/${name}`,
  ),
  source: "workspace" as const,
  sourceId: "workspace" as const,
  title: name,
  userInvocable: true,
});

const SKILLS = [
  skill("pdf", "Reads and writes PDF files."),
  skill("slides", "Makes slide decks."),
];

const ID = /\b(?:msg|ses|prt|part)_[0-9A-Z]{26}\b|\b[0-9A-HJKMNP-TV-Z]{26}\b/g;
const scrub = (text: string) => text.replaceAll(ID, "<id>");

/** Every export of a module that is not code, as it would reach the model. */
function constantsOf(module: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(module)
      .filter(([, value]) => typeof value !== "function")
      .toSorted(([a], [b]) => a.localeCompare(b)),
  );
}

const MODULES = {
  adminCommand,
  agentBrowserGuide,
  appCommand,
  appEvent,
  asks,
  availableSkillsContext,
  backgroundProcesses,
  branchedFrom,
  browserStatus,
  buildFoldersText,
  dateChange,
  diskSpace,
  environmentModelText,
  unshownRefusals,
  computersCommand,
  darklineCommand,
  folderChanges,
  fromChat,
  handOff,
  humanCheck,
  ignoredBuildsNote,
  instrumentCommand,
  jobEvent,
  locationCommand,
  locationModelText,
  mapsCommand,
  macAppGuide,
  maxSteps,
  memory,
  memoryCommand,
  messageCommand,
  messageGap,
  movedFrom,
  modelChange,
  nativeSandboxRefusals,
  officeCommand,
  outputLimit,
  pageRequests,
  pageTakeover,
  permissionAnswer,
  project,
  questionAnswer,
  repoInstructions,
  setupNews,
  signInProgress,
  signedIn,
  videoEvent,
  skillChanges,
  startedFromChat,
  stoppedToolCall,
  systemNote,
  tabSound,
  runCheckInstructions,
  scheduleCommand,
  taskCommand,
  summaryInstruction,
  timeNotice,
  turnNotes,
  taskEvent,
  viewContext,
  windowCommand,
  workspaceInstructions,
  xGuide,
};

/**
 * The most characters the system prompt may come to. Every request of every
 * chat carries it, and it grows a line at a time. It sits a little above
 * today's size, so an ordinary edit fits and a run of additions does not.
 */
const MAX_SYSTEM_PROMPT_CHARACTERS = 42_500;

const EDITED = {
  body: "Hi Marcy,\n\nCould someone come by Thursday?\n\nCasey",
  card: {
    fence: 0,
    partId: StoreId.PartSchema.parse("prt_01JF8Z9Q4M7N2X3V5B6C7D8E9F"),
  },
  kind: "email" as const,
  subject: "Dishwasher still broken",
  to: "Marcy <marcy@example.com>",
};

describe.skipIf(WINDOWS)("the system prompt", () => {
  it("is pinned", () => {
    expect(instrumentAgent.systemPrompt()).toMatchSnapshot();
  });

  it("fits under its ceiling", () => {
    expect(
      instrumentAgent.systemPrompt().length,
      "The system prompt is over its ceiling. Cut something, or say it when it applies: in a command's refusal or result, or a note. If it has to be here, raise MAX_SYSTEM_PROMPT_CHARACTERS in the same commit and say why in its message.",
    ).toBeLessThanOrEqual(MAX_SYSTEM_PROMPT_CHARACTERS);
  });
});

describe.skipIf(WINDOWS)("the context message", () => {
  const chatId = ChatIdSchema.parse("model-text-bytes");
  let root = "";

  beforeEach(async () => {
    process.env.TZ = "America/Los_Angeles";
    root = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), "model-text-bytes-")),
    );
    vi.spyOn(os, "homedir").mockReturnValue(root);
    createMockChatConfigForDir(
      path.join(root, ".instrument", "chats", chatId),
      {
        unplaced: true,
      },
    );
    await initializeTestChat({ chatId });
  });

  afterEach(async () => {
    state.folders = true;
    state.pythonReady = true;
    vi.restoreAllMocks();
    await fs.rm(root, { force: true, recursive: true });
  });

  async function rendered(
    models: ModelAccess,
    model = createMockAIGatewayModel(),
    has: AvailabilityServices = NO_APP,
  ) {
    const sessionId = sessionOfChat(chatId);
    if (!sessionId) throw new Error("missing chat session");
    const messages = await instrumentAgent.getMessages(
      {
        chatId,
        model,
        sessionId,
      },
      createMockServices({ ...has, apps, models }),
    );
    return messages.map((message) =>
      message.parts
        .flatMap((part) => (part.type === "text" ? [part.text] : []))
        .join("\n")
        .replaceAll(MOCK_WORKSPACE_ROOT, "<workspace>"),
    );
  }

  // Both as a Mac reads them: the services the directory knows leave out
  // the Mac-only ones everywhere else.
  it("is pinned for a signed-in user with folders", async () => {
    onTestFinished(stubPlatform("darwin"));
    const models: ModelAccess = {
      ...NO_MODELS,
      getUser: () =>
        Promise.resolve({ email: "mac-user@example.com", name: "Mac User" }),
    };
    expect(await rendered(models)).toMatchSnapshot();
  });

  it("is pinned for a signed-out user with no folders", async () => {
    onTestFinished(stubPlatform("darwin"));
    state.folders = false;
    state.pythonReady = false;
    expect(
      await rendered(
        NO_MODELS,
        createMockAIGatewayModel({ providerId: "openrouter" }),
      ),
    ).toMatchSnapshot();
  });

  it("opens with the same system prompt whatever the app has", async () => {
    const [inApp] = await rendered(NO_MODELS, undefined, WHOLE_APP);
    const [alone] = await rendered(NO_MODELS, undefined, NO_APP);
    expect(inApp).toContain("instrument window");
    expect(inApp).toBe(alone);
  });

  it("pins the system information and user lines on their own", async () => {
    expect({
      systemInfo: getSystemInfoText({
        environment: { ...ENVIRONMENT, platform: "win32" },
        network: "<network>",
      }),
      user: await getUserText({
        getUser: () => Promise.resolve({ email: "mac-user@example.com" }),
      }),
    }).toMatchSnapshot();
  });

  it("pins the note a cut-off step is sent with", async () => {
    const sessionId = sessionOfChat(chatId);
    if (!sessionId) throw new Error("missing chat session");
    const save = async (message: SessionMessage.WithParts) =>
      (await ChatWrites.saveMessageWithParts(message, chatId))._unsafeUnwrap();
    const userId = StoreId.newMessageId();
    await save({
      id: userId,
      metadata: { createdAt: new Date(1000), sessionId },
      parts: [
        {
          metadata: {
            createdAt: new Date(1000),
            id: StoreId.newPartId(),
            messageId: userId,
            sessionId,
          },
          state: "done",
          text: "Hello",
          type: "text",
        },
      ],
      role: "user",
    });
    expect(await turnNoteFor({ chatId, sessionId })).toBeUndefined();
    const replyId = StoreId.newMessageId();
    await save({
      id: replyId,
      metadata: {
        createdAt: new Date(2000),
        finishReason: "length",
        modelId: "mock-model-id",
        providerId: "mock-provider-id",
        sessionId,
      },
      parts: [
        {
          metadata: {
            createdAt: new Date(2000),
            id: StoreId.newPartId(),
            messageId: replyId,
            sessionId,
          },
          state: "done",
          text: "Half a rep",
          type: "text",
        },
      ],
      role: "assistant",
    });
    expect(await turnNoteFor({ chatId, sessionId })).toMatchSnapshot();
  });
});

describe.skipIf(WINDOWS)("the rollover notice", () => {
  it("pins each shape it takes", () => {
    const notesPath =
      "/Users/mac-user/.instrument/chats/c/notes/ses_01JB2W0000000000000000000A.dev_AAAAAAAA.md";
    expect({
      noNotes: contextRolloverNotice(undefined, notesPath),
      summarized: contextRolloverNotice("Notes.", notesPath, {
        summary: "A summary.",
      }),
      summarizedNoNotes: contextRolloverNotice(undefined, notesPath, {
        summary: "A summary.",
      }),
      summarizedStepCarried: contextRolloverNotice(
        undefined,
        notesPath,
        { summary: "A summary." },
        { replies: false, step: true },
      ),
      summarizedRepliesKept: contextRolloverNotice(
        undefined,
        notesPath,
        { summary: "A summary." },
        { replies: true, step: false },
      ),
      noNotesStepCarried: contextRolloverNotice(
        undefined,
        notesPath,
        undefined,
        { replies: false, step: true },
      ),
      noNotesBothKept: contextRolloverNotice(undefined, notesPath, undefined, {
        replies: true,
        step: true,
      }),
      withNotes: contextRolloverNotice("Notes.", notesPath),
      freshStart: contextRolloverNotice(
        undefined,
        notesPath,
        { freshStart: true },
        { lastRun: true, replies: true, step: false },
      ),
      freshStartRepliesOnly: contextRolloverNotice(
        undefined,
        notesPath,
        { freshStart: true },
        { replies: true, step: false },
      ),
      freshStartSummaryAndNotes: contextRolloverNotice("Notes.", notesPath, {
        freshStart: true,
        summary: "An earlier summary.",
      }),
    }).toMatchSnapshot();
  });
});

describe.skipIf(WINDOWS)("the line over files chosen on a card", () => {
  it.each(["folder", "pick"] as const)("%s", (card) => {
    expect(
      pickedFiles.pickedFilesModelLine({ ask: "ask", card, of: "files" }),
    ).toMatchSnapshot();
  });
});

describe.skipIf(WINDOWS)("the notes a stored data part renders", () => {
  const sessionId = StoreId.newSessionId();
  const CARRIED = new Set(["maxSteps", "outputLimit", "setupChanges"]);
  const meta = (messageId: StoreId.Message) => ({
    createdAt: new Date(0),
    id: StoreId.newPartId(),
    messageId,
    sessionId,
  });
  const words = (messageId: StoreId.Message, text: string) =>
    ({
      metadata: meta(messageId),
      state: "done",
      text,
      type: "text",
    }) as SessionMessagePart.Type;
  function message(
    role: "assistant" | "user",
    build: (id: StoreId.Message) => SessionMessagePart.Type[],
  ): SessionMessage.WithParts {
    const id = StoreId.newMessageId();
    return {
      id,
      metadata: {
        createdAt: new Date(0),
        sessionId,
        ...(role === "assistant" ? { modelId: "m", providerId: "p" } : {}),
      },
      parts: build(id),
      role,
    } as SessionMessage.WithParts;
  }

  it.each(SessionMessageDataPart.NameSchema.options)("%s", (name) => {
    const part = (id: StoreId.Message) =>
      ({
        data: DATA_PART_SAMPLES[name],
        metadata: meta(id),
        type: `data-${name}`,
      }) as SessionMessagePart.Type;
    const session = CARRIED.has(name)
      ? [
          message("user", (id) => [words(id, "First")]),
          message("assistant", (id) => [words(id, "So far."), part(id)]),
          message("user", (id) => [words(id, "Next")]),
        ]
      : [message("user", (id) => [words(id, "First"), part(id)])];
    const heard = SessionMessage.toUIMessages(session).map((one) =>
      one.parts.map((each) =>
        each.type === "text" ? scrub(each.text) : each.type,
      ),
    );
    expect(heard).toMatchSnapshot();
  });
});

describe.skipIf(WINDOWS)("the builders called directly", () => {
  it("pins each one's text for fixed inputs", () => {
    const messageId = StoreId.newMessageId();
    const tool = (
      extra: Record<string, unknown>,
      stoppedBy?: "agent" | "user",
    ) =>
      SessionMessagePart.coerce({
        input: { command: "ls", explanation: "Listing", yieldMs: 1000 },
        metadata: {
          createdAt: new Date(0),
          id: StoreId.newPartId(),
          messageId,
          sessionId: StoreId.newSessionId(),
          ...(stoppedBy && { stoppedBy }),
        },
        toolCallId: "call-1",
        type: "tool-bash",
        ...extra,
        // Each case adds the state, and the fields that state needs.
      } as unknown as Parameters<typeof SessionMessagePart.coerce>[0]);
    const errorText = (part: SessionMessagePart.Type) =>
      "errorText" in part ? part.errorText : undefined;

    expect({
      agentBrowserGuide: agentBrowserGuide.agentBrowserGuide(),
      agentBrowserGuideFull: agentBrowserGuide.agentBrowserGuide({
        full: true,
      }),
      availableSkills:
        availableSkillsContext.renderAvailableSkillsContext(SKILLS),
      branchedFrom: branchedFrom.branchedFromModelNote(
        DATA_PART_SAMPLES.branchedFrom,
        (hostPath) => `/shell${hostPath}`,
      ),
      repeatedSteps: turnNotes.repeatedStepsNote(3, 5),
      scheduleComputers: scheduleCommand.scheduleComputersText([
        "MacBook Air, this computer: laptop, macOS",
        "Workshop iMac: desktop, macOS, awake; apps connected: Tracker as sam@example.com",
      ]),
      scheduleOtherComputers: scheduleCommand.otherComputersNote({
        better: "Workshop iMac",
        chat: "2026-12-31-frost-check-ab12",
        computers: ["Workshop iMac, desktop, awake"],
      }),
      timeNotice: timeNotice.timeNotice({
        now: new Date(2026, 11, 22, 15, 12),
        since: "person",
        slept: [],
        waitedMs: 2 * 60 * 60 * 1000,
      }),
      environmentChange: environmentModelText.environmentChangeModelNote({
        ...ENVIRONMENT,
        platform: "linux",
      }),
      folders: buildFoldersText.buildFoldersText({
        folders: [
          { path: "/Users/mac-user" },
          { path: "/Users/mac-user/a/Notes" },
          { missing: true, path: "/Users/mac-user/b/Notes" },
        ],
        intro: "<intro>",
      }),
      ignoredBuilds: ignoredBuildsNote.ignoredBuildsNote(
        "Ignored build scripts: esbuild",
      ),
      localNetwork: environmentModelText.localNetworkText("denied"),
      localNetworkNoLongerOff: environmentModelText.environmentChangeModelNote({
        localNetwork: "",
      }),
      syncedFolder: environmentModelText.syncedFolderText({
        computers: ["Studio", "Laptop"],
        service: "icloud-drive",
      }),
      windowsRegistryClosed: environmentModelText.environmentChangeModelNote({
        windowsRegistry: environmentModelText.windowsRegistryText({
          isSandboxed: true,
        }),
      }),
      windowsRegistryNoLongerClosed:
        environmentModelText.environmentChangeModelNote({
          windowsRegistry: "",
        }),
      macAppGuides: MAC_APPS.map((app) =>
        macAppGuide.macAppGuide(app, app.server),
      ),
      packageScope: nativeSandboxRefusals.packageScopeNote(
        "Cannot read package config /Users/mac-user/package.json: operation not permitted",
      ),
      platformGuidance: ["darwin", "linux", "win32", "freebsd"].map(
        (platform) => environmentModelText.platformGuidance({ platform }),
      ),
      platformGuidanceWindowsSandboxed: environmentModelText.platformGuidance({
        platform: "win32",
        windowsRegistry: environmentModelText.windowsRegistryText({
          isSandboxed: true,
        }),
      }),
      signInProgress: signInProgress.signInProgressLine([
        { name: "Notion", slug: "notion", standing: "connected" },
        { name: "Linear", slug: "linear", standing: "waiting" },
        { name: "Figma", slug: "figma", standing: "declined" },
        { name: "Slack", slug: "slack", standing: "failed" },
      ]),
      stoppedByAgent: errorText(
        stoppedToolCall.withStoppedToolCallModelText(
          tool(
            { errorText: STOPPED_TOOL_CALL_ERROR_TEXT, state: "output-error" },
            "agent",
          ),
        ),
      ),
      stoppedByUser: errorText(
        stoppedToolCall.withStoppedToolCallModelText(
          tool(
            { errorText: STOPPED_TOOL_CALL_ERROR_TEXT, state: "output-error" },
            "user",
          ),
        ),
      ),
      stoppedVideo: errorText(
        stoppedToolCall.withStoppedToolCallModelText({
          ...tool(
            { errorText: STOPPED_TOOL_CALL_ERROR_TEXT, state: "output-error" },
            "user",
          ),
          type: "tool-generate_video",
        } as SessionMessagePart.Type),
      ),
      supersededVideoStoredByOlderBuild: errorText(
        stoppedToolCall.withStoppedToolCallModelText({
          ...tool({
            errorText:
              "This action was interrupted by a newer message from the user, and may not have finished.",
            state: "output-error",
          }),
          type: "tool-generate_video",
        } as SessionMessagePart.Type),
      ),
      timeZoneRegion: environmentModelText.timeZoneRegion("Europe/Berlin"),
      xGuide: xGuide.xToolsGuide("x"),
      unanswered: errorText(
        stoppedToolCall.withUnansweredToolCallResult(
          tool({ state: "input-available" }),
        ),
      ),
      tabSoundMuted: tabSound.tabSoundSetModelText({
        muted: true,
        state: "muted",
        tab: "tab_1",
        title: "Late night focus",
      }),
      tabSoundUnmuted: tabSound.tabSoundSetModelText({
        muted: false,
        state: "silent",
        tab: "tab_1",
        title: "",
      }),
      tabSoundNews: (
        ["mutedByPerson", "startedMuted", "unmutedByPerson"] as const
      )
        .map((news) => tabSound.tabSoundNewsModelText("tab_1", news))
        .join("\n"),
      tabSoundLabels: (["muted", "mutedByPerson", "playing", "silent"] as const)
        .map((each) => String(tabSound.tabSoundLabel(each)))
        .join(", "),
      focusUnknownSkip: agentBrowserFocus.focusUnknownSkipModelText({
        failed: "click @e6",
        skipped: "press Enter",
      }),
      ambiguousRoleFind: (["exact", "name", "ref"] as const)
        .map((advice) =>
          agentBrowserRoleFind.ambiguousRoleFindModelText({
            advice,
            find: {
              action: advice === "name" ? "text" : "click",
              exact: advice === "ref",
              ...(advice === "name" ? {} : { name: "Send" }),
              role: "button",
            },
            names: [
              "Send later",
              "Send",
              "",
              "Send feedback",
              "Send this message to everyone in the channel, including guests and people who joined late",
              "Send again",
            ],
          }),
        )
        .join(""),
      humanCheckChallenge: humanCheck.humanCheckModelNote({
        host: "shop.example.com",
        reason: "challenge",
        tab: "tab_1",
      }),
      humanCheckRateLimit: humanCheck.humanCheckModelNote({
        host: "shop.example.com",
        reason: "rate-limit",
        tab: "tab_1",
      }),
      pageRequestsFailed: pageRequests.failedRequestsModelNote([
        { name: "POST /save", status: 500 },
        { name: "GET api.example.com/rates", status: undefined },
        { name: "GET /cart", status: 404 },
        { name: "GET /offers", status: 404 },
      ]),
      pageRequestsLoading: pageRequests.loadingRequestsModelNote([
        "GET /search",
      ]),
      pageClosed: pageTakeover.pageTakeoverModelNote({
        page: { title: "Sign in", url: "https://example.com" },
        stage: "closed",
        tab: "tab_1",
      }),
      pageContinued: pageTakeover.pageTakeoverModelNote({
        page: { title: "Sign in", url: "https://example.com" },
        stage: "continued",
        tab: "tab_1",
      }),
      pageReturned: pageTakeover.pageTakeoverModelNote({
        page: { title: "Sign in", url: "https://example.com" },
        stage: "returned",
        tab: "tab_1",
      }),
      pageTaken: pageTakeover.pageTakeoverModelNote({
        page: { title: "", url: "https://example.com" },
        stage: "taken",
        tab: "tab_1",
      }),
      restoredFile: undoneChanges.restoredFileModelNote({
        device: DeviceIdSchema.parse("dev_0123ABCD"),
        files: [
          {
            copy: AbsolutePathSchema.parse(
              "/Users/mac-user/.instrument/work/Instrument/chat/Versions/faq.md/v6.md",
            ),
            from: 2,
            hash: "ab12",
            hostPath: AbsolutePathSchema.parse(
              "/Users/mac-user/Instrument/faq.md",
            ),
            number: 6,
            path: "faq.md",
            size: 4096,
          },
        ],
        kind: "restored",
      }),
      runningRouterModel: modelChange.runningModelText(
        createMockAIGatewayModel({ providerId: "openrouter" }),
      ),
      skillChanges: skillChanges.skillChangesModelNote({
        created: ["pdf"],
        updated: ["slides"],
      }),
      stoppedPress: stoppedPressModelNote("Send now", [
        {
          fence: 0,
          partId: StoreId.PartSchema.parse("prt_01M0000000000000000000000R"),
        },
      ]),
      schedulePaused: scheduleModelNote({
        schedule: {
          name: "Morning prices",
          next: [Date.parse("2027-01-15T14:00:00Z")],
          paused: true,
          pausedBy: "person",
          times: "Every day at 8:00 AM",
          timeZone: "America/New_York",
        },
      }),
      editedCard: editedCardModelNote({ edited: EDITED, isRevert: false }),
      editedPressedCard: editedCardModelNote({
        edited: EDITED,
        isRevert: false,
        pressed: "Send now",
      }),
      revertedCard: editedCardModelNote({ edited: EDITED, isRevert: true }),
      revertedPressedCard: editedCardModelNote({
        edited: EDITED,
        isRevert: true,
        pressed: "Send now",
      }),
      scheduleStopped: undoneChanges.scheduleStoppedModelNote({
        by: "person",
        changes: [
          {
            after: null,
            before: {
              name: "Every weekday at 8:00 AM",
              paused: false,
              rule: {
                recurrenceRules: [{ frequency: "daily" }],
                start: "2026-12-07T08:00:00",
                timeZone: "America/New_York",
              },
              runsOn: DeviceIdSchema.parse("dev_0123ABCD"),
            },
            chat: ChatIdSchema.parse("2026-11-10-trip-a1b2"),
            field: "schedule",
          },
        ],
      }),
      undoneChats: undoneChanges.undoneChatsModelNote({
        changes: [
          {
            after: true,
            before: false,
            chat: ChatIdSchema.parse("2026-11-10-trip-a1b2"),
            field: "archived",
          },
        ],
        undone: { at: "2026-11-10T10:00:00Z", skipped: 0 },
      }),
      undoneBookmarks: undoneChanges.undoneBookmarksModelNote({
        changes: [
          {
            after: null,
            before: {
              kind: "bookmark",
              order: 0,
              place: "Bookmarks bar/Work",
              root: "bar",
              title: "Docs",
              url: "https://example.com/docs",
            },
            id: "0b6f2a1c",
          },
          {
            after: {
              kind: "folder",
              order: 1,
              place: "All Bookmarks",
              root: "all",
              title: "Reading",
            },
            before: null,
            id: "5d20c7e9",
          },
        ],
        undone: { at: "2026-11-25T10:00:00Z", skipped: 1 },
      }),
      undoneProjects: undoneChanges.undoneProjectsModelNote({
        changes: [
          {
            change: "changed",
            fields: [{ after: "Houseplants", before: "Plants", field: "name" }],
            kind: "project",
            name: "Houseplants",
          },
        ],
        undone: { at: "2026-11-10T10:00:00Z", skipped: 1 },
      }),
      cutOffElsewhere: cutOffElsewhereNote("Laptop"),
      processesElsewhere: backgroundProcesses.backgroundProcessesModelNote({
        elsewhere: [
          {
            command: "pnpm dev",
            computer: "Laptop",
            device: "dev_0000000A",
            id: "bg_1",
          },
        ],
        ended: [],
        running: [],
      }),
      changedFile: changedFile.changedFileNote(
        "/Users/mac-user/Documents/Trips/checklist.md",
        "/Users/mac-user/.instrument/work/home/chat/Versions/checklist.md/v1.md",
      ),
      workspaceInstructionsEmpty:
        workspaceInstructions.workspaceInstructionsModelNote({
          file: "/Users/mac-user/Instrument/AGENTS.md",
        }),
    }).toMatchSnapshot();
  });
});

describe.skipIf(WINDOWS)("the exported text constants", () => {
  it.each(Object.entries(MODULES))("%s", (_, module) => {
    // Kept so review shows any change to the exact text the model reads.
    expect(constantsOf(module)).toMatchSnapshot();
  });
});

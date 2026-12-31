import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";

const MESSAGE = "msg_01M0000000000000000000000T";
const SESSION = "ses_01M0000000000000000000TASK";

/**
 * One payload for every data part there is. A part added without a sample here
 * doesn't compile, and the test beside this says what a sample must come to: if
 * its text reaches the model, a developer's card has that text.
 */
export const DATA_PART_SAMPLES = {
  actions: { rows: [{ count: 2, kind: "file", minutes: 1 }] },
  adminAskOpen: { commands: ["systemsetup -settimezone America/New_York"] },
  closedCards: {
    cards: [{ for: "page", target: "tab_a1", title: "Sign in to Shopify" }],
  },
  openQuestions: {
    questions: [
      {
        ask: "prt_01M0000000000000000000000A",
        question: "Which planet is your favorite?",
      },
    ],
  },
  appEvent: {
    apps: {},
    events: [{ event: "connected", name: "Notion", slug: "notion" }],
  },
  asks: {
    asks: [
      {
        file: { name: "plan.md", path: "/work/plan.md" },
        instruction: "Shorter",
        target: "lines 1-2",
      },
    ],
  },
  attachments: {
    files: [
      {
        filename: "plan.pdf",
        filePath: "attachments/plan.pdf",
        mimeType: "application/pdf",
        size: 1024,
      },
    ],
  },
  backgroundProcesses: {
    ended: [],
    running: [{ command: "pnpm build", id: "bg_1", runningForMs: 1000 }],
  },
  branchedFrom: {
    chat: "2026-11-08-help-desk-pricing-7k3q",
    folder: "/work/Chats/Help desk pricing",
    records: "/work/.instrument/chats/2026-11-08-help-desk-pricing-7k3q",
    title: "Help desk pricing",
    work: "/home/.instrument/work/Instrument/2026-11-08-help-desk-pricing-7k3q",
  },
  browserStatus: {
    status: "tabs",
    tabs: [{ id: "t1", openedBy: "task", url: "https://example.com" }],
  },
  chatContext: { chats: [], sentAt: 0 },
  contextRollover: { droppedMessages: 4, retainedUserMessages: 2 },
  dateChange: { date: "2026-11-06" },
  diskSpace: {
    disks: [
      {
        folder: "/Users/mac-user/.instrument/work/default/chat",
        free: 3.2 * 1024 ** 3,
        low: true,
        total: 494 * 1024 ** 3,
      },
    ],
  },
  environmentChange: { computer: "A test computer" },
  fileChanges: { files: [] },
  folderChanges: { added: [{ path: "/work/notes" }], removed: [] },
  folderSkills: {
    skills: [{ description: "Sends a friend an invite.", name: "app:invite" }],
  },
  fromChat: { kind: "assignment", text: "Compare the two." },
  intent: { text: "Words from a sample." },
  jobEvent: {
    events: [
      {
        command: "pnpm build",
        durationMs: 1000,
        id: "bg_1",
        logFilePath: "logs/bg_1.log",
        status: "failed",
      },
    ],
  },
  maxSteps: { maxStepCount: 25 },
  memory: {
    forgotten: [],
    memories: [{ at: 0, name: "plan-names", text: "A sample memory." }],
    more: 0,
    sentAt: 0,
    tells: "whole",
    told: {},
  },
  messageGap: { minutes: 90 },
  movedFrom: { computer: "Studio Mac", standing: "stopped" },
  modelAnswered: { modelId: "maker/model" },
  checklistTicks: {
    items: [{ checked: true, item: "Book the venue", part: "prt_sample" }],
  },
  modelChange: { from: { modelId: "a" }, to: { modelId: "b" } },
  outputLimit: { continuations: 2 },
  pageTakeover: {
    page: { title: "Example", url: "https://example.com/" },
    stage: "taken",
    tab: "tab_01M0000000000000000000000T",
  },
  permissionAnswer: { answer: "allowed", kind: "folder", target: "/work" },
  printAnswer: {
    ask: "ask-1",
    file: "/work/labels.pdf",
    result: "printed",
    settings: "Office Laser · Letter · 1 copy · one-sided · true size",
  },
  project: { project: { instructions: "Sample words.", name: "Pricing" } },
  openedByApp: {},
  startedFromChat: {
    chat: ChatIdSchema.parse("2026-11-08-help-desk-pricing-7k3q"),
    title: "Help desk pricing",
  },
  schedule: {
    schedule: {
      name: "Morning prices",
      next: [1_800_000_000_000],
      paused: false,
      times: "Every day at 8:00 AM",
      timeZone: "America/Chicago",
    },
  },
  scheduledRun: {
    by: "schedule",
    due: 0,
    name: "Every weekday at 8:00 AM",
    timeZone: "America/New_York",
  },
  projects: {
    names: ["Pricing", "Garden"],
    projects: [
      {
        about: "What each plan costs.",
        folder: "/work/Pricing",
        name: "Pricing",
      },
      { name: "Garden" },
    ],
  },
  questionAnswer: {
    answer: { replies: [{ picked: ["Friday"] }] },
    partId: "prt_01M0000000000000000000000T",
    questions: ["Which day?"],
  },
  chatChanges: {
    changes: [
      { after: true, before: false, chat: "chat-1", field: "archived" },
    ],
  },
  ratingCard: {},
  requestFailure: { error: "It failed." },
  requestNote: { kind: "turn", text: "Sample words." },
  bookmarkChanges: {
    changes: [
      {
        after: null,
        before: {
          kind: "bookmark",
          order: 0,
          place: "All Bookmarks",
          root: "all",
          title: "Docs",
          url: "https://example.com/docs",
        },
        id: "0b6f2a1c",
      },
    ],
  },
  settingChanges: {
    changes: [
      {
        after: { label: "Dark", value: "dark" },
        before: { label: "System", value: "system" },
        id: "theme",
        title: "Theme",
      },
    ],
    device: "dev_0123ABCD",
  },
  setupChanges: {
    changes: [{ change: "added", kind: "skill", name: "launch" }],
  },
  setupNews: {
    changes: [{ change: "added", kind: "skill", name: "launch" }],
    told: {},
  },
  signedIn: { waitedFor: "image" },
  videoEvent: {
    videos: [
      {
        id: StoreId.PartSchema.parse("prt_01M0000000000000000000000T"),
        model: { connection: "Grok", name: "A video model" },
        path: "./clip.mp4",
        status: "made",
      },
    ],
  },
  guideStep: {
    files: ["plan_prices.py"],
    guide: {
      title: "Compare three pricing plans",
      url: "file:///Users/sam/Guides/pricing-comparison.html",
    },
    step: "compare",
    steps: [
      { id: "gather", title: "Gather the plans" },
      { id: "compare", title: "Make the comparison" },
      { id: "pick", title: "Pick one" },
    ],
  },
  messageAction: {
    action: "Compose draft",
    messages: [
      {
        body: "Hi Dana,\n\nCould we move the walkthrough to Friday at 10?\n\nThanks,\nSam",
        card: {
          fence: 0,
          messageId: "msg_01M0000000000000000000000R",
          partId: "prt_01M0000000000000000000000R",
        },
        kind: "email",
        subject: "Moving Thursday's walkthrough to Friday",
        to: "Dana Whitfield <dana@whitfield.studio>",
      },
    ],
  },
  messageSend: {
    body: "Hi Dana,\n\nCould we move the walkthrough to Friday at 10?\n\nThanks,\nSam",
    card: {
      fence: 0,
      messageId: "msg_01M0000000000000000000000R",
      partId: "prt_01M0000000000000000000000R",
    },
    kind: "email",
    subject: "Moving Thursday's walkthrough to Friday",
    to: "Dana Whitfield <dana@whitfield.studio>",
  },
  skillMentions: { names: ["launch"] },
  projectMentions: { projects: [{ id: "prj_reading", name: "Reading" }] },
  listAnswer: {
    lines: [
      { checked: true, item: "Band website: offline since 2023" },
      { checked: false, item: "Tax scans: opened last week" },
    ],
    list: {
      partId: "prt_01M0000000000000000000000R",
      title: "Old project folders to archive",
    },
  },
  suggestions: { lines: ["Make it shorter", "Add a summary"], picked: 1 },
  summarizing: {},
  stepFacts: {
    apps: [],
    counts: [],
    files: [],
    hosts: [],
    settled: true,
    step: "prt_01M0000000000000000000000T",
  },
  taskEvent: {
    events: [{ sessionId: SESSION, status: "done", title: "A task" }],
  },
  toolResultsCleared: { results: 3, through: MESSAGE },
  unknown: { originalType: "data-gone", reason: "no schema" },
  viewContext: { screen: "conversation" },
  groupLayout: {
    focused: 1,
    group: { id: "group_1" },
    sides: [
      {
        tabs: [
          {
            address: "https://www.zendesk.com/pricing",
            id: "tab_01M0000000000000000000000T",
            isUp: true,
            kind: "website",
            title: "Zendesk pricing",
          },
        ],
      },
      {
        tabs: [
          {
            address: "instrument://chat/chat-1",
            id: "chat-1",
            isThisChat: true,
            isUp: true,
            kind: "chat",
            title: "Help desk prices",
          },
        ],
      },
    ],
  },
  layoutChanges: {
    changes: [
      {
        beside: true,
        change: "opened",
        side: "left",
        tab: {
          address: "https://www.zendesk.com/pricing",
          id: "tab_01M0000000000000000000000T",
          kind: "website",
          title: "Zendesk pricing",
        },
      },
    ],
  },
  turnEndLayout: {
    focused: 1,
    group: { id: "group_1" },
    sides: [
      {
        tabs: [
          {
            address: "https://www.zendesk.com/pricing",
            id: "tab_01M0000000000000000000000T",
            isUp: true,
            kind: "website",
            title: "Zendesk pricing",
          },
        ],
      },
      {
        tabs: [
          {
            address: "instrument://chat/chat-1",
            id: "chat-1",
            isThisChat: true,
            isUp: true,
            kind: "chat",
            title: "Help desk prices",
          },
        ],
      },
    ],
  },
  replyQuestion: { question: "Leave out the pretzels?" },
  workSummary: { words: "Read two pages" },
  linkedTabs: {
    tabs: [
      {
        id: "tab_01ARZ3NDEKTSV4RRFFQ69G5FAV",
        title: "Returns",
        url: "https://shop.test/returns",
      },
    ],
  },
  fileVersions: {
    device: "dev_0123ABCD",
    files: [
      {
        copy: "/work/Versions/moon.svg/v2.svg",
        hash: "ab12",
        hostPath: "/Users/sam/Moon/moon.svg",
        number: 2,
        path: "/Users/sam/Moon/moon.svg",
        size: 1820,
      },
    ],
  },
  workspaceInstructions: { file: "AGENTS.md", instructions: "Sample words." },
} satisfies Record<SessionMessageDataPart.Name, unknown>;

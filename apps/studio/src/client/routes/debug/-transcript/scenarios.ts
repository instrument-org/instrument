import { MID_TURN_NOTE, StoreId } from "@instrument-org/workspace/client";

import { type VideoInTheMaking } from "@instrument-org/workspace/client";
import { type CommandFacts } from "@/client/components/transcript/surface";

import { file } from "./parts";
import {
  activity,
  batch,
  call,
  type DataPart,
  emptyStep,
  fail,
  facts,
  maxSteps,
  notes,
  pause,
  prose,
  reasoning,
  type Act,
  type Scenario,
  type StepFacts,
  stop,
  type ToolCall,
  unknownTool,
  user,
} from "./script";
import {
  askedForVideo,
  chose,
  edited,
  fetched,
  generated,
  loadedSkill,
  ran,
  ranAndFailed,
  ranInBackground,
  read,
  readImage,
  readMissing,
  searched,
  searchedForSummary,
  searchUnavailable,
  threw,
  videoCallCutOff,
  videoEvent,
  videoJob,
  videoUnavailable,
  wrote,
} from "./tools";

/** A task a scenario's chat starts: what its card and tab play out. */
interface DebugTask {
  /** The line its card ends on. */
  ended: string;
  /** How it ended, where it did not finish. */
  endedAs?: "failed" | "stopped" | "waiting";
  script: Act[];
  title: string;
}

/** A scenario, with the tasks it starts and whether it arrives a page at a time. */
export type DebugScenario = Scenario & {
  /** What the registry says of the commands its calls started. */
  commands?: Omit<CommandFacts, "sessionId" | "startedAt">[];
  /** Turns shown at first, with the rest asked for as the reader nears the top. */
  pageTurns?: number;
  tasks?: Record<string, DebugTask>;
  /**
   * The videos this computer asked for, each from its call until the chat is
   * told what came of it.
   */
  videos?: Omit<VideoInTheMaking, "startedAt">[];
  /** The other computer its messages were sent on. */
  writtenOn?: string;
};

const TREE_CLIP = {
  explanation: "Making the tree sale clip",
  filePath: "tree-sale",
  id: StoreId.newPartId(),
  prompt: "Slow push in on a row of maples at sunrise, light mist, birdsong.",
};
const LEAVES_CLIP = {
  explanation: "Making a close clip of the leaves",
  filePath: "leaves",
  id: StoreId.newPartId(),
  prompt: "Close on red maple leaves turning in a light wind.",
};
const TALL_CLIP = {
  aspectRatio: "9:16",
  explanation: "Making the clip for the story",
  filePath: "story",
  id: StoreId.newPartId(),
  prompt: "Slow tilt up a young maple to the sky, for a phone.",
};

const ASKS_FOR_CLIP: Act[] = [
  user("Make a short clip of our maples for the tree sale."),
  activity("Making the tree sale clip"),
];

const CLIP_ON_ITS_WAY: Act[] = [
  ...ASKS_FOR_CLIP,
  askedForVideo(TREE_CLIP),
  prose(
    "I’m making a six-second clip now. You can keep chatting while it runs.",
  ),
];

/** The person goes on to something else while the clip is being made. */
const MOVES_ON: Act[] = [
  stop(),
  user("What should the caption say?"),
  prose("“Young maples, ready to plant. This weekend only.”"),
];

const CLIP_IS_MADE: Act[] = [
  stop(),
  user(
    "",
    videoEvent({ id: TREE_CLIP.id, path: "tree-sale.mp4", status: "made" }),
  ),
];
const CLIP_IS_REFUSED: Act[] = [
  stop(),
  user(
    "",
    videoEvent({
      id: TREE_CLIP.id,
      path: "tree-sale.mp4",
      reason: "You’ve reached your weekly limit.",
      status: "failed",
    }),
  ),
  prose(
    "Your Grok subscription has reached its weekly limit. You can wait for it to reset, or choose another [video model](instrument://settings/video-model).",
  ),
];

/** A browser command, with the page the browser bridge records it driving. */
const onPage = (
  command: string,
  explanation: string,
  page: NonNullable<Partial<StepFacts>["page"]>,
): ToolCall => ({
  ...ran({ command: `agent-browser ${command}`, explanation }),
  facts: { page },
});

/** A browser command that changes what the page shows, going to `url` if it names one. */
const browse = (command: string, explanation: string, url?: string) =>
  onPage(command, explanation, { changesPage: true, ...(url && { url }) });

/** A browser command that only reads the page. */
const readPage = (command: string, explanation: string) =>
  onPage(command, explanation, { changesPage: false });

const startsTask = (sessionId: string, name: string) =>
  call({
    input: {
      command: `instrument task new --name '${name}'`,
      explanation: `Starting ${name}`,
    },
    output: {
      command: `instrument task new --name '${name}'`,
      commands: ["task"],
      durationMs: 60,
      exitCode: 0,
      handOffs: [
        { kind: "created", sessionId: StoreId.SessionSchema.parse(sessionId) },
      ],
      omittedBytes: 0,
      output: `Created ${name}. It is running now.`,
    },
    type: "tool-bash",
  });

/** One call that starts a task for each of `tasks`, as a loop in the shell does. */
const startsTasks = (explanation: string, tasks: Record<string, DebugTask>) => {
  const command = Object.values(tasks)
    .map(({ title }) => `instrument task new --name '${title}'`)
    .join("\n");
  return call({
    input: { command, explanation },
    output: {
      command,
      commands: ["task"],
      durationMs: 400,
      exitCode: 0,
      handOffs: Object.keys(tasks).map((id) => ({
        kind: "created" as const,
        sessionId: StoreId.SessionSchema.parse(id),
      })),
      omittedBytes: 0,
      output: "Created them. They are running now.",
    },
    type: "tool-bash",
  });
};

const SHOPIFY_TASK = "ses_01M0000000000000000000TASK";

/** A project's folder, whose files the work wears the icons of. */
const HARBOR = "/Users/mac-user/Harbor";
const HARBOR_TASK = "ses_01M0000000000000000000HRBR";

const assignment = (text: string): Act =>
  user("", {
    data: { kind: "assignment", text },
    type: "data-fromChat",
  });

/** A task's work: a page read on each site, then the project's price list. */
const pricesFrom = (sites: string[], { list = false } = {}): Act[] => [
  assignment("Look up what they charge by the year."),
  activity("Reading their plans"),
  ...sites.map((site) =>
    fetched({
      explanation: `Reading ${site}`,
      text: "# Pricing",
      url: `https://www.${site}/pricing`,
    }),
  ),
  ...(list
    ? [
        read({
          explanation: "Reading the price list",
          filePath: `${HARBOR}/price-list-2027.csv`,
        }),
      ]
    : []),
  pause(),
];

const HELP_DESKS = [
  "zendesk.com",
  "intercom.com",
  "freshworks.com",
  "front.com",
  "hubspot.com",
  "g2.com",
  "zoho.com",
  "gorgias.com",
  "helpscout.com",
];

/** Tasks that ended each way one can, by session. */
const ENDED_TASKS: Record<string, DebugTask> = {
  ses_01M0000000000000000000PRCA: {
    ended: "Filled in the price list",
    script: pricesFrom(HELP_DESKS.slice(0, 3), { list: true }),
    title: "Update the price list",
  },
  ses_01M0000000000000000000PRCB: {
    ended: "Timed out while reading reviews",
    endedAs: "failed",
    script: pricesFrom(["g2.com"]),
    title: "Read the reviews",
  },
  ses_01M0000000000000000000PRCC: {
    ended: "Stopped while reading HubSpot’s plans",
    endedAs: "stopped",
    script: pricesFrom(["hubspot.com"]),
    title: "HubSpot’s plans",
  },
  ses_01M0000000000000000000PRCD: {
    ended: "Waiting for you on front.com",
    endedAs: "waiting",
    script: pricesFrom(["front.com"]),
    title: "Front’s plans",
  },
  ses_01M0000000000000000000PRCE: {
    ended: "Compared yearly prices across nine help desks and updated the list",
    script: pricesFrom(HELP_DESKS, { list: true }),
    title: "Compare every help desk",
  },
  ses_01M0000000000000000000PRCF: {
    ended: "Worked out the yearly totals",
    script: pricesFrom([]),
    title: "Add up the yearly prices",
  },
};

/** A task per help desk, each reading its prices. */
const PRICING_TASKS: Record<string, DebugTask> = Object.fromEntries(
  (
    [
      ["Zendesk", "Suite Team is $55 per agent"],
      ["Intercom", "Essential is $29, plus a fee per AI answer"],
      ["Freshdesk", "Pro is $49 per agent"],
      ["Help Scout", "Plus is $45 per user"],
      ["Front", "Growth is $59 per seat"],
      ["Gorgias", "Priced by ticket, about $300 a month"],
      ["Zoho Desk", "Professional is $23 per agent"],
      ["HubSpot", "Professional is $90 per seat"],
      ["Kayako", "The pricing page wouldn’t load", "failed"],
      ["Groove", "Plus is $36 per user"],
      ["Crisp", "Essentials is $95 for the workspace"],
    ] as const
  ).map(([name, ended, endedAs], index): [string, DebugTask] => [
    `ses_01M000000000000000000DESK${"ABCDEFGHJKM".charAt(index)}`,
    {
      ended,
      ...(endedAs && { endedAs }),
      script: pricesFrom(HELP_DESKS.slice(0, 1 + (index % 4))),
      title: `${name} pricing`,
    },
  ]),
);

/** The work the Shopify task does while the chat waits. */
const shopifyWork: Act[] = [
  assignment(
    "Compare Shopify’s Hydrogen starter with Next.js Commerce for a small store.\n\n1. Read each one’s current docs.\n2. Check whether either is still maintained.\n3. Build the store’s home page on the better one.\n4. Check it in the browser.\n5. Say which you would pick and why.",
  ),
  activity("Reading the two starters' docs"),
  searched({
    explanation: "Searching for Hydrogen’s current starter",
    query: "Shopify Hydrogen starter template 2026",
    results: [
      {
        title: "Hydrogen: Shopify’s headless stack",
        url: "https://hydrogen.shopify.dev",
      },
      {
        title: "Getting started with Hydrogen",
        url: "https://shopify.dev/docs/storefronts/headless",
      },
    ],
  }),
  fetched({
    explanation: "Reading Next.js Commerce’s page",
    text: "# Next.js Commerce\n\nThis repository was archived on October 20.",
    url: "https://vercel.com/templates/next.js/nextjs-commerce",
  }),
  facts({ hosts: ["vercel.com"] }),
  activity("Building the home page"),
  wrote({
    content:
      "<!doctype html>\n<html>\n  <head>\n    <title>Harbor Coffee</title>\n  </head>\n  <body>\n    <h1>Roasted on the coast</h1>\n  </body>\n</html>\n",
    explanation: "Writing the store’s home page",
    filePath: "harbor/index.html",
  }),
  activity("Checking the page"),
  browse(
    "open file:///work/harbor/index.html",
    "Opening the page",
    "file:///work/harbor/index.html",
  ),
  browse("click @e3", "Opening the first product"),
  readPage("get title", "Reading the title"),
  browse("back", "Going back to the home page"),
];

const taskOnly = (name: string): DebugTask => ({
  ended: "Built the store on Hydrogen and checked it in the browser",
  script: shopifyWork,
  title: name,
});

const longChat = (turns: number): Act[] =>
  Array.from({ length: turns }, (_, index) => {
    const turn = (index + 1).toString();
    return [
      user(`Message ${turn}: what changed on the page this time?`),
      activity(`Looking at the page, pass ${turn}`),
      browse(
        "open https://example.com",
        "Opening the page",
        "https://example.com",
      ),
      readPage("get title", "Reading its title"),
      prose(
        `Pass ${turn}: the title is the same, and the second section moved up.\n\nNothing else changed since the last time you asked.`,
      ),
      stop(),
    ];
  }).flat();

const THROUGH = StoreId.MessageSchema.parse("msg_01M0000000000000000000000T");

const memoryNote = (count: number): DataPart => ({
  data: {
    forgotten: [],
    memories: Array.from({ length: count }, (_, index) => ({
      at: 0,
      name: `memory-${index.toString()}`,
      text: `Remembered thing ${index.toString()}`,
    })),
    more: 0,
    sentAt: 0,
    tells: "whole",
    told: {},
  },
  type: "data-memory",
});
const projectNote = (instructions?: string): DataPart => ({
  data: {
    project: {
      emoji: "🎮",
      id: "gaming",
      ...(instructions && { instructions }),
      name: "Gaming",
    },
  },
  type: "data-project",
});
const workspaceNote = (instructions: string): DataPart => ({
  data: { file: "AGENTS.md", instructions },
  type: "data-workspaceInstructions",
});
const dateNote: DataPart = {
  data: { date: "2026-11-06" },
  type: "data-dateChange",
};
const gapNote: DataPart = { data: { minutes: 5640 }, type: "data-messageGap" };
const skillsNote: DataPart = {
  data: { names: ["launch-plans"] },
  type: "data-skillMentions",
};
const clearedNote: DataPart = {
  data: { results: 38, through: THROUGH },
  type: "data-toolResultsCleared",
};
const rolloverNote: DataPart = {
  data: { droppedMessages: 41, retainedUserMessages: 12 },
  type: "data-contextRollover",
};
const limitNote: DataPart = {
  data: { continuations: 3 },
  type: "data-outputLimit",
};
const jobNote: DataPart = {
  data: {
    events: [
      {
        command: "pnpm build",
        durationMs: 120_000,
        exitCode: 1,
        id: "bg_1",
        logFilePath: "logs/bg_1.log",
        status: "failed",
      },
    ],
  },
  type: "data-jobEvent",
};

const LONG_ASK =
  "How does our pricing compare with Zendesk, Intercom and Freshdesk at the team size most of our customers are?\n\nI need the comparison for the pricing review on Thursday, so please check each one’s current page rather than last year’s numbers, and say which plan each of them would put a ten agent team on.";

/** Notes on messages and rows, folded and not, enough to fill both margins. */
const devNotesTurns = (name: string): Act[] => [
  user(`What changed on ${name} since last time?`, memoryNote(2), skillsNote),
  activity(`Looking at ${name}`),
  browse("open https://example.com", "Opening the page", "https://example.com"),
  notes(clearedNote),
  readPage("get title", "Reading its title"),
  prose(`The title of ${name} is the same, and the second section moved up.`),
  stop(),
];

const devNotes: Act[] = [
  ...devNotesTurns("the first page"),
  user(LONG_ASK, dateNote, gapNote, memoryNote(5), skillsNote, limitNote),
  notes({
    data: { kind: "turn", text: "Stands in for the turn note." },
    type: "data-requestNote",
  }),
  prose("I’ll read each one’s pricing page first."),
  activity("Reading competitors' pricing pages"),
  searched({
    explanation: "Searching for current help desk prices",
    query: "help desk pricing 2026 Zendesk Intercom Freshdesk",
    results: [{ title: "Suite plans", url: "https://www.zendesk.com/pricing" }],
  }),
  notes(clearedNote, rolloverNote),
  fetched({
    explanation: "Reading Zendesk’s plans",
    text: "# Suite plans\n\nSuite Team is $55 per agent a month.",
    url: "https://www.zendesk.com/pricing",
  }),
  activity("Writing up the comparison"),
  wrote({
    content: "# Pricing against three competitors\n",
    explanation: "Writing the comparison",
    filePath: "pricing-comparison.md",
  }),
  notes(limitNote),
  prose(
    "We’re the cheapest at the team size most customers are: **$49** against Zendesk’s $55 and Intercom’s $74.\n\nZendesk would put a ten agent team on Suite Team, Intercom on Essential, and Freshdesk on Growth.",
    12,
  ),
  notes({
    data: { words: "Read the pricing pages and wrote the comparison" },
    type: "data-workSummary",
  }),
  stop(),
  user("", jobNote),
  prose("The build you left running failed, so the numbers page is stale."),
  stop(),
  user("Check the second one again.", memoryNote(1)),
  activity("Checking Intercom again"),
  fetched({
    explanation: "Reading Intercom’s plans",
    text: "# Pricing\n\nEssential is $74 per seat a month.",
    url: "https://www.intercom.com/pricing",
  }),
  notes(rolloverNote, limitNote, clearedNote, dateNote),
  activity("Updating the comparison"),
  edited({
    explanation: "Correcting Intercom’s number",
    filePath: "pricing-comparison.md",
    newString: "| Team | $49 | $55 | $74 |",
    oldString: "| Team | $49 | $55 | $47 |",
  }),
  notes(jobNote),
  prose(
    Array.from(
      { length: 40 },
      (_, index) =>
        `Line ${index.toString()} of a reply long enough to pass the top of the window as it arrives, so the transcript has to stop following it.`,
    ).join("\n\n"),
    40,
  ),
];

const manyNotes = (count: number): Act[] =>
  Array.from({ length: count }, (_, index) => [
    readPage(`get text --step ${index.toString()}`, "Reading the page"),
    notes(index % 2 === 0 ? clearedNote : limitNote),
  ]).flat();

/** The crowded spots real chats reach: nine notes on a spot, 23 in a fold, and a fold of 100. */
const devNotesCrowded: Act[] = [
  user(
    "Nine notes on a message.",
    dateNote,
    gapNote,
    memoryNote(9),
    skillsNote,
    limitNote,
    jobNote,
    clearedNote,
    rolloverNote,
    { data: { continuations: 1 }, type: "data-maxSteps" } as DataPart,
  ),
  activity("Nine notes on one row, with the turn stopped so it stays open"),
  ...manyNotes(9),
  prose("Stopping here."),
  activity("Two notes on the next row"),
  ...manyNotes(2),
  fail({
    classification: "transient",
    kind: "provider",
    message: "The provider stopped answering.",
  } as never),
  user("A fold of 23."),
  activity("Reading the first page"),
  ...manyNotes(12),
  activity("Reading the second page"),
  ...manyNotes(11),
  prose("That fold has 23 notes."),
  stop(),
  user("A fold of 100."),
  activity("Reading a very long document"),
  ...manyNotes(100),
  prose("That fold has 100 notes."),
];

const devNotesLong: Act[] = Array.from({ length: 40 }, (_, index) =>
  devNotesTurns(`page ${index.toString()}`),
).flat();

/**
 * The moments the transcript has to get right, each about one thing. Scrolled
 * through a step at a time, they are how it is checked by eye: the fold, the
 * work card moving from kind to kind, a burst, a task's card, a message cutting
 * across a turn, and what a failure leaves open.
 */
const LONG_REPLY_INTRO =
  "Most of them match. The plan picker and the receipt changed, and the trial banner moved above the fold. I can go through them one at a time if that helps.";

const LONG_REPLY = [
  "Here is every screen from the October run against today’s, in the order the flow shows them.",
  "",
  "## Plan picker",
  "",
  "The three plans keep their order, but the yearly toggle now sits above the cards instead of under them, and the savings badge reads as a percentage. The card heights match across plans now, which they did not before.",
  "",
  "## Checkout",
  "",
  "No change to the fields. The total line moved into the summary card and the tax row only shows once an address is in.",
  "",
  "## Points to note",
  "",
  "- The trial banner is above the fold on every width now, so the first screen of the picker is shorter by its height.",
  "- The receipt’s line items are grouped by plan, and the discount shows as its own row with its code.",
  "- The upgrade dialog lost its second button. Cancel is now the close control in its corner, which matches the other dialogs.",
  "- Two screens were captured at a different zoom, so their text looks heavier. Nothing in them changed.",
  "- The yearly price on the picker rounds to whole dollars, while checkout shows cents.",
  "",
  "| Screen | October | Today | Changed |",
  "| --- | --- | --- | --- |",
  "| Plan picker | Toggle under the cards | Toggle above the cards | Yes |",
  "| Checkout | Total in the footer | Total in the summary | Yes |",
  "| Receipt | One list of items | Items grouped by plan | Yes |",
  "| Upgrade dialog | Two buttons | One button and a close control | Yes |",
  "| Trial banner | Below the fold | Above the fold | Yes |",
  "| Account page | Same | Same | No |",
  "| Invoices | Same | Same | No |",
  "",
  "The one to look at first is the rounding: a person comparing the picker with checkout sees two different yearly prices for the same plan.",
].join("\n");

/** One reply holding every block the reply language draws, for checking them by eye. */
const REPLY_BLOCKS = [
  "The Ridge 14 is the one to get: it is the lightest and lasts longest, for $550 less than the Arc Pro.",
  "",
  "```options",
  "pick: Ridge 14",
  "| Laptop | Price | Weight | Battery |",
  "|---|---|---|---|",
  "| Arc Pro 16 | $1,849 | 2.1 kg | 9 h |",
  "| Ridge 14 | $1,299 | 1.3 kg | 14 h |",
  "| Vela 13 | $999 | 1.2 kg | 8 h |",
  "```",
  "",
  "At today’s rate, the loan comes to this each month and over its life.",
  "",
  "```numbers",
  "Monthly payment: $2,377 (principal and interest)",
  "Total interest: $475,700 over 30 years",
  "Rate: 6.1%",
  "Change: -$1,240 (since the March quote)",
  "```",
  "",
  "June was your biggest month, then you eased off.",
  "",
  "```chart",
  "type: bar",
  "unit: km",
  "highlight: Jun",
  "| Month | Distance |",
  "|---|---|",
  "| Apr | 96 |",
  "| May | 128 |",
  "| Jun | 161 |",
  "| Jul | 140 |",
  "| Aug | 122 |",
  "| Sep | 88 |",
  "```",
  "",
  "November was the wettest month.",
  "",
  "```chart",
  "type: line",
  "unit: mm",
  "highlight: Nov",
  "| Month | Rainfall |",
  "|---|---|",
  "| Aug | 22 |",
  "| Sep | 41 |",
  "| Oct | 88 |",
  "| Nov | 132 |",
  "| Dec | 97 |",
  "| Jan | 64 |",
  "```",
  "",
  "Solar covered most of the summer; the grid filled in the winter.",
  "",
  "```chart",
  "type: bar",
  "unit: kWh",
  "| Quarter | Solar | Grid | Battery |",
  "|---|---|---|---|",
  "| Q1 | 210 | 640 | 80 |",
  "| Q2 | 520 | 310 | 150 |",
  "| Q3 | 610 | 220 | 170 |",
  "| Q4 | 260 | 590 | 90 |",
  "```",
  "",
  "```chart",
  "type: line",
  "unit: $",
  "| Month | Rent | Mortgage |",
  "|---|---|---|",
  "| Jan | 2,400 | 2,377 |",
  "| Feb | 2,400 | 2,377 |",
  "| Mar | 2,450 | 2,377 |",
  "| Apr | 2,450 | 2,377 |",
  "| May | 2,500 | 2,377 |",
  "| Jun | 2,550 | 2,377 |",
  "```",
  "",
  "Most of the budget goes on the kitchen.",
  "",
  "| Room | Cost |",
  "|---|---|",
  "| Kitchen | $18,400 |",
  "| Bathroom | $9,250 |",
  "| Flooring | $6,100 |",
  "| Paint | $2,300 |",
  "| **Total** | **$36,050** |",
  "",
  "The trip, day by day:",
  "",
  "```timeline",
  "# Saturday",
  "8:30: Fushimi Inari before the crowds",
  "13:00: Lunch at Nishiki Market",
  "# Sunday",
  "9:00: Bamboo grove at Arashiyama",
  "15:30: Train back to Tokyo",
  "```",
  "",
  "> [!WARNING]",
  "> The deposit is lost if you cancel after March 1.",
  "",
  "> [!NOTE]",
  "> If the rate drops below 5.5%, refinancing pays for itself within two years.",
  "",
  "> [!TIP]",
  "> Booking before Friday keeps the early rate.",
  "",
  "> [!IMPORTANT]",
  "> Bring the signed form to the first visit.",
  "",
  "> [!CAUTION]",
  "> The breaker for the kitchen also cuts the fridge.",
  "",
  "The payment comes from $M = P \\frac{r(1+r)^n}{(1+r)^n - 1}$, which for this loan is:",
  "",
  "$$",
  "M = 420{,}000 \\times \\frac{0.0051(1.0051)^{360}}{(1.0051)^{360} - 1} \\approx 2{,}377",
  "$$",
  "",
  "```mermaid",
  "flowchart TD",
  '  A["Your payment"] --> B["Bank"]',
  '  B --> C["Principal"]',
  '  B --> D["Interest"]',
  "```",
  "",
  "| Listing | Rent | Beds | Commute | Laundry |",
  "|---|---|---|---|---|",
  "| 1. Maple Heights 5C | $2,450 | 2 | 25 min by train | In unit |",
  "| 2. Linden Ave | $2,180 | 2 | 40 min by bus | Shared |",
  "| 3. Harbor Lofts 12 | $2,900 | 1 | 10 min on foot | In unit |",
  "| Total | $7,530 | | | |",
  "",
  "> Batteries are covered for 18 months from the date of purchase.",
  "> [Warranty, page 3](</Users/sam/Bike/Warranty.pdf#page=3>)",
  "",
  "```message",
  "---",
  "message: email",
  "to: Dana",
  "subject: Kitchen quote",
  "---",
  "Hi Dana,",
  "",
  "Thanks for the quote. We’d like to go ahead with the oak cabinets and start the week of March 9.",
  "",
  "Sam",
  "```",
].join("\n");

/**
 * Colors as a reply writes them, for checking them by eye: inline in each
 * notation, one that isn't a color, and a palette of colors and pairs.
 */
const COLOR_REPLY = [
  "Your logo’s blue is `#2563EB`. The help center uses a lighter one, `oklch(0.62 0.19 259)`, and its links are `rgb(29 78 216)`. The overlay is `#2563EB80`, the widget’s accent `color(display-p3 1 0.4 0)`, and `#GG0000` is not a color.",
  "",
  "```palette",
  "Primary: #2563EB (buttons and links)",
  "Ink: #0F172A (body text)",
  "Muted: #64748B (secondary text)",
  "Surface: #F8FAFC (page)",
  "Accent: #F59E0B (banners)",
  "Button text: #FFFFFF on #2563EB",
  "Body text: #0F172A on #F8FAFC",
  "Labels: #94A3B8 on #FFFFFF (too faint for body text)",
  "Large headings: #F59E0B on #0F172A",
  "```",
].join("\n");

/**
 * A numbers block in each shape it is written in, for checking them by eye:
 * by how many figures it has, and by how much is written around each one.
 */
const NUMBERS_BLOCKS = [
  "One figure.",
  "",
  "```numbers",
  "Monthly payment: $2,377 (principal and interest)",
  "```",
  "",
  "Two, one with a note.",
  "",
  "```numbers",
  "Monthly payment: $2,377 (principal and interest)",
  "Rate: 6.1%",
  "```",
  "",
  "Three, with a sign, a unit and a short word after the figure.",
  "",
  "```numbers",
  "Change: -$1,240 (since the March quote)",
  "Usage: 9,284 kWh",
  "Term: 31 months",
  "```",
  "",
  "Four bare figures.",
  "",
  "```numbers",
  "Revenue: $48,200 (up 12% from Q2)",
  "Clients: 7",
  "Margin: +12%",
  "Closing costs: $4,980 — the highest",
  "```",
  "",
  "Four written as phrases, with a word before each figure and words after it.",
  "",
  "```numbers",
  "Money in: about $8,300 a month ($6,100 to $11,400)",
  "Money out: about $7,650 a month",
  "Left over: about $650 a month on average",
  "Cushion: about $9,200 after paying off the card (about 1 month of expenses)",
  "```",
  "",
  "Three phrases, one with long words after it and one with a long note.",
  "",
  "```numbers",
  "Car cost: about $410 a month all-in (payment, charging, insurance increase, minus gas)",
  "Left over after: about $240 a month on average",
  "Slow months: about $410 short each, where they now break even",
  "```",
  "",
  "Bare figures and phrases in one block.",
  "",
  "```numbers",
  "Average left over each month: $650 (March to August, after everything)",
  "Card spending: $4,120 a month on average ($2,900 to $5,800)",
  "Cash after paying off the card: about $9,200 (about what is in savings)",
  "```",
  "",
  "Ranges, and other words that come before a figure.",
  "",
  "```numbers",
  "Rent: $1,400 to $1,800 (two bedrooms)",
  "Deposit: up to $3,600",
  "Commute: under 25 min by train",
  "```",
  "",
  "A value with no figure in it, which draws the block as rows.",
  "",
  "```numbers",
  "Lender: Lakeview Bank",
  "Rate: 6.1% (fixed for 30 years)",
  "Monthly payment: about $2,377 a month",
  "Share of income: about a third",
  "```",
  "",
  "Six, more than the block is meant for.",
  "",
  "```numbers",
  "Kitchen: $18,400",
  "Bathroom: $9,250",
  "Flooring: $6,100",
  "Paint: $2,300",
  "Permits: $850",
  "Total: $36,900 (before tax)",
  "```",
  "",
  "A line that is not a figure, which is kept under the figures.",
  "",
  "```numbers",
  "Monthly payment: $2,377",
  "Rate: 6.1%",
  "Both assume the 20% down payment.",
  "```",
].join("\n");

export const scenarios: DebugScenario[] = [
  {
    id: "research",
    name: "Research, browsing and a document",
    script: [
      user(
        "How does our pricing compare with Zendesk, Intercom and Freshdesk?",
      ),
      prose("I’ll read each one’s pricing page first."),
      activity("Reading competitors' pricing pages"),
      searched({
        explanation: "Searching for current help desk prices",
        query: "help desk pricing 2026 Zendesk Intercom Freshdesk",
        results: [
          { title: "Suite plans", url: "https://www.zendesk.com/pricing" },
          {
            title: "Pricing and packaging",
            url: "https://www.intercom.com/pricing",
          },
          {
            title: "Plans",
            url: "https://www.freshworks.com/freshdesk/pricing",
          },
        ],
      }),
      fetched({
        explanation: "Reading Zendesk’s plans",
        text: "Skip to main content\nSign in\n# Suite plans\n\nSuite Team is $55 per agent a month.",
        url: "https://www.zendesk.com/pricing",
      }),
      fetched({
        explanation: "Reading Intercom’s plans",
        text: "Sign in\nMenu\nStart a trial",
        url: "https://www.intercom.com/pricing",
      }),
      activity("Looking at last year’s pricing notes"),
      browse(
        "open https://www.notion.so/team/pricing",
        "Opening the pricing notes",
        "https://www.notion.so/team/pricing",
      ),
      facts({ hosts: ["notion.so"] }),
      browse("scroll down", "Reading the team plan"),
      readPage("get text", "Copying the numbers"),
      activity("Writing up the comparison"),
      wrote({
        content:
          "# Pricing against three competitors\n\nWe’re the cheapest at the team size most of our customers are.\n\n| Plan | Us | Zendesk | Intercom |\n| --- | --- | --- | --- |\n| Team | $49 | $55 | $74 |\n",
        explanation: "Writing the comparison",
        filePath: "pricing-comparison.md",
      }),
      edited({
        explanation: "Correcting Intercom’s number",
        filePath: "pricing-comparison.md",
        newString: "| Team | $49 | $55 | $74 |",
        oldString: "| Team | $49 | $55 | $47 |",
      }),
      prose(
        "We’re the cheapest at the team size most customers are: **$49** against Zendesk’s $55 and Intercom’s $74.\n\n```files\npricing-comparison.md\n```",
      ),
      notes({
        data: {
          words:
            "Read three pricing pages and last year’s notes, and wrote the comparison",
        },
        type: "data-workSummary",
      }),
    ],
  },
  {
    id: "person-files",
    name: "The person’s files beside sites",
    script: [
      user(
        "Compare our prices with Zendesk and Intercom, then update our sheet.",
        {
          data: {
            files: [
              {
                ...file({
                  filePath: "supplier-prices.pdf",
                  mimeType: "application/pdf",
                }),
                agentPath: `${HARBOR}/supplier-prices.pdf`,
              },
            ],
          },
          type: "data-attachments",
        },
        {
          data: { project: { folder: HARBOR, id: "harbor", name: "Harbor" } },
          type: "data-project",
        },
      ),
      activity("Reading the prices in your PDF and online"),
      read({
        explanation: "Reading the supplier’s prices",
        filePath: `${HARBOR}/supplier-prices.pdf`,
      }),
      fetched({
        explanation: "Reading Zendesk’s plans",
        text: "# Suite plans",
        url: "https://www.zendesk.com/pricing",
      }),
      fetched({
        explanation: "Reading Intercom’s plans",
        text: "# Pricing",
        url: "https://www.intercom.com/pricing",
      }),
      activity("Working out the difference"),
      wrote({
        content: "print('compare')\n",
        explanation: "Writing a script to compare them",
        filePath: "./compare.py",
      }),
      ran({
        command: "python3 compare.py",
        explanation: "Comparing the prices",
      }),
      activity("Looking at the shelf photos"),
      ...["front", "left", "right"].map((side) =>
        readImage({
          explanation: `Looking at the ${side} shelf`,
          filePath: `${HARBOR}/photos/${side}.jpg`,
        }),
      ),
      activity("Updating your price list and the letter that goes with it"),
      ran({
        command: "python3 update.py",
        explanation: "Updating the price list",
      }),
      facts({
        files: [
          {
            change: "changed",
            path: `${HARBOR}/price-list-2027.xlsx`,
            via: "disk",
          },
        ],
        hosts: ["zendesk.com", "intercom.com", "notion.so"],
      }),
      edited({
        explanation: "Updating the letter",
        filePath: `${HARBOR}/letter.docx`,
        newString: "$49",
        oldString: "$47",
      }),
      read({
        explanation: "Checking the menu",
        filePath: `${HARBOR}/menu.md`,
      }),
      startsTask(HARBOR_TASK, "Check last year’s orders"),
      prose("Your sheet is up to date. You’re the cheapest of the three."),
    ],
    tasks: {
      [HARBOR_TASK]: {
        ended: "Checked last year’s orders",
        script: [
          assignment("Check last year’s orders against the new prices."),
          activity("Reading last year’s orders"),
          read({
            explanation: "Reading the orders",
            filePath: `${HARBOR}/orders-2026.csv`,
          }),
          fetched({
            explanation: "Reading Zendesk’s plans",
            text: "# Suite plans",
            url: "https://www.zendesk.com/pricing",
          }),
          facts({ hosts: ["zendesk.com"] }),
          activity("Adding them up"),
          pause(),
        ],
        title: "Check last year’s orders",
      },
    },
  },
  {
    id: "ended-tasks",
    name: "Tasks that ended each way, with what they used",
    script: [
      user("Get everyone’s yearly prices and fill in our list.", {
        data: { project: { folder: HARBOR, id: "harbor", name: "Harbor" } },
        type: "data-project",
      }),
      activity("Starting the look-ups"),
      ...Object.entries(ENDED_TASKS).map(([id, { title }]) =>
        startsTask(id, title),
      ),
      prose("I’ve started a task for each of them."),
    ],
    tasks: ENDED_TASKS,
  },
  {
    id: "many-tasks",
    name: "Eleven tasks started together, one of which fails",
    script: [
      user(
        "Compare our pricing with these 11 help desks, for a 10-agent team.",
      ),
      prose("I’ll read each company’s pricing page and compare list prices."),
      activity("Reading 11 pricing pages"),
      startsTasks("Starting a task for each help desk", PRICING_TASKS),
    ],
    tasks: PRICING_TASKS,
  },
  {
    id: "rating-card",
    name: "The card asking how it went",
    script: [
      user("Which of these three support tools costs least at ten agents?"),
      prose("Freshdesk, at $290 a month."),
      stop(),
      user("Check their current prices and update the comparison."),
      activity("Checking current prices"),
      read({
        explanation: "Reading the comparison",
        filePath: "pricing-comparison.md",
      }),
      prose("Freshdesk is still cheapest, and I updated the comparison."),
      notes({ data: {}, type: "data-ratingCard" }),
    ],
  },
  {
    id: "instructions-changes",
    name: "Instructions changed between messages",
    script: [
      user("hi", projectNote(), workspaceNote("Answer briefly.")),
      prose("Hey."),
      stop(),
      user(
        "What can you help me with?",
        projectNote("I play WoW and soon GTA VI."),
        workspaceNote("Answer briefly, in plain words."),
      ),
      prose("Raids, builds and GTA VI news, to start."),
      stop(),
      user("Move this somewhere else.", {
        data: { project: { emoji: "💼", id: "work", name: "Work" } },
        type: "data-project",
      }),
      prose("Done."),
      stop(),
    ],
  },
  {
    id: "notion",
    name: "Sign-in, app calls and a count",
    script: [
      user("Make a database in Notion of the launch videos in this folder."),
      activity("Connecting Notion"),
      call({
        input: {
          explanation: "Connecting Notion",
          reason: "So I can read and write your Notion pages and databases.",
          slugs: ["notion"],
        },
        output: {
          kind: "sign-in",
          name: "Notion",
          site: "https://notion.so",
          slug: "notion",
          state: "asked",
        },
        type: "tool-connect_app",
      }),
      prose("Notion is connected. Reading the page now."),
      activity("Reading the launch page"),
      ran({
        command: 'instrument app call notion notion-fetch \'{"id":"launch"}\'',
        explanation: "Reading the launch page",
      }),
      facts({
        apps: [
          { app: "notion", calls: 1, failed: 0, ms: 700, tool: "notion-fetch" },
        ],
      }),
      activity("Creating the launch videos database"),
      ran({
        command:
          'instrument app call notion notion-create-database \'{"title":"Launch videos"}\'',
        explanation: "Creating the database",
      }),
      facts({
        apps: [
          {
            app: "notion",
            calls: 1,
            failed: 0,
            ms: 900,
            tool: "notion-create-database",
          },
        ],
      }),
      activity("Adding the videos to the new database"),
      ran({
        command: "python add_videos.py",
        explanation: "Adding each video as a row",
      }),
      facts({
        apps: [
          {
            app: "notion",
            calls: 14,
            failed: 0,
            ms: 9000,
            tool: "notion-create-pages",
          },
        ],
        counts: [{ count: 14, label: "rows added" }],
      }),
      prose("The database is ready, with all 14 videos in it."),
    ],
  },
  {
    id: "card-between-activities",
    name: "The card between activities",
    script: [
      user("Check the pricing page and add up what it says."),
      activity("Reading the pricing page"),
      browse(
        "open https://example.com/pricing",
        "Opening the page",
        "https://example.com/pricing",
      ),
      readPage("get text", "Reading its plans"),
      activity("Adding up the plans"),
      ran({ command: "python3 total.py", explanation: "Adding them up" }),
      activity("Reading the pricing page again"),
      readPage("get text --section add-ons", "Reading its add-ons"),
      activity("Adding up the add-ons"),
      ran({ command: "python3 total.py", explanation: "Adding them up" }),
      activity("Checking the total"),
      ran({ command: "python3 check.py", explanation: "Checking the total" }),
      prose(
        `${" ".repeat(12)}The plans and add-ons come to $412 a month, and the total checks out against the page.`,
        4,
      ),
      activity("Saving the total"),
      ran({ command: "python3 save.py", explanation: "Saving the total" }),
      prose("It’s saved."),
    ],
  },
  {
    id: "refused-permission-ask",
    name: "A permission ask the app refused",
    script: [
      user(
        "Transcribe my Just Press Record notes from this morning and summarize them here.",
      ),
      prose(
        "I’ll look for this morning’s Just Press Record clips, then transcribe them.",
      ),
      activity("Finding the morning recordings"),
      ranAndFailed({
        command:
          // oxlint-disable-next-line studio/no-os-words -- a Mac chat, replayed on its debug page
          "rg --files ~/Library/Mobile\\ Documents/iCloud~com~openplanetsoftware~just-press-record",
        explanation: "Listing recordings dated today",
        output: "Permission denied",
      }),
      call({
        input: {
          explanation: "Opening the iCloud recordings folder",
          kind: "folder",
          reason: "So I can read this morning’s clips.",
          target: "/Users/mac-user/Library/Mobile Documents",
        },
        output: {
          message:
            // oxlint-disable-next-line studio/no-os-words -- a Mac chat, replayed on its debug page
            '"/Users/mac-user/Library/Mobile Documents" is private on this Mac.',
          state: "refused",
          // oxlint-disable-next-line studio/no-os-words -- a Mac chat, replayed on its debug page
          why: "Your Mac keeps this folder private. You can attach the file instead.",
        },
        type: "tool-ask_permission",
      }),
      prose(
        "I found the Just Press Record folder in iCloud, but macOS won’t let me read it from here.",
      ),
    ],
  },
  {
    id: "folder-turned-off",
    name: "A folder turned off in Settings, and a file that’s gone",
    script: [
      user("Add up my receipts from last year."),
      activity("Finding the receipts"),
      call({
        input: {
          explanation: "Opening the Taxes folder",
          kind: "folder",
          reason: "So I can read the receipts.",
          target: "/Users/mac-user/Documents/Taxes",
        },
        output: {
          inSettings: true,
          message: "The person turned that folder off.",
          state: "refused",
          why: "Taxes is set to Not allowed in Settings.",
        },
        type: "tool-ask_permission",
      }),
      prose(
        "Documents › Taxes is turned off, so I couldn’t read the receipts.",
      ),
      user("Use the ones in Downloads then."),
      activity("Reading the receipts"),
      call({
        input: {
          explanation: "Opening the Receipts folder",
          kind: "folder",
          reason: "So I can read the receipts.",
          target: "/Users/mac-user/Downloads/Receipts",
        },
        output: {
          inSettings: true,
          message: "The person turned that folder off.",
          state: "refused",
          why: "Receipts is set to Not allowed in Settings.",
        },
        type: "tool-ask_permission",
      }),
      call({
        input: {
          explanation: "Reading last year’s list",
          filePath: "/Users/mac-user/Downloads/receipts.csv",
        },
        output: {
          filePath: "/Users/mac-user/Downloads/receipts.csv",
          state: "does-not-exist",
          suggestions: [],
        },
        type: "tool-read_file",
      }),
      ran({ command: "ls", explanation: "Listing what was attached" }),
      prose("I used the receipts you attached. They come to $1,204."),
    ],
  },
  {
    id: "narrated-browsing",
    name: "A line said before each command",
    script: [
      user("Find the cheapest flight to Lisbon next Friday."),
      activity("Searching flights"),
      browse(
        "open https://example.com/flights",
        "Opening the flight search",
        "https://example.com/flights",
      ),
      prose("Now the destination."),
      browse("fill @e3 Lisbon", "Typing Lisbon"),
      prose("And the date."),
      browse("click @e7", "Picking next Friday"),
      prose("Sorting by price."),
      browse("click @e12", "Sorting by price"),
      prose("The cheapest is **$412** on TAP, leaving at 7:05 AM."),
    ],
  },
  {
    id: "search-then-read",
    name: "A search, a page read from it, and the answer",
    script: [
      user("Weather in Nashville today? And this week."),
      prose("Checking the latest forecast."),
      activity("Checking the forecast"),
      searched({
        explanation: "Finding Nashville’s weekly forecast",
        query: "Nashville TN weather this week forecast",
        results: [
          {
            title: "7-Day Forecast for Nashville, Tennessee",
            url: "https://www.weather.gov/ohx/",
          },
          {
            title: "First Alert Forecast: below-freezing temperatures",
            url: "https://www.wsmv.com/weather/",
          },
          {
            title: "Nashville, TN 10-Day Weather Forecast",
            url: "https://weather.com/weather/tenday/",
          },
        ],
      }),
      // The address comes last in the call, as a model writes it.
      call({
        input: {
          explanation: "Confirming the local forecast",
          url: "https://www.wsmv.com/weather/",
        },
        output: {
          contentType: "text/html",
          format: "markdown",
          state: "success",
          text: "Skip to content\n# First Alert Forecast: below-freezing temperatures\n\nIt will be sunny and mild this afternoon, with highs near 70.",
          truncated: false,
          url: "https://www.wsmv.com/weather/",
        },
        streamed: { explanation: "Confirming the local forecast" },
        type: "tool-web_fetch",
      }),
      prose(
        "**Today:** sunny and dry, high near 70°F, around 40°F tonight.\n\n**This week:** mild through Wednesday with rain likely midweek, then much colder, with the first widespread freeze of the season this weekend.",
        12,
      ),
    ],
  },
  {
    id: "reply-blocks",
    name: "Every reply block",
    script: [
      user("Which laptop, what will the loan cost, and how did my running go?"),
      prose(REPLY_BLOCKS),
    ],
  },
  {
    id: "colors",
    name: "Colors and a palette",
    script: [
      user("Do the help center’s colors match our logo?"),
      prose(COLOR_REPLY),
    ],
  },
  {
    id: "numbers-blocks",
    name: "Every numbers block",
    script: [
      user("What does it cost, and what is left over?"),
      prose(NUMBERS_BLOCKS),
    ],
  },
  {
    // A reply taller than the window, with a list and then a table, sent after
    // a turn that already fills the window: the end has to be followed as the
    // reply grows past the room under the message, and the table must not
    // shift the column when it lays out.
    id: "long-reply-table",
    name: "A long reply with a list and a table",
    script: [
      user("What changed in the billing screens since the October run?"),
      prose(LONG_REPLY_INTRO),
      user("Compare them screen by screen, and list what to look at."),
      activity("Comparing the screenshots"),
      prose("Reading both runs side by side."),
      prose(LONG_REPLY),
    ],
  },
  {
    id: "burst",
    name: "A burst of files",
    script: [
      user("Translate each product description into Spanish, one file each."),
      activity("Writing the Spanish translations"),
      ...[
        "backpack",
        "blanket",
        "candle",
        "lamp",
        "notebook",
        "scarf",
        "tent",
        "thermos",
        "towel",
        "wallet",
      ].map((name) =>
        wrote({
          content: `Una descripción de ${name}.`,
          explanation: `Writing the ${name} translation`,
          filePath: `Translations/${name}.txt`,
        }),
      ),
      prose("All ten are in the Translations folder."),
    ],
  },
  {
    id: "script",
    name: "A script that makes files",
    script: [
      user("Chart today’s temperature and make it an animated GIF."),
      activity("Animating the temperature curve"),
      ran({
        command: "python chart.py",
        explanation: "Drawing each frame",
        output: "Wrote frames/ and nashville.gif\n",
      }),
      facts({
        counts: [{ count: 24, label: "frames rendered" }],
        files: [
          { change: "created", path: "/work/nashville.gif", via: "disk" },
          { change: "read", path: "/work/chart.py", via: "command" },
        ],
      }),
      activity("Checking the animation"),
      readImage({
        explanation: "Reviewing the GIF’s last frame",
        filePath: "preview.png",
      }),
      readImage({
        explanation: "Reviewing the GIF’s first frame",
        filePath: "preview-start.png",
      }),
      prose("Here’s the animated curve.\n\n```files\nnashville.gif\n```"),
    ],
  },
  {
    commands: [
      {
        command:
          'sleep 120; osascript -e \'display notification "Your 2 minutes are up." sound name "Glass"\'',
        explanation: "2-minute timer with an alert",
        id: "bg_1",
      },
      {
        command: "fswatch ~/Downloads | ./file-contract.sh",
        explanation: "Watching Downloads for the signed contract",
        id: "bg_2",
      },
      {
        command: "sleep 30",
        explanation: "A shorter timer that went off",
        id: "bg_3",
        ranMs: 30_000,
      },
    ],
    id: "commands",
    name: "Commands left running",
    script: [
      user("Set a timer for 2 minutes, and keep an eye on my downloads."),
      activity("Setting it all going"),
      ranInBackground({
        command:
          'sleep 120; osascript -e \'display notification "Your 2 minutes are up." sound name "Glass"\'',
        explanation: "Setting a 2-minute timer",
        processId: "bg_1",
      }),
      ranInBackground({
        command: "fswatch ~/Downloads | ./file-contract.sh",
        explanation: "Watching Downloads",
        processId: "bg_2",
      }),
      ranInBackground({
        command: "sleep 30",
        explanation: "Setting a short timer",
        processId: "bg_3",
      }),
      prose("Your timer is running, and I’m watching your Downloads folder."),
    ],
  },
  {
    id: "image",
    name: "A generated image",
    script: [
      user("Generate me an image of a cat."),
      activity("Making a cat image"),
      generated({
        explanation: "Generating a playful cat portrait",
        filePath: "cat-portrait",
        prompt: "A charming, photorealistic fluffy orange tabby cat.",
      }),
      prose("Here you go.\n\n```files\ncat-portrait.png\n```"),
    ],
  },
  {
    id: "video-no-provider",
    name: "A video nothing connected makes",
    script: [
      ...ASKS_FOR_CLIP,
      videoUnavailable(TREE_CLIP),
      prose(
        "I need a video model to make this. If you pay for Grok, sign in and I’ll make the clip. You can also [add a provider](instrument://settings/video-model) such as Google or OpenRouter.",
      ),
    ],
  },
  {
    id: "video-making",
    name: "A video being made",
    script: CLIP_ON_ITS_WAY,
    videos: [videoJob(TREE_CLIP)],
  },
  {
    id: "video-made",
    name: "A video made",
    script: [
      ...CLIP_ON_ITS_WAY,
      ...CLIP_IS_MADE,
      prose("Here are the maples at sunrise.\n\n```files\ntree-sale.mp4\n```"),
    ],
    videos: [videoJob(TREE_CLIP)],
  },
  {
    id: "video-making-moved-on",
    name: "A video being made after you moved on",
    script: [...CLIP_ON_ITS_WAY, ...MOVES_ON],
    videos: [videoJob(TREE_CLIP)],
  },
  {
    id: "video-made-moved-on",
    name: "A video made after you moved on",
    script: [
      ...CLIP_ON_ITS_WAY,
      ...MOVES_ON,
      ...CLIP_IS_MADE,
      prose("Your clip is ready.\n\n```files\ntree-sale.mp4\n```"),
    ],
    videos: [videoJob(TREE_CLIP)],
  },
  {
    id: "video-refused",
    name: "A video that couldn’t be made",
    script: [...CLIP_ON_ITS_WAY, ...CLIP_IS_REFUSED],
    videos: [videoJob(TREE_CLIP)],
  },
  {
    id: "video-refused-moved-on",
    name: "A video that couldn’t be made after you moved on",
    script: [...CLIP_ON_ITS_WAY, ...MOVES_ON, ...CLIP_IS_REFUSED],
    videos: [videoJob(TREE_CLIP)],
  },
  {
    id: "video-unknown",
    name: "A video the app closed on",
    script: [
      ...ASKS_FOR_CLIP,
      videoCallCutOff(TREE_CLIP),
      stop(),
      user(
        "",
        videoEvent({
          id: TREE_CLIP.id,
          path: "tree-sale.mp4",
          status: "unknown",
        }),
      ),
      prose(
        "The app closed just as I asked for the clip, so I can’t tell whether Grok started it or charged for it. Should I ask again?",
      ),
    ],
  },
  {
    id: "video-stopped",
    name: "A video still being made after Stop",
    script: [...ASKS_FOR_CLIP, videoCallCutOff(TREE_CLIP), stop()],
    videos: [videoJob(TREE_CLIP)],
  },
  {
    id: "video-tall",
    name: "A tall video being made",
    script: [
      user("Make a clip of a maple for my story."),
      askedForVideo(TALL_CLIP),
      prose("I’m making it now, at the shape of a phone."),
    ],
    videos: [videoJob(TALL_CLIP)],
  },
  {
    id: "video-several",
    name: "Three videos at once",
    script: [
      user("Make three clips for the tree sale, one of them for my story."),
      batch(
        askedForVideo(TREE_CLIP),
        askedForVideo(LEAVES_CLIP),
        askedForVideo(TALL_CLIP),
      ),
      prose("I’m making all three. You can keep chatting while they run."),
      ...CLIP_IS_MADE,
      prose("The sunrise one is ready.\n\n```files\ntree-sale.mp4\n```"),
      stop(),
      user(
        "",
        videoEvent({
          id: LEAVES_CLIP.id,
          path: "leaves.mp4",
          reason: "The prompt was blocked.",
          status: "failed",
        }),
      ),
      prose("Grok turned down the clip of the leaves."),
    ],
    videos: [TREE_CLIP, LEAVES_CLIP, TALL_CLIP].map(videoJob),
  },
  {
    id: "video-from-task",
    name: "A video a task asked for",
    script: [
      user("Have a task film the maples."),
      prose("A task is on it."),
      ...CLIP_IS_MADE,
      prose("The task’s clip is ready.\n\n```files\ntree-sale.mp4\n```"),
    ],
  },
  {
    id: "video-elsewhere",
    name: "A video being made on another computer",
    script: CLIP_ON_ITS_WAY,
    writtenOn: "Studio Mac",
  },
  {
    id: "video-lost",
    name: "A video nothing says what came of",
    script: CLIP_ON_ITS_WAY,
  },
  {
    id: "task",
    name: "A task the chat starts",
    script: [
      user(
        "Which is better for a small coffee store, Hydrogen or Next.js Commerce?",
      ),
      activity("Looking at the two starters"),
      searched({
        explanation: "Searching for the two starters",
        query: "Hydrogen vs Next.js Commerce",
        results: [{ title: "Hydrogen", url: "https://hydrogen.shopify.dev" }],
      }),
      startsTask(SHOPIFY_TASK, "Compare the storefront starters"),
      prose("I’ve started a task to compare them and build the home page."),
      stop(),
      user("", {
        data: {
          events: [
            {
              sessionId: StoreId.SessionSchema.parse(SHOPIFY_TASK),
              status: "done",
              summary: "Hydrogen, since Next.js Commerce was archived.",
              title: "Compare the storefront starters",
            },
          ],
        },
        type: "data-taskEvent",
      }),
      prose(
        "I’d pick **Hydrogen**: the Next.js Commerce repo was archived on October 20.",
      ),
    ],
    tasks: { [SHOPIFY_TASK]: taskOnly("Compare the storefront starters") },
  },
  {
    id: "mid-turn",
    name: "A message sent mid-turn",
    script: [
      user("Rebrand the checklist with the new name."),
      activity("Reading the checklist"),
      read({ explanation: "Reading the checklist", filePath: "checklist.md" }),
      prose("Reading it now."),
      activity("Replacing the old name"),
      edited({
        explanation: "Replacing the name",
        filePath: "checklist.md",
        newString: "Instrument",
        oldString: "Finalpoint",
      }),
      user("Also use the new logo link: https://example.com/logo", {
        data: {
          text: MID_TURN_NOTE,
        },
        type: "data-intent",
      }),
      activity("Adding the logo"),
      edited({
        explanation: "Adding the logo link",
        filePath: "checklist.md",
        newString: "![Logo](https://example.com/logo)",
        oldString: "![Logo]()",
      }),
      prose("Done, with the new name and the new logo link."),
    ],
  },
  {
    id: "failures",
    name: "Failures stay open",
    script: [
      user("Send the report to the team."),
      activity("Sending the report"),
      ranAndFailed({
        command: "python send.py",
        explanation: "Sending it",
        output: "SMTP refused the connection\n",
      }),
      prose("That didn’t go through. Trying another way."),
      ran({ command: "python send.py --retry", explanation: "Trying again" }),
      fail({
        classification: "transient",
        kind: "provider",
        message: "The provider stopped answering.",
      } as never),
      user("Try once more."),
      activity("Sending the report"),
      reasoning("The mail server may be rate limiting us."),
      maxSteps(25),
    ],
  },
  {
    id: "failed-calls",
    name: "Calls that fail",
    script: [
      user("Update the notes and look up the release date."),
      activity("Reading the notes"),
      readMissing({
        explanation: "Reading the old notes",
        filePath: "notes/old.md",
      }),
      activity("Looking up the release date"),
      searchUnavailable({
        explanation: "Searching for the release date",
        query: "release date",
      }),
      activity("Writing the notes"),
      threw({
        error: "The disk is full.",
        explanation: "Saving the new notes",
        filePath: "notes/new.md",
      }),
      unknownTool({ error: "Tool 'grep' is not available", input: {} }),
      emptyStep(),
      prose("None of that worked, so the notes are as they were."),
    ],
  },
  {
    id: "asks",
    name: "A question, a skill and what was sent",
    script: [
      user("Plan the launch from this brief.", {
        data: {
          files: [file({ filePath: "brief.pdf", mimeType: "application/pdf" })],
        },
        type: "data-attachments",
      }),
      activity("Reading the brief"),
      loadedSkill({
        explanation: "Loading the launch skill",
        name: "launch-plans",
      }),
      read({ explanation: "Reading the brief", filePath: "brief.pdf" }),
      pause(),
      chose({
        answer: { selectedChoice: "Friday" },
        choices: ["Friday", "Monday"],
        explanation: "Asking which day it goes out",
        question: "Which day should it go out?",
      }),
      activity("Checking the date"),
      searchedForSummary({
        explanation: "Checking for conflicts that Friday",
        query: "major product launches this Friday",
        text: "Two larger launches are planned for that Friday.",
      }),
      prose("Friday works, though two larger launches land the same day."),
    ],
  },
  {
    id: "parallel-calls",
    name: "Calls waiting their turn",
    script: [
      user("Check these three pages."),
      activity("Reading the three pages"),
      batch(
        fetched({
          explanation: "Reading the first",
          text: "# One",
          url: "https://a.example",
        }),
        fetched({
          explanation: "Reading the second",
          text: "# Two",
          url: "https://b.example",
        }),
        fetched({
          explanation: "Reading the third",
          text: "# Three",
          url: "https://c.example",
        }),
      ),
      prose("All three say the same thing."),
    ],
  },
  {
    id: "long-chat",
    name: "A long chat, a page at a time",
    pageTurns: 20,
    script: longChat(80),
  },
  { id: "dev-notes", name: "Developer notes", script: devNotes },
  {
    id: "dev-notes-errors",
    name: "Developer notes on errors",
    script: [
      user("Stopped on the way."),
      activity("Reading the page"),
      readPage("get text", "Reading it"),
      fail({ kind: "aborted", message: "Aborted", reason: "manual" }),
      user("Timed out on every attempt."),
      fail({ kind: "aborted", message: "Aborted", reason: "timeout" }),
      user("Retried, then answered."),
      fail({
        classification: "rate-limit",
        kind: "unknown",
        message: "Busy",
      } as never),
      prose("Here is the whole answer."),
      stop(),
      user("Retried partway through the work."),
      activity("Reading the page"),
      readPage("get text", "Reading it"),
      fail({
        classification: "rate-limit",
        kind: "unknown",
        message: "Busy",
      } as never),
      readPage("get title", "Reading its title"),
      notes(clearedNote),
      prose(
        "Here is the answer, and the fold has a triangle beside its total.",
      ),
      stop(),
      user("Ended on a refusal."),
      fail({
        classification: "usage-limit",
        kind: "api-call",
        message: "Over the limit",
        name: "APICallError",
        responseBody: '{"error":{"code":"usage-limit-exceeded"}}',
        statusCode: 402,
        url: "https://api.example/v1",
      } as never),
    ],
  },
  {
    id: "dev-notes-crowded",
    name: "Developer notes, crowded",
    script: devNotesCrowded,
  },
  {
    id: "dev-notes-tail",
    name: "Developer notes running past the end",
    script: [
      ...Array.from({ length: 12 }, () => [
        user("Tell me about this page."),
        prose("It says the same thing as last time, with one more section."),
        stop(),
      ]).flat(),
      user("Look at the last one."),
      activity("Reading the last one"),
      read({ explanation: "Reading it", filePath: "last.md" }),
      notes(
        dateNote,
        gapNote,
        limitNote,
        clearedNote,
        rolloverNote,
        skillsNote,
        jobNote,
        memoryNote(40),
      ),
      stop(),
    ],
  },
  {
    id: "dev-notes-kinds",
    name: "Developer notes on every kind of row",
    script: [
      user("Plan the launch from this brief.", dateNote),
      activity("Reading the brief"),
      read({ explanation: "Reading the brief", filePath: "brief.pdf" }),
      notes(limitNote),
      startsTask(SHOPIFY_TASK, "Compare the storefront starters"),
      notes(clearedNote),
      chose({
        answer: { selectedChoice: "Friday" },
        choices: ["Friday", "Monday"],
        explanation: "Asking which day it goes out",
        question: "Which day should it go out?",
      }),
      notes(skillsNote),
      fail({
        classification: "transient",
        kind: "provider",
        message: "The provider stopped answering.",
      } as never),
      notes(rolloverNote),
    ],
    tasks: { [SHOPIFY_TASK]: taskOnly("Compare the storefront starters") },
  },
  { id: "dev-notes-long", name: "Developer notes, long", script: devNotesLong },
];

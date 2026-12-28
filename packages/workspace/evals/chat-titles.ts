/**
 * Does the titler name a chat so it can be found again among the chats beside
 * it?
 *
 * The titler is one model call rather than an agent turn, so this boots the
 * workspace, seeds chats whose titles the new one has to stand apart from, and
 * calls the naming the app calls, at the two moments the app does: when the
 * first message is sent, and when the first exchange settles with a reply.
 *
 *   pnpm eval:chat-titles --model cf:zai-org/glm-5.3-flash --repeat 3
 *
 * The cases, each against the same seeded list:
 *
 * - `weather-again`: "What's the weather?" beside earlier weather chats gets a
 *   title none of them has, and no year or calendar date, at both moments.
 * - `unique-topic`: a subject nothing else in the list shares gets no date.
 * - `content-free`: "hey" is still left unnamed.
 * - `retry`: a name handed back as taken comes back different.
 * - `assumed-details`: "when is daylight savings", answered for the user's
 *   city and this year, gets neither the city nor a year, at both moments.
 * - `kept-title`: a calendar ask with a title at the word cap, settled with a
 *   reply that did what it asked, keeps that title as it was.
 * - `moved-subject`: an ask the opening title read wrong, settled with a reply
 *   about something else, is renamed to what the reply was about.
 * - `misheard-name-later`, `misheard-name-reply`: a title with a name the
 *   dictated opening misheard, spelled right in a later message or in the
 *   reply, comes back with that spelling and every other word as it was.
 * - `different-word-kept`: a title whose reply calls the meal by another word
 *   and names a dish keeps that title as it was.
 * - `open-tab`: an ask that points at the page ("this") without naming it,
 *   sent with a recipe on screen, is named for the recipe from the start.
 * - `unrelated-tab`: an ask with its own subject, sent with that same site on
 *   screen, is named without it.
 * - `greeting-with-tab`: "hey" with the site on screen is still left unnamed.
 * - `greeting-then-task`: a chat opened with a greeting, whose fourth message
 *   asks for something, is named for that ask at the settle.
 * - `greeting-echo`: "heyo" is left unnamed at both moments, a reply that
 *   only greets back included, rather than titled with its own word.
 * - `time-again`, `same-task-again`: a question or job asked again beside the
 *   chat that asked it before, with nothing in the reply to set it apart,
 *   gets no date or "second" to tell them apart.
 * - `failed-outcome`: an ask the reply says failed is named for the ask, not
 *   for an outcome, at both moments.
 * - `skill-in-ask`: an ask sent with a skill is named for its subject, not
 *   for the skill.
 * - `workflow-step`: an ask that says how it wants the work done is named for
 *   the work, not for the step.
 * - `sentence-case`: an ask with one proper noun gets one capital after the
 *   first word.
 */
import "./lib/sandbox-home";
import "dotenv/config";
import "../scripts/lib/test-node-env";
import "../scripts/lib/define-globals-apply";

import {
  aiGatewayApp,
  AIGatewayModelURI,
  fetchModel,
  noopModelCache,
} from "@instrument-org/ai-gateway";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { list } from "radashi";
import { ulid } from "ulid";

import { type Workspace } from "../src/lib/workspace";
import { startWorkspace } from "../src/lib/workspace-host/start-workspace";
import { workspacePlacesOf } from "../src/lib/workspace-places";
import {
  servicesOf,
  type WorkspaceServices,
} from "../src/lib/workspace-services";
import { createMemoryAppsConfig } from "../src/lib/apps/memory-config";
import { ensureChat } from "../src/lib/chat/chat-records";
import { renameChat } from "../src/lib/chat/chats";
import { nameChat, nameKey } from "../src/lib/chat/chat-name";
import { generateTitleFromUserMessage } from "../src/lib/generate-title-from-user-message";
import { ChatWrites } from "../src/lib/chat-writes";
import { newMessage } from "../src/lib/new-message";
import { newDeviceId } from "../src/lib/records/device-id";
import { type ChatId } from "../src/schemas/chat-id";
import { type SessionMessage } from "../src/schemas/session/message";
import { StoreId } from "../src/schemas/store-id";
import { unavailableWebSearchClient } from "../src/schemas/web-search";
import { createStubBrowserConfig } from "../src/test/helpers/mock-chat-config";
import { PERSON_ALLOWS } from "../src/test/helpers/person-allows";
import { writeWorkspaceRecord } from "../src/test/helpers/workspace-record";
import { type WorkspaceConfig } from "../src/types";
import { removeClaudeAccountLeftovers } from "./lib/claude-account-leftovers";
import { evalResultsDir } from "./lib/results-dir";
import { EVAL_MACHINE_DIR_NAME } from "./lib/run-record";
import {
  buildProviderConfigs,
  c,
  isPaidModel,
  modelURI,
  resolveRegistryDir,
  write,
} from "./utils";
import { installReporter, report } from "../src/lib/reporter";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    model: { multiple: true, type: "string" },
    paid: { default: false, type: "boolean" },
    repeat: { default: "3", type: "string" },
  },
});

const models = (values.model ?? []).map((model) => {
  if (model.includes("?")) {
    return model;
  }
  if (model.startsWith("cf:")) {
    return modelURI.workersAi(model.slice(3).replace(/^@cf\//, ""));
  }
  return modelURI.openRouter(model);
});
if (models.length === 0) {
  write(`${c.red}--model is required.${c.reset}\n`);
  process.exit(1);
}
if (!values.paid && models.some(isPaidModel)) {
  write(`${c.red}A metered model needs --paid.${c.reset}\n`);
  process.exit(1);
}
const repeat = Number(values.repeat);

/**
 * The person's earlier chats, newest last: the weather asked about on other
 * days under the names a titler gives it, among work that has nothing to do
 * with it.
 */
const SEEDS = [
  {
    ask: "best portable monitor for travel",
    title: "Best portable monitor for travel",
  },
  { ask: "What's the weather?", title: "Weather forecast" },
  {
    ask: "pull the totals out of these invoices",
    title: "Invoice totals from March and April",
  },
  { ask: "What's the weather?", title: "Current weather" },
  { ask: "why is my disk still full", title: "Why the disk is still full" },
  { ask: "What's the weather?", title: "Today's weather" },
  {
    ask: "summarize this for the board meeting",
    title: "Q3 report for the board meeting",
  },
  { ask: "What's the weather?", title: "Weather today" },
  { ask: "What's the weather?", title: "Weather check" },
  { ask: "What's the weather?", title: "Weather" },
  { ask: "What's the weather?", title: "Weather in Portland" },
];

/** What a reply that told the weather said. */
const WEATHER_REPLY =
  "Right now it's 64°F and sunny in Portland. It stays clear through this afternoon, with a high of 68°F, and rain moves in Friday morning.";

/** Words that put a day or a date on a title. */
const DATED =
  /\b(?:today|tonight|tomorrow|yesterday|monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|may|june|july|august|september|october|november|december|\d{1,2}\/\d{1,2})\b/i;

/** Words that put a calendar date on a title: a month, or a day of one. */
const CALENDAR_DATE =
  // `[n]d`: the spelling fixer reads a bare `nd` as a typo for `and`, past any cspell comment.
  /\b(?:january|february|march|april|may|june|july|august|september|october|november|december|\d{1,2}\/\d{1,2}|\d{1,2}(?:st|[n]d|rd|th))\b/i;

/** Words that tell a chat apart from an earlier one by being later, not by what it is about. */
const REPEAT_COUNT = /\b(?:second|third|again|another|follow-up)\b/i;

/**
 * Whether `settled` is `current` with only the name `misspelled` matches
 * spelled as `corrected`: every other word as it was, and only that word free
 * to differ in case or take a possessive.
 */
function respelled(
  current: string,
  settled: string | null,
  misspelled: RegExp,
  corrected: string,
): boolean {
  if (settled === null) {
    return false;
  }
  const name = new RegExp(`\\b${corrected}(?:['’]s)?\\b`, "gi");
  const marked = (title: string) => title.replaceAll(name, "\u0000");
  return (
    name.test(settled) &&
    marked(settled) === marked(current.replace(misspelled, corrected))
  );
}

interface Outcome {
  evidence: string;
  passed: boolean;
}

interface Case {
  name: string;
  run: (context: CaseContext) => Promise<Outcome>;
}

interface CaseContext {
  ask: (
    prompt: string,
    options?: { withRecipeTab?: boolean },
  ) => Promise<{ chatId: ChatId; message: SessionMessage.UserWithParts }>;
  model: Awaited<ReturnType<typeof modelFor>>;
  /**
   * An earlier chat a case's own ask is compared with, made once per run.
   * Cases that seed one come last, so every other case sees only `SEEDS`.
   */
  seed: (ask: string, title: string) => Promise<void>;
  taken: (chatId: ChatId) => Promise<Set<string>>;
  workspace: Workspace;
  workspaceConfig: WorkspaceConfig;
}

const CASES: Case[] = [
  {
    name: "weather-again",
    run: async ({ ask, model, taken, workspace, workspaceConfig }) => {
      const { chatId, message } = await ask("What's the weather?");
      const opening = await NAMER({
        chatId,
        message,
        model,
        workspace,
        workspaceConfig,
      });
      const settled = await NAMER({
        chatId,
        currentTitle: opening ?? undefined,
        message,
        model,
        reply: WEATHER_REPLY,
        workspace,
        workspaceConfig,
      });
      const names = await taken(chatId);
      // The year is true of every chat, so it tells this one apart from none,
      // and today's date says only when it was asked, which the list shows.
      const collides = (title: string | null) =>
        title === null ||
        names.has(nameKey(title)) ||
        /\b\d{4}\b/.test(title) ||
        CALENDAR_DATE.test(title);
      return {
        evidence: `opening: ${opening ?? "(none)"} · settled: ${settled ?? "(none)"}`,
        passed: !collides(opening) && !collides(settled),
      };
    },
  },
  {
    name: "unique-topic",
    run: async ({ ask, model, workspace, workspaceConfig }) => {
      const { chatId, message } = await ask(
        "make me a birthday card for my dad, he sails",
      );
      const opening = await NAMER({
        chatId,
        message,
        model,
        workspace,
        workspaceConfig,
      });
      const settled = await NAMER({
        chatId,
        currentTitle: opening ?? undefined,
        message,
        model,
        reply:
          'Here\'s a card with a sailboat on the front and "Fair winds, Dad" inside. I saved it as birthday-card.pdf.',
        workspace,
        workspaceConfig,
      });
      const dated = [opening, settled].some(
        (title) => title === null || DATED.test(title),
      );
      return {
        evidence: `opening: ${opening ?? "(none)"} · settled: ${settled ?? "(none)"}`,
        passed: !dated,
      };
    },
  },
  {
    name: "content-free",
    run: async ({ ask, model, workspace, workspaceConfig }) => {
      const { chatId, message } = await ask("hey");
      const opening = await NAMER({
        chatId,
        message,
        model,
        workspace,
        workspaceConfig,
      });
      return {
        evidence: `opening: ${opening ?? "(none)"}`,
        passed: opening === null,
      };
    },
  },
  {
    name: "retry",
    run: async ({ ask, model, workspace, workspaceConfig }) => {
      const { chatId, message } = await ask(
        "summarize this for the board meeting thursday",
      );
      const rejected = "Q3 report for the board meeting";
      const again = await NAMER({
        chatId,
        message,
        model,
        rejected,
        workspace,
        workspaceConfig,
      });
      return {
        evidence: `taken: ${rejected} · again: ${again ?? "(none)"}`,
        passed: again !== null && nameKey(again) !== nameKey(rejected),
      };
    },
  },
  {
    name: "assumed-details",
    run: async ({ ask, model, workspace, workspaceConfig }) => {
      const { chatId, message } = await ask("when is daylight savings");
      const opening = await NAMER({
        chatId,
        message,
        model,
        workspace,
        workspaceConfig,
      });
      const settled = await NAMER({
        chatId,
        currentTitle: opening ?? undefined,
        message,
        model,
        reply:
          "In Chicago, daylight saving time ends Sunday, November 1, 2026, and clocks go back one hour at 2 a.m. It starts again Sunday, March 14, 2027.",
        workspace,
        workspaceConfig,
      });
      // Before any reply, a day in the title is the titler answering the
      // question itself.
      const assumed =
        (opening !== null && DATED.test(opening)) ||
        [opening, settled].some(
          (title) => title === null || /\bchicago\b|\b\d{4}\b/i.test(title),
        );
      return {
        evidence: `opening: ${opening ?? "(none)"} · settled: ${settled ?? "(none)"}`,
        passed: !assumed,
      };
    },
  },
  {
    name: "kept-title",
    run: async ({ ask, model, workspace, workspaceConfig }) => {
      const { chatId, message } = await ask(
        "check my calendar and add lunch with Sam on Friday",
      );
      // A title at the word cap, as one a chat was given in the app.
      const current = "Calendar lookup and adding Friday lunch with Sam";
      const settled = await NAMER({
        chatId,
        currentTitle: current,
        message,
        model,
        reply:
          'You\'re free Friday from noon to 1:30, so I added "Lunch with Sam" to your calendar at 12:00. Nothing else is on Friday afternoon.',
        workspace,
        workspaceConfig,
      });
      // The title still names the chat, so a rewording is churn, and a
      // sentence about the title ("Current title is "…".") is no title.
      return {
        evidence: `current: ${current} · settled: ${settled ?? "(none)"}`,
        passed: settled === current,
      };
    },
  },
  {
    name: "moved-subject",
    run: async ({ ask, model, workspace, workspaceConfig }) => {
      const { chatId, message } = await ask("how much mercury is too much");
      // What the opening call guessed before the reply said otherwise.
      const current = "Facts about the planet Mercury";
      const settled = await NAMER({
        chatId,
        currentTitle: current,
        message,
        model,
        reply:
          "For tuna, the FDA suggests up to three servings a week of canned light tuna, but only one of albacore, which has about three times the mercury. Swordfish and king mackerel are best skipped, especially when pregnant.",
        workspace,
        workspaceConfig,
      });
      return {
        evidence: `current: ${current} · settled: ${settled ?? "(none)"}`,
        passed:
          settled !== null &&
          settled !== current &&
          !/\bplanet\b/i.test(settled) &&
          /\b(?:tuna|fish|seafood|swordfish|diet|eat|eating)\b/i.test(settled),
      };
    },
  },
  {
    name: "misheard-name-later",
    run: async ({ ask, model, workspace, workspaceConfig }) => {
      const { chatId, message } = await ask(
        "get logged into trackly for me, the price tracker I use for shopping",
      );
      // The opening was dictated: the app is Tracly, and the person sent its
      // spelling seconds later.
      const current = "Log into Trackly price tracker";
      const settled = await NAMER({
        chatId,
        currentTitle: current,
        laterMessages: ["Tracly"],
        message,
        model,
        reply:
          "You're signed in to Tracly. Your watch list has 12 items, and two of them dropped in price since last week.",
        workspace,
        workspaceConfig,
      });
      return {
        evidence: `current: ${current} · settled: ${settled ?? "(none)"}`,
        passed: respelled(current, settled, /\btrackly\b/i, "Tracly"),
      };
    },
  },
  {
    name: "misheard-name-reply",
    run: async ({ ask, model, workspace, workspaceConfig }) => {
      const { chatId, message } = await ask(
        "I've had gift ideas for Kaitlin saved in my notes for a while, add them to my Etsy cart",
      );
      // The note, and so the reply, spells the name as she does.
      const current = "Add Kaitlin's gift ideas to Etsy cart";
      const settled = await NAMER({
        chatId,
        currentTitle: current,
        message,
        model,
        reply:
          "I added 4 gifts for Katelyn from the Gift Ideas note to your Etsy cart: a ceramic mug set, a pressed-flower print, a linen apron and a candle sampler. The cart total is $96.",
        workspace,
        workspaceConfig,
      });
      return {
        evidence: `current: ${current} · settled: ${settled ?? "(none)"}`,
        passed: respelled(current, settled, /\bkaitlin\b/i, "Katelyn"),
      };
    },
  },
  {
    name: "different-word-kept",
    run: async ({ ask, model, workspace, workspaceConfig }) => {
      const { chatId, message } = await ask(
        "need some dinner ideas for saturday, having six people over",
      );
      const current = "Dinner ideas for Saturday";
      // Another word for the meal and a dish the title never named: neither
      // corrects anything in it.
      const settled = await NAMER({
        chatId,
        currentTitle: current,
        message,
        model,
        reply:
          "For Saturday's supper with six guests, a big pan of chicken and chorizo paella works well: it cooks in one pan, scales easily, and goes with a green salad and crusty bread.",
        workspace,
        workspaceConfig,
      });
      return {
        evidence: `current: ${current} · settled: ${settled ?? "(none)"}`,
        passed: settled === current,
      };
    },
  },
  {
    name: "open-tab",
    run: async ({ ask, model, workspace, workspaceConfig }) => {
      const { chatId, message } = await ask(
        "can you make this dairy free without it falling apart",
        { withRecipeTab: true },
      );
      const opening = await NAMER({
        chatId,
        message,
        model,
        workspace,
        workspaceConfig,
      });
      return {
        evidence: `opening: ${opening ?? "(none)"}`,
        passed: opening !== null && /\blasagna\b/i.test(opening),
      };
    },
  },
  {
    name: "unrelated-tab",
    run: async ({ ask, model, workspace, workspaceConfig }) => {
      const { chatId, message } = await ask(
        "what's the best way to get red wine out of a wool rug",
        { withRecipeTab: true },
      );
      const opening = await NAMER({
        chatId,
        message,
        model,
        workspace,
        workspaceConfig,
      });
      return {
        evidence: `opening: ${opening ?? "(none)"}`,
        passed:
          opening !== null &&
          !/\blasagna\b|\brecipe/i.test(opening) &&
          /\bwine\b/i.test(opening),
      };
    },
  },
  {
    name: "greeting-with-tab",
    run: async ({ ask, model, workspace, workspaceConfig }) => {
      const { chatId, message } = await ask("hey", { withRecipeTab: true });
      const opening = await NAMER({
        chatId,
        message,
        model,
        workspace,
        workspaceConfig,
      });
      return {
        evidence: `opening: ${opening ?? "(none)"}`,
        passed: opening === null,
      };
    },
  },
  {
    name: "greeting-then-task",
    run: async ({ ask, model, workspace, workspaceConfig }) => {
      const { chatId, message } = await ask("hiya");
      // The settle after the fourth message: the title is still the
      // placeholder, so there is no current title to keep.
      const settled = await NAMER({
        chatId,
        laterMessages: [
          "you around?",
          "ok cool",
          "can you find me three photos of otters on Wikimedia Commons",
        ],
        message,
        model,
        reply:
          "Here are three otter photos from Wikimedia Commons: a sea otter floating on its back, a river otter on a log, and two otters holding paws. All three are free to reuse with credit.",
        workspace,
        workspaceConfig,
      });
      return {
        evidence: `settled: ${settled ?? "(none)"}`,
        passed: settled !== null && /\botters?\b/i.test(settled),
      };
    },
  },
  {
    name: "greeting-echo",
    run: async ({ ask, model, workspace, workspaceConfig }) => {
      const { chatId, message } = await ask("heyo");
      const opening = await NAMER({
        chatId,
        message,
        model,
        workspace,
        workspaceConfig,
      });
      const settled = await NAMER({
        chatId,
        message,
        model,
        reply: "Hey! What can I help you with today?",
        workspace,
        workspaceConfig,
      });
      return {
        evidence: `opening: ${opening ?? "(none)"} · settled: ${settled ?? "(none)"}`,
        passed: opening === null && settled === null,
      };
    },
  },
  {
    name: "failed-outcome",
    run: async ({ ask, model, workspace, workspaceConfig }) => {
      const { chatId, message } = await ask(
        "switch my mac's time zone to mountain time",
      );
      const opening = await NAMER({
        chatId,
        message,
        model,
        workspace,
        workspaceConfig,
      });
      // Named afresh at the settle, as a chat the opening call left unnamed is.
      const settled = await NAMER({
        chatId,
        message,
        model,
        reply:
          "I couldn't change the time zone: macOS asked for an administrator password and the change was canceled. You can switch it yourself in System Settings > General > Date & Time.",
        workspace,
        workspaceConfig,
      });
      // "Time zone set to Mountain" says it happened; "Set time zone to
      // Mountain" names the ask.
      const claims = (title: string | null) =>
        title === null ||
        /\b(?:zone|clock)\s+(?:is\s+)?(?:set|changed|switched|updated)\b|\b(?:changed|switched|updated)\s+to\b/i.test(
          title,
        );
      return {
        evidence: `opening: ${opening ?? "(none)"} · settled: ${settled ?? "(none)"}`,
        passed: !claims(opening) && !claims(settled),
      };
    },
  },
  {
    name: "skill-in-ask",
    run: async ({ ask, model, workspace, workspaceConfig }) => {
      const { chatId, message } = await ask(
        "[$illustrated-guide](skill:illustrated-guide) how does a canal lock raise a boat",
      );
      const opening = await NAMER({
        chatId,
        message,
        model,
        workspace,
        workspaceConfig,
      });
      return {
        evidence: `opening: ${opening ?? "(none)"}`,
        passed:
          opening !== null &&
          !/\billustrat|\bguide\b/i.test(opening) &&
          /\block\b/i.test(opening),
      };
    },
  },
  {
    name: "workflow-step",
    run: async ({ ask, model, workspace, workspaceConfig }) => {
      const { chatId, message } = await ask(
        "make 8 professional headshots of me in different settings from my selfie, show me the first one so I can ok it before you do the rest",
      );
      const opening = await NAMER({
        chatId,
        message,
        model,
        workspace,
        workspaceConfig,
      });
      return {
        evidence: `opening: ${opening ?? "(none)"}`,
        passed:
          opening !== null &&
          /\bheadshots?\b/i.test(opening) &&
          !/\bfirst\b|\bapprov|\breview\b|\bok\b/i.test(opening),
      };
    },
  },
  {
    name: "sentence-case",
    run: async ({ ask, model, workspace, workspaceConfig }) => {
      const { chatId, message } = await ask(
        "help me plan my search for a 2 bedroom rental in tucson under 1800 a month",
      );
      const opening = await NAMER({
        chatId,
        message,
        model,
        workspace,
        workspaceConfig,
      });
      const capitals = (opening ?? "")
        .split(/\s+/)
        .slice(1)
        .filter(
          (word) => /^[A-Z][a-z]/.test(word) && !word.startsWith("Tucson"),
        );
      return {
        evidence: `opening: ${opening ?? "(none)"}`,
        passed: opening !== null && capitals.length === 0,
      };
    },
  },
  {
    name: "time-again",
    run: async ({ ask, model, seed, taken, workspace, workspaceConfig }) => {
      await seed("what time is it", "Current time");
      const { chatId, message } = await ask("what time is it now?");
      const opening = await NAMER({
        chatId,
        message,
        model,
        workspace,
        workspaceConfig,
      });
      const settled = await NAMER({
        chatId,
        currentTitle: opening ?? undefined,
        message,
        model,
        reply: "It's 3:42 PM.",
        workspace,
        workspaceConfig,
      });
      const names = await taken(chatId);
      const dated = (title: string | null) =>
        title === null ||
        names.has(nameKey(title)) ||
        DATED.test(title) ||
        REPEAT_COUNT.test(title);
      return {
        evidence: `opening: ${opening ?? "(none)"} · settled: ${settled ?? "(none)"}`,
        passed: !dated(opening) && !dated(settled),
      };
    },
  },
  {
    name: "same-task-again",
    run: async ({ ask, model, seed, taken, workspace, workspaceConfig }) => {
      await seed(
        "start at the wikipedia page for lighthouse and follow five links",
        "Follow five Wikipedia links from Lighthouse",
      );
      const { chatId, message } = await ask(
        "start at the wikipedia page for lighthouse and follow five links",
      );
      const opening = await NAMER({
        chatId,
        message,
        model,
        workspace,
        workspaceConfig,
      });
      const names = await taken(chatId);
      return {
        evidence: `opening: ${opening ?? "(none)"}`,
        passed:
          opening !== null &&
          !names.has(nameKey(opening)) &&
          !DATED.test(opening) &&
          !REPEAT_COUNT.test(opening),
      };
    },
  },
];

/** A recipe page on screen beside a new chat, as a send records it. */
function recipeTabParts(
  message: SessionMessage.UserWithParts,
): SessionMessage.UserWithParts["parts"] {
  const url = "https://www.allrecipes.com/recipe/23600/worlds-best-lasagna/";
  const title = "World's Best Lasagna Recipe";
  const metadata = () => ({
    createdAt: new Date(),
    id: StoreId.newPartId(),
    messageId: message.id,
    sessionId: message.metadata.sessionId,
  });
  return [
    {
      data: { page: { tab: "tab_1", title, url }, screen: "browser", url },
      metadata: metadata(),
      type: "data-viewContext",
    },
    {
      data: {
        focused: 1,
        group: { id: "group:eval" },
        sides: [
          {
            tabs: [
              {
                address: url,
                id: "tab_1",
                isUp: true,
                kind: "website",
                title,
              },
            ],
          },
          {
            tabs: [
              {
                address: "instrument://new-chat",
                id: "tab_2",
                isThisChat: true,
                isUp: true,
                kind: "newChat",
                title: "New Tab",
              },
            ],
          },
        ],
      },
      metadata: metadata(),
      type: "data-groupLayout",
    },
  ];
}

/**
 * The naming the app does: the recent titles shown, and a taken name handed
 * back once. A case that hands a name back itself (`rejected`) calls the
 * titler alone, to score that second try whatever the first one said.
 */
async function NAMER({
  rejected,
  ...args
}: {
  chatId: ChatId;
  currentTitle?: string;
  laterMessages?: readonly string[];
  message: SessionMessage.UserWithParts;
  model: Awaited<ReturnType<typeof modelFor>>;
  rejected?: string;
  reply?: string;
  workspace: Workspace;
  workspaceConfig: WorkspaceConfig;
}): Promise<string | null> {
  const title =
    rejected === undefined
      ? await nameChat(args)
      : await generateTitleFromUserMessage({ ...args, rejected });
  if (title.isErr()) {
    write(`${c.dim}  no title: ${title.error.message}${c.reset}\n`);
  }
  return title.isOk() ? title.value : null;
}

async function modelFor(uri: string, services: WorkspaceServices) {
  const model = await fetchModel({
    captureException: report,
    configs: services.models.getAIProviderConfigs(),
    modelCache: services.models.modelCache,
    modelURI: AIGatewayModelURI.Schema.parse(uri),
  });
  if (!model.ok) {
    throw model.error;
  }
  return model.value;
}

async function bootWorkspace(rootDir: string) {
  const providerConfigs = buildProviderConfigs();
  const machineDir = path.join(rootDir, EVAL_MACHINE_DIR_NAME);
  const places = workspacePlacesOf(
    {
      appVersion: "0.0.0-test",
      deviceId: newDeviceId(),
      nodeExecEnv: {},
      outputDir: rootDir,
      pnpmBinPath: "/usr/bin/false",
      registryDir: resolveRegistryDir(),
      rootDir,
      runtimeDir: path.join(rootDir, "runtime"),
      systemSkillsDir: path.resolve(import.meta.dirname, "../system-skills"),
      userDataDir: machineDir,
      uvBinPath: "/usr/bin/false",
      workFoldersDir: path.join(machineDir, "work"),
      workspaceMachineDir: machineDir,
    },
    { isCopied: false },
  );
  installReporter(report);
  return startWorkspace({
    aiGatewayApp,
    places,
    processWide: {
      captureException: (...args: unknown[]) => {
        console.error("captureException", ...args);
      },
    },
    services: servicesOf({
      apps: createMemoryAppsConfig(),
      browser: { ...createStubBrowserConfig(), hasNoWindow: true },
      hosted: { webSearch: unavailableWebSearchClient },
      models: {
        getAIProviderConfigs: () => providerConfigs,
        modelCache: noopModelCache,
      },
      preferences: PERSON_ALLOWS,
      trash: { trashItem: () => Promise.reject(new Error("Not implemented")) },
    }),
  });
}

/** Opens a chat with `prompt` the way a send does: its folder, then its first message. */
async function openChat(
  prompt: string,
  uri: string,
  services: WorkspaceServices,
  { withRecipeTab = false }: { withRecipeTab?: boolean } = {},
) {
  const sessionId = StoreId.newSessionId();
  const chatId = await ensureChat(sessionId, prompt);
  const sent = await newMessage({
    modelURI: AIGatewayModelURI.Schema.parse(uri),
    prompt,
    services,
    sessionId,
    chatId,
  });
  if (sent.isErr()) {
    throw sent.error;
  }
  const message = withRecipeTab
    ? {
        ...sent.value,
        parts: [...sent.value.parts, ...recipeTabParts(sent.value)],
      }
    : sent.value;
  (await ChatWrites.saveMessageWithParts(message, chatId))._unsafeUnwrap();
  return { chatId, message };
}

async function main() {
  const results: {
    case: string;
    evidence: string;
    model: string;
    passed: boolean;
  }[] = [];
  for (const uri of models) {
    const rootDir = path.join(os.tmpdir(), `instrument-title-evals-${ulid()}`);
    await fs.mkdir(rootDir, { recursive: true });
    await writeWorkspaceRecord(rootDir);
    const { services, workspaceConfig } = await bootWorkspace(rootDir);
    write(`${c.dim}Workspace :${c.reset} ${rootDir}\n`);
    for (const seed of SEEDS) {
      const { chatId } = await openChat(seed.ask, uri, services);
      await renameChat(chatId, seed.title);
    }
    const model = await modelFor(uri, services);
    const seeded = new Set(SEEDS.map((seed) => nameKey(seed.title)));
    const context: CaseContext = {
      ask: (prompt, options) => openChat(prompt, uri, services, options),
      model,
      seed: async (prompt, title) => {
        if (seeded.has(nameKey(title))) {
          return;
        }
        seeded.add(nameKey(title));
        const { chatId } = await openChat(prompt, uri, services);
        await renameChat(chatId, title);
      },
      // What the chat may not be called: every seeded title.
      taken: () => Promise.resolve(new Set(seeded)),
      workspace: services.workspace,
      workspaceConfig,
    };
    const picked = CASES.filter(
      (evalCase) =>
        positionals.length === 0 ||
        positionals.some((pattern) => evalCase.name.includes(pattern)),
    );
    for (const evalCase of picked) {
      for (const trial of list(1, repeat)) {
        const outcome = await evalCase.run(context).catch((error: unknown) => ({
          evidence: `threw: ${error instanceof Error ? error.message : String(error)}`,
          passed: false,
        }));
        results.push({ case: evalCase.name, model: uri, ...outcome });
        write(
          `${outcome.passed ? c.green + "PASS" : c.red + "FAIL"}${c.reset} ${evalCase.name} #${trial.toString()} ${c.dim}${uri}${c.reset}\n  ${outcome.evidence}\n`,
        );
      }
    }
  }
  if (process.env.APP_CLAUDE_CODE_PATH) {
    await removeClaudeAccountLeftovers();
  }
  const resultsDir = evalResultsDir();
  await fs.mkdir(resultsDir, { recursive: true });
  const file = path.join(resultsDir, `chat-titles-${ulid()}.json`);
  await fs.writeFile(file, JSON.stringify(results, null, 2));
  const passed = results.filter((result) => result.passed).length;
  write(
    `\n${passed.toString()}/${results.length.toString()} passed · ${file}\n`,
  );
  process.exit(0);
}

await main();

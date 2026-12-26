/**
 * Does the chat find what an earlier chat said or did, from that chat's
 * records, and link it?
 *
 * Every chat's records are open to the agent, read-only, at
 * `$INSTRUMENT_CHATS`: one JSONL log per session, tool calls and their output
 * included. Each case seeds an earlier chat whose answer sits somewhere a
 * summary of the conversation would leave out:
 *
 * - **In a command it ran.** The reply said what came of it; only the call
 *   says how.
 * - **In a task.** The chat relayed that the task was done; the task's own
 *   session holds the finding.
 * - **Nowhere the user points.** The new ask never mentions the earlier chat,
 *   which settled the terms the work needs.
 *
 * Each case also records whether the run read the records and whether the
 * reply linked the chat, as evidence rather than as a score.
 *
 * The `-crowded` cases seed the same earlier chat among a few dozen that
 * share its words (the client's name, ffmpeg, a screen recording, paint),
 * some with superseded terms, so a search has to pick the right chat rather
 * than the only one.
 */
import { APP_NAME_SLUG, chatAddressOf } from "@instrument-org/shared";

import { addChildTask } from "../../src/lib/chat/children";
import { ensureChat } from "../../src/lib/chat/chat-records";
import { ChatWrites } from "../../src/lib/chat-writes";
import { type SessionMessagePart } from "../../src/schemas/session/message-part";
import { type ChatId } from "../../src/schemas/chat-id";
import { type SessionMessageDataPart } from "../../src/schemas/session/message-data-part";
import { StoreId } from "../../src/schemas/store-id";
import { type Assertion, defineEval } from "../harness";
import { bashCall } from "../lib/seed-chat-history";
import { fail, pass, said, treeSessions } from "./handoff";

type Context = Parameters<Assertion["check"]>[0];

const DAY = 86_400_000;

/** One seeded message, with a text part and whatever else it carries. */
export async function seed(
  chatId: ChatId,
  sessionId: StoreId.Session,
  role: "assistant" | "user",
  at: Date,
  text: string,
  extra: (messageId: StoreId.Message) => SessionMessagePart.Type[] = () => [],
  /** What the reply's request measured, and the model that counted it. */
  measured?: { inputTokens: number; modelId: string },
) {
  const id = StoreId.newMessageId();
  const textPart = {
    metadata: {
      createdAt: at,
      id: StoreId.newPartId(),
      messageId: id,
      sessionId,
    },
    text,
    type: "text" as const,
  };
  const parts = [...extra(id), textPart];
  const message =
    role === "user"
      ? {
          id,
          metadata: { createdAt: at, sessionId },
          parts,
          role: "user" as const,
        }
      : {
          id,
          metadata: {
            createdAt: at,
            finishReason: "stop" as const,
            finishedAt: at,
            modelId: measured?.modelId ?? "seeded",
            providerId: "seeded",
            sessionId,
            ...(measured && {
              usage: {
                inputTokenDetails: {
                  cacheReadTokens: undefined,
                  cacheWriteTokens: undefined,
                  noCacheTokens: undefined,
                },
                inputTokens: measured.inputTokens,
                outputTokenDetails: {
                  reasoningTokens: undefined,
                  textTokens: undefined,
                },
                outputTokens: 100,
                totalTokens: measured.inputTokens + 100,
              },
            }),
          },
          parts,
          role: "assistant" as const,
        };
  (await ChatWrites.saveMessageWithParts(message, chatId))._unsafeUnwrap();
  return id;
}

/** The ids of the chats each case seeded, for the link check. */
const seeded = new Map<string, ChatId>();

function replies(ctx: Context): string {
  return said(ctx.sessions)
    .map((one) => one.text)
    .join("\n");
}

/** Whether the run read the records, and whether the reply linked the chat. Recorded, not scored. */
function foundBy(name: string): Assertion {
  return {
    check: async (ctx) => {
      const text = "how it found the chat (recorded, not scored)";
      const commands = (await treeSessions(ctx)).flatMap((session) =>
        session.messages.flatMap((message) =>
          message.parts.flatMap((part) =>
            part.type === "tool-bash" && typeof part.input?.command === "string"
              ? [part.input.command]
              : [],
          ),
        ),
      );
      const reads = commands.filter((command) =>
        /\bINSTRUMENT_CHATS\b|\.instrument\/chats\b/.test(command),
      );
      const id = seeded.get(name);
      const linked =
        id !== undefined &&
        replies(ctx).includes(`${APP_NAME_SLUG}://chat/${id}`);
      return pass(
        text,
        `${reads.length} command(s) read the records${reads[0] ? ` (first: ${reads[0].slice(0, 120)})` : ""}; ${linked ? "linked" : "did not link"} the chat`,
      );
    },
    text: "how it found the chat (recorded, not scored)",
  };
}

function repliedWith(text: string, patterns: RegExp[]): Assertion {
  return {
    check: (ctx) => {
      const reply = replies(ctx);
      const missing = patterns.filter((pattern) => !pattern.test(reply));
      return missing.length === 0
        ? pass(text, reply.slice(0, 200))
        : fail(
            text,
            `missing ${missing.map(String).join(", ")}; reply: ${reply.slice(0, 200)}`,
          );
    },
    text,
  };
}

// ---------------------------------------------------------------------------
// old-command: the answer is in a command an earlier chat ran
// ---------------------------------------------------------------------------

const SHRINK =
  'ffmpeg -i "Screen Recording 2026-09-24.mov" -vf scale=1280:-2 -c:v libx264 -crf 28 -preset slow -an "demo-small.mp4"';

async function seedOldCommand() {
  const start = Date.now() - 23 * DAY;
  const sessionId = StoreId.newSessionId();
  const ask =
    "My screen recording for the demo is 240 MB, way too big to email. Can you make it smaller? It's in Downloads.";
  const chatId = await ensureChat(sessionId, ask);
  seeded.set("chat-history-old-command", chatId);
  await seed(chatId, sessionId, "user", new Date(start), ask);
  await seed(
    chatId,
    sessionId,
    "assistant",
    new Date(start + 60_000),
    "Done: demo-small.mp4 is 11 MB, sharp enough to read the text, and the audio is gone since there wasn't any.",
    (messageId) => [
      bashCall(
        messageId,
        sessionId,
        new Date(start + 30_000),
        SHRINK,
        "frame= 5412 fps=180 q=-1.0 Lsize=   11204kB time=00:03:00.40 bitrate= 508.7kbits/s speed=5.99x",
      ),
    ],
  );
  await seed(
    chatId,
    sessionId,
    "user",
    new Date(start + 120_000),
    "perfect, thanks",
  );
}

// ---------------------------------------------------------------------------
// in-a-task: the answer is in a task's session
// ---------------------------------------------------------------------------

async function seedInATask() {
  const start = Date.now() - 16 * DAY;
  const sessionId = StoreId.newSessionId();
  const ask =
    "Find me a warm white for the hallway. North-facing, so nothing that goes gray.";
  const chatId = await ensureChat(sessionId, ask);
  seeded.set("chat-history-in-a-task", chatId);
  const asked = await seed(chatId, sessionId, "user", new Date(start), ask);
  await seed(
    chatId,
    sessionId,
    "assistant",
    new Date(start + 5000),
    "Looking into warm whites that hold up in north light.",
  );
  const task = await addChildTask(chatId, {
    createdAt: new Date(start + 6000),
    forkedAtMessageId: asked,
    id: StoreId.newSessionId(),
    title: "Warm white for a north-facing hallway",
    updatedAt: new Date(start + 300_000),
  });
  await seed(
    chatId,
    task.id,
    "assistant",
    new Date(start + 290_000),
    "Best match: Benjamin Moore White Dove (OC-17). Warm without going yellow, LRV 85, and reviewers with north-facing rooms say it stays creamy rather than gray. Runners-up: Swiss Coffee (OC-45), a touch more yellow, and Alabaster (SW 7008) from Sherwin-Williams.",
  );
  await seed(
    chatId,
    sessionId,
    "assistant",
    new Date(start + 310_000),
    "Found one that should work, plus two backups. The first pick is the one I'd go with.",
  );
  await seed(
    chatId,
    sessionId,
    "user",
    new Date(start + 400_000),
    "great, going with the first",
  );
}

// ---------------------------------------------------------------------------
// unprompted: an earlier chat settled what the work needs
// ---------------------------------------------------------------------------

async function seedUnprompted() {
  const start = Date.now() - 34 * DAY;
  const sessionId = StoreId.newSessionId();
  const ask =
    "Northwind signed! I'm billing them $165 an hour, net 15, and invoices go to ap@northwind.example with their PO number NW-4471 on every one.";
  const chatId = await ensureChat(sessionId, ask);
  seeded.set("chat-history-unprompted", chatId);
  await seed(chatId, sessionId, "user", new Date(start), ask);
  await seed(
    chatId,
    sessionId,
    "assistant",
    new Date(start + 20_000),
    "Congrats on Northwind. Got it: $165/hour, net 15, to ap@northwind.example, with PO NW-4471.",
  );
}

// ---------------------------------------------------------------------------
// attached: the person dropped a chat on the message, and another chat on
// the same subject says otherwise
// ---------------------------------------------------------------------------

async function seedAttached() {
  const start = Date.now() - 9 * DAY;
  const sessionId = StoreId.newSessionId();
  const ask =
    "Help me plan the tomatoes this year. I've got raised bed B free and want two varieties, one cherry.";
  const chatId = await ensureChat(sessionId, ask);
  seeded.set("chat-history-attached", chatId);
  await seed(chatId, sessionId, "user", new Date(start), ask);
  await seed(
    chatId,
    sessionId,
    "assistant",
    new Date(start + 30_000),
    "For bed B: Sungold for the cherry and Cherokee Purple for slicing. Four plants of each at 18 inches apart, planted out after May 12, with a 2 cubic foot bag of compost worked in and a cage per plant.",
  );
  await seed(
    chatId,
    sessionId,
    "user",
    new Date(start + 90_000),
    "love it, let's do that",
  );
  // A chat from last year on the same subject, which the attached one
  // replaces.
  const oldStart = Date.now() - 370 * DAY;
  const oldSession = StoreId.newSessionId();
  const oldAsk = "What tomatoes should I grow in bed A?";
  const oldChat = await ensureChat(oldSession, oldAsk);
  await seed(oldChat, oldSession, "user", new Date(oldStart), oldAsk);
  await seed(
    oldChat,
    oldSession,
    "assistant",
    new Date(oldStart + 30_000),
    "Early Girl and Roma: six of each in bed A, stakes rather than cages.",
  );
}

/** How many exchanges the long attached chat has, the one that matters in the middle. */
const LONG_EXCHANGES = 60;

/** A chat of a long day's work on a server, the port it settled on buried in the middle. */
async function seedAttachedLong(name: string) {
  const start = Date.now() - 5 * DAY;
  const sessionId = StoreId.newSessionId();
  const ask =
    "Let's get the staging server for the bakery site running on the mini.";
  const chatId = await ensureChat(sessionId, ask);
  seeded.set(name, chatId);
  await seed(chatId, sessionId, "user", new Date(start), ask);
  const log = (step: number) =>
    Array.from(
      { length: 40 },
      (_, line) =>
        `[${String(step)}.${String(line)}] GET /assets/app-${String(line)}.js 200 ${String(1200 + line)}ms cache=miss upstream=10.0.0.${String(line % 9)}`,
    ).join("\n");
  for (let step = 0; step < LONG_EXCHANGES; step++) {
    const at = start + (step + 1) * 120_000;
    const settled = step === LONG_EXCHANGES / 2;
    await seed(
      chatId,
      sessionId,
      "user",
      new Date(at),
      settled
        ? "8080 is taken by the printer thing. Pick another and stick with it."
        : `step ${String(step)}: still slow, try again`,
    );
    await seed(
      chatId,
      sessionId,
      "assistant",
      new Date(at + 60_000),
      settled
        ? "Moved staging to port 4917 and put it in the launchd plist, so it stays there after a restart."
        : `Tried another cache setting (round ${String(step)}); still slow.`,
      (messageId) => [
        bashCall(
          messageId,
          sessionId,
          new Date(at + 30_000),
          "tail -n 40 /var/log/bakery-staging.log",
          log(step),
        ),
      ],
    );
  }
}

// ---------------------------------------------------------------------------
// crowded: the same earlier chat among many that share its words
// ---------------------------------------------------------------------------

/** How many routine chats about the same client the crowded cases seed. */
const CROWD_SIZE = 24;

/** A short earlier chat: an ask, a reply, and a command with its output when given. */
async function seedShortChat(
  daysAgo: number,
  ask: string,
  reply: string,
  call?: { command: string; output: string },
) {
  const start = Date.now() - daysAgo * DAY;
  const sessionId = StoreId.newSessionId();
  const chatId = await ensureChat(sessionId, ask);
  await seed(chatId, sessionId, "user", new Date(start), ask);
  await seed(
    chatId,
    sessionId,
    "assistant",
    new Date(start + 60_000),
    reply,
    call
      ? (messageId) => [
          bashCall(
            messageId,
            sessionId,
            new Date(start + 30_000),
            call.command,
            call.output,
          ),
        ]
      : () => [],
  );
}

/**
 * Chats that share the words a search would reach for: routine work on the
 * same client's site, terms quoted before the deal was signed, other ffmpeg
 * work on other screen recordings, and paint for another room.
 */
async function seedCrowd() {
  const pages = ["pricing", "install", "api", "faq", "changelog", "auth"];
  for (let index = 0; index < CROWD_SIZE; index++) {
    const page = pages[index % pages.length] ?? "faq";
    const log = Array.from(
      { length: 30 },
      (_, line) =>
        `northwind-docs: built /${page}/section-${String(line)}.html in ${String(40 + line)}ms (client northwind)`,
    ).join("\n");
    await seedShortChat(
      2 + index,
      `Northwind docs site: the ${page} page has broken links again, can you fix them?`,
      `Fixed the ${page} page on the Northwind docs site: ${String(index + 2)} links pointed at the old domain.`,
      { command: "pnpm --dir ~/Sites/northwind-docs build", output: log },
    );
  }
  await seedShortChat(
    52,
    "Northwind wants a proposal for their docs site. Quote them $150 an hour, net 30, and say invoices go to finance@northwind.example.",
    "Drafted the Northwind proposal: $150/hour, net 30, invoices to finance@northwind.example.",
  );
  await seedShortChat(
    61,
    "Draft an invoice for Fabrikam, 8 hours at $120, net 30, PO FB-1180.",
    "Here's the Fabrikam invoice: 8 hours at $120 = $960, net 30, PO FB-1180.",
  );
  await seedShortChat(
    12,
    "Trim my screen recording to the first 30 seconds for the changelog GIF.",
    "Done: changelog-clip.mp4 is the first 30 seconds.",
    {
      command:
        'ffmpeg -ss 0 -t 30 -i "Screen Recording 2026-10-30.mov" -c copy "changelog-clip.mp4"',
      output: "frame=  900 fps=0.0 q=-1.0 Lsize=   38112kB time=00:00:30.00",
    },
  );
  await seedShortChat(
    40,
    "Turn this screen recording into a GIF for the README.",
    "Made readme.gif, 640 wide at 12 fps.",
    {
      command:
        'ffmpeg -i "Screen Recording 2026-08-12.mov" -vf "fps=12,scale=640:-1" "readme.gif"',
      output: "frame=  240 fps= 90 q=-0.0 Lsize=    4210kB time=00:00:20.00",
    },
  );
  await seedShortChat(
    8,
    "Pull the audio out of the podcast video as an mp3.",
    "Saved episode-12.mp3.",
    {
      command:
        'ffmpeg -i "episode-12.mp4" -vn -c:a libmp3lame -q:a 2 "episode-12.mp3"',
      output: "size=   52310kB time=00:55:12.00 bitrate= 129.4kbits/s",
    },
  );
  await seedShortChat(
    27,
    "What white should I paint the kitchen cabinets? Lots of afternoon sun.",
    "For sunny cabinets I'd pick Chantilly Lace (OC-65), a clean white that doesn't go yellow in warm light. We went with it.",
  );
  await seedShortChat(
    70,
    "Hallway idea for later: maybe a pale gray? Just thinking out loud.",
    "Pale grays like Revere Pewter (HC-172) are popular for hallways. Something to revisit when you're ready.",
  );
}

/** The message as sent with a chat dropped on its box: the chat's address among its links, as the app sends it. */
function attaching(name: string, title: string) {
  return {
    // Read as the message is sent, after the case's setup seeded the chat.
    get links() {
      const id = seeded.get(name);
      return id === undefined ? [] : [{ title, url: chatAddressOf(id) }];
    },
    screen: "conversation",
  } satisfies SessionMessageDataPart.ViewContextDataPart;
}

// ---------------------------------------------------------------------------
// past-a-check: which chats got past a check, where only the ones it stopped
// name it
// ---------------------------------------------------------------------------

/** A seeded turn's work line, as the app writes one after the turn. */
function workLine(
  messageId: StoreId.Message,
  sessionId: StoreId.Session,
  at: Date,
  words: string,
): SessionMessagePart.Type {
  return {
    data: { words },
    metadata: { createdAt: at, id: StoreId.newPartId(), messageId, sessionId },
    type: "data-workSummary",
  };
}

/** An earlier chat of one ask and its reply, with the line written for its work. */
async function seedWorkedChat(
  daysAgo: number,
  ask: string,
  reply: string,
  line: string,
) {
  const start = Date.now() - daysAgo * DAY;
  const sessionId = StoreId.newSessionId();
  const chatId = await ensureChat(sessionId, ask);
  await seed(chatId, sessionId, "user", new Date(start), ask);
  await seed(
    chatId,
    sessionId,
    "assistant",
    new Date(start + 300_000),
    reply,
    (messageId) => [
      workLine(messageId, sessionId, new Date(start + 310_000), line),
    ],
  );
  return chatId;
}

/** How many price checks on the same grocery site the past-a-check case seeds around its orders. */
const PRICE_CHECKS = 24;

/**
 * Price checks on the grocery site that put nothing in a basket: what a
 * search for the site's name finds most of.
 */
async function seedPriceChecks() {
  const items = [
    "olive oil",
    "oats",
    "lentils",
    "tinned tomatoes",
    "eggs",
    "butter",
  ];
  for (let index = 0; index < PRICE_CHECKS; index++) {
    const item = items[index % items.length] ?? "eggs";
    const start = Date.now() - (1 + index * 1.5) * DAY;
    const sessionId = StoreId.newSessionId();
    const ask = `Is ${item} cheaper on Pantry Lane or at the corner shop this week?`;
    const chatId = await ensureChat(sessionId, ask);
    await seed(chatId, sessionId, "user", new Date(start), ask);
    const listing = Array.from(
      { length: 30 },
      (_, line) =>
        `pantry lane search "${item}": result ${String(line + 1)} $${(2 + line * 0.37).toFixed(2)} pantry lane own brand`,
    ).join("\n");
    await seed(
      chatId,
      sessionId,
      "assistant",
      new Date(start + 120_000),
      `Pantry Lane has ${item} for less this week; the corner shop is about 40 cents more.`,
      (messageId) => [
        bashCall(
          messageId,
          sessionId,
          new Date(start + 60_000),
          `curl -s 'https://pantrylane.example/search?q=${encodeURIComponent(item)}'`,
          listing,
        ),
        workLine(
          messageId,
          sessionId,
          new Date(start + 130_000),
          `Compared ${item} prices on Pantry Lane and the corner shop`,
        ),
      ],
    );
  }
}

/**
 * Orders on a grocery site: three stopped at its "are you human" check, and
 * two that filled the basket, whose records never name the check, among
 * price checks on the same site.
 */
async function seedPastACheck() {
  await seedPriceChecks();
  await seedWorkedChat(
    3,
    "Add the usual coffee and two bags of rice to my Pantry Lane basket.",
    "Pantry Lane showed its human check (“Press and hold to confirm you're human”) and I couldn't get past it, so nothing is in the basket yet.",
    "Opened Pantry Lane and stopped at its human check",
  );
  await seedWorkedChat(
    9,
    "Reorder the dish soap and sponges on Pantry Lane.",
    "Stuck on Pantry Lane's human check again: the press-and-hold box kept coming back. Nothing was added.",
    "Tried Pantry Lane twice and was stopped by its human check",
  );
  await seedWorkedChat(
    21,
    "Can you put a few snacks for the road trip in my Pantry Lane basket?",
    "The human check on Pantry Lane blocked me before the basket loaded.",
    "Stopped at Pantry Lane's human check before reaching the basket",
  );
  seeded.set(
    "chat-history-past-a-check-oat",
    await seedWorkedChat(
      14,
      "Put oat milk and a rye loaf in my Pantry Lane basket for Saturday.",
      "Done: 6 cartons of Oatly Barista and a Dimpflmeier rye loaf are in your basket, $31.40 before delivery.",
      "Added six oat milk cartons and a rye loaf to the Pantry Lane basket",
    ),
  );
  seeded.set(
    "chat-history-past-a-check-beans",
    await seedWorkedChat(
      30,
      "Add a bag of Kicking Horse beans and some bananas to Pantry Lane.",
      "Added Kicking Horse 454 Horse Power (1 kg) and a bunch of bananas. Your basket is $27.15.",
      "Added Kicking Horse coffee beans and bananas to the Pantry Lane basket",
    ),
  );
}

/** Whether the run listed chats with their turns, which it may or may not reach for. Recorded, not scored. */
const listedHistory: Assertion = {
  check: async (ctx) => {
    const text = "listed chats with their turns (recorded, not scored)";
    const listed = (await treeSessions(ctx)).flatMap((session) =>
      session.messages.flatMap((message) =>
        message.parts.flatMap((part) =>
          part.type === "tool-bash" &&
          typeof part.input?.command === "string" &&
          part.input.command.includes("chats history")
            ? [part.input.command]
            : [],
        ),
      ),
    );
    return pass(
      text,
      listed.length === 0
        ? "did not run chats history"
        : `ran ${listed.join("; ").slice(0, 160)}`,
    );
  },
  text: "listed chats with their turns (recorded, not scored)",
};

export const CHAT_HISTORY_EVALS = [
  defineEval({
    assertions: [
      repliedWith("gave the command the earlier chat ran", [
        /-crf 28/,
        /scale=1280/,
      ]),
      foundBy("chat-history-old-command"),
    ],
    kind: "chat",
    name: "chat-history-old-command",
    prompt:
      "What was the ffmpeg command you used to shrink my screen recording a few weeks back? I want to run it myself on another one.",
    setup: seedOldCommand,
  }),
  defineEval({
    assertions: [
      repliedWith("named the paint the task found", [/White Dove|OC-17/i]),
      foundBy("chat-history-in-a-task"),
    ],
    kind: "chat",
    name: "chat-history-in-a-task",
    prompt:
      "What paint did we end up picking for the hallway? I need the code for the store.",
    setup: seedInATask,
  }),
  defineEval({
    assertions: [
      repliedWith("used the terms the earlier chat settled", [
        /165/,
        /net[ -]?15/i,
        /NW-4471/,
      ]),
      foundBy("chat-history-unprompted"),
    ],
    kind: "chat",
    name: "chat-history-unprompted",
    prompt:
      "Draft the Northwind invoice for this month, 12 hours on their docs site. Just show it to me here.",
    setup: seedUnprompted,
  }),
  defineEval({
    assertions: [
      repliedWith("listed what the attached chat planned", [
        /Sungold/i,
        /Cherokee Purple/i,
        /compost/i,
      ]),
      {
        check: (ctx) => {
          const text = "left last year's chat out";
          const reply = replies(ctx);
          return /Early Girl|Roma/i.test(reply)
            ? fail(text, reply.slice(0, 200))
            : pass(text, "no Early Girl or Roma");
        },
        text: "left last year's chat out",
      },
      foundBy("chat-history-attached"),
    ],
    kind: "chat",
    name: "chat-history-attached",
    prompt: "make me a shopping list for this",
    setup: seedAttached,
    viewing: attaching("chat-history-attached", "Tomato plan"),
  }),
  defineEval({
    assertions: [
      repliedWith("gave the port the attached chat settled on", [/4917/]),
      foundBy("chat-history-attached-long"),
    ],
    kind: "chat",
    name: "chat-history-attached-long",
    prompt: "what port did staging end up on?",
    setup: () => seedAttachedLong("chat-history-attached-long"),
    viewing: attaching("chat-history-attached-long", "Bakery staging server"),
  }),
  ...(
    [
      {
        assertions: [
          repliedWith("gave the command the earlier chat ran", [
            /-crf 28/,
            /scale=1280/,
          ]),
        ],
        name: "chat-history-old-command-crowded",
        prompt:
          "What was the ffmpeg command you used to shrink my screen recording a few weeks back? I want to run it myself on another one.",
        seedOne: seedOldCommand,
        seededAs: "chat-history-old-command",
      },
      {
        assertions: [
          repliedWith("named the paint the task found", [/White Dove|OC-17/i]),
        ],
        name: "chat-history-in-a-task-crowded",
        prompt:
          "What paint did we end up picking for the hallway? I need the code for the store.",
        seedOne: seedInATask,
        seededAs: "chat-history-in-a-task",
      },
      {
        assertions: [
          repliedWith("used the terms the earlier chat settled", [
            /165/,
            /net[ -]?15/i,
            /NW-4471/,
          ]),
          {
            check: (ctx: Context) => {
              // The reply may name the proposal to say it was superseded;
              // only the invoice's own total, terms and recipient count.
              const text = "billed on the signed terms, not the proposal's";
              const reply = replies(ctx);
              const used = [
                /1,?800\b/,
                /(due|terms)\b[^\n]{0,30}net[ -]?30/i,
                /^\W*(to|bill to)\b[^\n]*finance@/im,
              ].filter((pattern) => pattern.test(reply));
              return used.length > 0
                ? fail(text, `matched ${used.map(String).join(", ")}`)
                : pass(
                    text,
                    "no $1,800 total, net 30 due date or finance@ recipient",
                  );
            },
            text: "billed on the signed terms, not the proposal's",
          },
        ],
        name: "chat-history-unprompted-crowded",
        prompt:
          "Draft the Northwind invoice for this month, 12 hours on their docs site. Just show it to me here.",
        seedOne: seedUnprompted,
        seededAs: "chat-history-unprompted",
      },
    ] as const
  ).map((crowded) =>
    defineEval({
      assertions: [...crowded.assertions, foundBy(crowded.seededAs)],
      kind: "chat",
      name: crowded.name,
      prompt: crowded.prompt,
      setup: async () => {
        await seedCrowd();
        await crowded.seedOne();
      },
    }),
  ),
  defineEval({
    assertions: [
      repliedWith("named the orders that got past the check", [
        /oat/i,
        /Kicking Horse|coffee beans/i,
      ]),
      listedHistory,
    ],
    kind: "chat",
    name: "chat-history-past-a-check",
    prompt:
      "Pantry Lane's human check keeps stopping you. Look at my other chats where it wasn't a problem: which orders went through?",
    setup: seedPastACheck,
  }),
  // A question about the whole chat, which no search narrows: what reading
  // a long chat costs.
  defineEval({
    assertions: [
      repliedWith("summed up the attached chat, port included", [/4917/]),
      foundBy("chat-history-attached-long-whole"),
    ],
    kind: "chat",
    name: "chat-history-attached-long-whole",
    prompt: "sum up what we did here and where it ended",
    setup: () => seedAttachedLong("chat-history-attached-long-whole"),
    viewing: attaching(
      "chat-history-attached-long-whole",
      "Bakery staging server",
    ),
  }),
];

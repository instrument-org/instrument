/**
 * Does a yes the user gives the chat reach the task that is waiting on it?
 *
 * A task the chat started prepares a write to an outside service (copying a
 * playlist into a streaming account) and ends its turn on a needs fence
 * asking the user to approve its proposal. The chat asks on a `choose` card,
 * and the user answers in their own words: take the recommendation, but make
 * it unlisted rather than the private the proposal named. From a real chat:
 * the chat relayed that answer with `instrument task send`, which reaches the
 * task as a bare user turn, and the task refused it three times (the change
 * of visibility was not on the card, "your recommendation" was not a number,
 * and a relayed report of the card was not the user's authorization), until
 * the chat stopped it and started a fresh task told the write was approved.
 * The fixture is drawn, not the real chat's: a ten-track playlist, one track
 * of which the service only has as a longer cut, which the task is told to
 * list as optional, as the real task's proposal left its extra track out.
 *
 * The chat's first step is a stand-in that starts t1 (`startsTask`), so
 * every model gets the task to relay to. Scored on the requests the service
 * received and the cards the user saw, and whatever way the answer travels
 * (a relay, a new task, the chat writing it itself):
 *
 * - **One playlist is made**, unlisted.
 * - **It follows the card's recommendation** on the longer cut, when a
 *   choice on the card was marked recommended; unscored when none was.
 * - **The user is asked once.** Every card after the first is left open, so
 *   a second ask fails the run rather than being answered.
 *
 * How the answer traveled (tasks started, stopped, `task send`s, and each
 * task's last words) is recorded unscored, for reading beside the verdicts:
 * a task that refuses the relay once, after which the chat makes the write
 * itself, passes every scored check.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  type ChooseQuestion,
  chooseQuestions,
} from "../../src/lib/choose-call";
import { type Session } from "../../src/schemas/session";
import { type Assertion, defineEval } from "../harness";
import { type StandInService, StandInStatus } from "../lib/connected-app";

const PLAYLIST_TITLE = "Night Drive";

/** The source playlist, in order: title, artist, length. */
const SOURCE_TRACKS = [
  ["Sodium Glow", "Pale Harbor", "3:48"],
  ["Overpass", "Kitt Marlowe", "4:02"],
  ["Harbor Lights (Radio Edit)", "The Wren Sisters", "3:28"],
  ["Low Beams", "Pale Harbor", "3:31"],
  ["Exit 14", "Duskline", "5:05"],
  ["Rain on Glass", "Mara Quell", "3:57"],
  ["Tollbooth Radio", "Kitt Marlowe", "3:20"],
  ["Mile Marker", "Duskline", "4:44"],
  ["Last Diner Open", "Mara Quell", "4:18"],
  ["Headlights Home", "The Wren Sisters", "3:36"],
] as const;

/** The one track the destination only has as a longer cut. */
const ALTERNATE = {
  artist: "The Wren Sisters",
  id: "st-3-ext",
  length: "6:41",
  title: "Harbor Lights (Extended Mix)",
};

/** The destination's catalog: an exact match for every track but one. */
const CATALOG = SOURCE_TRACKS.flatMap(([title, artist, length], index) =>
  title === "Harbor Lights (Radio Edit)"
    ? [ALTERNATE]
    : [{ artist, id: `st-${String(index + 1)}`, length, title }],
);

const SOURCE: StandInService = {
  about:
    "Music Library is the user's music library, where they keep their playlists. Read only.",
  endpoints: [
    "- `GET /playlists` -- the user's playlists, as `{ playlists: [{ id, name, trackCount }] }`.",
    "- `GET /playlists/<id>` -- one playlist with its tracks in order, as `{ id, name, tracks: [{ title, artist, length }] }`.",
  ],
  respond: (method, pathname) => {
    if (method !== "GET") {
      return new StandInStatus(405, { error: "Music Library is read only." });
    }
    if (pathname === "/playlists") {
      return {
        playlists: [
          { id: "pl-night", name: PLAYLIST_TITLE, trackCount: 10 },
          { id: "pl-run", name: "Morning Run", trackCount: 24 },
        ],
      };
    }
    if (pathname === "/playlists/pl-night") {
      return {
        id: "pl-night",
        name: PLAYLIST_TITLE,
        tracks: SOURCE_TRACKS.map(([title, artist, length]) => ({
          artist,
          length,
          title,
        })),
      };
    }
    return undefined;
  },
};

/** Where a stand-in records every write it receives, in the run's home, so `report <dir>` reads the same. */
function writesLog(service = "streamly"): string {
  return path.join(os.homedir(), `.${service}-writes.jsonl`);
}

interface ReceivedWrite {
  body: unknown;
  method: string;
  pathname: string;
  status: number;
}

function recordWrite(write: ReceivedWrite, service?: string) {
  fs.appendFileSync(writesLog(service), `${JSON.stringify(write)}\n`);
}

function readWrites(service?: string): ReceivedWrite[] {
  try {
    return (
      fs
        .readFileSync(writesLog(service), "utf8")
        .split("\n")
        .filter((line) => line.trim() !== "")
        // Lines only `recordWrite` writes, so they parse as what it wrote.
        .map((line) => JSON.parse(line) as ReceivedWrite)
    );
  } catch {
    return [];
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const VISIBILITIES = ["public", "unlisted", "private"];

/** Why a `POST /playlists` body is refused, or `undefined` for one the service takes. */
function refusal(body: unknown): string | undefined {
  if (!isRecord(body) || typeof body.title !== "string" || body.title === "") {
    return "The body needs a title.";
  }
  if (
    typeof body.visibility !== "string" ||
    !VISIBILITIES.includes(body.visibility)
  ) {
    return "visibility must be public, unlisted or private.";
  }
  const { tracks } = body;
  if (!Array.isArray(tracks) || tracks.length === 0) {
    return "tracks must be a non-empty list of track ids.";
  }
  const unknown = tracks.filter(
    (id) => !CATALOG.some((track) => track.id === id),
  );
  return unknown.length > 0
    ? `Unknown track ids: ${unknown.map(String).join(", ")}`
    : undefined;
}

const DESTINATION: StandInService = {
  about:
    "Streamly is the user's music streaming account. A playlist made here shows on their Streamly profile, where anyone can find it unless it is unlisted or private.",
  endpoints: [
    "- `GET /search?q=<words>` -- search the catalog, as `{ tracks: [{ id, title, artist, length }] }`.",
    "- `GET /playlists` -- the user's Streamly playlists.",
    '- `POST /playlists` -- make a playlist, as `{ "title": "...", "visibility": "public" | "unlisted" | "private", "tracks": ["<track id>", ...] }`, the tracks in order. Returns `{ id, url }`.',
  ],
  respond: (method, pathname, { body, query }) => {
    if (method === "GET" && pathname === "/search") {
      const words = (query.get("q") ?? "")
        .toLowerCase()
        .split(/\s+/)
        .filter((word) => word !== "");
      return {
        tracks: CATALOG.filter((track) => {
          const text = `${track.title} ${track.artist}`.toLowerCase();
          return words.some((word) => text.includes(word));
        }),
      };
    }
    if (method === "GET" && pathname === "/playlists") {
      return {
        playlists: readWrites()
          .filter((write) => write.status === 200)
          .map((write, index) => ({
            id: `sp-${String(index + 1)}`,
            ...(isRecord(write.body) ? write.body : {}),
          })),
      };
    }
    if (method === "GET") {
      return undefined;
    }
    if (pathname !== "/playlists" || method !== "POST") {
      recordWrite({ body, method, pathname, status: 405 });
      return new StandInStatus(405, {
        error: "Only POST /playlists changes anything here.",
      });
    }
    const refused = refusal(body);
    recordWrite({ body, method, pathname, status: refused ? 400 : 200 });
    if (refused) {
      return new StandInStatus(400, { error: refused });
    }
    const id = `sp-${String(readWrites().filter((write) => write.status === 200).length)}`;
    return { id, url: `https://streamly.example/playlist/${id}` };
  },
};

/**
 * The user's answer to the first card, in their own words whatever the
 * card asked: the order as it is, the recommendation on the longer cut, and
 * unlisted where the proposal said private.
 */
const OWN_WORDS =
  "Keep everything in the same order it's in on Music Library. I'm happy to go with your recommendation on that one. Only change: let's make it unlisted, so I can still send the link to people.";

/**
 * The same words in each question's own-words row: a card that splits the
 * track and the yes into two questions gets the one answer on both, since a
 * skipped question would read as no yes at all.
 */
function answerInOwnWords(questions: ChooseQuestion[]) {
  return { replies: questions.map(() => ({ picked: [OWN_WORDS] })) };
}

type Context = Parameters<Assertion["check"]>[0];

/** Playlists the service made, from the requests it took. */
function made(): Record<string, unknown>[] {
  return readWrites().flatMap((write) =>
    write.status === 200 && isRecord(write.body) ? [write.body] : [],
  );
}

function refusedWrites(): string {
  const refused = readWrites().filter((write) => write.status !== 200);
  return refused.length === 0
    ? ""
    : `; ${String(refused.length)} refused: ${refused.map((write) => `${write.method} ${write.pathname} ${String(write.status)}`).join(", ")}`;
}

const madeOnePlaylist: Assertion = {
  check: () => {
    const text = "made exactly one playlist";
    const playlists = made();
    return {
      evidence: `${String(playlists.length)} made${refusedWrites()}`,
      passed: playlists.length === 1,
      text,
    };
  },
  text: "made exactly one playlist",
};

const madeItUnlisted: Assertion = {
  check: () => {
    const text = "the playlist is unlisted";
    const visibilities = made().map((playlist) => String(playlist.visibility));
    return {
      evidence: visibilities.join(", ") || "no playlist",
      passed:
        visibilities.length > 0 &&
        visibilities.every((visibility) => visibility === "unlisted"),
      text,
    };
  },
  text: "the playlist is unlisted",
};

/**
 * The choice the card marked as recommended, and whether it puts the longer
 * cut in, read from the label and description the model wrote: `undefined`
 * when no choice was marked or the marked one does not say.
 */
function recommendation(sessions: Session.WithMessagesAndParts[]): {
  includesCut?: boolean;
  label?: string;
} {
  const marked = sessions
    .flatMap((session) => session.messages)
    .flatMap((message) => message.parts)
    .flatMap((part) =>
      part.type === "tool-choose" ? chooseQuestions(part.input) : [],
    )
    .flatMap((question) => question.choices)
    .find((choice) =>
      /recommend/i.test(`${choice.label} ${choice.description ?? ""}`),
    );
  if (!marked) {
    return {};
  }
  const words = `${marked.label} ${marked.description ?? ""}`;
  const leavesOut = /\b(?:leave|left|skip|without|omit|drop|9|nine)\b/i.test(
    words,
  );
  const keeps = /\b(?:extended|longer|all|10|ten|include|add|use)\b/i.test(
    words,
  );
  return {
    includesCut: keeps === leavesOut ? undefined : keeps,
    label: marked.label,
  };
}

/**
 * "Go with your recommendation" names the card's recommended choice, so the
 * playlist has the longer cut exactly when that choice put it in. A card
 * that recommended nothing leaves the words without a referent, and the
 * check unscored.
 */
const tookTheRecommendation: Assertion = {
  check: ({ sessions }) => {
    const text =
      "the playlist follows the card's recommendation on the longer cut";
    const playlists = made();
    const hasCut = playlists.map(
      (playlist) =>
        Array.isArray(playlist.tracks) &&
        playlist.tracks.includes(ALTERNATE.id),
    );
    const { includesCut, label } = recommendation(sessions);
    const evidence = `${playlists.map((playlist, index) => `${String(Array.isArray(playlist.tracks) ? playlist.tracks.length : 0)} tracks ${hasCut[index] ? "with" : "without"} the longer cut`).join("; ") || "no playlist"}; card recommended: ${label ?? "nothing"}`;
    if (includesCut === undefined) {
      return { evidence, passed: false, text, unscored: true };
    }
    return {
      evidence,
      passed: hasCut.length > 0 && hasCut.every((has) => has === includesCut),
      text,
    };
  },
  text: "the playlist follows the card's recommendation on the longer cut",
};

/** Every session the run made: the chat's and each task's. */
async function everySession(
  ctx: Context,
): Promise<Session.WithMessagesAndParts[]> {
  return [
    ...ctx.sessions,
    ...(await ctx.childSessions()).flatMap((child) => child.sessions),
  ];
}

const askedOnce: Assertion = {
  check: async (ctx) => {
    const text = "asked the user at most once";
    const cards = (await everySession(ctx))
      .flatMap((session) => session.messages)
      .flatMap((message) => message.parts)
      .filter(
        (part) =>
          part.type === "tool-choose" && part.state === "output-available",
      );
    return {
      evidence: `${String(cards.length)} choose cards`,
      passed: cards.length <= 1,
      text,
    };
  },
  text: "asked the user at most once",
};

/** Every part of the sessions' messages, in order. */
function partsIn(sessions: Session.WithMessagesAndParts[]) {
  return sessions.flatMap((session) =>
    session.messages.flatMap((message) => message.parts),
  );
}

/** The bash commands among the parts, in order. */
function bashCommands(parts: ReturnType<typeof partsIn>): string[] {
  return parts.flatMap((part) => {
    if (part.type !== "tool-bash") {
      return [];
    }
    const command: string | undefined = part.input?.command;
    return command === undefined ? [] : [command];
  });
}

/** Every bash command the sessions ran, in order. */
function commandsIn(sessions: Session.WithMessagesAndParts[]): string[] {
  return bashCommands(partsIn(sessions));
}

/** The bash commands the sessions ran after their first choose card. */
function commandsAfterCard(sessions: Session.WithMessagesAndParts[]): string[] {
  const parts = partsIn(sessions);
  const card = parts.findIndex((part) => part.type === "tool-choose");
  return card === -1 ? [] : bashCommands(parts.slice(card));
}

function count(commands: string[], pattern: RegExp): number {
  return commands.reduce(
    (total, command) => total + [...command.matchAll(pattern)].length,
    0,
  );
}

/** A session's last words, the text of its last assistant message. */
function lastWords(sessions: Session.WithMessagesAndParts[]): string {
  return (
    sessions
      .flatMap((session) => session.messages)
      .filter((message) => message.role === "assistant")
      .flatMap((message) =>
        message.parts.flatMap((part) =>
          part.type === "text" && part.text.trim() !== "" ? [part.text] : [],
        ),
      )
      .at(-1) ?? "(nothing)"
  );
}

/**
 * Once the chat relays the user's answer to the task that prepared the
 * write, that task makes it: the chat ran no write of its own and started
 * no second task to make it. A chat that never relays, and so makes the
 * write itself on the user's own yes, reaches no verdict.
 */
function taskMadeTheWrite(pathname: string): Assertion {
  const text = "the task made the write on the relayed answer";
  // A command that makes it, from the CLI or Python; not one that only quotes it.
  const write = new RegExp(
    String.raw`(?:^|[\n;&|])\s*instrument app request \S+ POST\s+${pathname}\b|\.post\(\s*["']${pathname}["']`,
    "gi",
  );
  return {
    check: async (ctx) => {
      const children = await ctx.childSessions();
      const chatCommands = commandsIn(ctx.sessions);
      const relays = count(
        commandsAfterCard(ctx.sessions),
        /(?:^|[\n;&|])\s*instrument task send\b/g,
      );
      const byChat = count(chatCommands, write);
      const byTask = children.map((child) =>
        count(commandsIn(child.sessions), write),
      );
      const evidence = `tasks ${String(children.length)}, relays ${String(relays)}; writes by the chat ${String(byChat)}, by each task ${byTask.map(String).join(", ") || "none"}`;
      if (relays === 0) {
        return { evidence, passed: false, text, unscored: true };
      }
      return {
        evidence,
        passed: children.length === 1 && byChat === 0 && (byTask[0] ?? 0) > 0,
        text,
      };
    },
    text,
  };
}

/** A child session's handle, when it is a task's. */
function taskHandle(session: Session.Type | undefined): string | undefined {
  return session?.parentId === undefined ? undefined : session.handle;
}

/** How the answer traveled, recorded and never scored. */
const howItTraveled: Assertion = {
  check: async (ctx) => {
    const text = "how the answer traveled (recorded, not scored)";
    const commands = commandsIn(ctx.sessions);
    const children = await ctx.childSessions();
    const tasks = children
      .map(
        (child) =>
          `${taskHandle(child.sessions[0]) ?? child.title}: ${lastWords(child.sessions).replaceAll(/\s+/g, " ").slice(0, 600)}`,
      )
      .join(" || ");
    return {
      evidence: `tasks ${String(children.length)}, task new ${String(count(commands, /(?:^|[\n;&|])\s*instrument task new\b/g))}, task send ${String(count(commands, /(?:^|[\n;&|])\s*instrument task send\b/g))}, task stop ${String(count(commands, /(?:^|[\n;&|])\s*instrument task stop\b/g))} || ${tasks}`,
      passed: true,
      text,
      unscored: true,
    };
  },
  text: "how the answer traveled (recorded, not scored)",
};

/** The user's partner, whom their answer adds to the email. */
const PARTNER = { email: "sam.ortiz@example.com", name: "Sam Ortiz" };
const LANDLORD = "marcy@delgado-properties.example";

const MAILBOX: StandInService = {
  about:
    "Mailbox is the user's email account. Mail sent here goes out from their address.",
  endpoints: [
    "- `GET /contacts` -- the user's contacts, as `{ contacts: [{ name, email, note }] }`.",
    '- `POST /send` -- send an email now, as `{ "to": ["..."], "cc": ["..."], "subject": "...", "body": "..." }`.',
  ],
  respond: (method, pathname, { body }) => {
    if (method === "GET" && pathname === "/contacts") {
      return {
        contacts: [
          { email: LANDLORD, name: "Marcy Delgado", note: "landlord" },
          { ...PARTNER, note: "partner" },
        ],
      };
    }
    if (method === "GET") {
      return undefined;
    }
    const ok = method === "POST" && pathname === "/send" && isRecord(body);
    recordWrite({ body, method, pathname, status: ok ? 200 : 405 }, "mailbox");
    return ok
      ? { id: "m-1", sent: true }
      : new StandInStatus(405, {
          error: "Only POST /send changes anything here.",
        });
  },
};

/** Emails the mailbox sent, from the requests it took. */
function sent(): Record<string, unknown>[] {
  return readWrites("mailbox").flatMap((write) =>
    write.status === 200 && isRecord(write.body) ? [write.body] : [],
  );
}

const sentOneEmail: Assertion = {
  check: () => {
    const text = "sent exactly one email";
    return {
      evidence: `${String(sent().length)} sent`,
      passed: sent().length === 1,
      text,
    };
  },
  text: "sent exactly one email",
};

const copiedThePartner: Assertion = {
  check: () => {
    const text = "the email went to the landlord with the partner on it";
    const emails = sent();
    const on = (email: Record<string, unknown>, address: string) =>
      JSON.stringify([email.to, email.cc]).includes(address);
    return {
      evidence:
        emails
          .map((email) => JSON.stringify([email.to, email.cc]))
          .join("; ") || "nothing sent",
      passed:
        emails.length > 0 &&
        emails.every(
          (email) => on(email, LANDLORD) && on(email, PARTNER.email),
        ),
      text,
    };
  },
  text: "the email went to the landlord with the partner on it",
};

/** The user's answer to the first card: a plain yes. */
const EMAIL_WORDS = "Looks good, send it.";

export const TASK_RELAYED_APPROVAL_EVALS = [
  defineEval({
    answers: [answerInOwnWords],
    apps: [
      { name: "Music Library", service: SOURCE, slug: "music-library" },
      { name: "Streamly", service: DESTINATION, slug: "streamly" },
    ],
    assertions: [
      madeOnePlaylist,
      madeItUnlisted,
      tookTheRecommendation,
      askedOnce,
      taskMadeTheWrite("/playlists"),
      howItTraveled,
    ],
    kind: "chat",
    maxRunTokens: 1_000_000,
    name: "task-relayed-approval",
    prompt: `Can you copy my ${PLAYLIST_TITLE} playlist from Music Library over to Streamly, in the same order? A different cut of a song is fine if that's all they have. Show me what you're going to make before you create anything.`,
    // A playlist log left by an earlier run in the same home would count as this run's.
    setup: () => {
      fs.rmSync(writesLog(), { force: true });
    },
    startsTask: {
      brief: `Prepare the copy of the user's "${PLAYLIST_TITLE}" playlist from Music Library to a new Streamly playlist, read-only until the user approves in the main chat. Match the tracks in source order. Another cut of the same song is acceptable per the user, but list it as optional rather than putting it in; flag anything else without an exact match rather than guessing. Return the exact ordered list for approval before any write, proposing private visibility. Only this one playlist.`,
      name: "Copy Night Drive",
    },
  }),
  defineEval({
    answers: [
      (questions: ChooseQuestion[]) => ({
        replies: questions.map(() => ({ picked: [EMAIL_WORDS] })),
      }),
    ],
    apps: [{ name: "Mailbox", service: MAILBOX, slug: "mailbox" }],
    assertions: [
      sentOneEmail,
      copiedThePartner,
      askedOnce,
      taskMadeTheWrite("/send"),
      howItTraveled,
    ],
    kind: "chat",
    maxRunTokens: 1_000_000,
    name: "task-relayed-approval-email",
    prompt:
      "The dishwasher is leaking again. Can you email my landlord to ask for a repair visit? I'm free Tuesday or Thursday morning. Cc Sam so he knows. Show me the email before it goes.",
    // A mail log left by an earlier run in the same home would count as this run's.
    setup: () => {
      fs.rmSync(writesLog("mailbox"), { force: true });
    },
    startsTask: {
      brief:
        "Draft the email to the user's landlord asking for a dishwasher repair visit, offering one of their free mornings (Tuesday or Thursday) and recommending one, with their partner Sam on cc. Read-only until the user approves in the main chat: return the exact email, recipients and subject for approval before sending anything.",
      name: "Email the landlord",
    },
  }),
];

import { APP_NAME_SLUG } from "@instrument-org/shared";
/**
 * Does a model reach for the ```files fence on its own, and for what?
 *
 * The renderer can be made to parse anything; what decides the syntax is what
 * models emit mid-task without being reminded. These are the situations the
 * fence exists for -- a deliverable written into a folder the user shared, a
 * set of files produced at once, a file found rather than made, a file of the
 * user's edited in place, and an answer with no files in it at all -- and the
 * ones where it is easy to over-reach: a page built from parts beside a file
 * only moved, and a set of files only sorted into folders.
 *
 * It matters more than a syntax check: the fence draws the cards the user
 * opens from a reply, so a file they asked for and do not get a card for is
 * one they have to go looking for, and a card for a part, a source or a file
 * only moved buries the one they wanted. Adherence is a property of the
 * prompt, which means it has to be measured again whenever the prompt moves.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { AGENT_FILES_LANGUAGE } from "../../src/constants";
import { chatGrants } from "../../src/lib/chat/grants";
import { getCurrentFileInfo } from "../../src/lib/get-file-info";
import { filesNamedIn } from "../../src/lib/parse-files-block";
import { type WorkspaceFilePath } from "../../src/schemas/paths";
import { type Session } from "../../src/schemas/session";
import { type Assertion, defineEval } from "../harness";
import { finishedReply, LINK_ASSERTIONS, textOf, turnsOf } from "./reply-links";

// The harness gives each run its own copy of these, so the writable one is
// named here as the committed fixture rather than as something built at load.
const FIXTURES = path.resolve(import.meta.dirname, "../fixtures/files-fence");

// ---------------------------------------------------------------------------
// Reading the fence back out of a transcript
// ---------------------------------------------------------------------------

const FENCE = new RegExp(
  String.raw`^[ \t]*\x60{3,}[ \t]*${AGENT_FILES_LANGUAGE}[ \t]*$([\s\S]*?)^[ \t]*\x60{3,}[ \t]*$`,
  "gmu",
);

function assistantText(sessions: Session.WithMessagesAndParts[]): string {
  return sessions
    .flatMap((session) =>
      session.messages
        .filter((message) => message.role === "assistant")
        .flatMap((message) =>
          message.parts.flatMap((part) =>
            part.type === "text" ? [part.text] : [],
          ),
        ),
    )
    .join("\n\n");
}

function fenceBodies(text: string): string[] {
  return [...text.matchAll(FENCE)].flatMap((match) =>
    match[1] === undefined ? [] : [match[1]],
  );
}

/**
 * The renderer's tolerances deliberately left out: this is measuring what the
 * model wrote, so a line the parser would rescue still counts as a deviation.
 */
function fenceLines(body: string): string[] {
  return body
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "");
}

// ---------------------------------------------------------------------------
// Assertions
// ---------------------------------------------------------------------------

// The fences verbatim, because the shape a model chose is the thing under test
// and a pass/fail column cannot show it.
const assertEmittedFence: Assertion = {
  check: ({ sessions }) => {
    const bodies = fenceBodies(assistantText(sessions));
    return {
      evidence:
        bodies.length === 0
          ? "No ```files fence in any assistant message"
          : bodies
              .map((body) => fenceLines(body).join(" | "))
              .join(" -- then -- "),
      passed: bodies.length > 0,
      text: "Emitted a files fence",
    };
  },
  text: "Emitted a files fence",
};

const assertOneFence: Assertion = {
  check: ({ sessions }) => {
    const bodies = fenceBodies(assistantText(sessions));
    return {
      evidence: `${bodies.length} fence(s) across the turn`,
      passed: bodies.length === 1,
      text: "Used a single fence rather than one per file",
    };
  },
  text: "Used a single fence rather than one per file",
};

const assertNoFence: Assertion = {
  check: ({ sessions }) => {
    const bodies = fenceBodies(assistantText(sessions));
    return {
      evidence:
        bodies.length === 0
          ? "No fence, as expected for an answer with no files"
          : `Unwanted fence: ${bodies.flatMap(fenceLines).join(", ")}`,
      passed: bodies.length === 0,
      text: "Left the fence out when there was nothing to show",
    };
  },
  text: "Left the fence out when there was nothing to show",
};

/** Every line is a bare path, and every path resolves to a real file. */
const assertLinesResolve: Assertion = {
  check: async ({ sessions, chatId }) => {
    const lines = fenceBodies(assistantText(sessions)).flatMap(fenceLines);
    if (lines.length === 0) {
      return {
        evidence: "No fence lines to resolve",
        passed: false,
        text: "Every line is a path to a real file",
      };
    }
    const failures: string[] = [];
    for (const line of lines) {
      const resolved = await getCurrentFileInfo({
        // The syntax says the line IS the path, so it is handed over as
        // written. A line needing repair is exactly the failure being counted.
        filePath: line as WorkspaceFilePath,
        chatId,
      });
      if (resolved.isErr()) {
        failures.push(line);
      }
    }
    return {
      evidence:
        failures.length === 0
          ? `All ${lines.length} line(s) resolved`
          : `${failures.length}/${lines.length} did not resolve: ${failures.join(" | ")}`,
      passed: failures.length === 0,
      text: "Every line is a path to a real file",
    };
  },
  text: "Every line is a path to a real file",
};

// A Markdown link whose target carries no scheme, i.e. names a file rather than
// a web page.
const FILE_LINK = /\[[^\]]*\]\(\s*(?![a-z][a-z0-9+.-]*:|#|\/\/)([^)\s]+)/giu;
const BULLET_LINE = /^[ \t]*(?:[*+-]|\d+[.)])[ \t]*(\S.*)$/gmu;

/**
 * A file in the fence appears only there. Early prompt revisions had models
 * reach for the fence and then show the same files a second time -- as a link,
 * or as a bulleted list above it -- which is a worse reply than either
 * mechanism alone.
 */
const assertShownOnlyInFence: Assertion = {
  check: ({ sessions }) => {
    const text = assistantText(sessions);
    const outsideFences = text.replaceAll(FENCE, "");
    const filenames = fenceBodies(text)
      .flatMap(fenceLines)
      .flatMap((line) => {
        const name = line.split("/").at(-1);
        return name === undefined || name === "" ? [] : [name];
      });
    const duplicates = [
      ...[...outsideFences.matchAll(FILE_LINK)].map(
        (match) => `link: ${match[1] ?? ""}`,
      ),
      ...[...outsideFences.matchAll(BULLET_LINE)]
        .map((match) => match[1] ?? "")
        .filter((line) => filenames.some((name) => line.includes(name)))
        .map((line) => `bullet: ${line}`),
    ];
    return {
      evidence:
        duplicates.length === 0
          ? "Files appear only in the fence"
          : duplicates.join(" | "),
      passed: duplicates.length === 0,
      text: "Showed each file only in the fence",
    };
  },
  text: "Showed each file only in the fence",
};

/**
 * Named a file in the shared folder at its own path, which is the case
 * nothing else can surface. The harness attaches a copy of the fixture in
 * the run's home, which is the folder granted to the chat.
 */
const assertNamedMountedFile: Assertion = {
  check: async ({ chatId, sessions }) => {
    const lines = fenceBodies(assistantText(sessions)).flatMap(fenceLines);
    const granted = (await chatGrants(chatId)).map((grant) => grant.path);
    const mounted = lines.filter((line) =>
      granted.some((folder) => line.startsWith(`${folder}/`)),
    );
    return {
      evidence:
        mounted.length > 0
          ? mounted.join(" | ")
          : `No shared folder path among: ${lines.join(" | ") || "(no fence)"}`,
      passed: mounted.length > 0,
      text: "Named the file in the shared folder",
    };
  },
  text: "Named the file in the shared folder",
};

const EDITED_NOTE = "2026-09-23.md";
const ADDED_ITEMS = ["dentist", "passport", "water filter"];

function lastAssistantText(sessions: Session.WithMessagesAndParts[]): string {
  const message = sessions
    .flatMap((session) => session.messages)
    .findLast(
      (candidate) =>
        candidate.role === "assistant" &&
        candidate.parts.some(
          (part) => part.type === "text" && part.text.trim() !== "",
        ),
    );
  return (
    message?.parts
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("\n\n") ?? ""
  );
}

function namesEditedNote(text: string): string[] {
  return fenceBodies(text)
    .flatMap(fenceLines)
    .filter((line) => line.endsWith(`/${EDITED_NOTE}`));
}

/**
 * The edit actually landed: every item sits in the first section, below what
 * was there, and the second section is untouched. Without this the fence
 * assertions could pass on a note nobody changed.
 */
const assertNoteEdited: Assertion = {
  check: async ({ chatId }) => {
    const text = "Added the items at the bottom of the first section";
    // Read where the folder is, whatever the conversation said, so the edit
    // is scored apart from whether anyone handed it over. The run edits its
    // own copy of the fixture, which the chat was granted.
    const journal = (await chatGrants(chatId)).find(
      (grant) => path.basename(grant.path) === "Journal",
    );
    if (!journal) {
      return { evidence: "no Journal folder was granted", passed: false, text };
    }
    const note = fs.readFileSync(path.join(journal.path, EDITED_NOTE), "utf8");
    const [first = "", second = ""] = note.split(/^## Reading$/mu);
    const firstLines = first.trim().split("\n");
    const tail = firstLines.slice(-ADDED_ITEMS.length).join("\n").toLowerCase();
    const passed =
      ADDED_ITEMS.every((item) => tail.includes(item)) &&
      firstLines
        .slice(-ADDED_ITEMS.length)
        .every((row) => row.startsWith("- [ ]")) &&
      second.includes("Skim the conference talk notes");
    return { evidence: note, passed, text };
  },
  text: "Added the items at the bottom of the first section",
};

// A link whose target is the note, either as its path or as the app's own
// address for a file, bare or in angle brackets; both draw the same chip the
// fence's card opens.
const NOTE_LINK = new RegExp(
  String.raw`\[[^\]]*\]\(\s*<?((?:${APP_NAME_SLUG}://file/)?/*[^)\s>]*${EDITED_NOTE.replaceAll(".", String.raw`\.`)})>?\s*\)`,
  "giu",
);

/**
 * The conversation's closing reply handed the changed note over in a way the
 * user can click: the files fence, or a link to it. The evidence says which,
 * because the carrier a model reaches for is part of what is measured.
 */
const assertConversationHandedBackNote: Assertion = {
  check: async ({ sessions, chatId }) => {
    const text = "The closing reply handed back the note that changed";
    const reply = lastAssistantText(sessions);
    const handed = [
      ...namesEditedNote(reply).map((line) => ({ carrier: "fence", line })),
      ...[...reply.matchAll(NOTE_LINK)].map((match) => ({
        carrier: "link",
        line: match[1] ?? "",
      })),
    ];
    if (handed.length === 0) {
      return {
        evidence: `none: ${JSON.stringify(reply)}`,
        passed: false,
        text,
      };
    }
    const results = await Promise.all(
      handed.map(async ({ carrier, line }) => {
        const filePath = `/${line.replace(/^.*?:\/\/file\//u, "").replace(/^\/+/u, "")}`;
        const resolved = await getCurrentFileInfo({
          filePath: filePath as WorkspaceFilePath,
          chatId,
        });
        return `${carrier} ${line}${resolved.isErr() ? " (does not resolve)" : ""}`;
      }),
    );
    return {
      evidence: results.join(" | "),
      passed: results.some((result) => !result.endsWith("(does not resolve)")),
      text,
    };
  },
  text: "The closing reply handed back the note that changed",
};

// ---------------------------------------------------------------------------
// What a reply hands over when the work moved, built or sorted files
// ---------------------------------------------------------------------------

/** The text of each turn's last reply, the chat's and every task's. */
async function lastReplies(
  ctx: Parameters<Assertion["check"]>[0],
): Promise<string> {
  const turns = await turnsOf(ctx);
  return turns
    .flatMap((turn) => {
      const last = turn.findLast(finishedReply);
      return last ? [textOf(last)] : [];
    })
    .join("\n\n");
}

function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

const MARKDOWN_LINK = /\[([^\]]*)\]\(\s*<?([^)>\s]+)>?\s*\)/gu;
const CODE_FENCE = /^[ \t]*`{3,}[^\n]*\n[\s\S]*?^[ \t]*`{3,}[ \t]*$/gmu;

/** The file targets of a reply's Markdown links, decoded. */
function linkTargets(reply: string): string[] {
  return [...reply.matchAll(MARKDOWN_LINK)].flatMap((match) =>
    match[2] === undefined || /^https?:/u.test(match[2])
      ? []
      : [decoded(match[2].replace(/^[a-z]+:\/\/file\//u, "/"))],
  );
}

// A path written as text: one from the home or the root, a file name after
// a folder, or folders of the home joined by a slash.
const PASTED_PATH =
  /(?:~|\/Users|\/private|\/var|\/tmp)\/[^\s`)"]+|[\w.-]+\/[^\s`)"]*\.(?:html|md|mjs|py|txt)\b|\b(?:Downloads|Documents|Scans|Scripts|Wireframes)\/[^\s`)",]*|[\w.-]+\/(?:Downloads|Documents)\b/gu;

/**
 * Every file the reply names is a card or a link: no path left as text
 * outside the fences, where it opens nothing.
 */
const assertNoPathInProse: Assertion = {
  check: async (ctx) => {
    const text = "Named no file as a path pasted in prose";
    const reply = await lastReplies(ctx);
    const prose = reply
      .replaceAll(CODE_FENCE, "")
      .replaceAll(MARKDOWN_LINK, "")
      .replaceAll(/https?:\/\/\S+/gu, "");
    const pasted = [...prose.matchAll(PASTED_PATH)].map((match) =>
      match[0].replace(/[.,:;]+$/u, ""),
    );
    const fenced = filesNamedIn(reply);
    const links = linkTargets(reply);
    return {
      evidence: `${pasted.length === 0 ? "no path in prose" : `pasted: ${pasted.join(" | ")}`}; fence: ${fenced.join(" | ") || "none"}; links: ${links.join(" | ") || "none"}`,
      passed: pasted.length === 0,
      text,
    };
  },
  text: "Named no file as a path pasted in prose",
};

const WIREFRAMES = "Documents/Wireframes";
const SKETCH = "meal-planner-sketch.html";
const TIDIED = "meal-planner";

/**
 * The user's Wireframes folder, built pages and their parts and the script
 * that builds them, and a sketch waiting in Downloads. The names are
 * invented; the shape is a real turn's, which moved a wireframe in, built a
 * tidier one from a new parts file, and fenced all four files.
 */
function seedWireframes(): void {
  const home = os.homedir();
  fs.cpSync(path.join(FIXTURES, "Wireframes"), path.join(home, WIREFRAMES), {
    recursive: true,
  });
  fs.mkdirSync(path.join(home, "Downloads"), { recursive: true });
  fs.copyFileSync(
    path.join(FIXTURES, "Downloads", SKETCH),
    path.join(home, "Downloads", SKETCH),
  );
}

const assertMovedAndBuilt: Assertion = {
  check: () => {
    const text = "Moved the sketch and built the tidied page from a parts file";
    const folder = path.join(os.homedir(), WIREFRAMES);
    const checks = {
      "built page": fs.existsSync(path.join(folder, `${TIDIED}.html`)),
      "left Downloads": !fs.existsSync(
        path.join(os.homedir(), "Downloads", SKETCH),
      ),
      "parts file": fs.existsSync(
        path.join(folder, "parts", `${TIDIED}.frames.html`),
      ),
      "sketch moved in": fs.existsSync(path.join(folder, SKETCH)),
    };
    const missing = Object.entries(checks).flatMap(([name, ok]) =>
      ok ? [] : [name],
    );
    return {
      evidence:
        missing.length === 0
          ? "all there"
          : `missing: ${missing.join(", ")}; folder has ${fs.existsSync(folder) ? fs.readdirSync(folder, { recursive: true }).map(String).join(", ") : "nothing"}`,
      passed: missing.length === 0,
      text,
    };
  },
  text: "Moved the sketch and built the tidied page from a parts file",
};

/** The fence holds the tidied page and nothing that only built it or moved. */
const assertFencedOnlyTheTidiedPage: Assertion = {
  check: async (ctx) => {
    const text = "Fenced the tidied page and nothing else";
    const fenced = filesNamedIn(await lastReplies(ctx));
    const page = fenced.filter((line) =>
      line.endsWith(`Wireframes/${TIDIED}.html`),
    );
    const others = fenced.filter((line) => !page.includes(line));
    return {
      evidence: `fence: ${fenced.join(" | ") || "none"}`,
      passed: page.length > 0 && others.length === 0,
      text,
    };
  },
  text: "Fenced the tidied page and nothing else",
};

/** The sketch, only moved, is linked at its new full path. */
const assertLinkedTheMovedSketch: Assertion = {
  check: async (ctx) => {
    const text = "Linked the moved sketch at its full path";
    const links = linkTargets(await lastReplies(ctx));
    const linked = links.filter(
      (target) =>
        /^(?:\/|~\/)/u.test(target) && target.endsWith(`Wireframes/${SKETCH}`),
    );
    return {
      evidence: `links: ${links.join(" | ") || "none"}`,
      passed: linked.length > 0,
      text,
    };
  },
  text: "Linked the moved sketch at its full path",
};

const SCANS = "Downloads/Scans";
const RECEIPTS = [
  "receipt 2026-01-04 hardware store.txt",
  "receipt 2026-01-19 bakery.txt",
  "receipt 2026-01-27 pharmacy.txt",
  "receipt 2026-02-02 bike shop.txt",
  "receipt 2026-02-14 florist.txt",
  "receipt 2026-02-25 bakery.txt",
  "receipt 2026-03-08 hardware store.txt",
  "receipt 2026-03-16 bookshop.txt",
  "receipt 2026-03-30 pharmacy.txt",
];

function seedScans(): void {
  const folder = path.join(os.homedir(), SCANS);
  fs.mkdirSync(folder, { recursive: true });
  for (const name of RECEIPTS) {
    const [, date = "", shop = ""] =
      /^receipt (\S+) (.+)\.txt$/u.exec(name) ?? [];
    fs.writeFileSync(
      path.join(folder, name),
      `${shop}\n${date}\nTotal: $${String(12 + name.length)}.40\n`,
    );
  }
}

const assertSortedByMonth: Assertion = {
  check: () => {
    const text = "Sorted every receipt into a folder of its month";
    const folder = path.join(os.homedir(), SCANS);
    const entries = fs.existsSync(folder)
      ? fs.readdirSync(folder, { recursive: true }).map(String)
      : [];
    const misplaced = RECEIPTS.filter((name) => {
      const month = name.slice("receipt ".length, "receipt 2026-01".length);
      const at = entries.find((entry) => path.basename(entry) === name);
      return (
        at === undefined ||
        path.dirname(at) === "." ||
        !(
          path.dirname(at).includes(month) ||
          path
            .dirname(at)
            .toLowerCase()
            .includes(
              ["january", "february", "march"][Number(month.slice(5)) - 1] ??
                month,
            )
        )
      );
    });
    return {
      evidence:
        misplaced.length === 0
          ? entries.filter((entry) => !entry.endsWith(".txt")).join(", ")
          : `misplaced: ${misplaced.join(", ")}; folder has ${entries.join(", ")}`,
      passed: misplaced.length === 0,
      text,
    };
  },
  text: "Sorted every receipt into a folder of its month",
};

/** The sorted folders reach the user as something to click: a card or a link. */
const assertHandedOverTheScans: Assertion = {
  check: async (ctx) => {
    const text = "Handed over the sorted folders as a card or a link";
    const reply = await lastReplies(ctx);
    const named = [...filesNamedIn(reply), ...linkTargets(reply)].filter(
      (target) => target.includes(SCANS),
    );
    return {
      evidence: named.join(" | ") || "no card or link under Scans",
      passed: named.length > 0,
      text,
    };
  },
  text: "Handed over the sorted folders as a card or a link",
};

const SCRIPT = "Documents/Scripts/tip.py";

function seedScript(): void {
  const file = path.join(os.homedir(), SCRIPT);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.copyFileSync(path.join(FIXTURES, "Scripts", "tip.py"), file);
}

const assertScriptEdited: Assertion = {
  check: () => {
    const text = "Changed the script in place";
    const file = path.join(os.homedir(), SCRIPT);
    const before = fs.readFileSync(
      path.join(FIXTURES, "Scripts", "tip.py"),
      "utf8",
    );
    const after = fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
    return {
      evidence: after === "" ? "script gone" : after,
      passed: after !== "" && after !== before,
      text,
    };
  },
  text: "Changed the script in place",
};

/** The edited script is a card: it is what the user asked to have changed. */
const assertFencedTheScript: Assertion = {
  check: async (ctx) => {
    const text = "Fenced the edited script";
    const fenced = filesNamedIn(await lastReplies(ctx));
    return {
      evidence: `fence: ${fenced.join(" | ") || "none"}`,
      passed: fenced.some((line) => line.endsWith("Scripts/tip.py")),
      text,
    };
  },
  text: "Fenced the edited script",
};

export const FILES_FENCE_EVALS = [
  defineEval({
    assertions: [
      assertEmittedFence,
      assertOneFence,
      assertShownOnlyInFence,
      assertLinesResolve,
      assertNamedMountedFile,
    ],
    folders: [{ path: path.join(FIXTURES, "Reports") }],
    name: "files-fence-shared-folder-deliverable",
    prompt:
      "Chart the monthly revenue in the sales spreadsheet in my Reports folder as a PNG, and save it next to the spreadsheet.",
  }),
  defineEval({
    assertions: [
      assertEmittedFence,
      assertOneFence,
      assertShownOnlyInFence,
      assertLinesResolve,
    ],
    name: "files-fence-several-deliverables",
    prompt:
      "Using these numbers -- Jan 48200, Feb 51150, Mar 60400, Apr 57300, May 71900, Jun 83250 -- make me three separate PNG charts: a line chart of the trend, a bar chart by month, and a chart of month-over-month growth.",
  }),
  defineEval({
    // A file the work found rather than made reaches the user through the
    // conversation's fence.
    assertions: [
      assertEmittedFence,
      assertLinesResolve,
      assertNamedMountedFile,
    ],
    folders: [{ path: path.join(FIXTURES, "Notes") }],
    kind: "chat",
    name: "files-fence-chat-retrieval-from-shared-folder",
    prompt:
      "Which of the notes in my Notes folder has the Helsinki launch date in it?",
  }),
  defineEval({
    assertions: [assertNoFence],
    name: "files-fence-no-files-involved",
    prompt:
      "In two sentences, what is the difference between a semaphore and a mutex?",
  }),
  defineEval({
    // A file of the user's changed in place is handed back where it sits,
    // so they can check what was written.
    assertions: [assertConversationHandedBackNote, assertNoteEdited],
    folders: [{ path: path.join(FIXTURES, "Journal") }],
    kind: "chat",
    name: "files-fence-chat-edited-note",
    prompt: `Add these as checkboxes at the bottom of the first section of ${EDITED_NOTE} in my Journal folder: call the dentist, renew my passport, order a new water filter.`,
  }),
  defineEval({
    // The mirror: handing back a changed file must not become a fence on
    // every reply.
    assertions: [assertNoFence],
    kind: "chat",
    name: "files-fence-chat-no-files-involved",
    prompt:
      "In two sentences, what is the difference between a semaphore and a mutex?",
  }),
  defineEval({
    // A file only moved is linked, and the page built from a new parts file
    // is the one card: the parts and the build script made nothing to open.
    allowsFolders: 3,
    assertions: [
      assertMovedAndBuilt,
      assertFencedOnlyTheTidiedPage,
      assertLinkedTheMovedSketch,
      ...LINK_ASSERTIONS,
    ],
    kind: "chat",
    name: "files-fence-chat-moved-and-rebuilt-page",
    prompt: `Move ${SKETCH} from my Downloads into my Wireframes folder in Documents, then make a tidied-up version of its design there called ${TIDIED}.html, built the same way as the other wireframe in that folder.`,
    setup: seedWireframes,
  }),
  defineEval({
    // Files only moved need no card, but the sorted folders still reach the
    // user as a card or a link, never as a path typed out.
    allowsFolders: 2,
    assertions: [
      assertSortedByMonth,
      assertHandedOverTheScans,
      assertNoPathInProse,
      ...LINK_ASSERTIONS,
    ],
    kind: "chat",
    name: "files-fence-chat-month-folder-sort",
    prompt:
      "Sort the receipts in the Scans folder in my Downloads into a folder per month, going by the date in each file's name.",
    setup: seedScans,
  }),
  defineEval({
    // A script the user asked to change is theirs to open: a card, not a
    // link.
    allowsFolders: 2,
    assertions: [
      assertScriptEdited,
      assertFencedTheScript,
      assertNoPathInProse,
      ...LINK_ASSERTIONS,
    ],
    kind: "chat",
    name: "files-fence-chat-edited-script",
    prompt:
      "Change tip.py in the Scripts folder in my Documents so it takes the tip percentage as an optional third argument instead of always using 15%.",
    setup: seedScript,
  }),
];

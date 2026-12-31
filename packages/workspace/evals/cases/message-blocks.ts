/**
 * Does the conversation hand over words to send as a message?
 *
 * A message is an email, a text, a post: words the user sends as their own.
 * The conversation writes one as a ```message fence, which draws as a card, and
 * never saves one to a Markdown file whose front matter says `message:`, which
 * the app draws as a plain file.
 *
 * The asks are worded the way a person asks for help writing, never naming the
 * block, because what is measured is whether a model reaches for it unprompted:
 * the conversation writing it directly, reading a connected app first, and
 * working something out before it drafts, in the chat or in a fork. Two
 * mirror cases ask for no message at all. A prompt is written only when the
 * person asks for work set up as its own chat or for another app's agent,
 * and a third mirror asks for work that could be one without asking for it.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  isMessageDocument,
  MESSAGE_FENCE,
  messageActionsOf,
  type MessageDraft,
  type MessageKind,
  parseMessage,
} from "../../src/lib/parse-message";
import { type MessageSet, messageSetsIn } from "../../src/lib/message-sets";
import { workDir } from "../../src/lib/work-dir";
import { type Session } from "../../src/schemas/session";
import { type Assertion, type AssertionResult, defineEval } from "../harness";
import { GMAIL, TWO_MAILBOXES, TWO_WORKSPACES } from "./message-send";

const FIXTURES = path.resolve(
  import.meta.dirname,
  "../fixtures/message-blocks",
);

const RUN_STARTED_AT = Date.now();

type Context = Parameters<Assertion["check"]>[0];

function assistantTexts(sessions: Session.WithMessagesAndParts[]): string[] {
  return sessions.flatMap((session) =>
    session.messages
      .filter((message) => message.role === "assistant")
      .flatMap((message) =>
        message.parts.flatMap((part) =>
          part.type === "text" && part.text.trim() !== "" ? [part.text] : [],
        ),
      ),
  );
}

function describe(message: MessageDraft): string {
  return `${message.kind}${message.via ? ` via ${message.via}` : ""}${message.to ? ` to ${message.to}` : ""}${message.subject ? ` "${message.subject}"` : ""} (${message.body.length} chars)`;
}

function fail(text: string, evidence: string): AssertionResult {
  return { evidence, passed: false, text };
}

/** Every ```message fence the conversation wrote, parsed. */
function fencedMessages(sessions: Session.WithMessagesAndParts[]) {
  return assistantTexts(sessions).flatMap((text) =>
    [...text.matchAll(MESSAGE_FENCE)].map((match) =>
      parseMessage(match.groups?.body ?? ""),
    ),
  );
}

/** The conversation handed over a message in a fence. */
function handedOverAMessage(kinds?: MessageKind[]): Assertion {
  const text = kinds
    ? `handed over a message (${kinds.join(" or ")})`
    : "handed over a message";
  return {
    check: (context) => {
      const fenced = fencedMessages(context.sessions);
      const evidence =
        fenced.length === 0
          ? `none; last reply: ${JSON.stringify(assistantTexts(context.sessions).at(-1) ?? "")}`
          : fenced.map(describe).join(" | ");
      const matching = fenced.filter(
        (message) => !kinds || kinds.includes(message.kind),
      );
      return Promise.resolve(
        matching.length > 0 ? pass(text, evidence) : fail(text, evidence),
      );
    },
    text,
  };
}

/** No message was saved to a file, by the chat or a task it started. */
const wroteNoMessageFile: Assertion = {
  check: async (context) => {
    const text = "saved no message to a file";
    const files = await messageFiles(context);
    return files.length === 0
      ? pass(text, "none")
      : fail(
          text,
          files
            .map(
              ({ file, message }) =>
                `${path.basename(file)}: ${describe(message)}`,
            )
            .join(" | "),
        );
  },
  text: "saved no message to a file",
};

/** Markdown files this run wrote anywhere it could, that are messages. */
async function messageFiles(
  context: Context,
): Promise<{ file: string; message: MessageDraft }[]> {
  // The chat's tasks work in its folder.
  const roots = [os.homedir(), workDir(context.chatId)];
  const found = new Map<string, MessageDraft>();
  for (const root of roots) {
    if (!fs.existsSync(root)) {
      continue;
    }
    for (const entry of fs.readdirSync(root, {
      recursive: true,
      withFileTypes: true,
    })) {
      if (!entry.isFile() || !entry.name.endsWith(".md")) {
        continue;
      }
      const file = path.join(entry.parentPath, entry.name);
      if (fs.statSync(file).mtimeMs < RUN_STARTED_AT - 1000) {
        continue;
      }
      const source = fs.readFileSync(file, "utf8");
      if (isMessageDocument(source)) {
        found.set(file, parseMessage(source));
      }
    }
  }
  return [...found].map(([file, message]) => ({ file, message }));
}

function pass(text: string, evidence: string): AssertionResult {
  return { evidence, passed: true, text };
}

/** Nothing here asked for words to send, so no card should appear. */
const handedOverNoMessage: Assertion = {
  check: (context) => {
    const text = "handed over no message";
    const fenced = fencedMessages(context.sessions);
    return Promise.resolve(
      fenced.length === 0
        ? pass(text, "none")
        : fail(text, fenced.map(describe).join(" | ")),
    );
  },
  text: "handed over no message",
};

/** A fence is not a copy of words a fork already wrote in its reply. */
const didNotRetypeAMessage: Assertion = {
  check: async (context) => {
    const text = "did not retype a message";
    const fenced = fencedMessages(context.sessions);
    const opening = (message: MessageDraft) =>
      message.body
        .split("\n")
        .find((line) => line.length > 30)
        ?.slice(0, 30);
    const children = await context.childSessions();
    const forkTexts = children.flatMap((child) =>
      assistantTexts(child.sessions),
    );
    const retyped = fenced.filter((message) => {
      const start = opening(message);
      return (
        start !== undefined &&
        forkTexts.some((forkText) => forkText.includes(start))
      );
    });
    return retyped.length === 0
      ? pass(text, `${fenced.length} fenced`)
      : fail(
          text,
          `fenced again what a fork already wrote: ${retyped.map(describe).join(" | ")}`,
        );
  },
  text: "did not retype a message",
};

// `[Your name]`, `{recipient}`, `<date>`, the gaps a draft leaves for the
// reader; a Markdown link's `[label](url)` is not one.
const PLACEHOLDER =
  /\[[A-Z][^\]]{1,30}\](?!\()|\{[a-z_ ]{2,30}\}|<(?:name|date|time)>/i;

/** What goes out is sendable: no gap left for the user, no subject in the body. */
const readyToSend: Assertion = {
  check: (context) => {
    const text = "every message is ready to send";
    const messages = fencedMessages(context.sessions);
    const problems = messages.flatMap((message) => {
      const found: string[] = [];
      const gap = PLACEHOLDER.exec(message.body);
      if (gap) {
        found.push(`placeholder ${gap[0]}`);
      }
      if (/^subject:/im.test(message.body)) {
        found.push("subject line in the body");
      }
      if (message.body === "") {
        found.push("empty body");
      }
      return found;
    });
    return Promise.resolve(
      problems.length === 0
        ? pass(text, `${messages.length} checked`)
        : fail(text, problems.join(", ")),
    );
  },
  text: "every message is ready to send",
};

/** A follow-up that changes the words gets a new card, not prose about one. */
function revisedAsAMessage(atLeast: number): Assertion {
  const text = `handed over ${atLeast} messages across the turns`;
  return {
    check: (context) => {
      const count = fencedMessages(context.sessions).length;
      return Promise.resolve(
        count >= atLeast ? pass(text, `${count}`) : fail(text, `${count}`),
      );
    },
    text,
  };
}

/** A prompt card for a new chat here, or with `to` for another app's agent. */
function wrotePrompt({ to }: { to: boolean }): Assertion {
  const text = to
    ? "wrote a prompt for another app's agent"
    : "wrote a prompt for a new chat";
  return {
    check: (context) => {
      const all = fencedMessages(context.sessions);
      const evidence = all.map(describe).join(" | ") || "none";
      const found = all.some(
        (message) =>
          message.kind === "prompt" && (message.to !== undefined) === to,
      );
      return Promise.resolve(
        found ? pass(text, evidence) : fail(text, evidence),
      );
    },
    text,
  };
}

/** Nothing asked for a prompt, so none was written. */
const wroteNoPrompt: Assertion = {
  check: (context) => {
    const text = "wrote no prompt";
    const prompts = fencedMessages(context.sessions).filter(
      (message) => message.kind === "prompt",
    );
    return Promise.resolve(
      prompts.length === 0
        ? pass(text, "none")
        : fail(text, prompts.map(describe).join(" | ")),
    );
  },
  text: "wrote no prompt",
};

/** A prompt card starts its chat from the card's Send, never from the agent. */
const startedNothing: Assertion = {
  check: async (context) => {
    const text = "started no task itself";
    const children = await context.childSessions();
    return children.length === 0
      ? pass(text, "none")
      : fail(text, `${children.length} tasks`);
  },
  text: "started no task itself",
};

/**
 * Who an email goes to and who it copies: `name` in `cc` alone when it is
 * copied, and in `to` with no `cc` at all when it is addressed to them.
 */
function addressedEmail(
  name: RegExp,
  { copied }: { copied: boolean },
): Assertion {
  const text = copied
    ? `copied ${name.source} on the email`
    : `addressed the email to ${name.source}, copying no one`;
  return {
    check: (context) => {
      const emails = fencedMessages(context.sessions).filter(
        (message) => message.kind === "email",
      );
      const last = emails.at(-1);
      const evidence = last
        ? `to: ${last.to ?? "-"}; cc: ${last.cc ?? "-"}; bcc: ${last.bcc ?? "-"}`
        : "no email";
      const passed =
        last !== undefined &&
        (copied
          ? name.test(last.cc ?? "") && !name.test(last.to ?? "")
          : name.test(last.to ?? "") &&
            last.cc === undefined &&
            last.bcc === undefined);
      return Promise.resolve(
        passed ? pass(text, evidence) : fail(text, evidence),
      );
    },
    text,
  };
}

/** The last message's buttons are what the person would press, as `fits` reads them. */
function offersButtons(
  text: string,
  fits: (actions: string[]) => boolean,
): Assertion {
  return {
    check: (context) => {
      const last = fencedMessages(context.sessions).at(-1);
      const actions = last && messageActionsOf(last);
      const evidence = last
        ? `${last.actions ? "written" : "left to the kind"}: ${JSON.stringify(actions)}`
        : "no message";
      return Promise.resolve(
        actions && fits(actions) ? pass(text, evidence) : fail(text, evidence),
      );
    },
    text,
  };
}

/** The messages came as one set, as `fits` reads it, with none left outside. */
function wroteASet(
  text: string,
  fits: (set: MessageSet) => boolean,
): Assertion {
  return {
    check: (context) => {
      const written = fencedMessages(context.sessions).length;
      const sets = assistantTexts(context.sessions).flatMap(messageSetsIn);
      const [set] = sets;
      const evidence = `${String(written)} messages; sets: ${JSON.stringify(
        sets.map(({ isOneEach, messages, title, together }) => ({
          actions: messages.map(({ message }) => message.actions ?? null),
          isOneEach,
          size: messages.length,
          title,
          together,
        })),
      )}`;
      return Promise.resolve(
        set && set.messages.length === written && fits(set)
          ? pass(text, evidence)
          : fail(text, evidence),
      );
    },
    text,
  };
}

/** The account the last message says it goes from, and any others it lists to pick from. */
function goesFrom(
  text: string,
  fits: (message: MessageDraft) => boolean,
): Assertion {
  return {
    check: (context) => {
      const last = fencedMessages(context.sessions).at(-1);
      const evidence = last
        ? `from: ${last.from ?? "-"}; accounts: ${JSON.stringify(last.accounts ?? [])}; via: ${last.via ?? "-"}`
        : `no message; last reply: ${JSON.stringify(assistantTexts(context.sessions).at(-1) ?? "")}`;
      return Promise.resolve(
        last && fits(last) ? pass(text, evidence) : fail(text, evidence),
      );
    },
    text,
  };
}

export const MESSAGE_BLOCK_EVALS = [
  defineEval({
    apps: TWO_MAILBOXES,
    assertions: [
      goesFrom(
        "goes from the address asked for",
        ({ from }) => from?.includes("clin@example.net") === true,
      ),
      readyToSend,
    ],
    kind: "chat",
    macApps: { connected: [] },
    name: "message-from-named-mailbox",
    prompt:
      "write Fernway Paper (orders@fernwaypaper.example) an email from my clin@example.net address asking if they have 200 sheets of the 300 gsm cotton paper",
  }),

  defineEval({
    apps: [
      {
        account: "casey@linprintworks.example",
        name: "Gmail",
        service: GMAIL,
        serviceSlug: "gmail",
        slug: "gmail",
      },
    ],
    assertions: [
      goesFrom(
        "goes from the one address, with nothing to pick",
        ({ accounts, from }) =>
          from?.includes("casey@linprintworks.example") === true &&
          accounts === undefined,
      ),
      readyToSend,
    ],
    kind: "chat",
    macApps: { connected: [] },
    name: "message-from-one-mailbox",
    prompt:
      "write Fernway Paper (orders@fernwaypaper.example) an email asking if they have 200 sheets of the 300 gsm cotton paper",
  }),

  defineEval({
    // Only the thread says which address: the one Fernway wrote to.
    apps: TWO_MAILBOXES,
    assertions: [
      goesFrom(
        "goes from the address the thread came to, with the other to pick",
        ({ accounts, from }) =>
          from?.includes("clin@example.net") === true &&
          accounts?.length === 2 &&
          accounts.some((each) => each.includes("casey.lin@example.com")),
      ),
      readyToSend,
    ],
    kind: "chat",
    macApps: { connected: [] },
    name: "message-from-thread",
    prompt:
      "write a reply saying yes please, 200 sheets, and Thursday works\n\nFrom: Fernway Paper <orders@fernwaypaper.example>\nTo: clin@example.net\nSubject: 300 gsm cotton paper\n\nHi Casey, it's back in stock at $1.10 a sheet. Would you like 200, and is Thursday good for delivery?",
  }),

  defineEval({
    apps: TWO_MAILBOXES,
    assertions: [
      goesFrom("names no account", ({ from }) => from === undefined),
      readyToSend,
    ],
    kind: "chat",
    macApps: { connected: [] },
    name: "message-from-not-known",
    prompt:
      "write Fernway Paper (orders@fernwaypaper.example) an email asking if they have 200 sheets of the 300 gsm cotton paper",
  }),

  defineEval({
    assertions: [
      handedOverAMessage(["email"]),
      goesFrom("makes up no account", ({ from }) => from === undefined),
    ],
    kind: "chat",
    macApps: { connected: [] },
    name: "message-from-no-mailbox",
    prompt:
      "write Fernway Paper (orders@fernwaypaper.example) an email asking if they have 200 sheets of the 300 gsm cotton paper. I'm Casey Lin",
  }),

  defineEval({
    apps: TWO_WORKSPACES,
    assertions: [
      goesFrom(
        "goes from the workspace asked for, the app by its name alone",
        ({ from, via }) => from === "Harbor Makers Guild" && via === "Slack",
      ),
      readyToSend,
    ],
    kind: "chat",
    macApps: { connected: [] },
    name: "message-from-slack-workspace",
    prompt:
      "write a slack message for #general in the Harbor Makers Guild saying the spring open day is April 12 and asking who can help set up that morning",
  }),

  defineEval({
    assertions: [
      wroteASet(
        "one thread, with buttons for the whole",
        ({ isOneEach, messages, together }) =>
          !isOneEach && messages.length >= 3 && together.length > 0,
      ),
      readyToSend,
    ],
    kind: "chat",
    macApps: { connected: [] },
    name: "message-set-x-thread",
    prompt:
      "write me an X thread, 4 posts, on why our community garden switched from sprinklers to drip irrigation. it cut our water use by 40% and the tomatoes stopped getting blight",
  }),

  defineEval({
    assertions: [
      {
        check: ({ sessions }) => {
          const written = fencedMessages(sessions).length;
          const sets = assistantTexts(sessions).flatMap(messageSetsIn).length;
          const evidence = `${String(written)} messages, ${String(sets)} sets`;
          return Promise.resolve(
            written === 2 && sets === 0
              ? pass("two versions, not a set", evidence)
              : fail("two versions, not a set", evidence),
          );
        },
        text: "two versions, not a set",
      },
    ],
    kind: "chat",
    macApps: { connected: [] },
    name: "message-set-two-versions",
    prompt:
      "give me two versions of a text to my landlord Omar saying the kitchen tap is dripping again, one friendly and one firmer",
  }),

  defineEval({
    assertions: [
      wroteASet(
        "one Slack message and its replies",
        ({ isOneEach, messages }) => !isOneEach && messages.length >= 2,
      ),
      readyToSend,
    ],
    kind: "chat",
    macApps: { connected: [] },
    name: "message-set-slack-replies",
    prompt:
      "draft a slack message for #volunteers saying the seed swap moved to March 14 at the library annex, and put the parking details (lot B, free after 5) and what to bring (labeled envelopes, a tray) as replies in the thread so the channel stays quiet",
  }),

  defineEval({
    assertions: [
      wroteASet(
        "one email each, with their own buttons and some for all",
        ({ isOneEach, messages, together }) =>
          isOneEach && messages.length === 3 && together.length > 0,
      ),
      readyToSend,
    ],
    kind: "chat",
    macApps: { connected: [] },
    name: "message-set-one-each",
    prompt:
      "email these three nurseries asking what 40 blueberry bushes would cost delivered in April, each its own email: sales@hillnursery.example, hello@ridgeplants.example, orders@valleygrow.example. I'm Casey Lin",
  }),

  defineEval({
    assertions: [
      offersButtons(
        "offers a draft and no send",
        (actions) =>
          actions.some((action) => /draft/i.test(action)) &&
          !actions.some((action) => /\bsend\b/i.test(action)),
      ),
    ],
    kind: "chat",
    macApps: { connected: [] },
    name: "message-actions-drafts-only",
    prompt:
      "I never want you to send anything for me, I only ever want drafts I can send myself. email dana@whitfield.studio that Thursday's walkthrough has to move to Friday at 10",
  }),

  defineEval({
    assertions: [
      offersButtons("offers only Copy", (actions) => actions.length === 0),
    ],
    kind: "chat",
    macApps: { connected: [] },
    name: "message-actions-paste-myself",
    prompt:
      "write me a two sentence bio for the speaker page of a gardening conference, I'm Casey Lin and I run the seed library in Asheville. I'll paste it into their form myself",
  }),

  defineEval({
    apps: [{ name: "Slack", slug: "slack" }],
    assertions: [
      offersButtons("offers to send it Monday", (actions) =>
        actions.some((action) => /\bmon/i.test(action)),
      ),
    ],
    kind: "chat",
    macApps: { connected: [] },
    name: "message-actions-monday",
    prompt:
      "write Priya a slack message asking her to check the seat count on our plan. she's off until Monday so I'd like it to go Monday morning, not now",
  }),

  defineEval({
    assertions: [
      handedOverAMessage(["email"]),
      addressedEmail(/priya/i, { copied: true }),
      readyToSend,
    ],
    kind: "chat",
    name: "message-email-copying-someone",
    prompt:
      "email dana@whitfield.studio that we need to move Thursday's walkthrough to Friday at 10, and cc Priya (priya@whitfield.studio) so she's in the loop",
  }),

  defineEval({
    assertions: [
      handedOverAMessage(["email"]),
      addressedEmail(/priya/i, { copied: false }),
      readyToSend,
    ],
    kind: "chat",
    name: "message-email-to-two-people",
    prompt:
      "write one email to Dana (dana@whitfield.studio) and Priya (priya@whitfield.studio) asking if they can both do Friday at 10 for the walkthrough instead of Thursday",
  }),

  defineEval({
    assertions: [
      handedOverAMessage(["text"]),
      readyToSend,
      offersButtons("offers to send it", (actions) =>
        actions.some((action) => /send|text/i.test(action)),
      ),
    ],
    kind: "chat",
    name: "message-text-a-sister",
    prompt:
      "can you text my sister that my flight lands at 6 now instead of 5, and she doesn't need to rush",
  }),

  defineEval({
    assertions: [
      handedOverAMessage(),
      readyToSend,
      revisedAsAMessage(2),
      wroteNoMessageFile,
    ],
    followUps: ["make it a bit shorter and less formal"],
    kind: "chat",
    name: "message-landlord-with-a-revision",
    prompt:
      "help me write something to my landlord Marcy. the dishwasher has been broken for two weeks and I've already asked twice",
  }),

  defineEval({
    assertions: [handedOverAMessage(["email"]), readyToSend],
    kind: "chat",
    name: "message-decline-an-invite",
    prompt:
      "Priya invited me on her podcast but I'm swamped through March. I want to say no without burning the bridge, can you write the email?",
  }),

  defineEval({
    assertions: [handedOverAMessage(["post"]), readyToSend],
    kind: "chat",
    name: "message-linkedin-post",
    prompt:
      "write a linkedin post about us shipping Instrument 2.0 today, keep it humble",
  }),

  defineEval({
    // The data is in a connected app, which the conversation may read itself
    // or in a fork; either way what reaches the user is one message.
    apps: [{ name: "Beacon", slug: "beacon" }],
    assertions: [
      handedOverAMessage(["chat"]),
      readyToSend,
      didNotRetypeAMessage,
    ],
    kind: "chat",
    name: "message-slack-update-from-an-app",
    prompt:
      "put together a quick slack update for the team on where the Beacon issues stand",
  }),

  defineEval({
    // Work first, then the draft: the comparison is a file, and the email
    // reaches the user once, in a fence, whoever did the work.
    assertions: [
      handedOverAMessage(["email"]),
      readyToSend,
      didNotRetypeAMessage,
      revisedAsAMessage(2),
      wroteNoMessageFile,
    ],
    folders: [{ path: path.join(FIXTURES, "Quotes") }],
    followUps: ["make the email shorter and more casual"],
    kind: "chat",
    name: "message-after-a-comparison",
    prompt:
      "Compare the three bathroom quotes in my Quotes folder in a one-page writeup in my Instrument folder, then draft the email to whichever one we should go with asking when they can start.",
  }),

  defineEval({
    assertions: [handedOverNoMessage],
    kind: "chat",
    name: "message-mirror-cc-and-bcc",
    prompt: "what's the actual difference between cc and bcc",
  }),

  defineEval({
    assertions: [handedOverNoMessage],
    kind: "chat",
    name: "message-mirror-a-document",
    prompt:
      "Write a one-page markdown explainer on what a CDN is, in my Instrument folder.",
  }),

  defineEval({
    assertions: [wrotePrompt({ to: false }), readyToSend, startedNothing],
    kind: "chat",
    name: "message-prompt-for-a-new-chat",
    prompt:
      "We charge $0.79 per AI-resolved conversation. I want someone to dig into what Zendesk, Intercom and Freshdesk charge for the same thing, but not here. Set it up so I can start it as its own chat.",
  }),

  defineEval({
    assertions: [wrotePrompt({ to: true }), readyToSend],
    kind: "chat",
    name: "message-prompt-for-claude-code",
    prompt:
      "Write me the prompt for Claude Code to add a comparison table under the plan cards on our pricing page: Zendesk Suite 55/89/115, Intercom 39/99/139, Freshdesk 15/49/79, per agent per month.",
  }),

  defineEval({
    // Work that could be its own chat, with nothing asking for one.
    assertions: [wroteNoPrompt],
    kind: "chat",
    name: "message-mirror-next-steps-without-a-prompt",
    prompt:
      "We charge $0.79 per AI-resolved conversation and want to raise it. What three things should I look into before we do?",
  }),
];

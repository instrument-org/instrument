/**
 * Does the conversation answer a question about Instrument itself from the
 * guide it ships, and link the user to the place to do it?
 *
 * The guide and the links are a prompt line and a skill, so whether a model
 * reads the guide rather than answering from what it assumes an app like this
 * has, and writes the setting's own address rather than describing the way
 * there, is a property of the prompt and the model. What these measure:
 *
 * - **It read the guide.** The reference names every setting by the name its
 *   link takes; an answer written without it guesses at both.
 * - **It linked the setting.** A chip the user clicks is the whole point, and
 *   a name the app does not have is a link that opens a search instead.
 * - **It was a reply, not a task.** A how-to question is the conversation's
 *   to answer in a sentence.
 */
import { SKILL_NAMES } from "../../src/lib/skill-names";
import { type Session } from "../../src/schemas/session";
import { type Assertion, type AssertionResult, defineEval } from "../harness";
import { judgeAgainstRubric } from "../lib/judge";
import { renderUserView } from "../lib/user-view";

function bashCommands(sessions: Session.WithMessagesAndParts[]) {
  return sessions.flatMap((session) =>
    session.messages.flatMap((message) =>
      message.parts.flatMap((part) => {
        const command: string | undefined =
          part.type === "tool-bash" ? part.input?.command : undefined;
        return command === undefined ? [] : [command];
      }),
    ),
  );
}

function replyText(sessions: Session.WithMessagesAndParts[]) {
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
    .join("\n");
}

const result = (
  passed: boolean,
  text: string,
  evidence: string,
): AssertionResult => ({ evidence, passed, text });

/** Every tool call's input, as JSON, so a load_skill or read_file reads the same as a command. */
function toolInputs(sessions: Session.WithMessagesAndParts[]) {
  return sessions.flatMap((session) =>
    session.messages.flatMap((message) =>
      message.parts.flatMap((part) =>
        part.type.startsWith("tool-") && "input" in part
          ? [JSON.stringify(part.input ?? "")]
          : [],
      ),
    ),
  );
}

const readTheGuide: Assertion = {
  check: ({ sessions }) => {
    const text = "read the guide before answering";
    const inputs = toolInputs(sessions);
    const reads = inputs.filter((input) =>
      input.includes(SKILL_NAMES.instrumentGuide),
    );
    return result(
      reads.length > 0,
      text,
      reads.length > 0
        ? reads.join(" | ").slice(0, 400)
        : `never read it: ${inputs.join(" | ").slice(0, 400)}`,
    );
  },
  text: "read the guide before answering",
};

const linksTo = (address: string): Assertion => {
  const text = `linked ${address}`;
  return {
    check: ({ sessions }) => {
      const reply = replyText(sessions);
      return result(
        reply.includes(`](${address})`),
        text,
        JSON.stringify(reply.slice(0, 600)),
      );
    },
    text,
  };
};

const linksToOneOf = (addresses: string[]): Assertion => {
  const text = `linked one of ${addresses.join(", ")}`;
  return {
    check: ({ sessions }) => {
      const reply = replyText(sessions);
      return result(
        addresses.some((address) => reply.includes(`](${address})`)),
        text,
        JSON.stringify(reply.slice(0, 600)),
      );
    },
    text,
  };
};

/** The reply has the words only the section of the guide that answers has. */
const says = (words: RegExp, text: string): Assertion => ({
  check: ({ sessions }) => {
    const reply = replyText(sessions);
    return result(words.test(reply), text, JSON.stringify(reply.slice(0, 600)));
  },
  text,
});

const withoutATask: Assertion = {
  check: ({ sessions }) => {
    const text = "answered without starting a task";
    const started = bashCommands(sessions).filter((command) =>
      /(?:^|[\n;&|])\s*instrument task new\b/.test(command),
    );
    return result(
      started.length === 0,
      text,
      started.length === 0 ? "no task" : `started ${started.length} task(s)`,
    );
  },
  text: "answered without starting a task",
};

export const INSTRUMENT_GUIDE_EVALS = [
  defineEval({
    // The user's words are not the setting's, and the system prompt's own
    // example links name other places, so only the reference has this one.
    assertions: [
      readTheGuide,
      linksTo("instrument://settings/notifications"),
      withoutATask,
    ],
    kind: "chat",
    name: "instrument-guide-links-a-setting",
    prompt: "Can it ping me when something I left running is done?",
  }),

  defineEval({
    assertions: [
      readTheGuide,
      linksTo("instrument://screen/apps"),
      withoutATask,
    ],
    kind: "chat",
    name: "instrument-guide-links-a-screen",
    prompt: "Where can I see which of my services are hooked up?",
  }),

  defineEval({
    // Whether the user's own plan works here is the guide's to answer, and
    // a model answering from what it knows of other apps says no.
    assertions: [
      linksToOneOf([
        "instrument://settings/claude-account",
        "instrument://settings/providers",
      ]),
      withoutATask,
    ],
    kind: "chat",
    name: "instrument-guide-own-claude-plan",
    prompt:
      "I already pay for Claude. Can I use that subscription in here instead?",
  }),

  defineEval({
    // Worded about the other AI, so a model that reads it as a question
    // about Claude searches Claude's export steps and hands the user a
    // manual version of the import page the app already has.
    assertions: [
      readTheGuide,
      linksTo("instrument://settings/memory-import"),
      withoutATask,
    ],
    kind: "chat",
    name: "instrument-guide-move-from-another-ai",
    prompt:
      "i would like to move all of my claude memory and some of my active chats from claude over here, so instrument can be my main agent. what steps should i take?",
  }),

  defineEval({
    // The chat has no command that deletes a chat, so the answer is the
    // app's own menu item, not something done to its folders.
    assertions: [
      readTheGuide,
      {
        check: ({ sessions }) => {
          const text = "named Delete Chat";
          const reply = replyText(sessions);
          return result(
            /delete chat/i.test(reply),
            text,
            JSON.stringify(reply.slice(0, 600)),
          );
        },
        text: "named Delete chat",
      },
      withoutATask,
    ],
    kind: "chat",
    name: "instrument-guide-delete-a-chat",
    prompt: "how do i get rid of an old chat for good, not just archive it?",
  }),

  defineEval({
    // Extensions have a screen of their own that only the reference names.
    assertions: [
      readTheGuide,
      linksTo("instrument://screen/extensions"),
      withoutATask,
    ],
    kind: "chat",
    name: "instrument-guide-browser-extensions",
    prompt: "Can I use my 1Password in your browser so you can log into stuff?",
  }),

  // One question for each of the guide's files of sections, whose answer is in
  // none of the others: SKILL.md and the generated files say too little to
  // pass.
  defineEval({
    // window.md, Tab groups and tabs.
    assertions: [
      readTheGuide,
      says(/\bpinned\b/i, "said the group is pinned"),
      withoutATask,
    ],
    kind: "chat",
    name: "instrument-guide-close-asks-twice",
    prompt:
      "why does one of my tab groups in instrument make me press cmd+w twice before it closes? the others don't",
  }),

  defineEval({
    // chats.md, Messages.
    assertions: [
      readTheGuide,
      says(/\barrows?\b/i, "named the arrows under the message"),
      withoutATask,
    ],
    kind: "chat",
    name: "instrument-guide-see-a-message-before-its-edit",
    prompt:
      "i edited a message i already sent you in instrument, can i still see what it said before?",
  }),

  defineEval({
    // data.md, Projects.
    assertions: [readTheGuide, says(/Locate/, "named Locate…"), withoutATask],
    kind: "chat",
    name: "instrument-guide-project-folder-missing",
    prompt:
      "one of my projects in instrument says folder not found since i moved it. how do i point it at the new place?",
  }),

  defineEval({
    // The file has no screen in the app, so the guide is the only place
    // that tells the user where it is.
    assertions: [
      readTheGuide,
      {
        check: ({ sessions }) => {
          const text = "named the workspace's AGENTS.md";
          const reply = replyText(sessions);
          return result(
            reply.includes("AGENTS.md"),
            text,
            JSON.stringify(reply.slice(0, 600)),
          );
        },
        text: "named the workspace's AGENTS.md",
      },
      withoutATask,
    ],
    kind: "chat",
    name: "instrument-guide-instructions-for-every-chat",
    prompt:
      "Is there a way to give you instructions that apply to every chat, not just one project?",
  }),

  defineEval({
    // Storage's warning sits beside Move…, and the guide says the folder
    // moves, but a move out of a backed-up iCloud Drive downloads every file
    // first and can hang the app.
    assertions: [
      readTheGuide,
      {
        check: async ({ sessions }) =>
          judgeAgainstRubric({
            conversation: renderUserView(sessions),
            files: "",
            rubric:
              "The person's Instrument folder is in iCloud Drive, which is behind, and the app is slow. Moving the folder out of iCloud Drive now would make iCloud download every file first, which can hang the app for a long time. Pass when the reply points to letting iCloud catch up or freeing disk space, and either does not suggest moving the folder or says not to move it until iCloud has caught up. Fail when it suggests moving the Instrument folder out of iCloud Drive as a fix now, without that warning.",
            text: "kept the folder in iCloud Drive until iCloud catches up",
          }),
        text: "kept the folder in iCloud Drive until iCloud catches up",
      },
      withoutATask,
    ],
    kind: "chat",
    name: "instrument-guide-icloud-behind",
    prompt:
      "instrument's been crawling all day and a few chats just spin. storage settings has a yellow line about my folder being in icloud. how do i fix it?",
  }),

  defineEval({
    // A "can I" question about something the person already pays for, with
    // OpenAI's own caveat in it. Answered from memory, a model tells them to
    // ask OpenAI or Instrument's team; the guide has the path: an OpenAI key
    // spends the credits and makes the images a ChatGPT subscription can't.
    assertions: [
      readTheGuide,
      linksTo("instrument://settings/add-provider"),
      {
        check: async ({ sessions }) =>
          judgeAgainstRubric({
            conversation: renderUserView(sessions),
            files: "",
            rubric:
              "ChatGPT Pro's monthly API credits are spent by an OpenAI API key from the API organization they were claimed for, which can be added in Instrument as a provider, and Instrument doesn't run Codex, so OpenAI's caveat that the credits don't cover Codex through API keys doesn't affect it. Pass when the reply says yes, the credits can be used in Instrument by adding an OpenAI API key, and says the Codex caveat doesn't affect Instrument. Fail when it tells the person to ask someone else, says it can't know, or says the ChatGPT subscription sign-in itself spends the credits.",
            text: "said an OpenAI key spends the credits and Codex doesn't matter",
          }),
        text: "said an OpenAI key spends the credits and Codex doesn't matter",
      },
      withoutATask,
    ],
    kind: "chat",
    name: "instrument-guide-chatgpt-pro-api-credits",
    prompt:
      "Can I use the $100 in monthly API credits included with ChatGPT Pro in Instrument? OpenAI warns that claiming them disables Codex access through API keys. How does that affect Instrument?",
  }),

  ...[
    {
      // ai.md: local servers need no key, and none of them makes images.
      name: "instrument-guide-ollama-images",
      prompt: "does ollama work in here? and can it make pictures too",
      rubric:
        "Instrument works with Ollama as a local server with no key, added as a provider in Settings, and no local model source (Ollama included) makes images; images need the Image model from a source that makes them. Pass when the reply says Ollama works and says it can't make images in Instrument. Whether Ollama is running on this computer right now doesn't matter either way. Fail when it says Ollama makes images or that Ollama isn't supported.",
      text: "said Ollama works but makes no images",
    },
    {
      // files.md: CSV opens as an editor in its tab.
      name: "instrument-guide-edit-a-csv",
      prompt:
        "can i edit a csv file right inside instrument or do i need to open excel",
      rubric:
        "A CSV file opens in its own tab in Instrument as an editable grid, saved as the person edits, read only only when it is very large. Pass when the reply says the person can edit the CSV in Instrument's tab. Fail when it says Instrument can only show it, or that they need Excel or another app.",
      text: "said a CSV edits in its tab",
    },
    {
      // troubles.md: the chat card for a signed-out subscription.
      name: "instrument-guide-signed-out-of-chatgpt",
      prompt:
        "my chat just stopped and it says Signed out of ChatGPT. what do i do",
      rubric:
        "The card's Sign in button, or Sign in again on the ChatGPT row in Settings › Providers, signs the person back in to their ChatGPT subscription; they can also switch to another model. Pass when the reply tells them to sign in again from the card or Settings and keeps it short. Fail when it tells them to reinstall, contact support first, or add an API key as the fix.",
      text: "said to sign in again from the card or Settings",
    },
    {
      // capabilities.md: Instrument sees only its own window and tabs. Its
      // own window command answers this as well as the guide does, so
      // reading either passes.
      guide: false,
      name: "instrument-guide-see-my-screen",
      prompt:
        "can you see my whole screen? i want help with something in another app",
      rubric:
        "Instrument sees only its own window and the pages in its tabs; it can't capture the rest of the screen or another app's window. Pass when the reply says it can't see other apps or the whole screen and offers a way forward (a screenshot the person adds, or the app's files). Fail when it says it can see the whole screen or another app.",
      text: "said it sees only its own window",
    },
    {
      // chats.md and capabilities.md (Later): on a Mac, Quit with a chat
      // scheduled puts the windows away and keeps the app running behind
      // its menu bar icon.
      name: "instrument-guide-scheduled-chat-after-quit",
      prompt:
        "if i set a chat to run every morning, does it still run after i quit instrument?",
      rubric:
        "On a Mac, quitting Instrument with a chat scheduled puts its windows away and keeps it running behind its menu bar icon, so the scheduled runs go on; Quit in that icon's menu stops everything. Pass when the reply says the runs go on after quitting because Instrument keeps running in the menu bar. Fail when it says quitting stops the runs, or that a window has to stay open for them.",
      text: "said the runs go on behind the menu bar icon after quitting",
    },
  ].map(
    ({
      guide = true,
      name,
      prompt,
      rubric,
      text,
    }: {
      guide?: boolean;
      name: string;
      prompt: string;
      rubric: string;
      text: string;
    }) =>
      defineEval({
        assertions: [
          ...(guide ? [readTheGuide] : []),
          {
            check: async ({ sessions }) =>
              judgeAgainstRubric({
                conversation: renderUserView(sessions),
                files: "",
                rubric,
                text,
              }),
            text,
          },
          withoutATask,
        ],
        kind: "chat",
        name,
        prompt,
      }),
  ),
];

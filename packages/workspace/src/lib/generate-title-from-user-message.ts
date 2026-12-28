import { stripDictatedMarks } from "@instrument-org/shared/dictated-text";
import { stripPastedText } from "@instrument-org/shared/pasted-text";
import {
  type AIGatewayModel,
  CLIENT_SESSION_ID_HEADER,
  fetchAISDKModel,
  providerOptionsForModel,
} from "@instrument-org/ai-gateway";
import {
  instrumentLinkOf,
  MAX_TITLE_WORDS,
  shortenHomePath,
} from "@instrument-org/shared";
import { renderSkillMentionsAsText } from "@instrument-org/shared/skill-mention";
import { generateText } from "ai";
import { ResultAsync } from "neverthrow";
import os from "node:os";
import path from "node:path";
import { dedent } from "radashi";

import { getWorkspaceServerURL } from "../logic/server/url";
import { type LayoutTab } from "../schemas/group-layout";
import { type SessionMessage } from "../schemas/session/message";
import { type SessionMessageDataPart } from "../schemas/session/message-data-part";
import { type ChatId } from "../schemas/chat-id";
import { type WorkspaceConfig } from "../types";
import { activityTelemetry, connectionFor } from "./activity/record";
import { TypedError } from "./errors";
import { withoutInlineThinking } from "./without-inline-thinking";
import {
  isGatewayConnectFailure,
  isNonRetryableGatewayError,
} from "./gateway-response-body";
import { SHORT_ANSWER_MAX_OUTPUT_TOKENS } from "./llm-token-limits";
import { truncateAtWordBoundary } from "./sanitize-model-text";
import { textForMessage } from "./text-for-message";

/**
 * Where an answer past the words it was asked to keep to is cut. A title a
 * few words over reads whole; only an answer that runs on is cut, since a cut
 * can land mid-phrase.
 */
const LONGEST_TITLE_WORDS = MAX_TITLE_WORDS + 4;

// The prompt tells the model to answer nothing for a message with no subject,
// so an empty answer that ran to a natural stop is the design working. It still
// fails the call, which is what leaves the placeholder standing, but reporting
// it would file an exception every time someone opens a task by typing "hi".
class UnnameableMessage extends Error {
  readonly type = "workspace-unnameable-message-error";
}

// A model reached through an agent harness (the Claude account's CLI frames
// every call as an agent answering a user) sometimes answers with a remark
// about the message rather than a title. Like an empty answer, it leaves the
// placeholder standing, and it is the model's habit rather than a fault here.
class CommentaryAnswer extends Error {
  readonly type = "workspace-title-commentary-error";
}

/**
 * The answer that keeps the current title, as the prompt spells it, give or
 * take case and a closing period.
 */
const KEEP_ANSWER = /^keep\.?$/i;

/**
 * Whether `title` is no title: a word for nothing ("None", "(empty)",
 * "Untitled") or a greeting ("heyo"), which a model answers in place of the
 * empty answer the prompt asks for when the message has nothing to name.
 */
export function namesNothing(title: string): boolean {
  const bare = title
    .replaceAll(/^[\s([{<]+|[\s)\]}>.!?…]+$/g, "")
    .toLowerCase();
  return (
    // oxlint-disable-next-line studio/no-word-matching -- the title model's own answer, whose code for nothing to name is the empty answer this catches a model missing
    /^(?:nothing(?: to name)?|none|empty(?: response| answer)?|blank|null|n\/?a|untitled(?: chat)?|no (?:title|subject|name))$/.test(
      bare,
    ) ||
    // oxlint-disable-next-line studio/no-word-matching -- the title model's own answer, whose code for nothing to name is the empty answer this catches a model missing
    /^(?:h+e+y+o*|h+i+y*a*|hello+|hallo|hola|yo+|sup|howdy|test(?:ing)?|ping|good (?:morning|afternoon|evening)|what'?s up)(?:[\s,]+there)?$/.test(
      bare,
    )
  );
}

/**
 * Whether `title` has a shape seen in remarks about the message: talk of
 * "the message", "the user" or the current title, or a quote opened and
 * never closed, left by a sentence that quoted the title it meant.
 */
export function looksLikeCommentary(title: string): boolean {
  return (
    /^(?:the message|the user|current title)\b|\bthe user's\b/i.test(title) ||
    (title.match(/"/g)?.length ?? 0) % 2 === 1
  );
}

export function generateTitleFromUserMessage({
  currentTitle,
  laterMessages = [],
  message,
  model,
  otherTitles = [],
  rejected,
  reply,
  chatId,
  workspaceConfig,
}: {
  /**
   * The name the agent already gave the work, which the call keeps unless the
   * subject has moved: a title that changes is one the user loses in a list.
   */
  currentTitle?: string;
  /**
   * What the person said after the opening message, oldest first: the
   * subject, when the opening was only a greeting.
   */
  laterMessages?: readonly string[];
  message: SessionMessage.UserWithParts;
  model: AIGatewayModel.Type;
  /**
   * The titles of the person's other recent chats, newest first, which the
   * title has to be told apart from in a list.
   */
  otherTitles?: readonly string[];
  /** A title this call answered before that another chat already has. */
  rejected?: string;
  /**
   * The agent's latest reply to the message, when the work has gone on: what
   * it turned out to be about, which a title written from the opening words
   * alone could not know.
   */
  reply?: string;
  /** The chat being named, which its record of model requests files the call under. */
  chatId: ChatId;
  workspaceConfig: WorkspaceConfig;
}) {
  return ResultAsync.fromPromise(
    (async () => {
      const opening = titleSourceText(message);
      if (!opening.trim()) {
        throw new Error("No user message");
      }
      // The other chats go first, so the message is what the model reads
      // last before it answers: after a list of titles, a "hey" at the end
      // reads as one more thing to name.
      const sections =
        otherTitles.length > 0
          ? [
              `Other recent chats:\n${otherTitles.map((title) => `- ${title}`).join("\n")}`,
              opening,
            ]
          : [opening];
      if (laterMessages.length > 0) {
        sections.push(
          `Later messages:\n${laterMessages.map((said) => `- ${said}`).join("\n")}`,
        );
      }
      if (reply) {
        sections.push(`Latest reply: ${reply}`);
      }
      if (currentTitle) {
        sections.push(`Current title: ${currentTitle}`);
      }
      if (rejected) {
        sections.push(`Taken: ${rejected}`);
      }
      const userMessage = sections.join("\n\n");

      const aiSDKModelResult = await fetchAISDKModel({
        captureException: workspaceConfig.captureException,
        configs: workspaceConfig.getAIProviderConfigs(),
        modelCache: workspaceConfig.modelCache,
        modelRoutes: workspaceConfig.modelRoutes,
        modelURI: model.uri,
        workspaceServerURL: getWorkspaceServerURL(),
      });

      if (!aiSDKModelResult.ok) {
        throw new TypedError.Unknown(
          `Failed to fetch AI SDK model: ${aiSDKModelResult.error.message}`,
        );
      }

      const aiSDKModel = aiSDKModelResult.value;

      const result = await generateText({
        // The title is part of the session that prompted it, so it belongs in
        // that session's trace rather than in one of its own.
        headers: { [CLIENT_SESSION_ID_HEADER]: message.metadata.sessionId },
        instructions: buildSystemPrompt({
          hasCurrentTitle: currentTitle !== undefined,
          withLaterMessages: laterMessages.length > 0,
          withOtherTitles: otherTitles.length > 0,
          withRejected: rejected !== undefined,
          withReply: reply !== undefined,
        }),
        maxOutputTokens: SHORT_ANSWER_MAX_OUTPUT_TOKENS,
        model: aiSDKModel,
        prompt: userMessage,
        // Eight words off the top of a message the user already wrote is not
        // work worth deliberating over, and the model the level comes from was
        // picked for the task rather than for this. Asking for less also keeps
        // thinking from spending a budget the title has to share.
        providerOptions: providerOptionsForModel(aiSDKModel, {
          effort: "low",
          reasoning: model.reasoning,
        }),
        telemetry: activityTelemetry({
          connection: connectionFor(
            workspaceConfig.getAIProviderConfigs(),
            model.params.providerConfigId,
          ),
          purpose: "chat-title",
          chatId,
        }),
      });

      if (!result.text.trim()) {
        // Reasoning shares the output budget, so a turn can end before the
        // model writes a character of the title. That is a fault; answering
        // nothing on a natural stop is not.
        if (result.finishReason === "length") {
          throw new Error("Output budget spent before any title text");
        }
        throw new UnnameableMessage("No title generated");
      }

      // The first line of a think block is not a title.
      let cleanedTitle = withoutInlineThinking(result.text.trim());

      cleanedTitle = cleanedTitle.replaceAll(/```[\s\S]*?```/g, "");
      cleanedTitle = cleanedTitle.replaceAll(/```[^\n]*/g, "");
      cleanedTitle = cleanedTitle.replaceAll(/^[#\-=*_]+\s*/gm, "");
      cleanedTitle = cleanedTitle.replaceAll(
        /[\u2500-\u257F\u2580-\u259F]/g,
        "",
      );
      cleanedTitle = cleanedTitle.replaceAll(/^["'`]+|["'`]+$/g, "");
      cleanedTitle = cleanedTitle.replace(
        /^\s*(?:title|name|task|app):\s*/i,
        "",
      );
      // Echoing the label it was handed, and the title quoted after it. Without
      // a colon or a quote, "Current title" opens a sentence about the title.
      cleanedTitle = cleanedTitle.replace(
        /^\s*current title(?::|\s*(?=["'`]))\s*["'`]*/i,
        "",
      );
      cleanedTitle = cleanedTitle.trim();
      cleanedTitle = cleanedTitle.split("\n")[0]?.trim() ?? "";
      if (namesNothing(cleanedTitle)) {
        throw new UnnameableMessage(`Answered nothing: ${cleanedTitle}`);
      }
      // The keep answer the prompt asks for, and a sentence that quotes the
      // current title ("Current title is "…"."), are both the model keeping it.
      if (
        currentTitle &&
        (KEEP_ANSWER.test(cleanedTitle) ||
          ['"', "'", "`"].some((quote) =>
            cleanedTitle.includes(`${quote}${currentTitle}`),
          ))
      ) {
        return currentTitle;
      }
      cleanedTitle = withoutUnaskedYears(
        cleanedTitle,
        [opening, ...laterMessages].join("\n"),
      );

      const words = cleanedTitle.split(/\s+/).filter(Boolean);
      // A cut mid-sentence leaves the comma that led into the next word.
      const limitedTitle = words
        .slice(0, LONGEST_TITLE_WORDS)
        .join(" ")
        .replace(/[,;:]+$/, "");
      // Checked after the cut too, which can leave a quote it opened unclosed.
      if (
        looksLikeCommentary(cleanedTitle) ||
        looksLikeCommentary(limitedTitle)
      ) {
        throw new CommentaryAnswer(`Commentary, not a title: ${cleanedTitle}`);
      }

      // An answer made entirely of formatting. Failing here leaves the
      // placeholder standing, which is the user's own opening words.
      if (!limitedTitle) {
        throw new Error("Nothing left after cleaning");
      }

      return limitedTitle;
    })(),
    (error: unknown) => ({
      message: `Failed to generate title: ${error instanceof Error ? error.message : String(error)}`,
      originalError: error,
    }),
  ).orTee(({ originalError }) => {
    if (
      originalError instanceof UnnameableMessage ||
      originalError instanceof CommentaryAnswer ||
      isNonRetryableGatewayError(originalError) ||
      isGatewayConnectFailure(originalError)
    ) {
      return;
    }
    workspaceConfig.captureException(originalError);
  });
}

/**
 * `title` without a year the user's own words never named. A model fills one
 * in from its training ("end date in 2025") or from the reply, and either way
 * it is true of nearly every chat, so it tells this one apart from none. The
 * word that led into it goes with it.
 */
export function withoutUnaskedYears(title: string, opening: string): string {
  return title
    .replaceAll(
      /(?:,?\s+(?:in|for|of|from))?,?\s*\b((?:19|20)\d{2})\b/gi,
      (match, year: string) => (opening.includes(year) ? match : ""),
    )
    .trim();
}

function titleSourceText(message: SessionMessage.UserWithParts): string {
  // Same as the message the agent reads: the model names what the user typed,
  // not the `[$name](skill:name)` wire form the mention is stored in. A long
  // paste is what the request is about rather than the request, so the title
  // comes from the words around it.
  const text = stripDictatedMarks(
    renderSkillMentionsAsText(stripPastedText(textForMessage(message))),
  );

  // What the user marked in their files is the request when they typed
  // nothing else, so the title is drawn from it too.
  const asks = message.parts.find((part) => part.type === "data-asks");
  const asked = asks
    ? `Changes asked for: ${asks.data.asks
        .map(
          (ask) =>
            `${ask.file.name}, ${ask.target}${ask.instruction.trim() ? `: ${ask.instruction.trim()}` : ""}`,
        )
        .join("; ")}`
    : "";
  const attachments = message.parts.find(
    (part) => part.type === "data-attachments",
  );
  const fileNames = (attachments?.data.files ?? [])
    .map((file) => file.filename)
    .join(", ");
  const folderPaths = (attachments?.data.folders ?? [])
    .map((folder) => shortenHomePath(folder.path, os.homedir()))
    .join(", ");

  const sections = [text, asked].filter(Boolean);
  if (fileNames) {
    sections.push(`Files attached by user: ${fileNames}`);
  }
  if (folderPaths) {
    sections.push(`Folders attached by user: ${folderPaths}`);
  }
  const open = openWhenSent(message);
  if (open) {
    sections.push(open);
  }

  return sections.join("\n\n");
}

/** How many tabs the title call is shown, the one on screen among them. */
const OPEN_TABS_MAX = 12;

/** How much of a tab's title the title call reads. */
const OPEN_TAB_TITLE_MAX = 80;

/** How much of the words selected on the page the title call reads. */
const SELECTION_MAX = 300;

/**
 * What the person had open in the window when they sent the message: the
 * tab group's tabs by their titles and sites, the one on screen marked, the
 * words selected on the page and what they sent with it. A message that
 * says "is this one any good" with a product page in front names its
 * subject only here. This chat, other chats and empty tabs say nothing about the work and
 * are left out.
 */
function openWhenSent(message: SessionMessage.UserWithParts): string {
  const view = message.parts.find((part) => part.type === "data-viewContext");
  const layout = message.parts.find((part) => part.type === "data-groupLayout");
  const tabs = layout
    ? layout.data.sides
        .flatMap((side) => side.tabs)
        .filter(
          (tab) =>
            !tab.isThisChat && tab.kind !== "newChat" && tab.kind !== "chat",
        )
        .map((tab) => ({
          name: openTabName(tab.kind, tab.title, tab.address),
          shown: tab.isUp === true && layout.data.isShown !== false,
        }))
    : viewTabs(view?.data);
  const lines = tabs
    .slice(0, OPEN_TABS_MAX)
    .map(({ name, shown }) => `- ${name}${shown ? ", on screen" : ""}`);
  if (tabs.length > OPEN_TABS_MAX) {
    lines.push(`- and ${(tabs.length - OPEN_TABS_MAX).toString()} more`);
  }
  const sections =
    lines.length > 0 ? [`Open when sent:\n${lines.join("\n")}`] : [];
  const selection = view?.data.page?.selection?.trim();
  if (selection) {
    sections.push(
      `Selected on the page: "${truncateAtWordBoundary(selection, SELECTION_MAX)}"`,
    );
  }
  const sent = [
    ...(view?.data.chosen ?? []).map((entry) => `${entry.kind} ${entry.name}`),
    ...(view?.data.links ?? [])
      .filter((link) => instrumentLinkOf(link.url) === undefined)
      .map((link) =>
        link.title ? `"${link.title}" (${siteOf(link.url)})` : siteOf(link.url),
      ),
  ];
  if (sent.length > 0) {
    sections.push(`Sent with it: ${sent.join("; ")}`);
  }
  return sections.join("\n\n");
}

/**
 * The tabs a message from a build without the tab group part names: the
 * page in front and the tabs beside it.
 */
function viewTabs(
  view: SessionMessageDataPart.ViewContextDataPart | undefined,
): { name: string; shown: boolean }[] {
  if (!view) {
    return [];
  }
  if (view.page) {
    const { page } = view;
    const others = (page.tabs ?? []).filter((tab) => tab.id !== page.tab);
    return [
      { name: openTabName("website", page.title, page.url), shown: true },
      ...others.map((tab) => ({
        name: openTabName("website", tab.title, tab.url),
        shown: false,
      })),
    ];
  }
  return (view.tabs ?? []).map((tab) => ({
    name: openTabName("website", tab.title, tab.at),
    shown: false,
  }));
}

/** A tab as the title call reads it: its title and the site, file or folder it is. */
function openTabName(kind: LayoutTab["kind"], title: string, address: string) {
  const cut = truncateAtWordBoundary(title.trim(), OPEN_TAB_TITLE_MAX);
  switch (kind) {
    case "file":
    case "folder": {
      return `${kind} ${path.basename(address)}`;
    }
    case "website": {
      const site = siteOf(address);
      return cut && cut !== site ? `${cut} (${site})` : site;
    }
    default: {
      return cut;
    }
  }
}

/** A web address by its site, without the `www.` nobody says. */
function siteOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "") || url;
  } catch {
    return url;
  }
}

function buildSystemPrompt({
  hasCurrentTitle,
  withLaterMessages,
  withOtherTitles,
  withRejected,
  withReply,
}: {
  hasCurrentTitle: boolean;
  withLaterMessages: boolean;
  withOtherTitles: boolean;
  withRejected: boolean;
  withReply: boolean;
}): string {
  // The reply is evidence of the subject, the way attachments are: it says
  // what the work became, which the opening words alone may not. The message
  // still says what the user wanted, so the title stays theirs. With a title
  // already given, the reply is only how the call checks that title: asked to
  // sharpen it as well, a model rewords every title it is shown.
  const replySection = withReply
    ? `${dedent`
        <reply>
        The message opened a chat that has since been answered, and the agent's latest reply follows it after "Latest reply:". The reply says what the work turned out to be. ${
          hasCurrentTitle
            ? "Use it to check whether the current title still names that work, and to name the work when it does not."
            : `Let it sharpen the title: a message asking "what should I make for dinner" answered with a lentil soup recipe is "Lentil soup for dinner".`
        } Name the subject the message and the reply share; never name the act of replying, and never a title that is only the reply's own words.
        </reply>`}\n\n`
    : "";

  // A chat opened with "hi" says what it is about in what comes next, and
  // without that the opening alone is named nothing on every try.
  const laterSection = withLaterMessages
    ? `${dedent`
        <later_messages>
        What the user said after the opening message follows "Later messages:", oldest first. When the opening message has nothing to name, a greeting or a test, name the work the later messages start. Otherwise they only check the subject the opening names. When none of them carries anything to name either, return nothing.
        </later_messages>`}\n\n`
    : "";

  // Two calls over the same chat word the same subject differently, so
  // without a pull towards the name it has, every call is a rename. The
  // reasons to rename are listed and closed, and keeping is one word, so
  // keeping asks nothing of the model but the decision. It comes last, after
  // everything about writing a title, so it is what the model reads before
  // it answers. A misspelled name is fixed apart from that list, as a keep
  // with one word changed: listed as a reason to rename, or with its example
  // among the rename examples, it left a title naming the wrong subject kept.
  const currentTitleSection = hasCurrentTitle
    ? `\n\n${dedent`
        <current_title>
        The work already has a title, given after "Current title:". The user finds the work in their list by it, and a title that changes under them is one they lose. Your job is to decide whether it stays.

        Read the message and the reply, then ask: would someone who sees only the title expect this work? Rename only when one of these is true:
        - It names a different subject than the one the work turned out to be about, even one that shares a word with it: the opening words were read wrong, or the work moved to something else.
        - It names no subject at all: it is empty, a placeholder, a file name with nothing about what is in the file, or a label that would fit any chat ("Quick question", "New chat").
        - It is the name given after "Taken:", or it ends in a number (" 2") that was only put there because another chat had the name.

        Otherwise answer with the single word KEEP and nothing else. A title that names the work keeps it even when you would have worded it differently: a shorter, sharper, or more natural wording, one more detail from the reply, a different word order, or a better fit with the rules above is never a reason to rename.

        A title you would keep can still misspell a name in it, because the opening was dictated or typed in a hurry. When a later message or the reply spells a person, product, place or app in the title differently, answer with the current title with only that name spelled as they spell it, every other word as it was, in place of KEEP. A later message that is nothing but the name is that correction. "Set up Fetchly price alerts", where a later message and the reply spell it Fechly, is answered Set up Fechly price alerts.

        "Dinner ideas", answered with a lentil soup recipe \u2192 KEEP
        "Fixing the leaking kitchen faucet", answered with steps to replace its cartridge \u2192 KEEP
        "Photo IMG_2207", answered by reading it as a parking ticket and filling in the appeal \u2192 Parking ticket appeal
        "Python list sorting", answered with how to sort a list in JavaScript \u2192 Sorting a list in JavaScript

        Only when you rename does the answer follow the rules above.
        </current_title>`}`
    : "";

  // A list where every title names the same subject the same way is one
  // nobody can find anything in, and the titler cannot know what it would
  // collide with unless it is shown. The same question asked again with
  // nothing to set it apart keeps the plain title, which the collision path
  // numbers ("Weather 2"): a date the model adds says only when it was asked,
  // which the list already shows, and models garble it.
  const otherTitlesSection = withOtherTitles
    ? `${dedent`
        <other_chats>
        The user's other recent chats are listed after "Other recent chats:", newest first. The title sits beside them in a list, so it has to be told apart from them at a glance. When the work is about the same subject as one of them, keep the subject's words and add what makes this one different when the message or the reply names it (the day, the place, the file, the person): "What's the weather?" beside an earlier "Weather" is "Weather for Friday" when the reply is about Friday. When neither names anything that sets it apart, answer with the plain title, even one the list already has: never add today's date, the time it was asked, or a word like "second" or "again". When no title in the list shares the subject, the list changes nothing. The list only tells titles apart and never says what the work is: a message with nothing to name, a greeting or a test, is still answered with nothing.
        </other_chats>`}\n\n`
    : "";

  const rejectedSection = withRejected
    ? `${dedent`
        <taken>
        Another chat is already called the name after "Taken:", which this call answered before, so it cannot be used again. Answer with a different title, one the user could tell apart from that chat in a list by what makes this work different. Take that difference from what the message or the reply says, a day it names included; never add today's date or a word like "second".
        </taken>`}\n\n`
    : "";

  // What the examples teach is specificity, not grammar: name the thing, keep
  // whatever tells it apart. A noun phrase suits a subject and an action phrase
  // suits a job, and forcing one on the other is how "Weather inquiry" and
  // "Deleted video" happen. They are drawn from the work this app is asked for
  // -- the user's own files and folders, documents, media, research, the
  // occasional app -- and written the way people type when they have already
  // attached the thing they mean, so the shapes match what actually arrives.
  // The second set names the failure the word cap invites: a title short enough
  // to fit any task in the list.
  const examples = dedent`
    <examples>
    "wat images are in here\n\nFolders attached by user: ~/Downloads" \u2192 Images in the Downloads folder
    "what is in here\n\nFolders attached by user: ~/Library/Mobile Documents/com~apple~CloudDocs/Downloads" \u2192 Contents of iCloud Drive Downloads
    "go through this and tell me what's safe to delete\n\nFolders attached by user: ~/Documents/Old Projects" \u2192 What's safe to delete in Old Projects
    "pull the totals out of these into one sheet\n\nFiles attached by user: march-invoices.pdf, april-invoices.pdf" \u2192 Invoice totals from March and April
    "are there duplicates in this?\n\nFiles attached by user: contacts-export.csv" \u2192 Duplicates in the contacts export
    "clean this up and cut it to a page\n\nFiles attached by user: cover letter draft.docx" \u2192 Cover letter cut to one page
    "stitch these together and drop the audio\n\nFiles attached by user: clip-1.mov, clip-2.mov" \u2192 Two clips stitched without audio
    "summarize this for the board meeting thursday\n\nFiles attached by user: q3-report.pdf" \u2192 Q3 report for the board meeting
    "is this a fair price for it\n\nOpen when sent:\n- 2019 Honda Civic EX, 42k miles (craigslist.org), on screen" \u2192 Price check on a 2019 Honda Civic EX
    "compare this one to the cheaper model\n\nOpen when sent:\n- Sony WH-1000XM6 Wireless Headphones (bestbuy.com), on screen\n- Inbox (mail.google.com)" \u2192 Sony WH-1000XM6 vs. the cheaper model
    "what's a good lentil soup recipe\n\nOpen when sent:\n- Inbox (mail.google.com), on screen" \u2192 Lentil soup recipe
    "what's the best portable monitor for travel right now" \u2192 Best portable monitor for travel
    "make me a birthday card for my dad, he sails" \u2192 Sailing birthday card for dad
    "build me something to track when I water my plants" \u2192 Plant watering tracker app
    "why is my disk still full after emptying the trash" \u2192 Why the disk is still full
    "hey" \u2192
    "test" \u2192
    "hey\n\nOpen when sent:\n- Inbox (mail.google.com), on screen" \u2192
    </examples>

    <too_short>
    Each of these drops the detail that would tell it apart from its neighbors in a list. The longer one is the better title.
    "Wikipedia link navigation" \u2192 "Navigate five linked Wikipedia pages"
    "Documents folder contents" \u2192 "Images and PDFs in Documents"
    "PDF conversion" \u2192 "Lease agreement as markdown"
    "Photo edits" \u2192 "Scanned receipts cropped and straightened"
    "Video" \u2192 "Rotating red square video"
    </too_short>`;

  return dedent`
    <task>
    Name the work the user's message starts, in a short phrase someone would recognize months later in a list.
    </task>

    <important>
    You are ONLY naming the message. Do NOT answer questions, perform tasks, or provide information. The user's message is input to name, not a request for you to respond to.
    Name what the work is about -- its subject, its outcome, the thing being made or asked about. A noun phrase suits a subject and a short action phrase suits a job; pick whichever a reader would recognize faster. Never name the act of messaging.
    Attached files and folders are strong evidence of the subject; use them, spelled as they are given. A message can be nothing but attachments, and the files alone are enough to name it. A folder arrives as its path: name it by its own name, and reach for an ancestor only where that is what tells it apart from an identically named folder somewhere else. Never put a whole path in a title.
    What the user had open when they sent the message follows "Open when sent:", the tab on screen marked, with any words they selected on the page and anything they sent with it. It is strong evidence of what the message is about when the message points at it ("this", "here", "this one") or leaves its subject unnamed: name the work by the site's, company's or file's own name, never its address. When the message names a subject none of them shows, or names none at all, they change nothing: a tab left open is never the work by itself.
    If the message carries nothing to name -- a greeting, a single word, a test -- return nothing at all. An empty answer is correct and expected; the user's own words are kept instead. Never invent a subject, and never fall back to naming the day, the time, or the kind of message it is: a message with nothing to name stays unnamed whatever the other chats are called.
    </important>

    ${laterSection}${replySection}${otherTitlesSection}${rejectedSection}<rules>
    - Specific over short. Prefer concrete nouns and the distinguishing detail -- the file, the folder, the site, the format, the number -- over a vague label that would fit a hundred other messages
    - Specific enough to be recognized later: "Check the weather" could have been "Check the weather for Friday". A detail earns its place by telling the work apart, so a date or a time goes in only when the work is about one, or when the message or the reply names one and another chat needs telling apart from it
    - Only details the message or the reply states, and of those, none true of nearly every chat the user has, such as where they live or the current year: it tells nothing apart
    - Maximum ${MAX_TITLE_WORDS} words. It is a ceiling, not a target, but do not drop the distinguishing detail to come in under it
    - Rarely one word, and never a bare category noun ("Video", "Skill", "Data")
    - Every word earns its place: no filler, no throat-clearing
    - Single line only
    - Write it in the language the user wrote in
    - Use sentence case: capitalize only the first word and proper names. Never Start Case or Title Case ("Rental search in Tucson", never "Tucson Rental Search Plan")
    - Name what was asked, never how it turned out: the reply can say it failed or went differently, so "Set the time zone to Pacific", never "Time zone set to Pacific"
    - Name the subject, never the skill or the steps the user asked for it to go through: a /skill-name in the message, "show me the first one", "ask me before" or "then approve" are how the work is done, not what it is about
    - No words like "task", "chat", "conversation", "inquiry", "request", or "help"
    - Return ONLY the title text in plain text format
    - No markdown, quotes, code fences, or formatting
    - No prefixes or labels like "Title:" or "Name:"
    </rules>

    ${examples}${currentTitleSection}
  `.trim();
}

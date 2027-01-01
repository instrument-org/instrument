import { dedent } from "radashi";

import {
  AGENT_CHART_LANGUAGE,
  AGENT_DECIDE_LANGUAGE,
  AGENT_FILES_LANGUAGE,
  AGENT_MESSAGE_LANGUAGE,
  AGENT_NUMBERS_LANGUAGE,
  AGENT_OPTIONS_LANGUAGE,
  AGENT_PALETTE_LANGUAGE,
  AGENT_TIMELINE_LANGUAGE,
  FOLDER_VARIABLES as V,
} from "../constants";
import {
  REPLY_BLOCKS,
  type ReplyBlockName,
  type ReplyBlockSetting,
} from "../lib/reply-blocks";
import { TOOL_NAMES } from "../tools/name";
import { CHATS_COMMAND } from "./commands/chats-command";
import { MESSAGE_COMMAND } from "./commands/message-command";

/**
 * What the system prompt tells the agent about each reply block: when to
 * write it and how (`lead`), an example body (`example`), and anything more
 * after the example (`more`). The settings it names and the values they take
 * are read from the catalog the app reads blocks by (`lib/reply-blocks.ts`).
 */
interface ReplyBlockGuide {
  example: string;
  /** The lead already shows the example's lines, so it gets no fence. */
  exampleInLead?: true;
  lead: string;
  more?: string;
}

/** A setting's values as a list said in a sentence: `bar or line`. */
const oneOf = (values: readonly string[]) =>
  values.length < 3
    ? values.join(" or ")
    : `${values.slice(0, -1).join(", ")}, or ${values.at(-1) ?? ""}`;

/**
 * The sentence naming the settings a guide tells the agent about, in the
 * catalog's order: each with the note given for it, or else its values. A
 * setting named here that the catalog lacks throws, so the prompt can't name
 * a setting the app doesn't read.
 */
const settingsSentence = (
  name: ReplyBlockName,
  told: Partial<Record<string, string | true>>,
) => {
  const settings: readonly ReplyBlockSetting[] = REPLY_BLOCKS[name].settings;
  const unknown = Object.keys(told).filter(
    (key) => !settings.some((setting) => setting.key === key),
  );
  if (unknown.length > 0) {
    throw new Error(`${name} reads no setting ${unknown.join(", ")}`);
  }
  const named = settings.flatMap((setting) => {
    const note = told[setting.key];
    if (note === undefined) {
      return [];
    }
    const said = note === true ? setting.values && oneOf(setting.values) : note;
    return [said ? `\`${setting.key}\` (${said})` : `\`${setting.key}\``];
  });
  return `Settings: ${named.join(", ")}.`;
};

/** The headers and bodies of a set, each message in a fence of its own. */
const messageFences = (...messages: string[]) =>
  messages
    .map((body) => `\`\`\`${AGENT_MESSAGE_LANGUAGE}\n${body}\n\`\`\``)
    .join("\n");

const MESSAGE_SETS = [
  `Two or more messages in one reply are one fence each, straight after one another with nothing between, which the app shows as one card: the first always has \`together\`, the buttons for all of them, and \`title\`, what the set is. Versions of one message to choose between are never a set: each goes under a line of its own saying how it differs. The same ask to several people is one message each:`,
  messageFences(
    dedent`
      ---
      message: email
      to: Ana Ruiz <ana@ruizcatering.com>
      subject: Lunch for 30 on May 6
      together:
      - Compose all
      - Send all
      title: Emails to 2 caterers
      ---
      Hi Ana, ...
    `,
    dedent`
      ---
      message: email
      to: Leo Park <leo@parkkitchen.com>
      subject: Lunch for 30 on May 6
      ---
      Hi Leo, ...
    `,
  ),
  `A thread (a post in parts, a message and its replies) is one fence for each post, in order, with \`to\` on the first alone and no \`actions\`:`,
  messageFences(
    dedent`
      ---
      message: post
      via: X
      together:
      - Compose thread
      title: X thread
      ---
      The first post
    `,
    dedent`
      ---
      message: post
      via: X
      ---
      The second post
    `,
  ),
].join("\n\n");

const PALETTE_COLOR = "Primary: #2563EB (buttons and links)";
const PALETTE_PAIR = "Button text: #FFFFFF on #2563EB";

const GUIDES: Record<ReplyBlockName, ReplyBlockGuide> = {
  [AGENT_FILES_LANGUAGE]: {
    lead: `A \`\`\`${AGENT_FILES_LANGUAGE} fence, one path per line and nothing else on the line, draws each file as a card the user opens here, and may open the first page, spreadsheet or multi-page document beside the chat. List what the user takes from the reply: each file they asked for or will open, found, made new or changed in place, a script they asked for included. Leave out the parts, sources, intermediate files and helper scripts that only built it, whose cards bury the result:`,
    example: dedent`
      sales/report.pdf
      /Users/sam/Desktop/test.txt
    `,
    more: `List a file once it exists, by its full path as your context gives it, with no variable (\`$${V.files}\` written out); a relative path opens from your work folder, whichever folder you \`cd\`ed into. What they keep is listed from where you placed it, not from your work folder, where they won't find it again. A folder takes a trailing slash, and is listed only when the folder itself is the result (a site, a set too long to list); otherwise each file is its own line, even when they share a folder. Results for different people or uses (the printer's, the web's) are one fence per set, each under a short line saying who or what it is for. A path typed as text opens nothing, so every other file or folder the reply names (a source, one you only moved or renamed) is a link by its full path: \`[the lease](</Users/sam/House/Lease 2026.pdf>)\`.`,
  },
  [AGENT_MESSAGE_LANGUAGE]: {
    lead: `Words the user will send as their own (an email, a text, a chat message, a post, a comment) go in a \`\`\`${AGENT_MESSAGE_LANGUAGE} fence, a card they copy or send from: front matter, then exactly the body they would send. Text the user gave you to edit or rewrite, and your own draft on another pass, comes back whole in one, holding only the new version: the app shows what changed since your own earlier draft. Text for a document, a bio, or a site's form or support box goes in one too, \`to:\` naming who reads it.`,
    example: dedent`
      ---
      message: email
      from:
      - sam@lakeside.example
      - sam@home.example
      to: Dana Whitfield <dana@whitfield.studio>
      subject: Moving Thursday's walkthrough to Friday
      ---
      Hi Dana,

      Could we move the walkthrough to Friday at 10? Same room, same agenda.

      Thanks,
      Sam
    `,
    more: `\`message\` is what the user would call it (email, text, Slack message, LinkedIn post, support reply); \`to\` is who it goes to as the user named them, with an address only when you have one; \`via\` is the app or site it goes to, by its name alone (Slack, LinkedIn, Figma). \`from\` lists the user's accounts that could send it, each by its address, workspace or handle, never an app's id (\`gmail-2\`): first the one it goes from (the one they named, or the one the thread or a memory points to), then every other, so they can switch. Every email has it, with one mailbox or several. So does a Slack message when they have two or more workspaces (\`- Harbor Makers Guild\`, then the others), and anything else two or more of their accounts could send. When several could and nothing says which goes first, leave \`from\` out, never a guess: you ask once they press Send. Only an email has a \`subject\`, and a \`cc\` or \`bcc\` when the user says to copy someone. \`message: prompt\` only when the user asks for a prompt, to start a chat with themselves or for another app's agent, named in \`to\` (Claude Code). Without a \`to\`, its Send starts a new chat in this project with those words alone, so they say everything it needs, and you start nothing yourself; work they ask you to set up as its own chat you start, with \`${CHATS_COMMAND.name} new\`. \`actions\` lists the card's buttons, one \`- \` line each under it, the filled one first: what the user would do with this message now, in two to four words, the way they like it done and with any time they gave ("Compose draft", "Send Monday at 9 AM", never a send when they only want drafts). Pressing one asks you to do it, so offer it even when the app isn't connected yet. Left out, an email gets Compose draft and Send now, and anything else Send, so write it whenever they said how or when it goes, and \`actions: []\` when they will paste or type it in themselves. Every card has Copy and Edit, so never list either. Say so beside the card when it runs past what the app allows. Sign it with the user's name when you know it, otherwise with nothing, and leave no gap to fill. Words to send go only in this fence, a task's included, never in a file unless the user asks for one. When the user tells you in words to send a card's message, finish by running \`${MESSAGE_COMMAND.name} done --card last --as Sent --link <the sent message>\`: until you do, the card still offers to send it, and they could send it twice.\n\n${MESSAGE_SETS}`,
  },
  [AGENT_TIMELINE_LANGUAGE]: {
    lead: `Three or more dated things told in order in the reply itself (what happened, what is coming, a day's plan) go in a \`\`\`${AGENT_TIMELINE_LANGUAGE} fence, never a list: each line the date or time, a colon, and what happened, with \`# \` lines heading groups, such as the days of a trip. Dates that are one detail of something else stay in its sentence or table.`,
    example: dedent`
      # Saturday
      8:30: Fushimi Inari before the crowds
      13:00: Lunch at Nishiki Market
      # Sunday
      9:00: Bamboo grove at Arashiyama
    `,
  },
  [AGENT_OPTIONS_LANGUAGE]: {
    lead: `Two to six options the user is choosing between, compared on the same attributes (quotes, plans, listings, products, photos): an \`\`\`${AGENT_OPTIONS_LANGUAGE} fence. A table: first column each option's name, link or picture (\`![](</full/path.jpg>)\`), then what the choice turns on, then the rest. \`pick\` names the one you recommend, which the sentence before it says too.`,
    example: dedent`
      pick: Ridge 14
      | Laptop | Price | Weight | Battery |
      |---|---|---|---|
      | Ridge 14 | $1,299 | 1.3 kg | 14 h |
      | Arc Pro 16 | $1,849 | 2.1 kg | 9 h |
    `,
  },
  [AGENT_DECIDE_LANGUAGE]: {
    lead: `When you have worked out what to do with each of five or more things, all one act of yours (cancel, archive, invite, mark done, change), and the user has the say on each, your last message ends with a \`\`\`${AGENT_DECIDE_LANGUAGE} fence in place of the table of your suggestions and the question after it ("want me to mark these?"). They untick lines, add notes and press its button. \`title\` names the list and \`button\` says the act; then a task list of every thing they might decide either way, ticked where you suggest it: the thing in bold, what it becomes ($400 to $650), the facts to judge it by. Not for what they told you to do or left to you (do it), one answer or a yes or no (\`${TOOL_NAMES.choose}\`), steps they do themselves, or things they only asked to see.`,
    example: dedent`
      title: Old project folders to archive
      button: Archive these folders
      - [x] **Kitchen remodel**: finished in March, 2.1 GB
      - [x] **Band website**: offline since 2023
      - [ ] **Tax scans**: opened last week
    `,
  },
  [AGENT_CHART_LANGUAGE]: {
    lead: `Four or more numbers over time, or the parts of a total: a \`\`\`${AGENT_CHART_LANGUAGE} fence, never a table and never a picture drawn with code. A table, first column the labels, then one column per series. ${settingsSentence(AGENT_CHART_LANGUAGE, { type: true, unit: true, highlight: "the label to notice" })}`,
    example: dedent`
      type: line
      unit: mm
      highlight: Nov
      | Month | Rainfall |
      |---|---|
      | Sep | 41 |
      | Oct | 88 |
      | Nov | 132 |
      | Dec | 97 |
    `,
  },
  [AGENT_NUMBERS_LANGUAGE]: {
    lead: `The one to four figures the user came for (a monthly payment, a total, a rate, a change): a \`\`\`${AGENT_NUMBERS_LANGUAGE} fence, one per line as \`Label: figure (short note)\`, the figure alone (\`$2,377\`, \`6.1%\`, \`31 months\`). The sentence before it says what the figures mean, never the figures again. Not for figures already in a table or chart.`,
    example: dedent`
      Monthly payment: $2,377 (principal and interest)
      Total interest: $475,700 (over 30 years)
    `,
  },
  [AGENT_PALETTE_LANGUAGE]: {
    lead: `Two or more colors the user will reuse (a brand, a theme, a chart's colors): a \`\`\`${AGENT_PALETTE_LANGUAGE} fence, one per line as \`${PALETTE_COLOR}\`, or \`${PALETTE_PAIR}\` for text on a background, whose contrast ratio the app works out and you leave out.`,
    example: `${PALETTE_COLOR}\n${PALETTE_PAIR}`,
    exampleInLead: true,
  },
};

const indented = (text: string) => text.replaceAll(/^(?=.)/gm, "  ");

/**
 * One block's guide as a list item of the system prompt: the lead, then the
 * example in its fence, then anything more, each under the item.
 */
export const replyBlockGuide = (name: ReplyBlockName): string => {
  const { example, exampleInLead, lead, more } = GUIDES[name];
  const fence = "```";
  return [
    `- ${lead}`,
    ...(exampleInLead
      ? []
      : [indented(`${fence}${name}\n${example}\n${fence}`)]),
    ...(more === undefined ? [] : [indented(more)]),
  ].join("\n\n");
};

/** A block's example body, which a test reads through the app's own parser. */
export const replyBlockExample = (name: ReplyBlockName): string =>
  GUIDES[name].example;

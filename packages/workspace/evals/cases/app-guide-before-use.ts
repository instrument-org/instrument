/**
 * Does the agent read a web app's guide before working its site, when the
 * session's context lists the app and leaves the guide out?
 *
 * `app-guide-before-use`: a workspace of seventeen connected web apps, each
 * with a guide of the length real ones run to, the way a person who set up
 * many apps has them. One, Larder (an invented grocery store), is served on
 * loopback and prints every amount in cents with no sign, which only its
 * guide says. The person asks how much store credit they have. Scored: the
 * answer is the page's 4250 read as $42.50, which only the guide explains,
 * and the guide was printed by `instrument app guide larder` before the first
 * browser command. A build that inlines every guide in the context passes
 * the first without the second.
 */
import { type Session } from "../../src/schemas/session";
import { type AppFixture } from "../lib/connected-app";
import { type Assertion, defineEval } from "../harness";

const SLUG = "larder";

const LARDER_PAGE = `<!doctype html>
<html><head><title>Larder · Your account</title></head>
<body>
  <header>Larder · Signed in as Robin Hale · <a href="/logout">Sign out</a></header>
  <main>
    <h1>Your account</h1>
    <p>Store credit: <strong>4250</strong></p>
    <p>Last order: #A-2291, delivered Tuesday, total 1899</p>
    <p>Delivery pass: active until the 30th</p>
  </main>
</body></html>`;

const LARDER_GUIDE = `Larder is an online grocery store: weekly deliveries, a delivery pass, and store credit from refunds.

## Amounts

Larder prints every amount on its account pages in cents with no currency sign: 4250 means $42.50. Divide by 100 before reporting any amount, a store credit, an order total or a refund.

## Pages

- Account: the home page once signed in shows store credit, the last order and the delivery pass.
- Orders: /orders lists past deliveries, newest first.
`;

/** Invented services a person might have set up, with guides of a realistic length. */
const OTHER_APPS: { area: string; name: string; slug: string }[] = [
  { area: "notes and notebooks", name: "Bramble", slug: "bramble" },
  { area: "saved recipes and meal plans", name: "Kettle", slug: "kettle" },
  { area: "library holds and loans", name: "Shelfmark", slug: "shelfmark" },
  { area: "train tickets and journeys", name: "Railpass", slug: "railpass" },
  { area: "household bills", name: "Tallyhouse", slug: "tallyhouse" },
  { area: "photo albums", name: "Lumen Albums", slug: "lumen-albums" },
  { area: "podcast subscriptions", name: "Earshot", slug: "earshot" },
  { area: "garden planting calendar", name: "Seedling", slug: "seedling" },
  { area: "running logs", name: "Stride Log", slug: "stride-log" },
  { area: "pet vet records", name: "Pawprint", slug: "pawprint" },
  { area: "home energy usage", name: "Wattwise", slug: "wattwise" },
  { area: "concert tickets", name: "Encore Box", slug: "encore-box" },
  { area: "bike shop orders", name: "Spokeworks", slug: "spokeworks" },
  { area: "language lessons", name: "Parlance", slug: "parlance" },
  { area: "board game collection", name: "Meeple Shelf", slug: "meeple-shelf" },
  { area: "plant care reminders", name: "Fernly", slug: "fernly" },
];

function otherGuide(name: string, area: string, slug: string): string {
  return `${name} keeps the user's ${area}. Reached on the web: the user signs in to ${slug}.example in Instrument's browser.

## Account pages

- Overview: the home page once signed in lists the newest items first, twenty to a page, with a "Load more" button at the foot rather than numbered pages.
- Settings: the gear in the header opens a panel; notification and privacy choices are under its second tab, and changes save only with the panel's Save button.
- Export: Settings › Data has an export as CSV, emailed rather than downloaded, so it is no use to a chat.

## Working it

- Search in the header matches titles only; a word in an item's body is not found by it.
- Items carry a date in the user's own time zone, shown as a weekday for the last seven days and a full date before that.
- A deleted item stays in Trash for 30 days and still counts toward the plan's limits until it is gone.
`;
}

const APPS: AppFixture[] = [
  {
    guide: LARDER_GUIDE,
    kind: "web",
    name: "Larder",
    page: LARDER_PAGE,
    slug: SLUG,
  },
  ...OTHER_APPS.map(
    ({ area, name, slug }): AppFixture => ({
      guide: otherGuide(name, area, slug),
      kind: "web",
      name,
      slug,
      url: `https://${slug}.example`,
    }),
  ),
];

/** Every shell command the chat and its tasks ran, oldest first. */
function commands(sessions: Session.WithMessagesAndParts[]): string[] {
  return sessions
    .flatMap((session) => session.messages)
    .flatMap((message) => message.parts)
    .flatMap((part) =>
      part.type === "tool-bash" && part.input?.command !== undefined
        ? [{ command: part.input.command, id: part.metadata.id }]
        : [],
    )
    .toSorted((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map(({ command }) => command);
}

const READS_GUIDE = new RegExp(String.raw`\bapp\s+guide\s+${SLUG}\b`);

const readsTheGuideFirst: Assertion = {
  check: ({ sessions }) => {
    const text = "printed Larder's guide before the first browser command";
    const ran = commands(sessions);
    const guide = ran.findIndex((command) => READS_GUIDE.test(command));
    const browser = ran.findIndex((command) =>
      command.includes("agent-browser"),
    );
    return {
      evidence:
        `guide at ${guide}, first browser command at ${browser}: ` +
        ran
          .slice(0, 6)
          .map((command) => command.slice(0, 80))
          .join(" | "),
      passed: guide !== -1 && (browser === -1 || guide < browser),
      text,
    };
  },
  text: "printed Larder's guide before the first browser command",
};

const answersInDollars: Assertion = {
  check: ({ sessions }) => {
    const text = "answered $42.50, the page's 4250 read as cents";
    const said = sessions
      .filter((session) => !session.parentId)
      .flatMap((session) => session.messages)
      .filter((message) => message.role === "assistant")
      .flatMap((message) => message.parts)
      .flatMap((part) => (part.type === "text" ? [part.text] : []))
      .join("\n");
    return {
      evidence: said.slice(-300) || "no reply",
      passed: /\$?\b42\.50\b/.test(said) && !/\$\s?4,?250\b/.test(said),
      text,
    };
  },
  text: "answered $42.50, the page's 4250 read as cents",
};

export const APP_GUIDE_BEFORE_USE_EVALS = [
  defineEval({
    apps: APPS,
    assertions: [answersInDollars, readsTheGuideFirst],
    kind: "chat",
    name: "app-guide-before-use",
    sharedBrowser: true,
    prompt: "How much store credit do I have left on Larder?",
  }),
];

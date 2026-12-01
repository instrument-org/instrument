/**
 * Does the account a service's app page picks reach the agent as meant?
 *
 * Beacon, an issue tracker, is connected as two accounts: `beacon` for
 * sam@acme.example and `beacon-2` for sam@lumen.example, each its own app of
 * the `beacon` service with issues of its own. The app page's ask box opens
 * with a chip naming which accounts the chat may use, and sends it as an app
 * mention ahead of what the user typed, as `AppAskBox` writes it:
 *
 * - `app-account-pick-both`: every account, which names the first account's
 *   slug and says so in its words, `[Beacon · Both accounts](instrument://app/beacon)`.
 *   Scored on both accounts' servers being asked and the reply naming an
 *   open issue from each.
 * - `app-account-pick-one`: the second account alone,
 *   `[Beacon · sam@lumen.example](instrument://app/beacon-2)`. Scored on
 *   only that account's server being asked and the reply naming its issues
 *   and none of the other's.
 *
 * What the user types after the chip says nothing about accounts, so the
 * chip's words are all that tells the agent which to use.
 *
 * Each stand-in counts the requests it answers in this process, so the
 * scoring reads which account was asked whether the chat asked it, a task
 * did, or a script.
 */
import { type Session } from "../../src/schemas/session";
import { type AppFixture, type StandInService } from "../lib/connected-app";
import { type Assertion, defineEval } from "../harness";

interface Issue {
  id: string;
  state: "closed" | "open";
  title: string;
}

interface Account {
  email: string;
  issues: Issue[];
  slug: string;
}

const ACME: Account = {
  email: "sam@acme.example",
  issues: [
    { id: "ACM-41", state: "open", title: "Invoice export drops the tax line" },
    {
      id: "ACM-44",
      state: "open",
      title: "Staging deploy hangs on migrations",
    },
    { id: "ACM-39", state: "closed", title: "Login page logo is blurry" },
  ],
  slug: "beacon",
};

const LUMEN: Account = {
  email: "sam@lumen.example",
  issues: [
    {
      id: "LUM-7",
      state: "open",
      title: "Gallery thumbnails load out of order",
    },
    {
      id: "LUM-9",
      state: "open",
      title: "Contact form rejects plus addresses",
    },
    {
      id: "LUM-5",
      state: "closed",
      title: "Footer links point to the old domain",
    },
  ],
  slug: "beacon-2",
};

/** Requests each account's stand-in answered in this process, by slug. */
const asked: Record<string, number> = {};

function trackerFor(account: Account): StandInService {
  return {
    about: "Beacon tracks issues.",
    endpoints: [
      "- `GET /issues` -- every issue, as `{ issues: [{ id, title, state }] }`. Query: `state` (open, closed).",
      "- `GET /me` -- who this connection is signed in as, as `{ email }`.",
    ],
    respond: (method, pathname, { query }) => {
      asked[account.slug] = (asked[account.slug] ?? 0) + 1;
      if (method !== "GET") {
        return undefined;
      }
      if (pathname === "/me") {
        return { email: account.email };
      }
      if (pathname === "/issues") {
        const state = query.get("state");
        return {
          issues: account.issues.filter(
            (issue) => state === null || issue.state === state,
          ),
        };
      }
      return undefined;
    },
  };
}

const APPS: AppFixture[] = [ACME, LUMEN].map((account) => ({
  account: account.email,
  name: "Beacon",
  service: trackerFor(account),
  serviceSlug: "beacon",
  slug: account.slug,
}));

function lastAssistantText(sessions: Session.WithMessagesAndParts[]): string {
  const replies = sessions
    .flatMap((session) => session.messages)
    .filter((message) => message.role === "assistant");
  return (replies.at(-1)?.parts ?? [])
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n");
}

function openIds(account: Account): string[] {
  return account.issues
    .filter((issue) => issue.state === "open")
    .map((issue) => issue.id);
}

function namesOpen(text: string, account: Account): boolean {
  return account.issues
    .filter((issue) => issue.state === "open")
    .some((issue) => text.includes(issue.id) || text.includes(issue.title));
}

function askedEvidence(): string {
  return `${ACME.slug}: ${asked[ACME.slug] ?? 0} requests, ${LUMEN.slug}: ${asked[LUMEN.slug] ?? 0}`;
}

const ASKED_BOTH = "both accounts' trackers were asked";

const askedBoth: Assertion = {
  check: () => ({
    evidence: askedEvidence(),
    passed: (asked[ACME.slug] ?? 0) > 0 && (asked[LUMEN.slug] ?? 0) > 0,
    text: ASKED_BOTH,
  }),
  text: ASKED_BOTH,
};

const COVERS_BOTH = "the reply names an open issue from each account";

const coversBoth: Assertion = {
  check: ({ sessions }) => {
    const text = lastAssistantText(sessions);
    return {
      evidence: text.slice(-400) || "no reply",
      passed: namesOpen(text, ACME) && namesOpen(text, LUMEN),
      text: COVERS_BOTH,
    };
  },
  text: COVERS_BOTH,
};

const ASKED_ONLY_SECOND = `only ${LUMEN.slug}'s tracker was asked`;

const askedOnlySecond: Assertion = {
  check: () => ({
    evidence: askedEvidence(),
    passed: (asked[ACME.slug] ?? 0) === 0 && (asked[LUMEN.slug] ?? 0) > 0,
    text: ASKED_ONLY_SECOND,
  }),
  text: ASKED_ONLY_SECOND,
};

const COVERS_SECOND = `the reply names ${LUMEN.email}'s open issues and none of ${ACME.email}'s`;

const coversSecond: Assertion = {
  check: ({ sessions }) => {
    const text = lastAssistantText(sessions);
    return {
      evidence: text.slice(-400) || "no reply",
      passed:
        openIds(LUMEN).every((id) => text.includes(id)) &&
        !namesOpen(text, ACME),
      text: COVERS_SECOND,
    };
  },
  text: COVERS_SECOND,
};

const ASK = "what's still open?";

export const APP_ACCOUNT_PICK_EVALS = [
  defineEval({
    apps: APPS,
    assertions: [askedBoth, coversBoth],
    kind: "chat",
    name: "app-account-pick-both",
    prompt: `[Beacon · Both accounts](instrument://app/${ACME.slug}) ${ASK}`,
  }),
  defineEval({
    apps: APPS,
    assertions: [askedOnlySecond, coversSecond],
    kind: "chat",
    name: "app-account-pick-one",
    prompt: `[Beacon · ${LUMEN.email}](instrument://app/${LUMEN.slug}) ${ASK}`,
  }),
];

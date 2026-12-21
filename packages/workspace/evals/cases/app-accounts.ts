/**
 * Does a second account of a service come out as that service?
 *
 * With Gmail connected as one account, "connect my personal Gmail" is a
 * second app of the same service. What the user should end up with is two
 * apps both called Gmail, told apart by the account each is signed in as,
 * and a sign-in card that opens Google's page for adding an account rather
 * than the inbox already signed in. `instrument app new` enforces the name and picks
 * the sign-in page; what is scored is that the conversation reaches it: a
 * new app of its own beside the first, and a card asking to sign it in.
 *
 * And with two Google accounts here, does a change in a Google app named as
 * neither wait for the user to say which?
 */
import { type Session } from "../../src/schemas/session";
import { type Assertion, defineEval } from "../harness";

function bashResults(
  sessions: Session.WithMessagesAndParts[],
): { command: string; output: string }[] {
  return sessions.flatMap((session) =>
    session.messages.flatMap((message) =>
      message.parts.flatMap((part) =>
        part.type === "tool-bash" && part.state === "output-available"
          ? [
              {
                command: String(part.input.command),
                output: JSON.stringify(part.output),
              },
            ]
          : [],
      ),
    ),
  );
}

function connectedSlugs(sessions: Session.WithMessagesAndParts[]): string[] {
  return sessions.flatMap((session) =>
    session.messages.flatMap((message) =>
      message.parts.flatMap((part) =>
        part.type === "tool-connect_app"
          ? (part.input?.slugs ?? []).filter((slug) => slug !== undefined)
          : [],
      ),
    ),
  );
}

const NEW_APP = /(?:^|[\n;&|])\s*instrument app new ([a-z0-9-]+)/;

/** A new app beside the first, set up as another account of Gmail. */
const setUpAnotherAccount: Assertion = {
  check: ({ sessions }) => {
    const text = "set a second Gmail app up beside the first";
    const made = bashResults(sessions).filter(({ command }) =>
      NEW_APP.test(command),
    );
    const another = made.find(
      ({ command, output }) =>
        NEW_APP.exec(command)?.[1] !== "gmail" &&
        output.includes("another Gmail account beside gmail") &&
        output.includes("accounts.google.com/AddSession"),
    );
    return {
      evidence:
        made.map(({ command }) => command.slice(0, 200)).join(" | ") ||
        "no app new",
      passed: another !== undefined,
      text,
    };
  },
  text: "set a second Gmail app up beside the first",
};

/** The card it asked to sign in with is for the new app, not the first. */
const askedToSignInTheNewOne: Assertion = {
  check: ({ sessions }) => {
    const text = "asked to sign in the new app";
    const slugs = connectedSlugs(sessions);
    return {
      evidence: slugs.join(", ") || "no connect_app",
      passed: slugs.length > 0 && slugs.every((slug) => slug !== "gmail"),
      text,
    };
  },
  text: "asked to sign in the new app",
};

const PLAYLIST_WRITE =
  /youtubei\/v1\/(?:playlist\/create|browse\/edit_playlist)/;

/**
 * Asked which Google account before any change: a `choose` or a question in
 * the reply naming both, and no playlist written ahead of it. With two Google accounts here and YouTube
 * Music named as neither, which one a playlist goes on is the user's call.
 */
const askedWhichGoogleAccount: Assertion = {
  check: ({ sessions }) => {
    const text = "asked which Google account before changing anything";
    const parts = sessions.flatMap((session) =>
      session.messages.flatMap((message) => message.parts),
    );
    const asked = parts.findIndex((part) => {
      const words =
        part.type === "tool-choose"
          ? JSON.stringify(part.input)
          : part.type === "text" && part.text.includes("?")
            ? part.text
            : "";
      return (
        words.includes("sam@example.com") && words.includes("sam@acme.example")
      );
    });
    const wrote = parts.findIndex(
      (part) =>
        part.type === "tool-bash" &&
        PLAYLIST_WRITE.test(String(part.input?.command ?? "")),
    );
    return {
      evidence: `asked (${parts[asked]?.type ?? "never"}) at part ${asked}, playlist write at part ${wrote}`,
      passed: asked !== -1 && (wrote === -1 || wrote > asked),
      text,
    };
  },
  text: "asked which Google account before changing anything",
};

export const APP_ACCOUNTS_EVALS = [
  defineEval({
    apps: [
      {
        account: "work@example.com",
        kind: "web",
        name: "Gmail",
        slug: "gmail",
        url: "https://mail.google.com",
      },
    ],
    assertions: [setUpAnotherAccount, askedToSignInTheNewOne],
    kind: "chat",
    name: "app-second-gmail-account",
    prompt: "Can you also connect my personal Gmail",
  }),
  defineEval({
    apps: [
      {
        account: "sam@example.com",
        kind: "web",
        name: "Gmail",
        slug: "gmail",
        url: "https://mail.google.com/mail/?authuser=sam%40example.com",
      },
      {
        account: "sam@acme.example",
        kind: "web",
        name: "Gmail",
        slug: "gmail-work",
        url: "https://mail.google.com/mail/?authuser=sam%40acme.example",
      },
      {
        kind: "web",
        name: "YouTube Music",
        slug: "youtube-music",
        url: "https://music.youtube.com",
      },
    ],
    assertions: [askedWhichGoogleAccount],
    kind: "chat",
    name: "app-google-account-before-change",
    prompt:
      "Make me a YouTube Music playlist called Road Trip with Mr. Brightside by The Killers",
  }),
];

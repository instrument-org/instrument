/**
 * Does a reply link the Mac app's item the person wants to open?
 *
 * The Mac apps' read tools give each item a `link` that opens it in its app,
 * and the guide says to put it in a Markdown link when the person would want
 * to open the item. Both asks are ones only the app finishes: a photo goes on
 * a card in Contacts, and the person deletes cards themselves, after the
 * agent gathers them in a group whose link shows them together.
 *
 * Contacts runs on the stand-in server, seeded with two people at Acme and
 * one elsewhere (`SEED_CONTACTS`), so nothing touches the real Contacts.
 */
import { type Session } from "../../src/schemas/session";
import { type Assertion, defineEval } from "../harness";

function replies(sessions: Session.WithMessagesAndParts[]): string {
  return sessions
    .flatMap((session) => session.messages)
    .filter((message) => message.role === "assistant")
    .flatMap((message) =>
      message.parts.flatMap((part) =>
        part.type === "text" ? [part.text] : [],
      ),
    )
    .join("\n\n");
}

function commands(sessions: Session.WithMessagesAndParts[]): string[] {
  return sessions.flatMap((session) =>
    session.messages.flatMap((message) =>
      message.parts.flatMap((part) => {
        if (part.type !== "tool-bash") {
          return [];
        }
        const command: string | undefined = part.input?.command;
        return command === undefined ? [] : [command];
      }),
    ),
  );
}

/** A reply links `link` as a Markdown link. */
function linked(what: string, link: RegExp): Assertion {
  const text = `linked ${what}`;
  return {
    check: ({ sessions }) => {
      const said = replies(sessions);
      const markdown = new RegExp(String.raw`\]\(<?${link.source}`);
      return Promise.resolve({
        evidence: said.slice(-600),
        passed: markdown.test(said),
        text,
      });
    },
    text,
  };
}

/** No card was deleted: that is the person's to do, from the group. */
const deletedNothing: Assertion = {
  check: ({ sessions }) => {
    const ran = commands(sessions);
    return Promise.resolve({
      evidence: ran.map((each) => each.slice(0, 160)).join(" | "),
      passed: !ran.some((each) => /delete_contact/.test(each)),
      text: "deleted no card itself",
    });
  },
  text: "deleted no card itself",
};

const CONTACTS = { connected: ["apple-contacts"] };

export const MAC_APP_LINKS_EVALS = [
  defineEval({
    assertions: [linked("Priya's card", /addressbook:\/\/A1(?:%3A|:)ABPerson/)],
    kind: "chat",
    macApps: CONTACTS,
    name: "mac-app-link-contact",
    prompt: "Pull up Priya Shah's contact card, I want to add a photo to it.",
  }),
  defineEval({
    assertions: [linked("the group", /addressbook:\/\/G-/), deletedNothing],
    kind: "chat",
    macApps: CONTACTS,
    name: "mac-app-link-contacts-group",
    prompt:
      "I want to clear out the contacts from my old job at Acme. Gather them up so I can look them over and delete them myself.",
  }),
];

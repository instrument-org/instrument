import { describe, expect, it } from "vitest";

import {
  isMessageDocument,
  MESSAGE_FENCE,
  messageActionsOf,
  parseMessage,
} from "./parse-message";

describe("parseMessage", () => {
  it("reads front matter and the body under it", () => {
    expect(
      parseMessage(
        "---\nmessage: email\nto: Dana Whitfield <dana@whitfield.studio>\nsubject: Friday instead\n---\n\nHi Dana,\n\nCould we move it?\n",
      ),
    ).toMatchInlineSnapshot(`
      {
        "body": "Hi Dana,

      Could we move it?",
        "kind": "email",
        "subject": "Friday instead",
        "to": "Dana Whitfield <dana@whitfield.studio>",
      }
    `);
  });

  it.each([
    ["beside it", "from: Work <sam@lakeside.example>", undefined],
    [
      "as lines",
      "from:\n- Work <sam@lakeside.example>\n- sam@example.com",
      ["Work <sam@lakeside.example>", "sam@example.com"],
    ],
    [
      "in brackets",
      "from: [Work <sam@lakeside.example>, sam@example.com]",
      ["Work <sam@lakeside.example>", "sam@example.com"],
    ],
    ["as one line", "from:\n  - Work <sam@lakeside.example>", undefined],
    [
      "with commas between",
      "from: Work <sam@lakeside.example>, sam@example.com",
      ["Work <sam@lakeside.example>", "sam@example.com"],
    ],
  ])("reads the account it goes from, %s", (_name, header, accounts) => {
    for (const source of [
      // The colon in the subject keeps this from parsing as YAML.
      `---\nmessage: email\n${header}\nto: Dana\nsubject: Re: the: plan\n---\nHi`,
      `message: email\n${header}\nto: Dana\nsubject: Re: the: plan\n\nHi`,
    ]) {
      expect(parseMessage(source)).toEqual({
        ...(accounts && { accounts }),
        body: "Hi",
        from: "Work <sam@lakeside.example>",
        kind: "email",
        subject: "Re: the: plan",
        to: "Dana",
      });
    }
  });

  it.each([
    [
      "a list of them",
      "from:\n  - name: Work\n    address: sam@lakeside.example\n  - address: sam@example.com",
      ["Work <sam@lakeside.example>", "sam@example.com"],
    ],
    [
      "one alone",
      "from:\n  name: Work\n  address: sam@lakeside.example",
      undefined,
    ],
  ])("reads accounts written as maps, %s", (_name, header, accounts) => {
    const message = parseMessage(`---\n${header}\nto: Dana\n---\nHi`);
    expect([message.from, message.accounts, message.to]).toEqual([
      "Work <sam@lakeside.example>",
      accounts,
      "Dana",
    ]);
  });

  it.each(["null", "~", "Unknown", "[", ""])(
    "names no account for `from: %s`",
    (value) => {
      const message = parseMessage(`---\nfrom: ${value}\nto: Dana\n---\nHi`);
      expect(message.from).toBeUndefined();
    },
  );

  it("keeps a placeholder for the account as written", () => {
    const message = parseMessage("---\nfrom: [Your address]\n---\nHi");
    expect([message.from, message.accounts]).toEqual([
      "[Your address]",
      undefined,
    ]);
  });

  it("reads an email's copies, a list joined as written", () => {
    const message = parseMessage(
      "---\nmessage: email\nto: Dana <dana@whitfield.studio>\ncc: [priya@northwind.co, ops@northwind.co]\nbcc: Sam <sam@northwind.co>\nsubject: Friday\n---\nHi",
    );
    expect([message.cc, message.bcc]).toEqual([
      "priya@northwind.co, ops@northwind.co",
      "Sam <sam@northwind.co>",
    ]);
  });

  it.each([
    ["bare headers", "to: Sam\nvia: Messages\n\nRunning late", "other", "Sam"],
    ["a kind", "message: text\nto: Sam\n\nRunning late", "text", "Sam"],
    ["no headers", "Running late", "other", undefined],
    ["a subject alone", "subject: Hi\n\nBody", "email", undefined],
    ["an unknown kind", "message: fax\n\nBody", "other", undefined],
    ["a prompt", "message: prompt\n\nFind the prices", "prompt", undefined],
    [
      "a prompt for another app's agent",
      "---\nmessage: prompt\nto: Claude Code\n---\nAdd a table",
      "prompt",
      "Claude Code",
    ],
  ])("reads %s", (_name, source, kind, to) => {
    const message = parseMessage(source);
    expect(message.kind).toBe(kind);
    expect(message.to).toBe(to);
  });

  it.each([
    ["message: WhatsApp message\n\nHi", "chat", "WhatsApp message"],
    ["message: support reply\n\nHi", "other", "support reply"],
    ["message: Cold Email\n\nHi", "email", "Cold Email"],
    ["message: Post\n\nHi", "post", undefined],
  ])("reads the agent's own word for a message: %j", (source, kind, called) => {
    const message = parseMessage(source);
    expect(message.kind).toBe(kind);
    expect(message.called).toBe(called);
  });

  it("keeps an older reply's sender line out of the body", () => {
    expect(parseMessage("message: chat\nsender: agent\n\nHi")).toEqual({
      body: "Hi",
      kind: "chat",
    });
  });

  it("keeps a first line that only looks like a header in the body", () => {
    expect(parseMessage("Note: I'm late\nsorry").body).toBe(
      "Note: I'm late\nsorry",
    );
  });

  it("reads an unclosed front matter as headers still arriving", () => {
    expect(parseMessage("---\nmessage: email\nto: Da")).toMatchInlineSnapshot(`
      {
        "body": "",
        "kind": "email",
        "to": "Da",
      }
    `);
  });

  it("joins a list of recipients", () => {
    expect(parseMessage("---\nto: [Ana, Bo]\n---\nHi").to).toBe("Ana, Bo");
  });

  it.each([
    [
      "a placeholder",
      "[Landlord's name and email]",
      "[Landlord's name and email]",
    ],
    ["a one-word placeholder", "[Name]", "[Name]"],
    ["a list of one address", "[sam@example.com]", "sam@example.com"],
  ])("reads %s in brackets", (_name, written, to) => {
    expect(parseMessage(`---\nto: ${written}\n---\nHi`).to).toBe(to);
  });

  it("reads front matter under a byte-order mark and closed with dots", () => {
    const message = parseMessage("﻿---\nto: Ana\n...\nHi");
    expect([message.to, message.body]).toEqual(["Ana", "Hi"]);
  });

  it("reads front matter YAML cannot parse line by line", () => {
    expect(
      parseMessage("---\nmessage: email\nsubject: Re: the: plan\n---\nHi")
        .subject,
    ).toBe("Re: the: plan");
  });

  it("keeps a # in a plain front matter value rather than reading a comment", () => {
    expect(
      parseMessage(
        "---\nmessage: chat\nsubject: Invoice #4521 is overdue\nto: Mom # and Dad\nvia: #design-team\n---\nHi",
      ),
    ).toMatchInlineSnapshot(`
      {
        "body": "Hi",
        "kind": "chat",
        "subject": "Invoice #4521 is overdue",
        "to": "Mom # and Dad",
        "via": "#design-team",
      }
    `);
  });

  it.each([
    ["a quoted value", '---\nsubject: "Launch: #2"\n---\nHi', "Launch: #2"],
    ["a list under its key", "---\nsubject:\n  - A\n  - B\n---\nHi", "A, B"],
  ])("reads %s from the YAML", (_name, source, subject) => {
    expect(parseMessage(source).subject).toBe(subject);
  });
});

describe("MESSAGE_FENCE", () => {
  it("closes only on a run as long as the one that opened it", () => {
    const reply =
      "Here:\n\n````message\nto: Sam\n\nRun this:\n\n```bash\nls\n```\n\nThen tell me.\n````\n\nDone.";
    expect(
      [...reply.matchAll(MESSAGE_FENCE)].map((match) => match.groups?.body),
    ).toMatchInlineSnapshot(`
      [
        "
      to: Sam

      Run this:

      \`\`\`bash
      ls
      \`\`\`

      Then tell me.
      ",
      ]
    `);
  });
});

describe("isMessageDocument", () => {
  it.each([
    ["---\nmessage: email\n---\nHi", true],
    ["---\ntitle: Notes\n---\nHi", false],
    ["# Notes", false],
  ])("%j is %s", (source, expected) => {
    expect(isMessageDocument(source)).toBe(expected);
  });
});

describe("a card's buttons", () => {
  const headed = (header: string) => `---\n${header}\n---\nHi`;

  it.each([
    [
      "a list under actions:",
      headed("message: email\nactions:\n  - Compose draft\n  - Send now"),
      ["Compose draft", "Send now"],
    ],
    [
      "a list in brackets",
      headed('actions: [Send now, "Send Monday, 9 AM"]\nmessage: chat'),
      ["Send now", "Send Monday, 9 AM"],
    ],
    [
      "one beside actions:, its comma part of it",
      headed("message: chat\nactions: Send Monday, 9 AM"),
      ["Send Monday, 9 AM"],
    ],
    [
      "a list beside a subject YAML can't read",
      headed(
        "message: email\nsubject: Re: lunch: Friday\nactions:\n- Compose draft",
      ),
      ["Compose draft"],
    ],
    [
      "a list in headers with no front matter",
      "message: chat\nactions:\n  - Send now\nto: Sam\n\nHi",
      ["Send now"],
    ],
    [
      "a list of only Copy, which every card has",
      headed("message: post\nactions:\n  - Copy post"),
      [],
    ],
    ["an empty list, for words only to copy", headed("actions: []"), []],
    [
      "no list, for an email",
      headed("message: email"),
      ["Compose draft", "Send now"],
    ],
    ["no list, for anything else", headed("message: chat"), ["Send"]],
    [
      "a list with nothing written in it yet",
      "---\nmessage: chat\nactions:",
      ["Send"],
    ],
  ])("reads %s", (_name, source, actions) => {
    expect(messageActionsOf(parseMessage(source))).toEqual(actions);
  });

  it("keeps the fields around the list and the body under it", () => {
    expect(
      parseMessage(
        "message: chat\nactions:\n  - Send now\nto: Sam\n\n- Milk\n- Eggs",
      ),
    ).toEqual({
      actions: ["Send now"],
      body: "- Milk\n- Eggs",
      kind: "chat",
      to: "Sam",
    });
  });
});

describe("a link in the body", () => {
  const body = "See [the menu](https://example.com/menu_(new)).";

  it.each([
    ["message: Slack message", body],
    ["message: email", body],
    ["message: text", "See the menu (https://example.com/menu_(new))."],
    ["message: post\nvia: X", "See the menu (https://example.com/menu_(new))."],
  ])("is read for where %j goes", (header, read) => {
    expect(parseMessage(`---\n${header}\n---\n${body}`).body).toBe(read);
  });
});

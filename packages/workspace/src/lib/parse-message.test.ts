import { describe, expect, it } from "vitest";

import {
  isMessageDocument,
  MESSAGE_FENCE,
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
    ["agent", "agent"],
    ["Agent", "agent"],
    ["user", undefined],
    ["", undefined],
  ])("reads sender %j as %j", (written, sender) => {
    expect(
      parseMessage(`---\nmessage: chat\nsender: ${written}\n---\nHi`).sender,
    ).toBe(sender);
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

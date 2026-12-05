import { describe, expect, it } from "vitest";

import { StoreId } from "../../schemas/store-id";
import { viewContextModelNote } from "./view-context-model-text";

describe("viewContextModelNote", () => {
  it("names every address put on the message, however many", () => {
    const links = Array.from({ length: 12 }, (_, at) => ({
      url: `https://shop.example/${at.toString()}`,
    }));
    const note = viewContextModelNote({
      links: [
        ...links,
        { title: "Porto trip", url: "instrument://chat/2026-10-02-porto" },
      ],
      screen: "home",
    });
    for (const { url } of links) {
      expect(note).toContain(url);
    }
    expect(note).toContain("[Porto trip](instrument://chat/2026-10-02-porto)");
  });

  // A chat dropped on the box goes as its address, which the agent is
  // given as the link it writes for a chat, with where to read it.
  it("names a chat put on the message as a chat link, with its records to read", () => {
    expect([
      viewContextModelNote({
        links: [
          { title: "Porto trip", url: "instrument://chat/2026-10-02-porto" },
          { url: "https://flights.example/lis" },
        ],
        screen: "conversation",
      }),
      viewContextModelNote({
        links: [
          { title: "Porto trip", url: "instrument://chat/2026-10-02-porto" },
          { title: "Lisbon hotels", url: "instrument://chat/2026-10-05-lis" },
        ],
        screen: "home",
      }),
    ]).toMatchInlineSnapshot(`
      [
        "
      <instrument-system-note>
      They attached the chat [Porto trip](instrument://chat/2026-10-02-porto). Its records are in \`$INSTRUMENT_CHATS/2026-10-02-porto/\`, read-only: read them for what was said and done there (the \`chat-history\` skill says what is in them). Its pages and tabs are that chat's, not yours to read or hand to a task.
      </instrument-system-note>
      <instrument-system-note>
      They put this address on the message: https://flights.example/lis. None is open in a tab of theirs; "this" and "these" can refer to it.
      </instrument-system-note>",
        "
      <instrument-system-note>
      They attached the chats [Porto trip](instrument://chat/2026-10-02-porto), [Lisbon hotels](instrument://chat/2026-10-05-lis). Each one's records are in \`$INSTRUMENT_CHATS/<id>/\`, read-only: read them for what was said and done there (the \`chat-history\` skill says what is in them). Each one's pages and tabs are that chat's, not yours to read or hand to a task.
      </instrument-system-note>",
      ]
    `);
  });

  // What may be done with what is on screen is the permission rules' to say
  // when the agent tries, so the note names the thing and nothing more.
  it("names a file or folder on screen without saying what the agent may do with it", () => {
    const folder = { display: "~/Notes", selected: [] };
    expect([
      viewContextModelNote({
        file: { name: "plan.md", path: "/Users/casey/Notes/plan.md" },
        folder,
        screen: "file",
      }),
      viewContextModelNote({ folder, screen: "computer" }),
    ]).toMatchInlineSnapshot(`
      [
        "
      <instrument-system-note>
      When the user sent this, the folder view showed the file \`/Users/casey/Notes/plan.md\` open. "This file", "this" and "it" refer to it. It sits in \`~/Notes\`, which "this folder" means.
      </instrument-system-note>",
        "
      <instrument-system-note>
      When the user sent this, the folder view showed the folder \`~/Notes\`. "This folder", "here", "in here" and "these" refer to that.
      </instrument-system-note>",
      ]
    `);
  });

  it("names what was picked to go with the message after the screen", () => {
    expect(
      viewContextModelNote({
        chosen: [
          {
            kind: "file",
            mount: "/Users/casey/Notes/plan.md",
            name: "plan.md",
            path: "/Users/casey/Notes/plan.md",
          },
          { kind: "folder", name: "Backup", path: "/Volumes/Backup" },
        ],
        screen: "home",
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      They chose to send these with the message: the file \`/Users/casey/Notes/plan.md\`; the folder \`/Volumes/Backup\`. "This", "these" and "it" refer to them first, then to what was on screen.
      </instrument-system-note>"
    `);
  });

  it("says nothing when the chat alone was in view", () => {
    expect(
      viewContextModelNote({ screen: "conversation", tabs: [] }),
    ).toMatchInlineSnapshot(`""`);
  });

  it("reads a message asked in Help as a question about Instrument", () => {
    expect(viewContextModelNote({ screen: "help", url: "/help" }))
      .toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      When the user sent this, the window showed Instrument's Help page, where people ask about Instrument itself. Read the message as a question about Instrument unless it names something else.
      </instrument-system-note>"
    `);
  });

  it("names the card's question on show, so a bare number in the reply answers it", () => {
    expect(
      viewContextModelNote({
        question: {
          at: 2,
          choices: ["10 agents", "25 agents", "50 agents"],
          of: 4,
          text: "Which team size should I compare prices at?",
        },
        screen: "conversation",
        tabs: [],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      Your card was up, on question 2 of 4, "Which team size should I compare prices at?" (1. 10 agents; 2. 25 agents; 3. 50 agents). A number or a choice's words in this message answer that question.
      </instrument-system-note>"
    `);
  });

  it("hands over a card the user edited in place, as it now reads", () => {
    expect(
      viewContextModelNote({
        editedMessages: [
          {
            body: "Hi Marcy,\n\nCould someone come by Thursday?\n\nCasey",
            card: {
              fence: 0,
              partId: StoreId.PartSchema.parse(
                "prt_01JF8Z9Q4M7N2X3V5B6C7D8E9F",
              ),
            },
            kind: "email",
            subject: "Dishwasher still broken",
            to: "Marcy <marcy@example.com>",
          },
        ],
        screen: "conversation",
        tabs: [],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      The user edited your email card (prt_01JF8Z9Q4M7N2X3V5B6C7D8E9F:0) in place and hasn't sent it. It now reads:
      To: Marcy <marcy@example.com>
      Subject: Dishwasher still broken

      Hi Marcy,

      Could someone come by Thursday?

      Casey

      Revise from this version and keep their changes.
      </instrument-system-note>"
    `);
  });

  it("names another chat the user had open, and nothing in it", () => {
    expect(
      viewContextModelNote({
        chat: { id: "2026-10-02-porto", title: "Porto trip" },
        screen: "chat",
        tabs: [],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      When the user sent this, the window showed another chat, "Porto trip" ([Porto trip](instrument://chat/2026-10-02-porto)): its pages and tabs are that chat's, not yours to read or hand to a task. "That chat" refers to it.
      </instrument-system-note>"
    `);
  });

  it("names every tab by its id, and the task at work in one", () => {
    expect(
      viewContextModelNote({
        screen: "home",
        tabs: [
          { at: "/new-tab", id: "screen-1", title: "New tab" },
          {
            at: "https://example.com/",
            heldBy: { id: "read-the-page", title: "Read the page" },
            id: "tab_01M3AX9RF3C2E9RTATMB602W0B",
            title: "Example",
          },
        ],
      }),
    ).toMatchInlineSnapshot(`
      "
      Tabs in their tab group: "New tab" at /new-tab (tab screen-1); "Example" at https://example.com/ (tab tab_01M3AX9RF3C2E9RTATMB602W0B, task read-the-page is working in it)."
    `);
  });

  it("names a page of the user's own outside the chat by its tab, and the two ways to work in it", () => {
    expect(
      viewContextModelNote({
        page: {
          tab: "tab_01M5Q1ZK8AAAAAAAAAAAAAAAAA",
          tabs: [],
          theirs: true,
          title: "Amazon.com. Spend less. Smile more.",
          url: "https://www.amazon.com/?ref_=nav_signin",
        },
        screen: "browser",
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      When the user sent this, the browser showed "Amazon.com. Spend less. Smile more." at https://www.amazon.com/?ref_=nav_signin, in their own tab tab_01M5Q1ZK8AAAAAAAAAAAAAAAAA, outside their tab group. "This page", "this site", "this" and "here" refer to it. agent-browser drives only your tab group's tabs, so to act in this very tab when they ask you to, move it into your group first (\`instrument window move tab_01M5Q1ZK8AAAAAAAAAAAAAAAAA --group <your group>\`); for work that needs only the site, open its address in a tab of your own, which has their sign-ins but not what they typed or scrolled to.
      </instrument-system-note>"
    `);
  });

  it("marks the task at work in the page on screen and in the others", () => {
    expect(
      viewContextModelNote({
        page: {
          tab: "tab_01M3AX9RF3C2E9RTATMB602W0B",
          tabs: [
            {
              heldBy: { id: "read-the-page", title: "Read the page" },
              id: "tab_01M3AX9RF3C2E9RTATMB602W0B",
              title: "Example",
              url: "https://example.com/",
            },
            {
              heldBy: { id: "compare-prices", title: "Compare prices" },
              id: "tab_01M3AX9RF3C2E9RTATMB602W0C",
              title: "Shop",
              url: "https://shop.example/",
            },
          ],
          title: "Example",
          url: "https://example.com/",
        },
        screen: "browser",
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      When the user sent this, the browser showed "Example" at https://example.com/ (tab tab_01M3AX9RF3C2E9RTATMB602W0B, task read-the-page is working in it). "This page", "this site", "this" and "here" refer to it.
      Other pages in their tab group, not on screen: "Shop" at https://shop.example/ (tab tab_01M3AX9RF3C2E9RTATMB602W0C, task compare-prices is working in it).
      </instrument-system-note>"
    `);
  });

  // Stored as the shell spelled them when the message was sent, so a chat
  // sent from Windows reads the same on a Mac.
  it("names files by the path the message stored for the agent", () => {
    const windows = (hostPath: string) =>
      `/c/${hostPath.slice(3).replaceAll("\\", "/")}`;
    const data = {
      chosen: [
        {
          agentPath: "/c/Users/sam/a.txt",
          kind: "file" as const,
          name: "a.txt",
          path: "C:\\Users\\sam\\a.txt",
        },
      ],
      file: {
        agentPath: "/c/Users/sam/b.txt",
        name: "b.txt",
        path: "C:\\Users\\sam\\b.txt",
      },
      screen: "file" as const,
    };
    const onMac = viewContextModelNote(data);
    expect(onMac).toContain("`/c/Users/sam/b.txt`");
    expect(onMac).toContain("`/c/Users/sam/a.txt`");
    expect(viewContextModelNote(data, windows)).toBe(onMac);
  });
});

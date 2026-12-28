import { describe, expect, it } from "vitest";

import { StoreId } from "../../schemas/store-id";
import { taskEventModelNote } from "./task-event-model-text";

const TASK_ID = StoreId.SessionSchema.parse("ses_01K4M7V0A7T2B9S6QH4Z3X1C5D");

describe("taskEventModelNote", () => {
  // The exact words are the check: each is read as the whole of what to do.
  it("asks for one answer from tasks started together", () => {
    const event = {
      handle: "t2",
      sessionId: TASK_ID,
      status: "done" as const,
      summary: "Nine shelves.",
      title: "List the shelves",
    };
    expect(
      taskEventModelNote({
        events: [event],
        quiet: true,
        stillWorking: ["t1", "t3"],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      A task you created has finished, while others you started with it are still working (t1, t3):
      - t2 ("List the shelves") finished a turn. It said:
            Nine shelves.
      This note did not wake you, and the user has not been told. Leave it unsaid unless they ask: a note wakes you when the last of them is through, and one answer then covers them all. If you stop the rest yourself, give that answer then.
      </instrument-system-note>"
    `);
    expect(taskEventModelNote({ earlier: ["t1", "t3"], events: [event] }))
      .toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      A task you created has finished:
      - t2 ("List the shelves") finished a turn. It said:
            Nine shelves.
      Nobody typed anything; this note is why you are awake. t1, t3, started with it, finished before this, each told in a note above that did not wake you. All of them are through now, so give the user one answer that covers them all, leaving out what you already told them. What they found or made is yours to pass on, as the answer, in the conversation as it stands now: what it means for the user, with what the user asked for or will open in the files fence, or nothing when they have since moved on or said they do not want it.
      </instrument-system-note>"
    `);
    expect(
      taskEventModelNote({
        earlier: ["t1"],
        events: [{ ...event, stoppedBy: "person", summary: undefined }],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      The user stopped a task you created:
      - t2 ("List the shelves") was stopped by the user and did not finish. Leave it stopped unless they ask for it again. It said nothing.
      Nobody typed anything; this note is why you are awake. t1, started with it, finished before this, each told in a note above that did not wake you. All of them are through now, so give the user one answer that covers them all, leaving out what you already told them. What they found or made is yours to pass on, as the answer, in the conversation as it stands now: what it means for the user, with what the user asked for or will open in the files fence, or nothing when they have since moved on or said they do not want it.
      </instrument-system-note>"
    `);
    expect(
      taskEventModelNote({
        events: [
          {
            ...event,
            ended: "Timed out",
            resumable: true,
            status: "error",
            summary: undefined,
          },
        ],
        stillWorking: ["t1"],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      A task you created has finished:
      - t2 ("List the shelves") stopped with an error, "Timed out". \`instrument task send t2\` picks it up again.
      Nobody typed anything; this note is why you are awake. t1, started with it, still works, and a note wakes you when the last is through. Deal only with what is above now, and keep the answer until then.
      </instrument-system-note>"
    `);
  });

  it("carries the receipt as a block, and names what the task left running with each command cut to fit", () => {
    const note = taskEventModelNote({
      events: [
        {
          activeMs: 203_590,
          files: ["/Users/sam/Instrument/report.md"],
          running: [
            {
              command:
                "rg -l --hidden --glob '!**/.git/**' --glob '!**/node_modules/**' --glob '!**/Library/Caches/**' -i 'obsidian|appId|vault' /Users/sam 2>/dev/null | head -200",
              id: "bg_1",
              runningForMs: 431_000,
            },
            {
              command: "node work/server.js",
              id: "bg_2",
              runningForMs: 61_000,
            },
          ],
          status: "done",
          summary:
            "Located the note and wrote the report beside it.\n\n```files\n/Users/sam/Instrument/report.md\n```",
          sessionId: TASK_ID,
          title: "Find project status note",
          tokens: 424_546,
        },
      ],
    });
    expect(note).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      A task you created has finished:
      - ses_01K4M7V0A7T2B9S6QH4Z3X1C5D ("Find project status note") finished a turn (3 minutes of work, 425K tokens so far). It said:
            Located the note and wrote the report beside it.

            \`\`\`files
            /Users/sam/Instrument/report.md
            \`\`\`
        It left running in the background: bg_1 \`rg -l --hidden --glob '!**/.git/**' --glob '!**/node_modules/**' --glob '!**/Li…\` (7 minutes), bg_2 \`node work/server.js\` (1 minute). Stop what the user does not need with \`instrument task stop ses_01K4M7V0A7T2B9S6QH4Z3X1C5D <bg id>\`, or all of it with \`instrument task stop ses_01K4M7V0A7T2B9S6QH4Z3X1C5D --all\`; a server they are using stays.
      Nobody typed anything; this note is why you are awake. What it found or made is yours to pass on, as the answer, in the conversation as it stands now: what it means for the user, with what the user asked for or will open in the files fence, or nothing when they have since moved on or said they do not want it.
      </instrument-system-note>"
    `);
  });

  it("says what the task was refused for being a task, and the chat's own cards still open", () => {
    const note = taskEventModelNote({
      events: [
        {
          activeMs: 13_600,
          chatQuestions: ["Which planet is your favorite?"],
          handle: "t1",
          refused: ["instrument task new", "choose"],
          status: "done",
          summary:
            "The task command wouldn't start from this chat, so the work was done directly. The question card also failed to appear.",
          sessionId: TASK_ID,
          title: "Haikus for each planet",
          tokens: 134_585,
        },
      ],
    });
    expect(note).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      A task you created has finished:
      - t1 ("Haikus for each planet") finished a turn (14 seconds of work, 135K tokens so far). It said:
            The task command wouldn't start from this chat, so the work was done directly. The question card also failed to appear.
        Refused because it is a task: \`instrument task new\`, \`choose\`.
      Still open on your own card, unanswered: "Which planet is your favorite?".
      Nobody typed anything; this note is why you are awake. What it found or made is yours to pass on, as the answer, in the conversation as it stands now: what it means for the user, with what the user asked for or will open in the files fence, or nothing when they have since moved on or said they do not want it.
      </instrument-system-note>"
    `);
  });

  it("reads the chat's own cards from the newest event, where none means none open", () => {
    const event = {
      sessionId: TASK_ID,
      status: "done" as const,
      summary: "Done.",
      title: "Haikus",
    };
    const note = taskEventModelNote({
      events: [
        { ...event, chatQuestions: ["Which planet is your favorite?"] },
        { ...event, title: "Limericks" },
      ],
    });
    expect(note).not.toContain("Still open on your own card");
  });

  it("says how a turn ended in place of the words it did not say", () => {
    const note = taskEventModelNote({
      events: [
        {
          activeMs: 120_000,
          ended: "Stopped while locating any bundled QuickJS runtime",
          status: "done",
          sessionId: TASK_ID,
          title: "Demonstrate the JavaScript runner",
          tokens: 40_000,
        },
        {
          ended: "Stopped at the 200-step limit",
          resumable: true,
          status: "done",
          sessionId: StoreId.SessionSchema.parse(
            "ses_01K4W2N8E5G0P3R7KJ6Y1T9M4F",
          ),
          title: "Audit the vault",
        },
        {
          ended: "Model is busy",
          resumable: true,
          status: "error",
          sessionId: StoreId.SessionSchema.parse(
            "ses_01K4W2Q3H6D8V5C1NX0B7R2T9A",
          ),
          title: "Draft the brief",
        },
      ],
    });
    expect(note).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      Tasks you created have finished:
      - ses_01K4M7V0A7T2B9S6QH4Z3X1C5D ("Demonstrate the JavaScript runner") was stopped while locating any bundled QuickJS runtime (2 minutes of work, 40K tokens so far).
      - ses_01K4W2N8E5G0P3R7KJ6Y1T9M4F ("Audit the vault") was stopped at the 200-step limit. \`instrument task send ses_01K4W2N8E5G0P3R7KJ6Y1T9M4F\` picks it up again.
      - ses_01K4W2Q3H6D8V5C1NX0B7R2T9A ("Draft the brief") stopped with an error, "Model is busy". \`instrument task send ses_01K4W2Q3H6D8V5C1NX0B7R2T9A\` picks it up again.
      Nobody typed anything; this note is why you are awake. What it found or made is yours to pass on, as the answer, in the conversation as it stands now: what it means for the user, with what the user asked for or will open in the files fence, or nothing when they have since moved on or said they do not want it.
      </instrument-system-note>"
    `);
    expect(note).not.toContain("said nothing");
  });

  it("says nothing about the background when nothing was left there", () => {
    const note = taskEventModelNote({
      events: [{ status: "done", sessionId: TASK_ID, title: "hey" }],
    });
    expect(note).not.toContain("background");
  });

  it("names the pages a task left open by the tab ids `instrument window show` takes", () => {
    const note = taskEventModelNote({
      events: [
        {
          status: "done",
          summary: "The cart is ready.",
          tabs: [
            {
              id: "ses_01M48PS7HWJZEM6M3D3PA0CS8Z",
              openedBy: "task",
              url: "https://unscentedco.com/cart",
            },
            { id: "ses_01M48PS7HWJZEM6M3D3PA0CS90", openedBy: "handed" },
            {
              id: "tab_01M48PS7HWJZEM6M3D3PA0CS91",
              theirs: true,
              url: "https://unscentedco.com/orders",
            },
          ],
          sessionId: TASK_ID,
          title: "Optimize the cart",
        },
      ],
    });
    expect(note).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      A task you created has finished:
      - ses_01K4M7V0A7T2B9S6QH4Z3X1C5D ("Optimize the cart") finished a turn. It said:
            The cart is ready.
        Its pages still open in the window: https://unscentedco.com/cart (tab ses_01M48PS7HWJZEM6M3D3PA0CS8Z), a blank page (tab ses_01M48PS7HWJZEM6M3D3PA0CS90), https://unscentedco.com/orders (tab tab_01M48PS7HWJZEM6M3D3PA0CS91, the user's own).
      Nobody typed anything; this note is why you are awake. What it found or made is yours to pass on, as the answer, in the conversation as it stands now: what it means for the user, with what the user asked for or will open in the files fence, or nothing when they have since moved on or said they do not want it. A result on a page is in the tab listed; \`instrument window show <id>\` it when the user has something to do there. Close the ones it opened that neither the user nor a follow-up needs: \`instrument window close <id>\`.
      </instrument-system-note>"
    `);
  });

  // A stall note is read to decide whether to stop the task, so it carries
  // where the turn has been going, and names the cache share of a total that
  // would otherwise read as full-price spend.
  it("gives a stalled task's steps and cache share", () => {
    const note = taskEventModelNote({
      events: [
        {
          activeMs: 409_602,
          cachedTokens: 2_950_000,
          status: "overdue",
          steps: [
            "Scoping commits without running runtime tests",
            "Tracing runtime commits, entry points, and policy",
            "Checking whether the shell exposes worker cleanup",
          ],
          summary: "Checking whether the shell exposes worker cleanup",
          sessionId: TASK_ID,
          title: "Audit execution environment changes",
          tokens: 3_271_239,
        },
      ],
    });
    expect(note).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      A task you created has stalled:
      - ses_01K4M7V0A7T2B9S6QH4Z3X1C5D ("Audit execution environment changes") has made no progress (7 minutes of work, 3271K tokens so far, 90% of them cached reads). Its steps this turn, latest last: "Scoping commits without running runtime tests", "Tracing runtime commits, entry points, and policy", "Checking whether the shell exposes worker cleanup".
      Nobody typed anything; this note is why you are awake. Steer it with \`instrument task send <id> --now\`, or \`instrument task stop <id>\` and do the work yourself or start it again with a narrower brief.
      </instrument-system-note>"
    `);
  });

  // Times are local, so the sentence reads the same in any time zone.
  it("names a sleep since the task was last reported", () => {
    const note = taskEventModelNote({
      events: [
        {
          activeMs: 240_000,
          slept: [
            {
              end: new Date(2026, 11, 1, 18, 28).getTime(),
              start: new Date(2026, 11, 1, 18, 11).getTime(),
            },
          ],
          status: "overdue",
          summary: "Drafting the email",
          sessionId: TASK_ID,
          title: "Email the landlord",
        },
      ],
    });
    expect(note).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      A task you created has stalled:
      - ses_01K4M7V0A7T2B9S6QH4Z3X1C5D ("Email the landlord") has made no progress (4 minutes of work). This computer was asleep from 6:11 PM to 6:28 PM; that time is not counted. Its latest step: "Drafting the email"
      Nobody typed anything; this note is why you are awake. Steer it with \`instrument task send <id> --now\`, or \`instrument task stop <id>\` and do the work yourself or start it again with a narrower brief.
      </instrument-system-note>"
    `);
  });

  it("falls back to the latest step for a stalled turn that set no activity", () => {
    const note = taskEventModelNote({
      events: [
        {
          status: "overdue",
          summary: "Reading the sandbox environment factory",
          sessionId: TASK_ID,
          title: "Audit",
        },
      ],
    });
    expect(note).toContain(
      'Its latest step: "Reading the sandbox environment factory"',
    );
  });

  // The latest step's label says what the step set out to do; the Now line
  // says whether it is still doing it, which is what tells stuck from busy.
  it("measures a stalled task's step in flight", () => {
    const note = taskEventModelNote({
      events: [
        {
          activeMs: 360_000,
          inFlight:
            "working 6m · last tool call 5m 40s ago · writing for 5m 35s: ~4.1K tokens, no tool call",
          status: "overdue",
          steps: ["bash: Searching pnpm source"],
          sessionId: TASK_ID,
          title: "Find the pnpm store",
        },
      ],
    });
    expect(note).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      A task you created has stalled:
      - ses_01K4M7V0A7T2B9S6QH4Z3X1C5D ("Find the pnpm store") has made no progress (6 minutes of work). Its steps this turn, latest last: "bash: Searching pnpm source".
        Now: working 6m · last tool call 5m 40s ago · writing for 5m 35s: ~4.1K tokens, no tool call.
      Nobody typed anything; this note is why you are awake. Steer it with \`instrument task send <id> --now\`, or \`instrument task stop <id>\` and do the work yourself or start it again with a narrower brief.
      </instrument-system-note>"
    `);
  });

  it("reports a task that ended on a needs fence as waiting, its needs listed", () => {
    const note = taskEventModelNote({
      events: [
        {
          activeMs: 95_000,
          needs: [
            "folder: Desktop, to save the confirmation there",
            "answer: which of the two Lisbon hotels?",
          ],
          status: "done",
          summary: "I found both hotels but cannot book without a choice.",
          sessionId: TASK_ID,
          title: "Book the Lisbon hotel",
          tokens: 61_000,
        },
      ],
    });
    expect(note).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      A task you created is waiting on you:
      - ses_01K4M7V0A7T2B9S6QH4Z3X1C5D ("Book the Lisbon hotel") is waiting on you (2 minutes of work, 61K tokens so far). It said:
            I found both hotels but cannot book without a choice.
        It cannot go on without:
            folder: Desktop, to save the confirmation there
            answer: which of the two Lisbon hotels?
      Nobody typed anything; this note is why you are awake. Give one waiting on you what you can with \`instrument task send\`, ask the user in one message for the rest, and send it their answer with \`instrument task send <id> --answer\`, which adds what they picked or wrote on your card as they gave it; weigh what it asks of them against what they asked for, and never send it back for a check the user did not ask for. An app it needs is yours to set up and connect with \`connect_app\`; once the note says it is connected, \`instrument task send\` the task on rather than doing its work yourself.
      </instrument-system-note>"
    `);
  });

  it("points the user to the card of a task whose folder ask did not wake the chat", () => {
    expect(
      taskEventModelNote({
        events: [
          {
            handle: "t1",
            needs: [
              "folder: /Users/me/Pantry, on the card in this chat waiting for the person's answer, which wakes it",
            ],
            sessionId: TASK_ID,
            status: "done",
            title: "List the pantry",
          },
        ],
        quiet: true,
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      A task you created is waiting on the user:
      - t1 ("List the pantry") is waiting on the user. It said nothing.
        It cannot go on without:
            folder: /Users/me/Pantry, on the card in this chat waiting for the person's answer, which wakes it
      This note did not wake you. The card already tells the user which folder and why, and their answer on it wakes the task, so leave it unsaid unless they ask, and don't ask for the folder yourself. Words in the chat open no folder: if they say yes here, point them to the card. If they want the work done without the folder, tell the task with \`instrument task send <id>\`.
      </instrument-system-note>"
    `);
  });

  // A timeout is nobody's decision, so the note reads it as the error it is,
  // one the chat can send the task on from, and not as the user's stop.
  it("says a task's request timed out, as an error rather than a stop", () => {
    const note = taskEventModelNote({
      events: [
        {
          activeMs: 42_000,
          ended: "Timed out while reading the vault",
          handle: "t1",
          resumable: true,
          status: "error",
          sessionId: TASK_ID,
          title: "Audit the vault",
          tokens: 12_000,
        },
      ],
    });
    expect(note).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      A task you created has finished:
      - t1 ("Audit the vault") stopped with an error, "Timed out while reading the vault" (42 seconds of work, 12K tokens so far). \`instrument task send t1\` picks it up again.
      Nobody typed anything; this note is why you are awake. What it found or made is yours to pass on, as the answer, in the conversation as it stands now: what it means for the user, with what the user asked for or will open in the files fence, or nothing when they have since moved on or said they do not want it.
      </instrument-system-note>"
    `);
  });

  // Written without a wake and read with the user's next message, so it
  // never says it is why the agent is awake.
  it("says the user stopped a task, and that it stays stopped", () => {
    const note = taskEventModelNote({
      events: [
        {
          activeMs: 42_000,
          ended: "Stopped by the user while reading the vault",
          handle: "t1",
          status: "done",
          stoppedBy: "person",
          sessionId: TASK_ID,
          title: "Audit the vault",
          tokens: 12_000,
        },
      ],
    });
    expect(note).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      The user stopped a task you created:
      - t1 ("Audit the vault") was stopped by the user while reading the vault and did not finish (42 seconds of work, 12K tokens so far). Leave it stopped unless they ask for it again.
      </instrument-system-note>"
    `);
  });
  // Snapshots so review shows a change to the text the chat's model reads.
  it("says a task asked of another computer has not started, keeping the computer's name as written", () => {
    const note = taskEventModelNote({
      events: [
        {
          ended: "MacBook has not started it yet",
          handle: "t1",
          sessionId: TASK_ID,
          status: "unstarted",
          title: "Sort the photos",
        },
      ],
    });
    expect(note).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      A task you asked another computer to run has not started:
      - t1 ("Sort the photos") has not started: MacBook has not started it yet.
      Nobody typed anything; this note is why you are awake. Tell the user in a line, giving only the reason above, and offer to run it here instead with \`instrument task new\` without --on when it does not need that computer and that computer did not take it. You will be told if it starts and finishes later.
      </instrument-system-note>"
    `);
  });

  it("says another computer took a task, with no offer to run it here", () => {
    const note = taskEventModelNote({
      events: [
        {
          ended:
            "MacBook took it after the ask was taken back, so it runs there after all",
          handle: "t1",
          sessionId: TASK_ID,
          status: "unstarted",
          taken: true,
          title: "Sort the photos",
        },
      ],
    });
    expect(note).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      Another computer took a task you asked it to run:
      - t1 ("Sort the photos") is on another computer: MacBook took it after the ask was taken back, so it runs there after all.
      Nobody typed anything; this note is why you are awake. Tell the user in a line, giving only what is above. You will be told when it finishes.
      </instrument-system-note>"
    `);
  });
});

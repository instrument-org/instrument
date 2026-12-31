import { describe, expect, it } from "vitest";

import { memoryModelNote } from "./memory-model-text";

const sentAt = Date.parse("2026-09-19T12:00:00.000Z");

describe("memoryModelNote", () => {
  it("groups memories under the chat and day they came from, newest first", () => {
    expect(
      memoryModelNote({
        forgotten: [],
        memories: [
          {
            at: Date.parse("2026-09-19T11:58:00.000Z"),
            from: "Roofer call",
            name: "pacific-time",
            text: "You are on Pacific time and mornings are best for calls.",
          },
          {
            at: Date.parse("2026-09-19T11:57:00.000Z"),
            from: "Roofer call",
            name: "roofer",
            text: "Your roofer is Dale at Summit Roofing.",
          },
          {
            at: Date.parse("2026-09-01T12:00:00.000Z"),
            name: "address",
            text: "Your address is 1420 Alder St, Portland.",
          },
        ],
        more: 0,
        sentAt,
        tells: "whole",
        told: {},
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      What you remember about the user, kept for every chat (3):
      From "Roofer call", 2 minutes ago:
      - pacific-time: You are on Pacific time and mornings are best for calls.
      - roofer: Your roofer is Dale at Summit Roofing.
      From no chat, 18 days ago:
      - address: Your address is 1420 Alder St, Portland.
      Each is what was true when it was saved. When one disagrees with what the user says now or a task reports, the present wins, and \`instrument memory save\` under the same name corrects it.
      </instrument-system-note>"
    `);
  });

  it("starts a new group when the same chat saved on another day", () => {
    expect(
      memoryModelNote({
        forgotten: [],
        memories: [
          {
            at: Date.parse("2026-09-19T11:58:00.000Z"),
            from: "Roofer call",
            name: "pacific-time",
            text: "You are on Pacific time.",
          },
          {
            at: Date.parse("2026-09-12T11:58:00.000Z"),
            from: "Roofer call",
            name: "roofer",
            text: "Your roofer is Dale.",
          },
        ],
        more: 0,
        sentAt,
        tells: "whole",
        told: {},
      }),
    ).toContain(
      'From "Roofer call", 2 minutes ago:\n- pacific-time: You are on Pacific time.\nFrom "Roofer call", 7 days ago:\n- roofer: Your roofer is Dale.',
    );
  });

  it("says which memories are only a start, and names the ones not shown", () => {
    expect(
      memoryModelNote({
        forgotten: [],
        memories: [
          { at: sentAt, name: "one", text: "One." },
          { at: sentAt, name: "piano-tuner", text: "Your piano tuner is…" },
        ],
        more: 2,
        sentAt,
        tells: "whole",
        told: {
          one: "a1",
          "piano-tuner": "d4",
          "bike-size": "b2",
          roofer: "c3",
        },
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      What you remember about the user, kept for every chat (4):
      From no chat, 0 seconds ago:
      - one: One.
      - piano-tuner: Your piano tuner is…
      Only the start is shown of a memory that ends in "…": \`instrument memory show <name>\` has the whole.
      Not shown: bike-size, roofer. Before you answer or start work, read each one whose name bears on it with \`instrument memory show <name>\`.
      Each is what was true when it was saved. When one disagrees with what the user says now or a task reports, the present wins, and \`instrument memory save\` under the same name corrects it.
      </instrument-system-note>"
    `);
  });

  it("counts what it has no room to name", () => {
    const names = Array.from({ length: 300 }, (_, at) =>
      `memory-${at}`.padEnd(40, "x"),
    );
    const note = memoryModelNote({
      forgotten: [],
      memories: [{ at: sentAt, name: "one", text: "One." }],
      more: names.length,
      sentAt,
      tells: "whole",
      told: Object.fromEntries(["one", ...names].map((name) => [name, "a1"])),
    });
    expect(note).toContain(names[199]);
    expect(note).not.toContain(names[200]);
    expect(note).toContain(
      "\n...and 100 more; `instrument memory list` names them all.",
    );
  });

  it("tells only the change once the chat has heard the whole", () => {
    expect(
      memoryModelNote({
        forgotten: ["old-roofer"],
        memories: [
          {
            at: Date.parse("2026-09-19T11:58:00.000Z"),
            from: "Roofer call",
            name: "roofer",
            text: "Your roofer is Dale at Summit Roofing.",
          },
        ],
        more: 0,
        sentAt,
        tells: "changes",
        told: {},
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      Memory changed since you were last told.
      Saved or corrected:
      From "Roofer call", 2 minutes ago:
      - roofer: Your roofer is Dale at Summit Roofing.
      Forgotten: old-roofer.
      Each is what was true when it was saved. When one disagrees with what the user says now or a task reports, the present wins, and \`instrument memory save\` under the same name corrects it.
      </instrument-system-note>"
    `);
  });

  it("names only what was forgotten when nothing was saved", () => {
    expect(
      memoryModelNote({
        forgotten: ["old-roofer", "stevia"],
        memories: [],
        more: 0,
        sentAt,
        tells: "changes",
        told: {},
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      Memory changed since you were last told.
      Forgotten: old-roofer, stevia.
      Each is what was true when it was saved. When one disagrees with what the user says now or a task reports, the present wins, and \`instrument memory save\` under the same name corrects it.
      </instrument-system-note>"
    `);
  });

  it("says when everything has been forgotten", () => {
    expect(
      memoryModelNote({
        forgotten: [],
        memories: [],
        more: 0,
        sentAt,
        tells: "whole",
        told: {},
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      Memory is empty now: nothing you remembered about the user is left.
      </instrument-system-note>"
    `);
  });
});

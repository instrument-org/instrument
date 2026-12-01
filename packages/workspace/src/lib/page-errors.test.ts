import { describe, expect, it } from "vitest";

import { BrowserTargetIdSchema } from "../types";
import {
  notePageError,
  type PageError,
  pageErrorOfEvent,
  pageErrorsNote,
  pageErrorsSince,
} from "./page-errors";

const exception = (text: string, at = 1): PageError => ({
  at,
  kind: "exception",
  text,
});

describe("pageErrorOfEvent", () => {
  it("reads an uncaught exception's description, without its stack", () => {
    const error = pageErrorOfEvent("Runtime.exceptionThrown", {
      exceptionDetails: {
        columnNumber: 3,
        exception: {
          description:
            "Error: Missing field: email\n    at HTMLButtonElement.submit (file:///w/form.html:12:11)",
          type: "object",
        },
        exceptionId: 1,
        lineNumber: 12,
        text: "Uncaught",
      },
      timestamp: 5,
    });
    expect(error).toMatchInlineSnapshot(`
      {
        "at": 5,
        "kind": "exception",
        "text": "Error: Missing field: email
          at HTMLButtonElement.submit (file:///w/form.html:12:11)",
      }
    `);
    expect(pageErrorsNote({ after: "click", errors: [error!], own: true }))
      .toMatchInlineSnapshot(`
        "Page logged 1 new error since \`click\`:
        - Error: Missing field: email
        "
      `);
  });

  it.each([
    ["error", "Save failed: 500", { kind: "console" }],
    ["assert", "Assertion failed: Save failed: 500", { kind: "console" }],
    ["warning", undefined, undefined],
    ["log", undefined, undefined],
  ])("console.%s", (type, text, shape) => {
    const error = pageErrorOfEvent("Runtime.consoleAPICalled", {
      args: [
        { type: "string", value: "Save failed:" },
        { description: "500", type: "number", value: 500 },
      ],
      executionContextId: 1,
      timestamp: 7,
      type,
    });
    expect(error).toEqual(shape && { at: 7, ...shape, text });
  });

  it.each([
    ["net::ERR_FILE_NOT_FOUND", "network", "error", true],
    [
      "the server responded with a status of 404 (Not Found)",
      "network",
      "error",
      true,
    ],
    ["net::ERR_BLOCKED_BY_CLIENT", "network", "error", false],
    ["net::ERR_ABORTED", "network", "error", false],
    ["net::ERR_FILE_NOT_FOUND", "network", "warning", false],
    ["Refused to load the script", "security", "error", false],
  ])("a failed load: %s (%s, %s)", (reason, source, level, kept) => {
    const error = pageErrorOfEvent("Log.entryAdded", {
      entry: {
        level,
        source,
        text: `Failed to load resource: ${reason}`,
        timestamp: 9,
        url: "file:///w/app.js",
      },
    });
    expect(error?.kind).toBe(kept ? "load" : undefined);
  });
});

describe("pageErrorsNote", () => {
  it("says nothing when the page logged nothing", () => {
    expect(
      pageErrorsNote({ after: "click", errors: [], own: false }),
    ).toBeUndefined();
  });

  it("quotes the first of a site's errors and counts the rest with the commands that list them", () => {
    expect(
      pageErrorsNote({
        after: "click",
        errors: [
          exception("TypeError: x is undefined"),
          { at: 2, kind: "console", text: "boom" },
        ],
        own: false,
      }),
    ).toMatchInlineSnapshot(
      `
      "Page logged 2 new errors since \`click\`:
      - TypeError: x is undefined
      - 1 more (agent-browser console)
      "
    `,
    );
  });

  it("leaves a site's failed loads out", () => {
    const load: PageError = {
      at: 1,
      kind: "load",
      text: "Failed to load resource: 404",
    };
    expect(
      pageErrorsNote({ after: "open", errors: [load], own: false }),
    ).toBeUndefined();
    expect(pageErrorsNote({ after: "open", errors: [load], own: true }))
      .toMatchInlineSnapshot(`
        "Page logged 1 new error since \`open\`:
        - Failed to load resource: 404
        "
      `);
  });

  it("quotes five of an own page's errors, each cut to a line, and counts the rest", () => {
    const errors = [
      exception(`Error: ${"x".repeat(300)}`),
      ...Array.from({ length: 6 }, (_, index) => exception(`Error: ${index}`)),
    ];
    const note = pageErrorsNote({ after: "click", errors, own: true });
    expect(note?.split("\n")[1]).toHaveLength(2 + 200);
    expect(note?.replace(/x{20,}…/, "x…")).toMatchInlineSnapshot(`
      "Page logged 7 new errors since \`click\`:
      - Error: x…
      - Error: 0
      - Error: 1
      - Error: 2
      - Error: 3
      - 2 more (agent-browser errors)
      "
    `);
  });
});

describe("pageErrorsSince", () => {
  it("keeps what a page logged at or after the time asked for, by the page's own time", () => {
    const page = BrowserTargetIdSchema.parse("tab_00000000018888888888888801");
    notePageError(page, exception("replayed", 100));
    notePageError(page, exception("late", 300));
    notePageError(page, exception("during", 200));
    expect(pageErrorsSince(page, 200).map(({ text }) => text)).toEqual([
      "during",
      "late",
    ]);
  });
});

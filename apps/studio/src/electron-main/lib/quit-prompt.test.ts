import { describe, expect, it } from "vitest";

import { quitPrompt } from "./quit-prompt";

describe("quitPrompt", () => {
  it("asks nothing when quitting stops nothing", () => {
    expect(
      quitPrompt({ chatCount: 0, downloadNames: [], jobNames: [] }),
    ).toBeUndefined();
  });

  it("counts the chats at work", () => {
    expect([
      quitPrompt({ chatCount: 1, downloadNames: [], jobNames: [] }),
      quitPrompt({ chatCount: 2, downloadNames: [], jobNames: [] }),
    ]).toMatchInlineSnapshot(`
      [
        {
          "confirm": "Stop and Quit",
          "detail": "",
          "message": "Stop 1 chat and quit?",
        },
        {
          "confirm": "Stop and Quit",
          "detail": "",
          "message": "Stop 2 chats and quit?",
        },
      ]
    `);
  });

  it("leads with the files whose changes are lost, alone and with the rest", () => {
    // A snapshot, so review shows a change to the words the person reads.
    expect([
      quitPrompt({
        chatCount: 0,
        downloadNames: [],
        jobNames: [],
        unsavedFileNames: ["Garden beds.md"],
      }),
      quitPrompt({
        areSavesUnderWay: true,
        chatCount: 0,
        downloadNames: [],
        jobNames: [],
        unsavedFileNames: ["Garden beds.md"],
      }),
      quitPrompt({
        chatCount: 2,
        downloadNames: ["report.pdf"],
        jobNames: [],
        unsavedFileNames: ["Garden beds.md", "Seeds.csv"],
        updating: true,
      }),
    ]).toMatchInlineSnapshot(`
      [
        {
          "confirm": "Discard and Quit",
          "detail": "Your changes to this file couldn’t be saved and will be lost:
      Garden beds.md",
          "message": "Discard changes and quit?",
        },
        {
          "confirm": "Discard and Quit",
          "detail": "Your changes to this file haven’t been saved yet and will be lost:
      Garden beds.md",
          "message": "Discard changes and quit?",
        },
        {
          "confirm": "Discard and Quit",
          "detail": "Your changes to these files couldn’t be saved and will be lost:
      Garden beds.md
      Seeds.csv

      Quitting also stops what 2 chats are working on.

      Your Instrument folder is also being updated. If you quit, the update finishes the next time you open Instrument.

      Quitting also cancels this download:
      report.pdf",
          "message": "Discard changes and quit?",
        },
      ]
    `);
  });

  it("names a job left running", () => {
    expect(
      quitPrompt({
        chatCount: 0,
        downloadNames: [],
        jobNames: ["Serving the comparison page"],
      })?.detail,
    ).toMatchInlineSnapshot(`
      "Quitting stops this command, which is still running:
      Serving the comparison page"
    `);
  });

  it("names the jobs after the chats", () => {
    expect(
      quitPrompt({
        chatCount: 1,
        downloadNames: [],
        jobNames: [
          "Serving the comparison page",
          "Checking Intercom's pricing every hour",
        ],
      })?.detail,
    ).toMatchInlineSnapshot(`
      "Quitting stops these commands, which are still running:
      Serving the comparison page
      Checking Intercom's pricing every hour"
    `);
  });

  it("counts the jobs past the first five", () => {
    expect(
      quitPrompt({
        chatCount: 0,
        downloadNames: [],
        jobNames: ["One", "Two", "Three", "Four", "Five", "Six", "Seven"],
      })?.detail,
    ).toMatchInlineSnapshot(`
      "Quitting stops these commands, which are still running:
      One
      Two
      Three
      Four
      Five
      and 2 more"
    `);
  });

  it("asks before scheduled chats stop, alone or after the chats at work", () => {
    expect([
      quitPrompt({
        chatCount: 0,
        downloadNames: [],
        jobNames: [],
        scheduledCount: 3,
      }),
      quitPrompt({
        chatCount: 1,
        downloadNames: [],
        jobNames: [],
        scheduledCount: 1,
      }),
      quitPrompt({
        chatCount: 0,
        downloadNames: [],
        jobNames: [],
        waitingCount: 1,
      }),
      quitPrompt({
        chatCount: 0,
        downloadNames: [],
        jobNames: [],
        scheduledCount: 3,
        waitingCount: 2,
      }),
    ]).toMatchInlineSnapshot(`
      [
        {
          "confirm": "Quit",
          "detail": "3 scheduled chats won’t run until you open Instrument again.",
          "message": "Quit Instrument?",
        },
        {
          "confirm": "Stop and Quit",
          "detail": "1 scheduled chat won’t run until you open Instrument again.",
          "message": "Stop 1 chat and quit?",
        },
        {
          "confirm": "Quit",
          "detail": "1 scheduled chat is about to run.",
          "message": "Quit Instrument?",
        },
        {
          "confirm": "Quit",
          "detail": "2 scheduled chats are about to run.

      3 scheduled chats won’t run until you open Instrument again.",
          "message": "Quit Instrument?",
        },
      ]
    `);
  });

  it("names a download still running", () => {
    expect(
      quitPrompt({
        chatCount: 0,
        downloadNames: ["intercom-pricing.pdf"],
        jobNames: [],
      }),
    ).toMatchInlineSnapshot(`
      {
        "confirm": "Quit",
        "detail": "Quitting cancels this download:
      intercom-pricing.pdf",
        "message": "Quit Instrument?",
      }
    `);
  });

  it("names the downloads after the chats and jobs", () => {
    expect(
      quitPrompt({
        chatCount: 1,
        downloadNames: ["intercom-pricing.pdf", "zendesk-plans.csv"],
        jobNames: ["Serving the comparison page"],
      })?.detail,
    ).toMatchInlineSnapshot(`
      "Quitting stops this command, which is still running:
      Serving the comparison page

      Quitting also cancels these downloads:
      intercom-pricing.pdf
      zendesk-plans.csv"
    `);
  });
});

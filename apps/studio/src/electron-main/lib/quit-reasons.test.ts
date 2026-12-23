import type { MessageBoxOptions } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createActor, fromPromise, waitFor } from "xstate";

import { quitMachine } from "./quit-machine";

/** The list afresh, so each test starts with nothing on it. */
async function load() {
  vi.resetModules();
  return import("./quit-reasons");
}

const person = { byPerson: true };

describe("main's list of what quitting costs", () => {
  it("holds a reason from when it is added until it is taken out", async () => {
    const { addQuitReason, readQuitReasons } = await load();
    const capture = vi.fn();
    const remove = addQuitReason({ kind: "updating" });
    addQuitReason(() => [{ count: 2, kind: "chats" }]);
    expect(await readQuitReasons(person, capture)).toEqual([
      { kind: "updating" },
      { count: 2, kind: "chats" },
    ]);

    remove();
    expect(await readQuitReasons(person, capture)).toEqual([
      { count: 2, kind: "chats" },
    ]);
  });

  it("takes a reason held for a step out once the step settles, a failed one too", async () => {
    const { readQuitReasons, withQuitReason } = await load();
    const capture = vi.fn();
    let finish: () => void = () => undefined;
    const step = withQuitReason(
      { kind: "updating" },
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    expect(await readQuitReasons(person, capture)).toEqual([
      { kind: "updating" },
    ]);
    finish();
    await step;
    await expect(
      withQuitReason({ kind: "updating" }, () =>
        Promise.reject(new Error("The step failed")),
      ),
    ).rejects.toThrow("The step failed");
    expect(await readQuitReasons(person, capture)).toEqual([]);
  });

  it("reads the others where one reader fails, and reports it", async () => {
    const { addQuitReason, readQuitReasons } = await load();
    const capture = vi.fn();
    const failure = new Error("The workspace did not answer in time");
    addQuitReason(() => Promise.reject(failure));
    addQuitReason(() => [{ kind: "downloads", names: ["report.pdf"] }]);
    expect(await readQuitReasons(person, capture)).toEqual([
      { kind: "downloads", names: ["report.pdf"] },
    ]);
    expect(capture).toHaveBeenCalledWith(failure);
  });

  it("asks a reader whether a person started the quit", async () => {
    const { addQuitReason, readQuitReasons } = await load();
    addQuitReason(({ byPerson }) =>
      byPerson ? [{ count: 1, kind: "scheduled" }] : [],
    );
    expect(await readQuitReasons({ byPerson: false }, vi.fn())).toEqual([]);
    expect(await readQuitReasons(person, vi.fn())).toEqual([
      { count: 1, kind: "scheduled" },
    ]);
  });
});

describe("the quit question over the list", () => {
  it("asks nothing for a list with nothing that costs anything", async () => {
    const { quitPromptFor } = await load();
    expect(
      quitPromptFor([
        { count: 0, kind: "chats" },
        { kind: "jobs", names: [] },
        { kind: "downloads", names: [] },
        { count: 0, kind: "scheduled" },
      ]),
    ).toBeUndefined();
  });

  it("says the Instrument folder is being updated, alone and with the rest", async () => {
    const { quitPromptFor } = await load();
    // A snapshot, so review shows a change to the words the person reads.
    expect({
      alone: quitPromptFor([{ kind: "updating" }]),
      withChats: quitPromptFor([
        { kind: "updating" },
        { count: 2, kind: "chats" },
      ]),
      withJobsAndDownloads: quitPromptFor([
        { kind: "updating" },
        { kind: "jobs", names: ["Serving the comparison page"] },
        { kind: "downloads", names: ["report.pdf"] },
        { count: 1, kind: "scheduled" },
      ]),
    }).toMatchInlineSnapshot(`
      {
        "alone": {
          "confirm": "Quit Anyway",
          "detail": "If you quit, the update finishes the next time you open Instrument.",
          "message": "Instrument is updating your Instrument folder",
        },
        "withChats": {
          "confirm": "Stop and Quit",
          "detail": "Quitting stops what they’re working on.

      Your Instrument folder is also being updated. If you quit, the update finishes the next time you open Instrument.",
          "message": "Stop 2 chats and quit?",
        },
        "withJobsAndDownloads": {
          "confirm": "Quit Anyway",
          "detail": "If you quit, the update finishes the next time you open Instrument.

      Quitting also stops this command, which is still running:
      Serving the comparison page

      Quitting also cancels this download:
      report.pdf

      1 scheduled chat won’t run until you open Instrument again.",
          "message": "Instrument is updating your Instrument folder",
        },
      }
    `);
  });

  it("counts the chats every reader reports together", async () => {
    const { quitPromptFor } = await load();
    expect(
      quitPromptFor([
        { count: 1, kind: "chats" },
        { count: 2, kind: "chats" },
      ])?.message,
    ).toBe("Stop 3 chats and quit?");
  });
});

describe("a quit while the launch's upgrades run", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /**
   * The workspace's quit as main sets it up before the upgrades, its
   * approval the one quit question, answered with `answer`'s button.
   */
  async function quitWithUpgradeHung(answer: (buttons: string[]) => number) {
    const { confirmQuit, withQuitReason } = await load();
    // An upgrade step that never answers.
    void withQuitReason(
      { kind: "updating" },
      () => new Promise(() => undefined),
    );
    const asked: MessageBoxOptions[] = [];
    const exit = vi.fn();
    const actor = createActor(
      quitMachine.provide({
        actions: { exit },
        actors: {
          approve: fromPromise(() =>
            confirmQuit({
              ask: person,
              capture: vi.fn(),
              showQuestion: (options) => {
                asked.push(options);
                return Promise.resolve(answer(options.buttons ?? []));
              },
            }),
          ),
        },
      }),
    ).start();
    actor.send({ type: "quitRequested" });
    await vi.runAllTimersAsync();
    return { actor, asked, exit };
  }

  it("asks whether to quit anyway, and quits", async () => {
    const { actor, asked, exit } = await quitWithUpgradeHung((buttons) =>
      buttons.indexOf("Quit Anyway"),
    );
    expect(asked.map(({ buttons, message }) => ({ buttons, message })))
      .toMatchInlineSnapshot(`
        [
          {
            "buttons": [
              "Cancel",
              "Quit Anyway",
            ],
            "message": "Instrument is updating your Instrument folder",
          },
        ]
      `);
    await waitFor(actor, (state) => state.matches("exiting"));
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it("stays open where the person cancels", async () => {
    const { actor, exit } = await quitWithUpgradeHung((buttons) =>
      buttons.indexOf("Cancel"),
    );
    expect(actor.getSnapshot().matches("idle")).toBe(true);
    expect(exit).not.toHaveBeenCalled();
  });
});

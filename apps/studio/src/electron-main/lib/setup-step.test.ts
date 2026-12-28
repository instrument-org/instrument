import {
  type SetupFacts,
  type SetupRecord,
  SetupRecordSchema,
  SETUP_STEPS,
} from "@/shared/setup";
import { describe, expect, it } from "vitest";

import {
  answeredByPlacing,
  answeredStep,
  currentSetupStep,
  finishedRecord,
  isEveryStepAnswered,
  isNewStepOnly,
  restampedNotificationsAnswer,
  setupStateFrom,
  stepBefore,
  unansweredStep,
} from "./setup-step";

/**
 * A first launch on a Mac nobody has asked about notifications: no
 * workspace yet, so nothing in one.
 */
const NEW: SetupFacts = {
  folderSettled: false,
  hasInstrumentAccount: false,
  hasInstrumentPlan: false,
  hasOwnAI: false,
  hasUsableAI: false,
  hasWorkspace: false,
  isCheckingPlan: false,
  lostFolder: null,
  notificationsAskable: true,
  hasChats: false,
  testedBefore: false,
};

/** The same launch once the folder step placed the workspace in a picked folder. */
const PLACED: SetupFacts = { ...NEW, folderSettled: true, hasWorkspace: true };

const EMPTY: SetupRecord = { answered: {} };
const AT = new Date("2026-12-05T12:00:00.000Z");

function answered(...steps: (typeof SETUP_STEPS)[number][]): SetupRecord {
  return steps.reduce((record, step) => answeredStep(record, step, AT), EMPTY);
}

/**
 * Goes through setup the way a person would: at each step, `act` says what
 * answering it changes, and the walk records the step answered.
 */
function walk(
  start: SetupFacts,
  act: Partial<Record<(typeof SETUP_STEPS)[number], Partial<SetupFacts>>>,
  record = EMPTY,
) {
  const seen: string[] = [];
  let facts = start;
  let step = currentSetupStep(facts, record);
  while (step !== null && seen.length < 20) {
    seen.push(step);
    facts = { ...facts, ...act[step] };
    // `choose-ai` keeps no answer: connecting is what moves past it.
    if (step !== "choose-ai") {
      record = answeredStep(record, step, AT);
    }
    step = currentSetupStep(facts, record);
  }
  return seen;
}

describe("currentSetupStep", () => {
  it("walks a new person in through the folder, Google and a trial", () => {
    expect(
      walk(NEW, {
        folder: { folderSettled: true, hasWorkspace: true },
        "choose-ai": {
          hasInstrumentAccount: true,
          hasInstrumentPlan: true,
          hasUsableAI: true,
        },
      }),
    ).toMatchInlineSnapshot(`
      [
        "folder",
        "text-size",
        "choose-ai",
        "model",
        "apps",
        "notifications",
        "look",
      ]
    `);
  });

  it("walks a new person in through ChatGPT, offering the free account", () => {
    expect(
      walk(NEW, {
        folder: { folderSettled: true, hasWorkspace: true },
        "choose-ai": { hasUsableAI: true },
      }),
    ).toMatchInlineSnapshot(`
      [
        "folder",
        "text-size",
        "choose-ai",
        "free-account",
        "model",
        "apps",
        "notifications",
        "look",
      ]
    `);
  });

  it("walks a beta tester from Welcome back through the folder move", () => {
    expect(
      walk(
        {
          ...NEW,
          hasChats: true,
          hasUsableAI: true,
          hasWorkspace: true,
          testedBefore: true,
        },
        { folder: { folderSettled: true } },
      ),
    ).toMatchInlineSnapshot(`
      [
        "welcome-back",
        "folder",
        "text-size",
        "free-account",
        "model",
        "apps",
        "notifications",
        "look",
      ]
    `);
  });

  it("asks only the folder while there is no workspace, whatever the record says", () => {
    const finished = finishedRecord(EMPTY, AT);
    expect(currentSetupStep(NEW, finished)).toBe("folder");
    expect(isNewStepOnly(NEW, finished)).toBe(false);
    expect(
      currentSetupStep(
        { ...NEW, hasUsableAI: true, testedBefore: true },
        EMPTY,
      ),
    ).toBe("folder");
    expect(currentSetupStep(PLACED, finished)).toBeNull();
  });

  // Each row is a relaunch: the facts as they stand, and the steps answered
  // before the quit. Setup picks up at the step the person quit on.
  it.each<[string, Partial<SetupFacts>, SetupRecord, null | string]>([
    ["quit on the first page", {}, EMPTY, "folder"],
    ["quit after placing the folder", PLACED, answered("folder"), "text-size"],
    [
      "quit after the text size",
      PLACED,
      answered("folder", "text-size"),
      "choose-ai",
    ],
    [
      "quit after connecting ChatGPT",
      { ...PLACED, hasUsableAI: true },
      answered("folder", "text-size"),
      "free-account",
    ],
    [
      "quit after signing in with Google, before a plan",
      { ...PLACED, hasInstrumentAccount: true, hasUsableAI: true },
      answered("folder", "text-size"),
      "choose-ai",
    ],
    [
      "quit after starting a trial",
      {
        ...PLACED,
        hasInstrumentAccount: true,
        hasInstrumentPlan: true,
        hasUsableAI: true,
      },
      answered("folder", "text-size"),
      "model",
    ],
    [
      "quit on the apps",
      { ...PLACED, hasUsableAI: true },
      answered("folder", "text-size", "free-account", "model"),
      "apps",
    ],
    [
      "quit on notifications",
      { ...PLACED, hasUsableAI: true },
      answered("folder", "text-size", "free-account", "model", "apps"),
      "notifications",
    ],
    [
      "quit on the look",
      { ...PLACED, hasUsableAI: true },
      answered(
        "folder",
        "text-size",
        "free-account",
        "model",
        "apps",
        "notifications",
      ),
      "look",
    ],
    [
      "answered everything but never finished",
      { ...PLACED, hasUsableAI: true },
      answered(
        "folder",
        "text-size",
        "free-account",
        "model",
        "apps",
        "notifications",
        "look",
      ),
      null,
    ],
    [
      "a beta tester's first launch",
      {
        hasChats: true,
        hasUsableAI: true,
        hasWorkspace: true,
        testedBefore: true,
      },
      EMPTY,
      "welcome-back",
    ],
    [
      "a beta tester who quit after Welcome back",
      {
        hasChats: true,
        hasUsableAI: true,
        hasWorkspace: true,
        testedBefore: true,
      },
      answered("welcome-back"),
      "folder",
    ],
    [
      "a beta tester while the folder move waits on its restart",
      {
        ...PLACED,
        hasChats: true,
        hasUsableAI: true,
        testedBefore: true,
      },
      answered("welcome-back"),
      "text-size",
    ],
    [
      "a beta tester signed out of everything",
      { ...PLACED, hasChats: true, testedBefore: true },
      answered("welcome-back", "text-size"),
      "choose-ai",
    ],
    [
      "a release user's chats on a second computer",
      { ...PLACED, hasChats: true, hasUsableAI: true },
      EMPTY,
      "text-size",
    ],
    [
      "lost every AI before finishing",
      PLACED,
      answered("folder", "text-size", "free-account", "model"),
      "choose-ai",
    ],
    [
      "notifications off macOS",
      { ...PLACED, hasUsableAI: true, notificationsAskable: false },
      answered("folder", "text-size", "free-account", "model", "apps"),
      "look",
    ],
    [
      "folder kept in app data for now",
      { hasUsableAI: true, hasWorkspace: true },
      answered("folder", "text-size", "free-account", "model", "apps"),
      "notifications",
    ],
  ])("%s", (_name, facts, record, expected) => {
    expect(currentSetupStep({ ...NEW, ...facts }, record)).toBe(expected);
    expect(isNewStepOnly({ ...NEW, ...facts }, record)).toBe(false);
  });

  it("asks choosing AI again of an Instrument account without a plan, once its status is read", () => {
    const withAccount = {
      ...PLACED,
      hasInstrumentAccount: true,
      hasUsableAI: true,
    };
    expect(currentSetupStep(withAccount, answered("text-size"))).toBe(
      "choose-ai",
    );
    expect(
      currentSetupStep(
        { ...withAccount, hasInstrumentPlan: true },
        answered("text-size"),
      ),
    ).toBe("model");
    expect(
      currentSetupStep(
        { ...withAccount, isCheckingPlan: true },
        answered("text-size"),
      ),
    ).toBe("model");
    expect(
      currentSetupStep({ ...PLACED, hasUsableAI: true }, answered("text-size")),
    ).toBe("free-account");
  });

  it("skips choosing AI for an Instrument account beside a key or subscription of its own", () => {
    expect(
      currentSetupStep(
        {
          ...PLACED,
          hasInstrumentAccount: true,
          hasOwnAI: true,
          hasUsableAI: true,
        },
        answered("text-size"),
      ),
    ).toBe("model");
  });
});

describe("after finishing", () => {
  const finished = finishedRecord(answered("free-account", "model"), AT);

  it.each<[string, Partial<SetupFacts>]>([
    ["everything as it was", { hasUsableAI: true }],
    ["signed out of everything", {}],
    ["folder back in app data", { folderSettled: false, hasUsableAI: true }],
    ["tested before", { hasChats: true, testedBefore: true }],
    [
      "an Instrument account without a plan",
      { hasInstrumentAccount: true, hasUsableAI: true },
    ],
  ])("stays closed with %s", (_name, facts) => {
    expect(currentSetupStep({ ...PLACED, ...facts }, finished)).toBeNull();
    expect(isNewStepOnly({ ...PLACED, ...facts }, finished)).toBe(false);
  });

  it("shows only a step a later build added", () => {
    // Finished on a build that had no notifications step.
    const { notifications: _added, ...older } = finished.answered;
    const record = { ...finished, answered: older };
    const facts = { ...PLACED, hasUsableAI: true };
    expect(currentSetupStep(facts, record)).toBe("notifications");
    expect(isNewStepOnly(facts, record)).toBe(true);
    // The added step still has to be one the person can do here.
    expect(
      currentSetupStep({ ...facts, notificationsAskable: false }, record),
    ).toBeNull();
    // Answering it closes setup again.
    expect(
      currentSetupStep(facts, answeredStep(record, "notifications", AT)),
    ).toBeNull();
  });

  it.each<[string, string, boolean, null | "notifications"]>([
    [
      "before the bundle ID changed, macOS can ask",
      "2026-12-01T00:00:00.000Z",
      true,
      "notifications",
    ],
    [
      "after the bundle ID changed, macOS can ask",
      "2026-12-05T00:00:00.000Z",
      true,
      null,
    ],
    [
      "before the bundle ID changed, macOS can't ask",
      "2026-12-01T00:00:00.000Z",
      false,
      null,
    ],
  ])(
    "with notifications answered %s, shows %s",
    (_name, at, notificationsAskable, expected) => {
      const record = answeredStep(finished, "notifications", new Date(at));
      const facts = { ...PLACED, hasUsableAI: true, notificationsAskable };
      expect(currentSetupStep(facts, record)).toBe(expected);
      expect(isNewStepOnly(facts, record)).toBe(expected !== null);
    },
  );

  it("waits on the notification status at launch only on a Mac with an answer from before the bundle ID changed", () => {
    const before = answeredStep(
      finished,
      "notifications",
      new Date("2026-12-01T00:00:00.000Z"),
    );
    expect(isEveryStepAnswered(before, "darwin")).toBe(false);
    expect(isEveryStepAnswered(before, "win32")).toBe(true);
    expect(isEveryStepAnswered(finished, "darwin")).toBe(true);
  });

  it.each<[string, string, boolean]>([
    ["allowed", "2026-12-01T00:00:00.000Z", true],
    ["denied", "2026-12-01T00:00:00.000Z", true],
    ["not-asked", "2026-12-01T00:00:00.000Z", false],
    ["unknown", "2026-12-01T00:00:00.000Z", false],
    ["allowed", "2026-12-05T00:00:00.000Z", false],
  ])(
    "stamps an answer again when macOS reads %s and it was given at %s: %s",
    (status, answeredAt, stamped) => {
      const record = answeredStep(
        finished,
        "notifications",
        new Date(answeredAt),
      );
      const next = restampedNotificationsAnswer(record, status, AT);
      expect(next !== undefined).toBe(stamped);
      if (next !== undefined) {
        expect(next.answered.notifications).toBe(AT.toISOString());
        expect(isEveryStepAnswered(next, "darwin")).toBe(true);
      }
    },
  );

  it("closes when the notifications step it brought back finishes unanswered (Skip)", () => {
    const before = answeredStep(
      finished,
      "notifications",
      new Date("2026-12-01T00:00:00.000Z"),
    );
    const facts = { ...PLACED, hasUsableAI: true };
    expect(currentSetupStep(facts, before)).toBe("notifications");
    const skipped = finishedRecord(before, AT);
    expect(currentSetupStep(facts, skipped)).toBeNull();
    expect(isEveryStepAnswered(skipped, "darwin")).toBe(true);
  });

  it.each(["apps", "text-size"] as const)(
    "never brings the %s step to someone who finished before it",
    (step) => {
      const { [step]: _added, ...older } = finished.answered;
      const record = { ...finished, answered: older };
      const facts = { ...PLACED, hasUsableAI: true };
      expect(currentSetupStep(facts, record)).toBeNull();
      expect(isNewStepOnly(facts, record)).toBe(false);
      // So boot doesn't wait on the slow facts for it either.
      expect(isEveryStepAnswered(record, "darwin")).toBe(true);
      expect(isEveryStepAnswered({ answered: older }, "darwin")).toBe(false);
    },
  );

  it("never brings Welcome back once finished", () => {
    const { "welcome-back": _added, ...older } = finished.answered;
    expect(
      currentSetupStep(
        { ...PLACED, hasChats: true, testedBefore: true },
        { ...finished, answered: older },
      ),
    ).toBeNull();
  });
});

describe("the record", () => {
  it("answers every step at finishing, keeping earlier times", () => {
    const record = finishedRecord(
      answeredStep(
        {
          answered: { "a-step-from-a-newer-build": "2026-01-01T00:00:00.000Z" },
        },
        "model",
        new Date("2026-10-01T00:00:00.000Z"),
      ),
      AT,
    );
    expect(record).toMatchInlineSnapshot(`
      {
        "answered": {
          "a-step-from-a-newer-build": "2026-01-01T00:00:00.000Z",
          "apps": "2026-12-05T12:00:00.000Z",
          "choose-ai": "2026-12-05T12:00:00.000Z",
          "folder": "2026-12-05T12:00:00.000Z",
          "free-account": "2026-12-05T12:00:00.000Z",
          "look": "2026-12-05T12:00:00.000Z",
          "model": "2026-10-01T00:00:00.000Z",
          "notifications": "2026-12-05T12:00:00.000Z",
          "text-size": "2026-12-05T12:00:00.000Z",
          "welcome-back": "2026-12-05T12:00:00.000Z",
        },
        "finishedAt": "2026-12-05T12:00:00.000Z",
      }
    `);
    expect(isEveryStepAnswered(record, "darwin")).toBe(true);
    expect(isEveryStepAnswered(EMPTY, "darwin")).toBe(false);
  });

  it("keeps the first finishing time", () => {
    const first = finishedRecord(EMPTY, AT);
    expect(
      finishedRecord(first, new Date("2027-01-01T00:00:00.000Z")).finishedAt,
    ).toBe(AT.toISOString());
  });
});

describe("placing a first launch's workspace", () => {
  // A new person picked a folder that already holds a workspace with a beta
  // tester's chats. Placed, the facts are that workspace's: used before.
  const OPENED: SetupFacts = {
    ...PLACED,
    hasChats: true,
    testedBefore: true,
  };

  it("would greet them with Welcome back before the folder they just picked", () => {
    expect(currentSetupStep(OPENED, EMPTY)).toBe("welcome-back");
  });

  it("goes on to the text size, past Welcome back and the folder", () => {
    expect(currentSetupStep(OPENED, answeredByPlacing(EMPTY, AT))).toBe(
      "text-size",
    );
    // Back from there greets them, as any tester's Back does; the folder,
    // placed, is never asked again.
    expect(stepBefore(OPENED, answeredByPlacing(EMPTY, AT), "text-size")).toBe(
      "welcome-back",
    );
    expect(
      stepBefore(PLACED, answeredByPlacing(EMPTY, AT), "text-size"),
    ).toBeNull();
  });

  it("keeps a Welcome back answered earlier, and answers the folder", () => {
    const earlier = answeredStep(
      EMPTY,
      "welcome-back",
      new Date("2026-10-01T00:00:00.000Z"),
    );
    expect(answeredByPlacing(earlier, AT)).toMatchInlineSnapshot(`
      {
        "answered": {
          "folder": "2026-12-05T12:00:00.000Z",
          "welcome-back": "2026-10-01T00:00:00.000Z",
        },
      }
    `);
  });
});

describe("setupStateFrom", () => {
  it("hides setup under SKIP_ONBOARDING without changing the facts", () => {
    expect(setupStateFrom({ facts: NEW, record: EMPTY, skip: true }))
      .toMatchInlineSnapshot(`
        {
          "back": null,
          "facts": {
            "folderSettled": false,
            "hasChats": false,
            "hasInstrumentAccount": false,
            "hasInstrumentPlan": false,
            "hasOwnAI": false,
            "hasUsableAI": false,
            "hasWorkspace": false,
            "isCheckingPlan": false,
            "lostFolder": null,
            "notificationsAskable": true,
            "testedBefore": false,
          },
          "isNewStepOnly": false,
          "step": null,
        }
      `);
    expect(
      setupStateFrom({ facts: NEW, record: EMPTY, skip: false }).step,
    ).toBe("folder");
  });

  it("walks every other step with no AI when the AI step is skipped", () => {
    const skipped = new Set(["choose-ai"] as const);
    const seen: string[] = [];
    let record = answered("welcome-back", "folder");
    let step = setupStateFrom({
      facts: PLACED,
      record,
      skip: false,
      skipped,
    }).step;
    while (step !== null && seen.length < 20) {
      seen.push(step);
      record = answeredStep(record, step, AT);
      step = setupStateFrom({
        facts: PLACED,
        record,
        skip: false,
        skipped,
      }).step;
    }
    expect(seen).toEqual([
      "text-size",
      "model",
      "apps",
      "notifications",
      "look",
    ]);
  });
});

describe("stepBefore", () => {
  const signedIn: SetupFacts = {
    ...PLACED,
    hasInstrumentAccount: true,
    hasInstrumentPlan: true,
    hasUsableAI: true,
  };

  it("passes over a step a fact settled and one not needed", () => {
    // choose-ai keeps no answer at all, and the placed folder is settled.
    const record = answered("folder", "model");
    expect(stepBefore(signedIn, record, "notifications")).toBe("model");
    expect(stepBefore(signedIn, record, "model")).toBeNull();
  });

  it("goes back from the folder to Welcome back, and from choosing AI past a moved folder", () => {
    const tester = { ...PLACED, hasChats: true, testedBefore: true };
    const record = answered("welcome-back");
    expect(
      stepBefore({ ...tester, folderSettled: false }, record, "folder"),
    ).toBe("welcome-back");
    expect(stepBefore(tester, record, "choose-ai")).toBe("welcome-back");
  });

  it("goes back to an answered step that would ask again", () => {
    const keyOnly = { ...PLACED, hasUsableAI: true };
    const record = answered("text-size", "free-account");
    expect(stepBefore(keyOnly, record, "model")).toBe("free-account");
    expect(
      currentSetupStep(keyOnly, unansweredStep(record, "free-account")),
    ).toBe("free-account");
  });

  it("has nowhere to go once setup finished", () => {
    const record = { ...answered("model"), finishedAt: AT.toISOString() };
    expect(stepBefore(signedIn, record, "notifications")).toBeNull();
  });
});

describe("a record an earlier build wrote", () => {
  it("counts the way-in answer as choose-ai's, keeping the old key", () => {
    const record = SetupRecordSchema.parse({
      answered: { "way-in": AT.toISOString() },
      finishedAt: AT.toISOString(),
    });
    expect(record.answered).toMatchInlineSnapshot(`
      {
        "choose-ai": "2026-12-05T12:00:00.000Z",
        "way-in": "2026-12-05T12:00:00.000Z",
      }
    `);
    expect(isEveryStepAnswered(record, "darwin")).toBe(false);
  });
});

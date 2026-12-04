import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({}));

const { BEFORE_ALERT, DENIED_ALERT, guideKeychainPrompt } =
  await import("./keychain-guide");

/** Runs the guide with the given answers, recording each step in order. */
async function run({
  answers,
  readable,
}: {
  answers: number[];
  readable: boolean;
}) {
  const steps: string[] = [];
  await guideKeychainPrompt({
    readKeychain: () => {
      steps.push("read");
      return readable;
    },
    relaunch: () => steps.push("relaunch"),
    show: async (options) => {
      steps.push(options.message);
      return answers.shift() ?? 0;
    },
  });
  return steps;
}

describe("guideKeychainPrompt", () => {
  it("says what the Mac will ask before reading the keychain", async () => {
    expect(await run({ answers: [0], readable: true })).toEqual([
      "Let Instrument use your saved sign-ins",
      "read",
    ]);
  });

  it("offers Ask again after a Deny, which relaunches", async () => {
    expect(await run({ answers: [0, 0], readable: false })).toEqual([
      "Let Instrument use your saved sign-ins",
      "read",
      "Instrument can’t use your saved sign-ins",
      "relaunch",
    ]);
  });

  it("starts without the sign-ins when asked to", async () => {
    expect(await run({ answers: [0, 1], readable: false })).toEqual([
      "Let Instrument use your saved sign-ins",
      "read",
      "Instrument can’t use your saved sign-ins",
    ]);
  });

  it("leaves the read to the rest of the launch when the alert fails", async () => {
    const readKeychain = vi.fn(() => true);
    await guideKeychainPrompt({
      readKeychain,
      show: () => Promise.reject(new Error("no alert")),
    });
    expect(readKeychain).not.toHaveBeenCalled();
  });

  it("keeps its words", () => {
    expect({ BEFORE_ALERT, DENIED_ALERT }).toMatchInlineSnapshot(`
      {
        "BEFORE_ALERT": {
          "buttons": [
            "Continue",
          ],
          "defaultId": 0,
          "detail": "Your Mac will ask for your password next. Type it, then click Always Allow.",
          "message": "Let Instrument use your saved sign-ins",
          "noLink": true,
        },
        "DENIED_ALERT": {
          "buttons": [
            "Ask again",
            "Start without them",
          ],
          "cancelId": 1,
          "defaultId": 0,
          "detail": "You’ll stay signed out until you allow it. Click Ask again, then Always Allow.",
          "message": "Instrument can’t use your saved sign-ins",
          "noLink": true,
        },
      }
    `);
  });
});

import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({}));

const { DENIED_ALERT, guideKeychainPrompt } = await import("./keychain-guide");

/** Runs the guide with the given answers, recording each step in order. */
async function run({
  answers,
  asksAgain = false,
  readable,
}: {
  answers: number[];
  asksAgain?: boolean;
  readable: boolean;
}) {
  const steps: string[] = [];
  await guideKeychainPrompt({
    readKeychain: () => {
      steps.push("read");
      return Promise.resolve(readable);
    },
    relaunch: () => steps.push("relaunch"),
    show: async (options) => {
      steps.push(options.message);
      return answers.shift() ?? 0;
    },
    stillAsks: async () => {
      steps.push("check");
      return asksAgain;
    },
  });
  return steps;
}

describe("guideKeychainPrompt", () => {
  it("says what the Mac will ask before reading the keychain", async () => {
    expect(await run({ answers: [0], readable: true })).toEqual([
      "Let Instrument use your saved sign-ins",
      "read",
      "check",
    ]);
  });

  it("offers Ask again after an Allow that covers this launch only", async () => {
    expect(
      await run({ answers: [0, 0], asksAgain: true, readable: true }),
    ).toEqual([
      "Let Instrument use your saved sign-ins",
      "read",
      "check",
      "Instrument will ask again next time",
      "relaunch",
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
    const readKeychain = vi.fn(() => Promise.resolve(true));
    await guideKeychainPrompt({
      readKeychain,
      show: () => Promise.reject(new Error("no alert")),
      stillAsks: async () => false,
    });
    expect(readKeychain).not.toHaveBeenCalled();
  });

  it("cancels with Start without them", () => {
    expect(DENIED_ALERT.buttons[DENIED_ALERT.cancelId]).toBe(
      "Start without them",
    );
  });
});

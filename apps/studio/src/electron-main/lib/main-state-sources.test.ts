import { describe, expect, it, vi } from "vitest";

const told = vi.hoisted(() => [] as string[]);

/**
 * A source of main's state with nothing in it, noting each check. The real
 * ones read main's windows and stores, which a node test has none of.
 */
function source(name: string) {
  return {
    changes: () => () => undefined,
    check: () => {
      told.push(`${name} checked`);
    },
    full: () => ({}),
  };
}

vi.mock("./main-state/browser", () => ({ browserState: source("browser") }));
vi.mock("./main-state/credentials", () => ({
  credentialsState: source("credentials"),
}));
vi.mock("./main-state/files", () => ({ filesState: source("files") }));
vi.mock("./main-state/hosted", () => ({ hostedState: source("hosted") }));
vi.mock("./main-state/models", () => ({ modelsState: source("models") }));
vi.mock("./main-state/preferences", () => ({
  preferencesState: source("preferences"),
}));
vi.mock("./main-state/tab-host", () => ({ tabHostState: source("tab host") }));
vi.mock("./main-state/time-zone", () => ({
  timeZoneState: source("time zone"),
}));

const { checkMainStateAfterAnswer, fullMainState, pushMainStateChanges } =
  await import("./main-state-sources");

describe("main's state the host reads", () => {
  it("is whole from every source, and pushes nothing until a source changes", () => {
    const pushed: unknown[] = [];
    const stop = pushMainStateChanges((changed) => pushed.push(changed));
    stop();

    expect(fullMainState()).toEqual({});
    expect(pushed).toEqual([]);
  });

  it("is checked after a call that answers it changed it, before the answer goes on", async () => {
    told.length = 0;
    const answer = await checkMainStateAfterAnswer({
      next: () => {
        told.push("answered");
        return Promise.resolve(true);
      },
      path: ["config", "refreshExpiredCredentials"],
    });
    told.push(`passed on ${String(answer)}`);

    expect(told).toEqual([
      "answered",
      "hosted checked",
      "models checked",
      "passed on true",
    ]);
  });

  it.each([
    ["a notice batch", ["notices", "post"], undefined],
    ["any other call", ["config", "hostedLimiter", "acquire"], true],
    [
      "a refresh that found nothing expired",
      ["config", "refreshExpiredCredentials"],
      false,
    ],
  ])("is not checked after %s", async (_label, path, answer) => {
    told.length = 0;
    await checkMainStateAfterAnswer({
      next: () => Promise.resolve(answer),
      path,
    });

    expect(told).toEqual([]);
  });

  it("is checked once a call fails, before the error goes on", async () => {
    told.length = 0;
    const failed = checkMainStateAfterAnswer({
      next: () => {
        told.push("failed");
        return Promise.reject(new Error("the error"));
      },
      path: ["config", "refreshExpiredCredentials"],
    });

    await expect(failed).rejects.toThrow("the error");
    expect(told).toEqual(["failed", "hosted checked", "models checked"]);
  });
});

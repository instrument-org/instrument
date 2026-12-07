import path from "node:path";

import { describe, expect, it } from "vitest";

import { type AppStep } from "./catalog";
import { type StepProbes, stepStates } from "./step-checks";

const probes = (over: Partial<StepProbes> = {}): StepProbes => ({
  answers: () => Promise.resolve(false),
  commandFound: () => Promise.resolve(false),
  fileReadable: () => Promise.resolve(false),
  homeDir: "/home/mac-user",
  installedApps: new Set(),
  platform: "mac",
  run: () => Promise.resolve({ exitCode: 1, output: "" }),
  ...over,
});

const states = async (steps: AppStep[], over?: Partial<StepProbes>) =>
  (await stepStates({ steps }, probes(over))).map((each) => each.state);

const OBSIDIAN: AppStep[] = [
  { check: { app: "md.obsidian" }, text: "Install Obsidian." },
  {
    check: { lacks: "not enabled", run: "obsidian version" },
    text: "Turn on Command line interface.",
  },
];

describe("stepStates", () => {
  it("walks a way from nothing installed to every step done", async () => {
    expect(await states(OBSIDIAN)).toEqual(["next", "later"]);
    const installed = { installedApps: new Set(["md.obsidian"]) };
    expect(
      await states(OBSIDIAN, {
        ...installed,
        // The command exits 0 with the switch off, so the words decide.
        run: () =>
          Promise.resolve({
            exitCode: 0,
            output: "Command line interface is not enabled.",
          }),
      }),
    ).toEqual(["done", "next"]);
    expect(
      await states(OBSIDIAN, {
        ...installed,
        run: () => Promise.resolve({ exitCode: 0, output: "1.15.1" }),
      }),
    ).toEqual(["done", "done"]);
  });

  it("asks a run check for the words it names", async () => {
    const run = () => Promise.resolve({ exitCode: 0, output: "signed in" });
    expect(
      await states(
        [
          { check: { has: "signed in", run: "tool status" }, text: "a" },
          { check: { has: "admin", run: "tool status" }, text: "b" },
        ],
        { run },
      ),
    ).toEqual(["done", "next"]);
  });

  it("counts a check that throws, or an app list this build cannot read, as not done", async () => {
    expect(
      await states(
        [
          { check: { command: "obsidian" }, text: "a" },
          { check: { app: "md.obsidian" }, text: "b" },
        ],
        {
          commandFound: () => Promise.reject(new Error("no shell")),
          installedApps: undefined,
        },
      ),
    ).toEqual(["next", "later"]);
  });

  it("looks for a file only under the home folder", async () => {
    const asked: string[] = [];
    const fileReadable = (absolutePath: string) => {
      asked.push(absolutePath);
      return Promise.resolve(true);
    };
    expect(
      await states(
        [
          { check: { file: "~/.config/op/config" }, text: "a" },
          { check: { file: "../other-user/.ssh/id_ed25519" }, text: "b" },
          { check: { file: "/etc/passwd" }, text: "c" },
        ],
        { fileReadable },
      ),
    ).toEqual(["done", "next", "later"]);
    expect(asked).toEqual([
      path.resolve("/home/mac-user", ".config/op/config"),
    ]);
  });

  it("asks whether an app answers at the address a step names", async () => {
    const steps: AppStep[] = [
      { check: { answers: "http://127.0.0.1:3845/mcp" }, text: "a" },
      { check: { answers: "http://127.0.0.1:8463/mcp" }, text: "b" },
    ];
    expect(
      await states(steps, {
        answers: (address) => Promise.resolve(address.includes(":3845")),
      }),
    ).toEqual(["done", "next"]);
  });

  it("leaves out another platform's steps, keeping each step's own place", async () => {
    const result = await stepStates(
      {
        steps: [
          { on: ["windows"], text: "Add Obsidian to the PATH." },
          { check: { command: "obsidian" }, on: ["mac", "linux"], text: "b" },
        ],
      },
      probes({ commandFound: () => Promise.resolve(true) }),
    );
    expect(result.map(({ index, state }) => [index, state])).toEqual([
      [1, "done"],
    ]);
  });

  it("has a step with no check done once the person acted on it", async () => {
    const steps: AppStep[] = [
      { action: { open: "https://example.com/tokens" }, text: "Make a token." },
      { check: { connection: "connected" }, text: "Paste the token." },
    ];
    expect(await states(steps)).toEqual(["next", "later"]);
    expect(await states(steps, { taken: new Set([0]) })).toEqual([
      "done",
      "next",
    ]);
    expect(
      await states(steps, { connection: "connected", taken: new Set([0]) }),
    ).toEqual(["done", "done"]);
  });
});

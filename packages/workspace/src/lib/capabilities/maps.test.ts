import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";

import { AbsolutePathSchema } from "../../schemas/paths";
import { computerCommandsText } from "../create-bash-env";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { type CapabilityContext } from "./define";
import { mapsOrder, mapsPicture, mapsSearch, mapsTimes } from "./maps";

const ctx = {
  writableFolder: (named: string) =>
    named === "/closed"
      ? Promise.reject(new Error("/closed: Permission denied"))
      : Promise.resolve(path.resolve("/work", named)),
} as CapabilityContext;

let folder = "";

/** Stands in for the Mac helper: writes down the arguments it got, and answers `answer`. */
function helperAnswers(answer: unknown) {
  fs.writeFileSync(path.join(folder, "answer"), JSON.stringify(answer));
  fs.writeFileSync(
    path.join(folder, "instrument-mac"),
    `#!/bin/sh\nprintf '%s\\n' "$@" > '${folder}/asked'\ncat '${folder}/answer'\n`,
    { mode: 0o755 },
  );
}

const asked = () =>
  fs.existsSync(path.join(folder, "asked"))
    ? fs.readFileSync(path.join(folder, "asked"), "utf8").trim().split("\n")
    : undefined;

const place = (name: string, id: string | null, latitude: number) => ({
  address: `${name}, Springfield`,
  asked: name,
  category: null,
  id,
  latitude,
  link: "https://maps.apple.com/place",
  longitude: 2.5,
  name,
  phone: null,
  timeZone: null,
  website: null,
});

beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "maps-command-"));
  setWorkspaceConfig({
    ...getWorkspaceConfig(),
    macHelperBinPath: AbsolutePathSchema.parse(
      path.join(folder, "instrument-mac"),
    ),
  });
});

describe.runIf(process.platform === "darwin")("instrument maps", () => {
  it("orders stops by their total time and links the whole route", async () => {
    const names = ["Home", "Bank", "Baker"];
    const minutes: Record<string, number> = {
      "Baker>Bank": 4,
      "Baker>Home": 9,
      "Bank>Baker": 30,
      "Bank>Home": 5,
      "Home>Baker": 7,
      "Home>Bank": 6,
    };
    helperAnswers({
      places: names.map((name, index) =>
        place(name, name === "Bank" ? null : `I${name}`, index),
      ),
      times: Object.entries(minutes).map(([trip, each]) => ({
        from: trip.split(">")[0],
        meters: each * 1000,
        minutes: each,
        to: trip.split(">")[1],
      })),
    });
    const found = await mapsOrder.run(
      {
        depart: "2027-01-09T10:00",
        end: "Home",
        mode: "driving",
        start: "Home",
        stop: ["Bank", "Baker"],
      },
      ctx,
    );
    expect(mapsOrder.text(found)).toMatchInlineSnapshot(`
      "driving, leaving 2027-01-09T10:00: 16 min, 16.0 km (9.9 mi) in all, stops not included
      Start: Home, Home, Springfield
      1. Baker, Baker, Springfield · 7 min, 7.0 km (4.3 mi)
      2. Bank, Bank, Springfield · 4 min, 4.0 km (2.5 mi)
      Back to Home, Home, Springfield · 5 min, 5.0 km (3.1 mi)
      https://maps.apple.com/directions?source=Home&source-place-id=IHome&waypoint=Baker&waypoint-place-id=IBaker&waypoint=1%2C2.5&destination=Home&destination-place-id=IHome&mode=driving"
    `);
    expect(asked()).toMatchInlineSnapshot(`
      [
        "travel-times",
        "--from",
        "["Home","Bank","Baker"]",
        "--to",
        "["Bank","Baker","Home"]",
        "--depart",
        "2027-01-09T10:00",
        "--mode",
        "driving",
      ]
    `);
  });

  it.each([
    ["91 trips", { from: Array.from({ length: 91 }, (_, at) => `a${at}`) }],
    [
      "both a time to leave and one to arrive",
      { arrive: "2027-01-09T10:00", depart: "2027-01-09T09:00", from: ["a"] },
    ],
  ])("asks Apple nothing for %s", async (_, input) => {
    helperAnswers({ places: [], times: [] });
    await expect(
      mapsTimes.run({ mode: "driving", ...input, to: ["b"] }, ctx),
    ).rejects.toThrow();
    expect(asked()).toBeUndefined();
  });

  it("refuses a place the helper would read as a flag", async () => {
    helperAnswers({});
    await expect(
      mapsSearch.run({ limit: 5, near: "--search", words: "tea" }, ctx),
    ).rejects.toThrow('near can\'t start with "--".');
    expect(asked()).toBeUndefined();
  });

  it("draws only into a folder the chat may write to", async () => {
    helperAnswers({ file: "/work/maps/Map.png", places: [] });
    await expect(
      mapsPicture.run({ folder: "/closed", places: ["a"] }, ctx),
    ).rejects.toThrow("/closed: Permission denied");
    expect(asked()).toBeUndefined();
    await mapsPicture.run({ folder: "maps", places: ["a"] }, ctx);
    expect(asked()).toEqual([
      "map",
      "--folder",
      "/work/maps",
      "--places",
      '["a"]',
    ]);
  });

  it("fails with the sentence the helper wrote", async () => {
    fs.writeFileSync(
      path.join(folder, "instrument-mac"),
      '#!/bin/sh\necho "Apple Maps doesn\'t know that place." >&2\nexit 1\n',
      { mode: 0o755 },
    );
    await expect(
      mapsSearch.run({ limit: 5, near: "Nowhere", words: "coffee" }, ctx),
    ).rejects.toThrow(/^Apple Maps doesn't know that place\.$/);
  });
});

describe("what a chat is told", () => {
  it("names maps on a Mac with the helper, and nowhere else", () => {
    expect(computerCommandsText().includes("instrument maps")).toBe(
      process.platform === "darwin",
    );
    setWorkspaceConfig({
      ...getWorkspaceConfig(),
      macHelperBinPath: undefined,
    });
    expect(computerCommandsText()).not.toContain("maps");
  });
});

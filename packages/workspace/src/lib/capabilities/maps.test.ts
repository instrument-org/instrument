import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import { AbsolutePathSchema } from "../../schemas/paths";
import { createMockChatConfig } from "../../test/helpers/mock-chat-config";
import { computerCommandsText } from "../create-bash-env";
import { NO_APP } from "../../test/helpers/mock-services";
import { usePlaces } from "../../test/helpers/use-places";
import { installReporter } from "../reporter";
import { workDir } from "../work-dir";
import { type CapabilityContext } from "./define";
import { mapsOrder, mapsPicture, mapsSearch, mapsTimes } from "./maps";

const chatId = ChatIdSchema.parse("maps-test");

const ctx = {
  chatId,
  writableFolder: (named: string) =>
    named === "/closed"
      ? Promise.reject(new Error("/closed: Permission denied"))
      : Promise.resolve(path.resolve("/work", named)),
} as CapabilityContext;

let folder = "";

/** Stands in for the Mac helper: writes down the arguments each command got, and answers `answer`, or `map` for a picture, which fails without one. */
function helperAnswers(answer: unknown, map?: unknown) {
  fs.writeFileSync(path.join(folder, "answer"), JSON.stringify(answer));
  if (map !== undefined) {
    fs.writeFileSync(path.join(folder, "answer-map"), JSON.stringify(map));
  }
  fs.writeFileSync(
    path.join(folder, "instrument-mac"),
    `#!/bin/sh\nprintf '%s\\n' "$@" > "${folder}/asked-$1"\nif [ "$1" = map ]; then cat '${folder}/answer-map'; else cat '${folder}/answer'; fi\n`,
    { mode: 0o755 },
  );
}

const asked = (command: string) =>
  fs.existsSync(path.join(folder, `asked-${command}`))
    ? fs
        .readFileSync(path.join(folder, `asked-${command}`), "utf8")
        .trim()
        .split("\n")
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
  createMockChatConfig(chatId);
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "maps-command-"));
  usePlaces({
    macHelperBinPath: AbsolutePathSchema.parse(
      path.join(folder, "instrument-mac"),
    ),
  });
});

describe.runIf(process.platform === "darwin")("instrument maps", () => {
  /** Three places a helper timed every trip between, and `map` as its picture's answer. */
  function helperTimes(map?: unknown) {
    const names = ["Home", "Bank", "Baker"];
    const minutes: Record<string, number> = {
      "Baker>Bank": 4,
      "Baker>Home": 9,
      "Bank>Baker": 30,
      "Bank>Home": 5,
      "Home>Baker": 7,
      "Home>Bank": 6,
    };
    helperAnswers(
      {
        places: names.map((name, index) =>
          place(name, name === "Bank" ? null : `I${name}`, index),
        ),
        times: Object.entries(minutes).map(([trip, each]) => ({
          from: trip.split(">")[0],
          meters: each * 1000,
          minutes: each,
          to: trip.split(">")[1],
        })),
      },
      map,
    );
  }

  const errands = {
    depart: "2027-01-09T10:00",
    end: "Home",
    mode: "driving",
    start: "Home",
    stop: ["Bank", "Baker"],
  } as const;

  it("orders stops by their total time, with a link and a map of the route", async () => {
    helperTimes({ file: "/work/Map.png", places: [] });
    const found = await mapsOrder.run(
      { ...errands, stop: [...errands.stop] },
      ctx,
    );
    expect(mapsOrder.text(found)).toMatchInlineSnapshot(`
      "driving, leaving 2027-01-09T10:00: 16 min, 16.0 km (9.9 mi) in all, stops not included
      Start: Home, Home, Springfield
      1. Baker, Baker, Springfield · 7 min, 7.0 km (4.3 mi)
      2. Bank, Bank, Springfield · 4 min, 4.0 km (2.5 mi)
      Back to Home, Home, Springfield · 5 min, 5.0 km (3.1 mi)
      Link the user to the whole route in your reply. This opens it in Maps:
      https://maps.apple.com/directions?source=Home&source-place-id=IHome&waypoint=Baker&waypoint-place-id=IBaker&waypoint=1%2C2.5&destination=Home&destination-place-id=IHome&mode=driving
      A map of it, its pins numbered as above, is part of the answer. The user sees it as a picture where your reply has this:
      \`\`\`files
      /work/Map.png
      \`\`\`"
    `);
    expect(asked("travel-times")).toMatchInlineSnapshot(`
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
    expect(asked("map")).toEqual([
      "map",
      "--folder",
      workDir(chatId),
      "--mode",
      "driving",
      "--places",
      '["IHome","IBaker","1,2.5","IHome"]',
    ]);
  });

  it("links each stop of a walk, whose later stops Maps drops from a route's link", async () => {
    helperTimes();
    const found = await mapsOrder.run(
      { ...errands, mode: "walking", stop: [...errands.stop] },
      ctx,
    );
    expect(found.link).toBeUndefined();
    expect(mapsOrder.text(found)).toMatchInlineSnapshot(`
      "walking, leaving 2027-01-09T10:00: 16 min, 16.0 km (9.9 mi) in all, stops not included
      Start: Home, Home, Springfield
        https://maps.apple.com/place
      1. Baker, Baker, Springfield · 7 min, 7.0 km (4.3 mi)
        https://maps.apple.com/place
      2. Bank, Bank, Springfield · 4 min, 4.0 km (2.5 mi)
        https://maps.apple.com/place
      Back to Home, Home, Springfield · 5 min, 5.0 km (3.1 mi)
        https://maps.apple.com/place
      Link each stop's name in your reply to its address above, which opens it in Maps. Maps can't open a walking route with several stops, so don't link one."
    `);
  });

  it("answers an order without a map where none can be saved", async () => {
    helperTimes();
    const found = await mapsOrder.run(
      { ...errands, stop: [...errands.stop] },
      ctx,
    );
    expect(found.minutes).toBe(16);
    expect(found.map).toBeUndefined();
    expect(mapsOrder.text(found)).not.toContain("files fence");
  });

  it("reports a map whose answer can't be read, and still answers the order", async () => {
    const captureException = vi.fn();
    onTestFinished(installReporter(captureException));
    helperTimes({});
    const found = await mapsOrder.run(
      { ...errands, stop: [...errands.stop] },
      ctx,
    );
    expect(found.minutes).toBe(16);
    expect(found.map).toBeUndefined();
    expect(captureException).toHaveBeenCalledOnce();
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
    expect(asked("travel-times")).toBeUndefined();
  });

  it("refuses a place the helper would read as a flag", async () => {
    helperAnswers({});
    await expect(
      mapsSearch.run({ limit: 5, near: "--search", words: "tea" }, ctx),
    ).rejects.toThrow('near can\'t start with "--".');
    expect(asked("places")).toBeUndefined();
  });

  it("draws only into a folder the chat may write to", async () => {
    helperAnswers({}, { file: "/work/maps/Map.png", places: [] });
    await expect(
      mapsPicture.run({ folder: "/closed", places: ["a"] }, ctx),
    ).rejects.toThrow("/closed: Permission denied");
    expect(asked("map")).toBeUndefined();
    await mapsPicture.run({ folder: "maps", places: ["a"] }, ctx);
    expect(asked("map")).toEqual([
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
    expect(computerCommandsText(NO_APP).includes("instrument maps")).toBe(
      process.platform === "darwin",
    );
    usePlaces({ macHelperBinPath: undefined });
    expect(computerCommandsText(NO_APP)).not.toContain("maps");
  });
});

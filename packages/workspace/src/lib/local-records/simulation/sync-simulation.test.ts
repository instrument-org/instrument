import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { withTempDir } from "../../../test/helpers/temp-dir";
import { runRound } from "./simulated-round";

/**
 * Two computers share a workspace folder, and whatever a seed has happen to
 * them, every message said is on both in the end, and every turn an app wrote
 * down reads the same on both. Each round is a test of its own, and one that
 * fails says what happened in it, in order.
 *
 * `SYNC_SIMULATION_ROUNDS` runs more rounds and `SYNC_SIMULATION_FROM` starts
 * at another seed, so this plays a failed one alone:
 *
 *     SYNC_SIMULATION_FROM=1701 SYNC_SIMULATION_ROUNDS=1 pnpm --filter @instrument-org/workspace exec vitest run src/lib/local-records/simulation
 */
const FROM = Number(process.env.SYNC_SIMULATION_FROM ?? 1);
const ROUNDS = Number(process.env.SYNC_SIMULATION_ROUNDS ?? 45);

const names = vi.hoisted(() => ({ made: 0 }));

// The names of temporary files, which decide the order of a listing.
vi.mock(import("node:crypto"), async (importOriginal) => ({
  ...(await importOriginal()),
  // `as`: the one form of it the records and the copier call.
  randomBytes: ((size: number) => {
    const bytes = Buffer.alloc(size);
    bytes.writeUInt32BE(++names.made, size - 4);
    return bytes;
  }) as never,
}));

// Limits on a real disk's slowness, which a round never reaches.
vi.mock(import("../real-timers"), () => ({
  realClearTimeout: () => undefined,
  // `as`: all that is asked of a timer that never fires.
  realSetTimeout: (() => ({ unref: () => undefined })) as never,
}));

const dir = withTempDir("sync-simulation");

/** Rounds that ended as `known-trash-races.ts` says one may. */
const knownRaces: number[] = [];

beforeEach(() => {
  names.made = 0;
  vi.useFakeTimers({
    toFake: [
      "Date",
      "clearInterval",
      "clearTimeout",
      "setInterval",
      "setTimeout",
    ],
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("two computers sharing a workspace folder", () => {
  it.each(Array.from({ length: ROUNDS }, (_, round) => FROM + round))(
    "both have every message in the end, seed %i",
    { timeout: 60_000 },
    async (seed) => {
      const { broken, known, story } = await runRound(seed, dir.path);
      if (known.length > 0) {
        knownRaces.push(seed);
      }
      expect(
        broken,
        `Seed ${seed}:\n${story.map((each) => `  ${each}`).join("\n")}`,
      ).toEqual([]);
    },
  );

  afterAll(() => {
    if (process.env.SYNC_SIMULATION_ROUNDS !== undefined) {
      console.info(
        `${knownRaces.length} of ${ROUNDS} rounds ended in a known trash race: ${knownRaces.join(", ")}`,
      );
    }
  });
});

it("plays a seed the same way each time", async () => {
  const first = await runRound(FROM, `${dir.path}/first`);
  names.made = 0;
  expect(await runRound(FROM, `${dir.path}/second`)).toEqual(first);
});

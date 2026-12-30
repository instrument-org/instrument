import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";

import { execa } from "execa";
import { afterAll, describe, expect, it } from "vitest";

import {
  hearSeatbeltRefusals,
  launchNative,
  type NativeReach,
  SeatbeltRefusals,
  seatbeltAvailable,
  seatbeltProfile,
  settleCommand,
  withSeatbeltRefusals,
  wrapNativeCommand,
} from "./index";
import { withTag } from "./seatbelt";
import { parseReport, RUN_TAG_PLACEHOLDER } from "./seatbelt-refusals";
import {
  pathsNamedIn,
  seatbeltRefusalNotes,
} from "../permissions/sandbox-refusal-notes";
import { type Rules } from "../permissions/rules";
import { ChatIdSchema } from "../../schemas/chat-id";
import { StoreId } from "../../schemas/store-id";

const TAG = "instrument-run-0123456789abcdef";

describe("parseReport", () => {
  it("reads the operation, path and tag of a tagged file refusal", () => {
    expect(
      parseReport(
        `Sandbox: node(4242) deny(1) file-read-data /Users/sam/Library/Preferences/.wrangler/config/default.toml\n${TAG}`,
      ),
    ).toEqual({
      operation: "file-read-data",
      path: "/Users/sam/Library/Preferences/.wrangler/config/default.toml",
      pid: 4242,
      process: "node",
      tag: TAG,
    });
  });

  it("reads the domain of a tagged preference refusal", () => {
    expect(
      parseReport(
        `Sandbox: defaults(4242) deny(1) user-preference-write com.apple.dock\n${TAG}`,
      ),
    ).toMatchObject({
      operation: "user-preference-write",
      path: "com.apple.dock",
      tag: TAG,
    });
  });

  it.each([
    [
      "a count of repeats",
      `2 duplicate reports for Sandbox: node(4242) deny(1) file-read-data /x\n${TAG}`,
    ],
    ["an untagged refusal", "Sandbox: node(4242) deny(1) file-read-data /x"],
  ])("takes nothing from %s", (_, message) => {
    expect(parseReport(message)).toBeUndefined();
  });
});

describe("withTag", () => {
  const bytecode = (...parts: string[]) =>
    Buffer.from(parts.join("\0")).toString("base64");

  it("writes the run's tag over the placeholder", () => {
    const tagged = withTag(bytecode("head", RUN_TAG_PLACEHOLDER, "tail"), TAG);
    expect(Buffer.from(tagged, "base64").toString()).toBe(
      ["head", TAG, "tail"].join("\0"),
    );
  });

  it("leaves bytecode that does not hold the placeholder once as it is", () => {
    const twice = bytecode(RUN_TAG_PLACEHOLDER, RUN_TAG_PLACEHOLDER);
    expect(withTag(twice, TAG)).toBe(twice);
  });
});

describe.skipIf(process.platform === "win32")("a profile's refusals", () => {
  it("carry the placeholder on every rule that refuses a file", () => {
    const profile = seatbeltProfile(reachOver("/nope/home", "/nope/closed"));
    const fileDenials = profile
      .split("\n")
      .filter((line) => line.startsWith("(deny file-"));
    expect(fileDenials.length).toBeGreaterThan(0);
    for (const line of fileDenials) {
      expect(line).toContain(`(with message "${RUN_TAG_PLACEHOLDER}")`);
    }
  });
});

// Seatbelt runs only on macOS, so the paths it refuses are POSIX ones.
describe.skipIf(process.platform === "win32")("seatbeltRefusalNotes", () => {
  const home = realpathSync(mkdtempSync(path.join(os.tmpdir(), "refused-")));
  const asked = path.join(home, "Asked");
  mkdirSync(asked);
  afterAll(() => {
    rmSync(home, { force: true, recursive: true });
  });
  const rules: Rules = {
    asker: {
      chatId: ChatIdSchema.parse("01m9c2ybgcx3bmsyhq7qb8nxg9"),
      sessionId: StoreId.newSessionId(),
    },
    dangerouslyAllowEveryFolder: false,
    home,
    rules: [{ level: "ask", path: asked, source: "place" }],
  };
  const notes = (refused: { operation: string; path: string }[]) =>
    seatbeltRefusalNotes(refused, rules, (hostPath) => hostPath);

  it("names the folder to ask for, once per path", () => {
    expect(
      notes([
        { operation: "file-read-data", path: `${asked}/a.toml` },
        { operation: "file-read-data", path: `${asked}/a.toml` },
      ]),
    ).toEqual([
      `"${asked}/a.toml" needs the person's yes. If the work needs it, ask for "${asked}" with ask_permission.`,
    ]);
  });

  it("passes over a refused look at metadata", () => {
    expect(
      notes([{ operation: "file-read-metadata", path: `${asked}/a.toml` }]),
    ).toEqual([]);
  });

  it("counts what is past the first few", () => {
    const refused = ["a", "b", "c", "d", "e"].map((name) => ({
      operation: "file-write-create",
      path: `${asked}/${name}`,
    }));
    expect(notes(refused).at(-1)).toBe(
      "The sandbox refused 2 more paths as well.",
    );
  });
});

describe.skipIf(process.platform === "win32")("pathsNamedIn", () => {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "named-")));
  const file = path.join(dir, "default.toml");
  writeFileSync(file, "");

  afterAll(() => {
    rmSync(dir, { force: true, recursive: true });
  });

  it("finds a path on disk however the error sets it off", () => {
    expect(
      pathsNamedIn(
        `Could not read file: ${file}\nError: EPERM, open '${file}'\n  path=${file}.\nnot here: ${dir}/missing\n`,
      ),
    ).toEqual([{ operation: "file-read-data", path: file }]);
  });

  it("takes a program file only from a line that says it was refused", () => {
    const program = path.join(dir, "run");
    writeFileSync(program, "");
    chmodSync(program, 0o755);
    expect(pathsNamedIn(`Error: Command failed: ${program} a.js\n`)).toEqual(
      [],
    );
    expect(pathsNamedIn(`sh: ${program}: Operation not permitted\n`)).toEqual([
      { operation: "file-read-data", path: program },
    ]);
  });
});

/**
 * Hears the log as a shell call does; false where it can't stream here, as
 * for an account that is not an administrator.
 */
const logStreams =
  seatbeltAvailable() && process.platform === "darwin"
    ? await hearSeatbeltRefusals(settleCommand)
    : false;

describe.runIf(logStreams)("a refusal on this Mac", () => {
  const home = realpathSync(
    mkdtempSync(path.join(os.tmpdir(), "seatbelt-refusals-")),
  );
  const closed = path.join(home, "closed");
  mkdirSync(closed);
  writeFileSync(path.join(closed, "settings.toml"), "s");

  afterAll(() => {
    rmSync(home, { force: true, recursive: true });
  });

  // The system log drops a report now and then when the computer is busy
  // logging.
  it(
    "reaches the call that started the program, with the path refused",
    { retry: 2 },
    async () => {
      const refusals = new SeatbeltRefusals();
      const mine = withSeatbeltRefusals(refusals, () =>
        wrapNativeCommand(
          "/bin/sh",
          ["-c", `cat ${path.join(closed, "settings.toml")}`],
          reachOver(home, closed),
        ),
      );
      // Another call's program, refused the same file at the same time.
      const other = new SeatbeltRefusals();
      const theirs = withSeatbeltRefusals(other, () =>
        wrapNativeCommand(
          "/bin/cat",
          [path.join(closed, "settings.toml")],
          reachOver(home, closed),
        ),
      );
      const [result] = await Promise.all(
        [mine, theirs].map((spawned) => {
          const { args, file } = launchNative(spawned, { env: {} });
          return execa(file, args, { reject: false });
        }),
      );
      await Promise.all([
        refusals.settle(settleCommand),
        other.settle(settleCommand),
      ]);
      refusals.close();
      other.close();

      expect(result?.exitCode).toBe(1);
      expect(refusals.refused()).toEqual([
        {
          operation: "file-read-data",
          path: path.join(closed, "settings.toml"),
        },
      ]);
      expect(other.refused()).toHaveLength(1);
    },
  );

  // pnpm runs a project's pinned Node from its own store, a folder the
  // person never opened: Node looks at its own binary there and runs anyway.
  it(
    "leaves out a program started by another looking at its own file",
    { retry: 2 },
    async () => {
      const ownNode = path.join(closed, "node");
      copyFileSync(process.execPath, ownNode);
      const settings = path.join(closed, "settings.toml");
      const refusals = new SeatbeltRefusals();
      const spawned = withSeatbeltRefusals(refusals, () =>
        wrapNativeCommand(
          "/bin/sh",
          [
            "-c",
            `"${ownNode}" -e 'require("node:fs").readFileSync(process.argv[1])' "${settings}"`,
          ],
          reachOver(home, closed),
        ),
      );
      const { args, file } = launchNative(spawned, { env: {} });
      const result = await execa(file, args, { reject: false });
      await refusals.settle(settleCommand);
      refusals.close();

      expect(result.stderr).toContain("EPERM");
      expect(refusals.refused()).toEqual([
        { operation: "file-read-data", path: settings },
      ]);
    },
  );
});

function reachOver(home: string, closed: string): NativeReach {
  return {
    readOnly: [],
    readWrite: [],
    rules: {
      dangerouslyAllowEveryFolder: false,
      home,
      rules: [{ level: "never", path: closed, source: "place" }],
    },
  };
}

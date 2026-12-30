import { Bash, ReadWriteFs } from "just-bash";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { MountedFolder } from "../schemas/mounted-folder";
import { ChatDirSchema } from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { type ChatId } from "../schemas/chat-id";
import { createMockChatConfigForDir } from "../test/helpers/mock-chat-config";
import { createBashEnv } from "./create-bash-env";
import { shellPath } from "./workspace-fs-layout";
import { type WorkspaceServices } from "./workspace-services";

/**
 * Guards the `ls` part of the local just-bash patch, carried until upstream
 * releases the fix (vercel-labs/just-bash, the linear-output PR and #390): `ls`
 * writes its output into one builder rather than re-measuring everything it
 * has written on every line, and charges each name it reads against the
 * traversal entry limit the way `find` does. Without the first, `ls -l` on a
 * 10,000-entry directory takes about thirty seconds; without the second, a
 * recursive listing is bounded by how many directories it enters rather than
 * how much of the tree it reads, and walks most of a home folder before the
 * budget stops it.
 *
 * The second is observable only against a budget the tree exceeds, so those
 * cases run just-bash itself over the folder with a budget smaller than the
 * tree (`budgeted`); the agent's shell walks it whole.
 */
const DIRECTORIES = 3;
const FILES_PER_DIRECTORY = 10_000;

const sessionId = StoreId.newSessionId();

let tmpDir: string;
let attachedDir: string;
let chatId: ChatId;
let services: WorkspaceServices;

/** Smaller than the tree, which holds `DIRECTORIES * FILES_PER_DIRECTORY` entries. */
const BUDGET = 20_000;

async function run(command: string) {
  const bash = await createBashEnv({
    folders: {
      Home: {
        access: "read-only",
        id: MountedFolder.IdSchema.parse("home-id"),
        path: ChatDirSchema.parse(attachedDir),
      },
    },
    services,
    sessionId,
    chatId,
  });
  return bash.exec(command, { signal: AbortSignal.timeout(30_000) });
}

/** just-bash itself over the folder, with `BUDGET` as its traversal limits. */
function budgeted(command: string) {
  const bash = new Bash({
    cwd: "/",
    executionLimits: {
      maxTraversalEntries: BUDGET,
      maxTraversalWork: BUDGET,
    },
    fs: new ReadWriteFs({ root: attachedDir }),
  });
  return bash.exec(command, { signal: AbortSignal.timeout(30_000) });
}

beforeAll(async () => {
  tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "bash-ls-"));
  const chatRoot = path.join(tmpDir, "tasks", "test");
  attachedDir = path.join(tmpDir, "Home");
  await fs.mkdir(path.join(chatRoot, "work"), { recursive: true });
  for (let d = 0; d < DIRECTORIES; d++) {
    const dir = path.join(attachedDir, `d${String(d).padStart(2, "0")}`);
    await fs.mkdir(dir, { recursive: true });
    // In batches: Windows runs out of file handles opening them all at once.
    for (let start = 0; start < FILES_PER_DIRECTORY; start += 1000) {
      await Promise.all(
        Array.from({ length: 1000 }, (_, i) =>
          fs.writeFile(
            path.join(dir, `f${String(start + i).padStart(5, "0")}`),
            "",
          ),
        ),
      );
    }
  }
  ({ chatId, services } = createMockChatConfigForDir(
    ChatDirSchema.parse(chatRoot),
  ));
  // Windows takes most of a minute to write the tree.
}, 120_000);

afterAll(async () => {
  await fs.rm(tmpDir, { force: true, recursive: true });
});

describe("ls over a large folder mount", () => {
  it("lists a large directory in long format in linear time", async () => {
    // Guarded by the test timeout, which leaves room for Windows reading the
    // folder several times slower and none for the quadratic listing.
    const result = await run(`ls -l '${shellPath(attachedDir)}/d00' | wc -l`);

    expect(result.stderr).toBe("");
    expect(result.stdout.trim()).toBe(String(FILES_PER_DIRECTORY + 1));
  }, 15_000);

  it("stops a recursive listing at the entry budget", async () => {
    const result = await budgeted("ls -R /");

    expect(result.exitCode).toBe(126);
    expect(result.stdout).toBe("");
    expect(result.stderr).toMatch(/ls: filesystem traversal .*limit exceeded/);
  });

  it("lists directories past the entry budget when not recursing", async () => {
    const result = await budgeted("ls /d00 /d01 /d02");

    expect(result.stderr).toBe("");
    expect(
      result.stdout.split("\n").filter((line) => line.startsWith("f")),
    ).toHaveLength(DIRECTORIES * FILES_PER_DIRECTORY);
  });

  it("stops find at the same budget without leaving reads running", async () => {
    // A directory read still in flight when find fails used to settle after
    // the command returned and surface as an unhandled rejection, which
    // vitest reports as a failed run (vercel-labs/just-bash#451).
    const result = await budgeted("find / -type f");

    expect(result.exitCode).toBe(126);
    expect(result.stderr).toMatch(
      /find: filesystem traversal .*limit exceeded/,
    );
  });

  it("lists the whole tree from the agent's shell, whose budget is larger", async () => {
    const result = await run(`ls -R '${shellPath(attachedDir)}' | wc -l`);

    expect(result.exitCode).toBe(0);
    expect(Number(result.stdout.trim())).toBeGreaterThan(
      DIRECTORIES * FILES_PER_DIRECTORY,
    );
    // Walking the whole tree through the worker takes a few seconds on its
    // own and longer while other suites load the machine.
  }, 30_000);
});

import { WORKSPACE_MACHINE_ENTRIES } from "@instrument-org/shared";
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";

import { withTempDir } from "../../test/helpers/temp-dir";
import { usePlaces } from "../../test/helpers/use-places";
import { publisher } from "../../rpc/publisher";
import { AbsolutePathSchema } from "../../schemas/paths";
import { withFolderLevel } from "../chat/drive-asks";
import {
  readProjectFolders,
  setProjectFolders,
} from "../chat/project-folders-file";
import { movedOutputOf } from "../moved-outputs";
import {
  noteMovesAhead,
  readMovesAhead,
  rewriteStoredPaths,
} from "../rewrite-stored-paths";
import { followMovesAhead } from "../follow-moves";
import { movePermissionPaths } from "./move-permission-paths";
import { type Level } from "./places";
import {
  reachOf,
  readPermissionSettings,
  rulesFor,
  updatePermissionSettings,
} from "./rules";

const dir = withTempDir("move-permission-paths");
const at = (...segments: string[]) => path.join(dir.path, ...segments);

beforeEach(() => {
  fs.mkdirSync(at("machine"));
  usePlaces({ workspaceMachineDir: AbsolutePathSchema.parse(at("machine")) });
});

async function rule(folder: string, level: Level) {
  await updatePermissionSettings((settings) => ({
    ...settings,
    folders: [
      ...settings.folders,
      {
        addedAt: new Date(0),
        level,
        path: AbsolutePathSchema.parse(folder),
      },
    ],
  }));
}

/** What every chat may read at a path, by the rules as saved. */
async function reads(hostPath: string) {
  const settings = await readPermissionSettings();
  return reachOf(rulesFor({ settings }), hostPath, "read").level;
}

describe("permissions after a move", () => {
  it("follow a folder inside the one renamed, even with something new at its old path", async () => {
    fs.mkdirSync(at("Garden", "Taxes"), { recursive: true });
    await rule(at("Garden", "Taxes"), "never");

    fs.renameSync(at("Garden"), at("Yard"));
    fs.mkdirSync(at("Garden", "Taxes"), { recursive: true });
    await movePermissionPaths([{ from: at("Garden"), to: at("Yard") }]);

    expect(await reads(at("Yard", "Taxes", "a.txt"))).toBe("never");
  });

  it.skipIf(process.platform === "win32")(
    "follow a folder whose rule names it through a link",
    async () => {
      fs.mkdirSync(at("Disk", "Taxes"), { recursive: true });
      fs.symlinkSync(at("Disk"), at("Shortcut"));
      await rule(at("Shortcut", "Taxes"), "never");

      fs.renameSync(at("Disk", "Taxes"), at("Disk", "Old taxes"));
      await movePermissionPaths([
        { from: at("Disk", "Taxes"), to: at("Disk", "Old taxes") },
      ]);

      expect(await reads(at("Disk", "Old taxes", "a.txt"))).toBe("never");
    },
  );

  it("tell an open Permissions page once a rule moved, and only then", async () => {
    await rule(at("Taxes"), "allow");
    const heard: unknown[] = [];
    const stop = publisher.subscribe("permissions.changed", (event) => {
      heard.push(event);
    });

    await movePermissionPaths([{ from: at("Garden"), to: at("Yard") }]);
    expect(heard).toHaveLength(0);
    await movePermissionPaths([{ from: at("Taxes"), to: at("Old taxes") }]);
    expect(heard).toHaveLength(1);
    stop();
  });

  it("leave the renamed folder's rule the one a new answer for it changes", async () => {
    const renamed = AbsolutePathSchema.parse(at("Old taxes"));
    await rule(at("Taxes"), "never");

    await movePermissionPaths([{ from: at("Taxes"), to: renamed }]);
    await updatePermissionSettings((settings) =>
      withFolderLevel(settings, renamed, "allow"),
    );

    expect(await reads(at("Old taxes", "a.txt"))).toBe("allow");
    expect((await readPermissionSettings()).folders).toHaveLength(1);
  });

  it("leave the stricter of two rules where a folder takes a name another rule still has", async () => {
    await rule(at("Reports"), "allow");
    await rule(at("Taxes"), "never");

    await movePermissionPaths([{ from: at("Taxes"), to: at("Reports") }]);

    expect(await reads(at("Reports", "a.txt"))).toBe("never");
  });

  it("follow what was noted while no host answered, as the next run starts", async () => {
    fs.mkdirSync(at("Old taxes"));
    await rule(at("Taxes"), "never");
    noteMovesAhead(at("machine"), [{ from: at("Taxes"), to: at("Old taxes") }]);

    await followMovesAhead(at("machine"));

    expect(await reads(at("Old taxes", "a.txt"))).toBe("never");
    expect(
      fs.existsSync(at("machine", WORKSPACE_MACHINE_ENTRIES.storedPathMoves)),
    ).toBe(false);
  });

  it("are followed by the projects' folders and the handed-over files before a noted move is taken off", async () => {
    fs.mkdirSync(at("Yard"));
    fs.writeFileSync(at("Yard", "plan.pdf"), "");
    await setProjectFolders("prj_garden", [at("Garden")]);
    fs.writeFileSync(
      at("machine", WORKSPACE_MACHINE_ENTRIES.movedOutputs),
      JSON.stringify({
        chat: { "output/plan.pdf": at("Garden", "plan.pdf") },
      }),
    );
    noteMovesAhead(at("machine"), [{ from: at("Garden"), to: at("Yard") }]);

    await followMovesAhead(at("machine"));

    expect((await readProjectFolders()).get("prj_garden")).toEqual([
      at("Yard"),
    ]);
    expect(
      movedOutputOf({
        chatId: "chat",
        machineDir: at("machine"),
        relative: "output/plan.pdf",
      }),
    ).toBe(at("Yard", "plan.pdf"));
    expect(readMovesAhead(at("machine"), [])).toEqual([]);
  });

  it("keep a noted move for the next run where the projects' folders could not be written", async () => {
    const move = { from: at("Taxes"), to: at("Old taxes") };
    fs.mkdirSync(move.to);
    fs.writeFileSync(
      at("machine", WORKSPACE_MACHINE_ENTRIES.projectFolders),
      "{",
    );
    noteMovesAhead(at("machine"), [move]);

    await followMovesAhead(at("machine"));

    expect(readMovesAhead(at("machine"), [])).toMatchObject([move]);
  });

  it("stay where a noted move took them while the projects' folders have yet to follow it", async () => {
    const [taxes, old] = [at("Taxes"), at("Old taxes")];
    fs.mkdirSync(old);
    fs.writeFileSync(
      at("machine", WORKSPACE_MACHINE_ENTRIES.projectFolders),
      "{",
    );
    await rule(taxes, "never");
    noteMovesAhead(at("machine"), [{ from: taxes, to: old }]);
    await followMovesAhead(at("machine"));

    fs.mkdirSync(taxes);
    await rule(taxes, "never");
    await followMovesAhead(at("machine"));
    rewriteStoredPaths({
      machineDir: at("machine"),
      moves: [],
      rootDir: at("workspace"),
    });

    expect(await reads(at("Taxes", "a.txt"))).toBe("never");
    expect(await reads(at("Old taxes", "a.txt"))).toBe("never");
  });

  it("follow noted renames in the order they were last made, with a folder made at each old name since", async () => {
    const [taxes, old, older] = [at("Taxes"), at("Old"), at("Older")];
    fs.mkdirSync(older);
    await rule(taxes, "never");
    for (const [from, to] of [
      [taxes, old],
      [old, taxes],
      [taxes, old],
      [old, older],
    ] as const) {
      noteMovesAhead(at("machine"), [{ from, to }]);
    }
    fs.mkdirSync(taxes);

    await followMovesAhead(at("machine"));

    expect(await reads(at("Older", "a.txt"))).toBe("never");
    expect(await reads(at("Taxes", "a.txt"))).not.toBe("never");
  });

  it("leave a rule given to a folder made at the old name to that folder when the next run starts", async () => {
    fs.mkdirSync(at("Old taxes"));
    await rule(at("Taxes"), "never");
    noteMovesAhead(at("machine"), [{ from: at("Taxes"), to: at("Old taxes") }]);
    await followMovesAhead(at("machine"));

    fs.mkdirSync(at("Taxes"));
    await rule(at("Taxes"), "never");
    await followMovesAhead(at("machine"));

    expect(await reads(at("Taxes", "a.txt"))).toBe("never");
    expect(await reads(at("Old taxes", "a.txt"))).toBe("never");
  });
});

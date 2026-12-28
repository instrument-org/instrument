import { execa } from "execa";
import { Bash } from "just-bash";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { usePlaces } from "../test/helpers/use-places";
import { MountedFolder } from "../schemas/mounted-folder";
import {
  AbsolutePathSchema,
  WorkDirSchema,
  WorkspaceDirSchema,
} from "../schemas/paths";
import { accessIn } from "./chat/computer";
import { realHostPath } from "./host-path";
import { isRefusedFile } from "./refused-files";
import { RG_DISK_PATH } from "./ripgrep";
import { createDuCommand } from "./shell-commands/du";
import { withAppDataLeftOut } from "./shell-commands/rg";
import {
  buildBashFs,
  buildWorkspaceFsLayout,
  classifyHostPath,
  effectiveFolderAccess,
  folderHoldsAppData,
  shellPath,
} from "./workspace-fs-layout";
import { workspaceLayout } from "./workspace-layout";

const made: string[] = [];

afterAll(() => {
  for (const folder of made) {
    fs.rmSync(folder, { force: true, recursive: true });
  }
});

/**
 * A new folder on a volume that gives its folders 8.3 names. Windows leaves
 * them off on a drive added after the system one, where a CI runner can have
 * its temp folder, so the account's own temp folder is tried too.
 */
function folderWithShortNames(): string | undefined {
  if (process.platform !== "win32") {
    return undefined;
  }
  for (const temp of [
    os.tmpdir(),
    path.join(os.homedir(), "AppData", "Local", "Temp"),
  ]) {
    let folder: string;
    try {
      folder = fs.realpathSync.native(
        fs.mkdtempSync(path.join(temp, "short-names-")),
      );
    } catch {
      continue;
    }
    made.push(folder);
    fs.mkdirSync(path.join(folder, "samantha home"));
    if (fs.existsSync(path.join(folder, "SAMANT~1"))) {
      return folder;
    }
  }
  return undefined;
}

const root = folderWithShortNames();

// Skipped, and reported so, where no volume here has short names.
describe.runIf(root !== undefined)("a folder by its Windows short name", () => {
  const home = path.join(root ?? "", "samantha home");
  const machine = path.join(home, "machine folder");
  const workspace = path.join(home, "picked folder");
  const work = path.join(home, "chat work folder");
  const dataDir = workspaceLayout(workspace).dataDir;
  const shortHome = path.join(root ?? "", "SAMANT~1");
  const shortMachine = path.join(shortHome, "MACHIN~1");
  const shortWorkspace = path.join(shortHome, "PICKED~1");
  const shortData = path.join(shortWorkspace, "INSTRU~1");

  beforeEach(() => {
    for (const file of [
      path.join(machine, "keys", "secret.txt"),
      path.join(dataDir, "secret.txt"),
      path.join(workspace, "report.txt"),
      path.join(work, "notes.txt"),
    ]) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, "needle");
    }
    usePlaces({
      rootDir: WorkspaceDirSchema.parse(workspace),
      userDataDir: AbsolutePathSchema.parse(machine),
    });
  });

  const layout = () =>
    buildWorkspaceFsLayout({
      chatHostRoot: WorkDirSchema.parse(work),
      folders: {
        Home: {
          access: "read-only",
          id: MountedFolder.IdSchema.parse("home-id"),
          path: AbsolutePathSchema.parse(home),
        },
      },
      rules: {
        dangerouslyAllowEveryFolder: false,
        home,
        rules: [
          { level: "allow", path: home, source: "folder" },
          { appData: true, level: "never", path: machine, source: "system" },
          { appData: true, level: "never", path: dataDir, source: "system" },
        ],
      },
    });

  it("is resolved to its long name, through a tail not made yet", () => {
    expect(realHostPath(path.join(shortData, "new", "x.txt"))).toBe(
      path.join(dataDir, "new", "x.txt"),
    );
  });

  it("refuses a file to be made in the app's data", async () => {
    const rule = { chatCopies: [], refused: [machine], viewable: [], work: [] };
    const refused = (...names: string[]) =>
      isRefusedFile(path.join(...names), rule);
    expect(await refused(shortData, "new.txt")).toBe(true);
    expect(await refused(shortMachine, "new.txt")).toBe(true);
    expect(await refused(shortWorkspace, "new.txt")).toBe(false);
  });

  it("gives a grant over the app's data no writing", () => {
    const accessTo = (folder: string) =>
      effectiveFolderAccess({ access: "read-write", path: folder });
    expect(accessTo(shortMachine)).toBe("read-only");
    expect(accessTo(shortData)).toBe("read-only");
    expect(accessTo(shortHome)).toBe("read-only");
    expect(folderHoldsAppData(shortHome)).toBe(true);
    expect(accessTo(shortWorkspace)).toBe("read-write");
  });

  it("is in the mount that holds it", () => {
    expect(
      classifyHostPath(layout(), path.join(shortWorkspace, "report.txt")),
    ).toMatchObject({
      escapes: false,
      shellPath: shellPath(path.join(workspace, "report.txt")),
    });
  });

  it.each([
    ["the file", shortWorkspace, workspace],
    ["the grant", workspace, shortWorkspace],
  ])("is reached through the grant when %s is spelled so", (_, of, granted) => {
    expect(
      accessIn(
        [
          { grant: "read-only", root: home, shellRoot: shellPath(home) },
          {
            grant: "read-write",
            root: granted,
            shellRoot: shellPath(granted),
          },
        ],
        path.join(of, "report.txt"),
      ),
    ).toEqual({
      access: "read-write",
      root: granted,
      shellPath: `${shellPath(granted)}/report.txt`,
    });
  });

  it("keeps the app's data out of rg's walk", async () => {
    const searched = withAppDataLeftOut(
      ["-uuu", "-l", "needle", shortWorkspace],
      layout(),
      work,
    );
    if ("error" in searched) {
      throw new Error(searched.error);
    }
    const { stdout } = await execa(
      RG_DISK_PATH,
      ["--no-config", ...searched.args],
      { cwd: work, reject: false, stdin: "ignore" },
    );
    expect(stdout).toBe(path.join(shortWorkspace, "report.txt"));
  });

  it("keeps the app's data out of du's walk", async () => {
    const measured = shellPath(path.join(home, "PICKED~1"));
    const bash = new Bash({
      customCommands: [createDuCommand({ layout: layout() })],
      cwd: shellPath(work),
      fs: await buildBashFs(layout(), { maxFileReadSize: 1024 * 1024 }),
    });
    const { stderr, stdout } = await bash.exec(`du -ab '${measured}'`);
    expect(stderr).toBe("");
    expect(stdout).toContain(`${measured}/report.txt\n`);
    expect(stdout).not.toContain("secret.txt");
  });
});

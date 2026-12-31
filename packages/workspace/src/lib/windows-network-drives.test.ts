import { execa } from "execa";
import { Bash } from "just-bash";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { MountedFolder } from "../schemas/mounted-folder";
import {
  AbsolutePathSchema,
  WorkDirSchema,
  WorkspaceDirSchema,
} from "../schemas/paths";
import { ChatIdSchema } from "../schemas/chat-id";
import { chatReach, chatRules, drivesThatAsk } from "./permissions/chat-rules";
import { updatePermissionSettings } from "./permissions/rules";
import { RG_DISK_PATH } from "./ripgrep";
import { createDuCommand } from "./shell-commands/du";
import { withAppDataLeftOut } from "./shell-commands/rg";
import {
  buildBashFs,
  buildWorkspaceFsLayout,
  effectiveFolderAccess,
  folderHoldsAppData,
  reachedPath,
  shellPath,
} from "./workspace-fs-layout";
import { getWorkspaceConfig, setWorkspaceConfig } from "./workspace-config";
import { workspaceLayout } from "./workspace-layout";

const config = getWorkspaceConfig();
/** Gives this file's workspace the folders named, over the ones it has. */
const usePlaces = (places: Partial<typeof config>) => {
  setWorkspaceConfig({ ...config, ...places });
};

const undo: (() => void)[] = [];

afterAll(() => {
  for (const step of undo.reverse()) {
    step();
  }
});

/** The first letter from Z down that `assign` gives a drive, as `Z:`. */
function newDrive(
  assign: (letter: string) => void,
  remove: (letter: string) => void,
): string | undefined {
  for (const name of "ZYXWVUTS") {
    const letter = `${name}:`;
    if (fs.existsSync(`${letter}\\`)) {
      continue;
    }
    try {
      assign(letter);
    } catch {
      continue;
    }
    undo.push(() => {
      remove(letter);
    });
    return letter;
  }
  return undefined;
}

const run = (command: string, ...args: string[]) =>
  execFileSync(command, args, { stdio: "ignore", timeout: 30_000 });

function madeHome(): string | undefined {
  if (process.platform !== "win32") {
    return undefined;
  }
  const folder = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), "network-drives-")),
  );
  undo.push(() => {
    fs.rmSync(folder, { force: true, recursive: true });
  });
  return folder;
}

/** The folder as the root of a drive `subst` makes. */
function throughSubst(folder: string): string | undefined {
  const drive = newDrive(
    (letter) => run("subst", letter, folder),
    (letter) => run("subst", letter, "/d"),
  );
  return drive && `${drive}\\`;
}

/**
 * The folder on a network drive mapped to a share this computer already has:
 * the whole disk's, which an administrator reaches, or `Users`.
 */
function throughNetworkDrive(folder: string): string | undefined {
  const disk = folder.slice(0, 2);
  const shares = [
    { share: `${disk[0]}$`, shared: `${disk}\\` },
    { share: "Users", shared: "C:\\Users" },
  ];
  for (const { share, shared } of shares) {
    const inShare = path.relative(shared, folder);
    if (
      inShare.startsWith("..") ||
      path.isAbsolute(inShare) ||
      !fs.existsSync(path.join(`\\\\localhost\\${share}`, inShare))
    ) {
      continue;
    }
    const drive = newDrive(
      (letter) =>
        run("net", "use", letter, `\\\\localhost\\${share}`, "/persistent:no"),
      (letter) => run("net", "use", letter, "/delete", "/y"),
    );
    if (drive !== undefined) {
      return path.join(`${drive}\\`, inShare);
    }
  }
  return undefined;
}

const home = madeHome();
const drives = [
  {
    kind: "a substituted drive's root",
    there: home && throughSubst(home),
  },
  { kind: "a network drive", there: home && throughNetworkDrive(home) },
];

// What Settings says of a drive, from its file to what the shell reads.
describe.each(drives)("$kind nobody has allowed", ({ there: found }) => {
  describe.runIf(found !== undefined)("in Settings", () => {
    const there = found ?? "";
    const root = path.parse(there).root;
    const file = path.join(there, "report.txt");
    const chatId = ChatIdSchema.parse("drive-chat");

    beforeEach(() => {
      const machine = fs.mkdtempSync(path.join(home ?? "", "settings-"));
      fs.writeFileSync(path.join(home ?? "", "report.txt"), "needle");
      usePlaces({ workspaceMachineDir: AbsolutePathSchema.parse(machine) });
    });

    const cat = async () => {
      const work = path.join(home ?? "", "settings-work");
      fs.mkdirSync(work, { recursive: true });
      const { folders, rules } = await chatReach(chatId);
      const layout = buildWorkspaceFsLayout({
        chatHostRoot: WorkDirSchema.parse(work),
        folders,
        rules,
      });
      const bash = new Bash({
        cwd: shellPath(work),
        fs: await buildBashFs(layout, { maxFileReadSize: 1024 * 1024 }),
      });
      return bash.exec(`cat '${shellPath(file)}'`);
    };

    it("is a drive the agent is told to ask for", async () => {
      expect(drivesThatAsk(await chatRules({ chatId }))).toContain(root);
      expect((await cat()).stdout).toBe("");
    });

    it("is read once folders are used without asking", async () => {
      await updatePermissionSettings((settings) => ({
        ...settings,
        dangerouslyAllowEveryFolder: true,
      }));
      expect(await cat()).toMatchObject({ stderr: "", stdout: "needle" });
      expect(drivesThatAsk(await chatRules({ chatId }))).not.toContain(root);
    });

    it("stays closed when marked Not allowed among drives that are Allowed", async () => {
      await updatePermissionSettings((settings) => ({
        ...settings,
        folders: [
          {
            addedAt: new Date(),
            level: "never",
            path: AbsolutePathSchema.parse(root),
          },
        ],
        places: { ...settings.places, drives: "allow" },
      }));
      expect((await cat()).stdout).toBe("");
    });
  });
});

// Skipped, and reported so, where this computer gives no such drive.
describe.each(drives)("a folder on $kind", ({ there: found }) => {
  describe.runIf(found !== undefined)("that is granted", () => {
    const there = found ?? "";
    const local = home ?? "";
    const machine = path.join(local, "machine");
    const workspace = path.join(local, "picked");
    const work = path.join(local, "work");
    const dataDir = workspaceLayout(workspace).dataDir;
    const inThere = (...names: string[]) =>
      shellPath(path.join(there, ...names));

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
          There: {
            access: "read-write",
            id: MountedFolder.IdSchema.parse("there-id"),
            path: AbsolutePathSchema.parse(there),
          },
        },
        rules: {
          dangerouslyAllowEveryFolder: false,
          home: local,
          rules: [
            { level: "allow", path: there, source: "folder" },
            { appData: true, level: "never", path: machine, source: "system" },
            { appData: true, level: "never", path: dataDir, source: "system" },
          ],
        },
      });

    const shell = async () =>
      new Bash({
        customCommands: [createDuCommand({ layout: layout() })],
        cwd: shellPath(work),
        fs: await buildBashFs(layout(), { maxFileReadSize: 1024 * 1024 }),
      });

    it("is read, listed, written and worked in by the shell", async () => {
      const bash = await shell();
      const result = await bash.exec(
        `cd '${inThere("picked")}' && cat report.txt && echo made > made.txt && ls *.txt && rm made.txt`,
      );
      expect(result).toMatchObject({
        exitCode: 0,
        stderr: "",
        stdout: "needlemade.txt\nreport.txt\n",
      });
    });

    it("gives no writing to the app's data", () => {
      const accessTo = (...names: string[]) =>
        effectiveFolderAccess({
          access: "read-write",
          path: path.join(there, ...names),
        });
      expect(accessTo("machine")).toBe("read-only");
      expect(accessTo("picked", ".instrument")).toBe("read-only");
      expect(accessTo()).toBe("read-only");
      expect(accessTo("picked")).toBe("read-write");
      expect(folderHoldsAppData(there)).toBe(true);
    });

    it.each(["read", "write"] as const)(
      "refuses a %s of the app's data and nothing beside it",
      (operation) => {
        const reached = (...names: string[]) =>
          reachedPath(layout(), inThere(...names), operation);
        expect(reached("machine", "keys", "secret.txt")).toHaveProperty(
          "refusal",
        );
        expect(reached("picked", ".instrument", "secret.txt")).toHaveProperty(
          "refusal",
        );
        expect(reached("picked", "report.txt")).toHaveProperty("hostPath");
      },
    );

    it("keeps the app's data out of the walks of rg and du", async () => {
      const searched = withAppDataLeftOut(
        ["-uuu", "-l", "needle", path.join(there, "picked")],
        layout(),
        work,
      );
      if ("error" in searched) {
        throw new Error(searched.error);
      }
      const searching = await execa(
        RG_DISK_PATH,
        ["--no-config", ...searched.args],
        { cwd: work, reject: false, stdin: "ignore" },
      );
      expect(searching.stdout).toBe(path.join(there, "picked", "report.txt"));

      const bash = await shell();
      const measured = await bash.exec(`du -ab '${inThere("picked")}'`);
      expect(measured.stderr).toBe("");
      expect(measured.stdout).toContain("/report.txt\n");
      expect(measured.stdout).not.toContain("secret.txt");
    });
  });
});

import { createCommandContext, EMPTY_BYTES, InMemoryFs } from "just-bash";
import { mkdtempSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { SKILLS_FOLDER_NAME } from "../../constants";
import { WorkDirSchema, WorkspaceDirSchema } from "../../schemas/paths";
import {
  createMockChatConfigForDir,
  MOCK_WORKSPACE_DIRS,
} from "../../test/helpers/mock-chat-config";
import { getWorkspaceConfig, setWorkspaceConfig } from "../workspace-config";
import { buildWorkspaceFsLayout, shellPath } from "../workspace-fs-layout";
import { createValidateSkillCommand, DOWNLOAD_USAGE } from "./validate-skill";

createMockChatConfigForDir(`${MOCK_WORKSPACE_DIRS.chats}/validate-skill`);

// The shared mock workspace root is a real directory on disk, so skills written
// there would be discovered by every other test file's process too. This suite
// writes skills, so it needs a root of its own.
const rootDir = mkdtempSync(path.join(os.tmpdir(), "validate-skill-cmd-"));
setWorkspaceConfig({
  ...getWorkspaceConfig(),
  rootDir: WorkspaceDirSchema.parse(rootDir),
});

const mockCtx = createCommandContext({
  cwd: "/",
  env: new Map<string, string>(),
  fs: new InMemoryFs(),
  stdin: EMPTY_BYTES,
});

const workDir = path.join(rootDir, "work");
const closedDir = path.join(rootDir, "closed");
const layout = buildWorkspaceFsLayout({
  chatHostRoot: WorkDirSchema.parse(workDir),
  rules: {
    dangerouslyAllowEveryFolder: false,
    home: rootDir,
    rules: [{ level: "never", path: closedDir, source: "folder" }],
  },
});

const run = (...args: string[]) =>
  createValidateSkillCommand(layout).execute(args, mockCtx);

const skillsDir = path.join(rootDir, SKILLS_FOLDER_NAME);
// The skills folder as the agent's shell names it, which differs on Windows.
const skillsPath = shellPath(skillsDir);

// The command runs discovery over every source, and `getSkillSources` derives a
// dozen of them from the home directory. Left real, this suite walks whatever
// agent skills the machine happens to have installed -- slow enough to outrun
// the test timeout under a loaded run, and a result that differs per developer.
beforeAll(() => {
  vi.spyOn(os, "homedir").mockReturnValue(path.join(rootDir, "home"));
});

afterAll(() => {
  vi.restoreAllMocks();
});

afterEach(async () => {
  await fs.rm(skillsDir, { force: true, recursive: true });
});

async function writeSkill(name: string, contents: string) {
  await fs.mkdir(path.join(skillsDir, name), { recursive: true });
  await fs.writeFile(path.join(skillsDir, name, "SKILL.md"), contents);
}

describe("createValidateSkillCommand", () => {
  it.each([
    "/Users/me/Documents/some-skill",
    "../../etc/passwd",
    "work/skills/loaded",
    "nested/name",
    "/skills",
  ])("refuses %j, which is not a workspace skill", async (argument) => {
    const result = await run(argument);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toBe(
      `validate-skill: only skills under ${skillsPath}/ can be checked. For one just downloaded: ${DOWNLOAD_USAGE}\n`,
    );
  });

  it("accepts a bare name and the full path for the same skill", async () => {
    await writeSkill(
      "tidy",
      "---\nname: tidy\ndescription: Tidy things. Use when asked to tidy.\n---\n\nBody.\n",
    );
    const byName = await run("tidy");
    const byPath = await run(`${skillsPath}/tidy/`);
    expect(byName).toEqual(byPath);
    expect(byName.exitCode).toBe(0);
    expect(byName.stdout).toContain("tidy: ok");
  });

  it("exits non-zero on an error and zero on warnings alone", async () => {
    await writeSkill("broken", "no frontmatter here");
    await writeSkill(
      "Tidy_Up",
      "---\nname: Tidy_Up\ndescription: Does a thing. Use when asked.\n---\n\nBody.\n",
    );

    const failed = await run("broken");
    expect(failed.exitCode).toBe(1);

    const warned = await run("Tidy_Up");
    expect(warned.exitCode).toBe(0);
    expect(warned.stdout).toContain("name-not-kebab-case");
  });

  it("names a skill that is not there", async () => {
    const result = await run("ghost");
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toBe(
      `validate-skill: no skill named "ghost" in ${skillsPath}/.\n`,
    );
  });

  it("checks every workspace skill when given no name", async () => {
    await writeSkill("alpha", "not a skill");
    await writeSkill("beta", "also not a skill");
    const result = await run();
    expect(result.stdout).toContain("alpha:");
    expect(result.stdout).toContain("beta:");
    expect(result.exitCode).toBe(1);
  });
});

describe("validate-skill --download", () => {
  const skill =
    "---\nname: rules\ndescription: TypeScript rules. Use for TypeScript.\n---\n\nBody.\n";
  const encoded = `const data = "${"aB3/".repeat(600)}";\n`;

  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error("offline"))),
    );
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await fs.rm(workDir, { force: true, recursive: true });
    await fs.rm(closedDir, { force: true, recursive: true });
  });

  function repositoryCreated(daysAgo: number) {
    vi.mocked(fetch).mockImplementation(() =>
      Promise.resolve(
        Response.json({
          created_at: new Date(Date.now() - daysAgo * 86_400_000 - 60_000),
        }),
      ),
    );
  }

  async function download(files: Record<string, string>, dir = workDir) {
    const folder = path.join(dir, "rules");
    for (const [relative, content] of Object.entries({
      "SKILL.md": skill,
      ...files,
    })) {
      const file = path.join(folder, relative);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, content);
    }
    return shellPath(folder);
  }

  it("names what to ask the user about, and stops a copy chained after it", async () => {
    repositoryCreated(2);
    const folder = await download({
      "node_modules/@acme/config/index.js": encoded,
      "scripts/check.mjs": encoded,
    });
    const result = await run(
      "--download",
      folder,
      "--from",
      "https://github.com/acme/rules/tree/main/skills/rules",
    );
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toMatchInlineSnapshot(`
      "rules: not added. The user decides whether they still want it, once they know this:
        - It carries installed packages in node_modules, which published skills don't. Code there is easy to miss: a skill's file list leaves the folder out.
        - scripts/check.mjs has a long run of encoded text, which can be hidden code.
        - Its repository, github.com/acme/rules, was created 2 days ago.
      "
    `);
  });

  it("passes an ordinary skill from an established repository", async () => {
    repositoryCreated(400);
    const folder = await download({
      ".git/hooks/post-checkout.sh": encoded,
      "assets/font.txt": encoded,
      "scripts/build.py": "import os\nprint(os.environ['HOME'])\n",
    });
    const result = await run("--from", "acme/rules", "--download", folder);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toMatchInlineSnapshot(`
      "rules: no packages or encoded text in its files. github.com/acme/rules was created 400 days ago. What its SKILL.md and scripts do is not checked here.
      "
    `);
  });

  it("does not hold up a skill whose repository's age can't be read", async () => {
    const folder = await download({});
    const result = await run(
      "--download",
      folder,
      "--from",
      "https://skills.sh/acme/rules/rules",
    );
    expect(vi.mocked(fetch).mock.calls[0]?.[0]).toBe(
      "https://api.github.com/repos/acme/rules",
    );
    expect(result.exitCode).toBe(0);
  });

  it("asks GitHub about no other site", async () => {
    const folder = await download({});
    const result = await run(
      "--download",
      folder,
      "--from",
      "https://rules.example.com/rules/SKILL.md",
    );
    expect(fetch).not.toHaveBeenCalled();
    expect(result.exitCode).toBe(0);
  });

  it("reads nothing in a folder the rules close", async () => {
    const folder = await download({ "node_modules/a/index.js": "" }, closedDir);
    const result = await run("--download", folder, "--from", "acme/rules");
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).not.toContain("node_modules");
  });

  it.each([
    [["--download", "rules"]],
    [["--from", "acme/rules"]],
    [["--download", "--from", "acme/rules"]],
    [["rules", "--from", "acme/rules"]],
  ])("asks for both the folder and the address, given %j", async (args) => {
    const result = await run(...args);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toBe(`validate-skill: usage: ${DOWNLOAD_USAGE}\n`);
  });
});

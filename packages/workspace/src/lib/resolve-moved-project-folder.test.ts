import fs from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { writeMessage } from "../test/helpers/told-history";
import { withTempDir } from "../test/helpers/temp-dir";
import { usePlaces } from "../test/helpers/use-places";
import { type ChatId } from "../schemas/chat-id";
import {
  type AbsolutePath,
  AbsolutePathSchema,
  WorkspaceDirSchema,
} from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { ensureChat } from "./chat/chat-records";
import { undoableReplies, undoReplyFiles } from "./chat/file-version-history";
import { createProject, updateProject } from "./chat/projects";
import { type KeptVersion, keepVersion } from "./file-versions";
import { settleRecordsCopies } from "./local-records/held-copies";
import { thisDevice } from "./chat/asks";
import { sessionOfChat } from "./record-folders";
import {
  resolvePlaces,
  resolveWorkspaceFilePaths,
} from "./resolve-workspace-file-path";
import { closeHeldStores } from "./synced-store/held-stores";
import { shellPath } from "./workspace-fs-layout";
import { workDir } from "./work-dir";

const dir = withTempDir("moved-project-files");
const inProjects = (...segments: string[]) =>
  path.join(dir.path, "workspace", "Projects", ...segments);

beforeEach(async () => {
  for (const folder of ["machine", "workspace"]) {
    await fs.mkdir(path.join(dir.path, folder));
  }
  usePlaces({
    outputDir: AbsolutePathSchema.parse(path.join(dir.path, "workspace")),
    rootDir: WorkspaceDirSchema.parse(path.join(dir.path, "workspace")),
    workspaceMachineDir: AbsolutePathSchema.parse(
      path.join(dir.path, "machine"),
    ),
  });
});
afterEach(async () => {
  await settleRecordsCopies();
  await closeHeldStores();
});

/**
 * A chat under the project "Cooking", told its folder, whose reply changed
 * `plan.md` there from `before` to `after`.
 */
async function cookingChat() {
  const project = await createProject({ name: "Cooking" });
  const file = AbsolutePathSchema.parse(inProjects("Cooking", "plan.md"));
  const chatId = await ensureChat(StoreId.newSessionId());
  const sessionId = sessionOfChat(chatId);
  if (sessionId === undefined) {
    throw new Error("The chat has no session");
  }
  const ask = await writeMessage(chatId, sessionId, "user", [
    {
      data: {
        project: {
          folder: shellPath(inProjects("Cooking")),
          id: project.id,
          name: "Cooking",
        },
      },
      type: "data-project",
    },
  ]);
  const versions: (KeptVersion & {
    copy: AbsolutePath;
    hostPath: AbsolutePath;
    path: string;
  })[] = [];
  for (const contents of ["before", "after"]) {
    await fs.writeFile(file, contents);
    const kept = await keepVersion({
      file,
      folder: path.join(workDir(chatId), "Versions"),
      kept: versions,
      taken: new Set(),
    });
    if (kept?.copy === undefined) {
      throw new Error("No version was kept");
    }
    versions.push({
      ...kept,
      copy: AbsolutePathSchema.parse(kept.copy),
      hostPath: file,
      path: "plan.md",
    });
  }
  const reply = await writeMessage(
    chatId,
    sessionId,
    "assistant",
    versions.map((version, index) => ({
      data: {
        device: thisDevice(),
        files: [version],
        ...(index === 0 && { kind: "original" as const }),
        round: ask,
      },
      type: "data-fileVersions",
    })),
  );
  return { chatId, project, reply };
}

/** Has the chat told of a computer another ran it on, with its home at `home`. */
async function toldOnAnother(
  chatId: ChatId,
  { computer, home }: { computer: string; home: string },
) {
  const sessionId = sessionOfChat(chatId);
  if (sessionId === undefined) {
    throw new Error("The chat has no session");
  }
  await writeMessage(chatId, sessionId, "user", [
    {
      data: {
        computer: `${computer}, macOS 27.0.1`,
        homeFolder: home,
        workspaceSkillsFolder: `${home}/Instrument/Skills`,
      },
      type: "data-environmentChange",
    },
  ]);
}

/** A chat under a project "Cooking" whose messages have its folder as `folder`. */
async function chatToldOf(folder: string) {
  const project = await createProject({ name: "Cooking" });
  const chatId = await ensureChat(StoreId.newSessionId());
  const sessionId = sessionOfChat(chatId);
  if (sessionId === undefined) {
    throw new Error("The chat has no session");
  }
  await writeMessage(chatId, sessionId, "user", [
    {
      data: { project: { folder, id: project.id, name: "Cooking" } },
      type: "data-project",
    },
  ]);
  return { chatId, project };
}

async function resolved(chatId: ChatId, filePath: string) {
  return (
    await resolveWorkspaceFilePaths({ chatId, filePaths: [filePath] })
  ).get(filePath);
}

describe("a file named in a project's folder that has moved since", () => {
  const named = () => shellPath(inProjects("Cooking", "plan.md"));

  it("is found, and its reply undone, where a rename of the project took it", async () => {
    const { chatId, project, reply } = await cookingChat();
    await updateProject(project.id, { name: "Kitchen" });
    const moved = inProjects("Kitchen", "plan.md");

    expect(await resolved(chatId, named())).toBe(moved);
    expect(await resolved(chatId, "workspace:/Projects/Cooking/plan.md")).toBe(
      moved,
    );

    expect(await undoableReplies({ chatId })).toMatchObject([
      { messageId: reply },
    ]);
    await undoReplyFiles({ chatId, messageId: reply });
    expect(await fs.readFile(moved, "utf8")).toBe("before");
  });

  it("is the file at the path it was given where one is there", async () => {
    const { chatId, project } = await cookingChat();
    await updateProject(project.id, { name: "Kitchen" });
    await fs.mkdir(inProjects("Cooking"));
    expect(await resolved(chatId, named())).toBe(
      inProjects("Kitchen", "plan.md"),
    );

    await fs.writeFile(inProjects("Cooking", "plan.md"), "another project's");
    expect(await resolved(chatId, named())).toBe(
      inProjects("Cooking", "plan.md"),
    );
  });

  it("is found where a Windows computer wrote the chat", async () => {
    const home = "/c/Users/windows-user";
    const { chatId, project } = await chatToldOf(
      `${home}/Instrument/Projects/Cooking`,
    );
    await toldOnAnother(chatId, { computer: "Windows PC", home });
    await updateProject(project.id, { name: "Kitchen" });
    await fs.writeFile(inProjects("Kitchen", "plan.md"), "plan");

    expect(await resolved(chatId, "workspace:/Projects/Cooking/plan.md")).toBe(
      inProjects("Kitchen", "plan.md"),
    );
  });

  // The folder is not here because it is that computer's, not because the
  // project's moved.
  it("is said to be on the computer that has it where the project's folder here does not", async () => {
    const home = "/Users/other-mac-user";
    const { chatId } = await chatToldOf(`${home}/recipes`);
    await toldOnAnother(chatId, { computer: "Other Mac", home });
    const onOther = `${home}/recipes/plan.md`;

    expect(await resolvePlaces({ chatId, filePaths: [onOther] })).toEqual(
      new Map([[onOther, { here: null, on: "Other Mac" }]]),
    );

    await fs.writeFile(inProjects("Cooking", "plan.md"), "plan");
    expect(await resolved(chatId, onOther)).toBe(
      inProjects("Cooking", "plan.md"),
    );
  });
});

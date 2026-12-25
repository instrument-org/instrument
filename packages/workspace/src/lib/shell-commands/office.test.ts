import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type ChatId } from "../../schemas/chat-id";
import { MountedFolder } from "../../schemas/mounted-folder";
import { AbsolutePathSchema } from "../../schemas/paths";
import { StoreId } from "../../schemas/store-id";
import { createMockAIGatewayModel } from "../../test/helpers/mock-ai-gateway-model";
import { createMockChatConfigForDir } from "../../test/helpers/mock-chat-config";
import { createMockServices, NO_APP } from "../../test/helpers/mock-services";
import { removeChatsDir } from "../../test/helpers/remove-chats-dir";
import { runTool } from "../../test/helpers/run-tool";
import { BashTool } from "../../tools/bash";
import { createBashEnv } from "../create-bash-env";
import { workDir } from "../work-dir";
import { shellPath } from "../workspace-fs-layout";

/** What the stand-in for LibreOffice does with a conversion: write the PDF, or nothing. */
const soffice = vi.hoisted(() => ({ writes: true }));

vi.mock(import("../office/install"), async (importOriginal) => ({
  ...(await importOriginal()),
  ensureOffice: () =>
    Promise.resolve({
      profileTemplate: "/nowhere",
      soffice: "/nowhere/soffice",
      source: "own" as const,
      version: "test",
    }),
}));

vi.mock(import("../office/run"), async (importOriginal) => ({
  ...(await importOriginal()),
  runSoffice: async (_install, args) => {
    const outDir = args[args.indexOf("--outdir") + 1] ?? "";
    const input = args.at(-1) ?? "";
    if (soffice.writes) {
      await fs.writeFile(
        path.join(outDir, `${path.parse(input).name}.pdf`),
        "%PDF-new",
      );
    }
    return { exitCode: 0, stderr: "", stdout: "" } as never;
  },
}));

/** Stands in for the Python that writes a one-page document's picture. */
vi.mock(import("../run-uv"), async (importOriginal) => ({
  ...(await importOriginal()),
  managedPythonInterpreter: () => Promise.resolve({ path: "/python" }) as never,
}));
vi.mock(import("../python-base"), async (importOriginal) => ({
  ...(await importOriginal()),
  pythonBaseDir: () => "/base" as never,
}));
vi.mock(import("./exec-shim"), async (importOriginal) => ({
  ...(await importOriginal()),
  execShim: (async (_file: unknown, args: readonly string[]) => {
    const dir = args[4] ?? "";
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, "page-1.png"), "png");
    return { exitCode: 0, stderr: "", stdout: "1\n" };
  }) as never,
}));

const model = createMockAIGatewayModel();

describe("office render", () => {
  let chatRoot: string;
  let chatId: ChatId;

  beforeEach(async () => {
    soffice.writes = true;
    const tasksDir = await fs.mkdtemp(path.join(os.tmpdir(), "office-"));
    chatRoot = path.join(tasksDir, `01k${"office".padEnd(23, "0")}`);
    await fs.mkdir(path.join(chatRoot, "work"), { recursive: true });
    chatId = createMockChatConfigForDir(chatRoot).chatId;
    await fs.writeFile(path.join(chatRoot, "work", "report.docx"), "docx");
  });

  afterEach(async () => {
    await removeChatsDir(path.dirname(chatRoot));
  });

  async function render(options = "") {
    const result = await runTool(BashTool, {
      chatId,
      input: {
        command: `office render work/report.docx${options}`,
        yieldMs: 30_000,
      },
      model,
      sessionId: StoreId.newSessionId(),
      signal: new AbortController().signal,
    });
    return result._unsafeUnwrap();
  }

  it("says it replaced a PDF of the same name that was there", async () => {
    await fs.writeFile(path.join(chatRoot, "work", "report.pdf"), "%PDF-old");
    // Older than the render, as a file a person saved earlier is.
    const earlier = new Date(Date.now() - 60_000);
    await fs.utimes(
      path.join(chatRoot, "work", "report.pdf"),
      earlier,
      earlier,
    );

    const { output } = await render();

    expect(output).toContain("(replaced the report.pdf that was there)");
  });

  it("reads -o as --out", async () => {
    const { exitCode } = await render(" -o drawn");

    expect(exitCode).toBe(0);
    expect(await fs.readdir(path.join(chatRoot, "drawn"))).toEqual([
      "report-pages",
      "report.pdf",
    ]);
    expect(await fs.readdir(path.join(chatRoot, "work"))).toEqual([
      "report.docx",
    ]);
  });

  it("fails when LibreOffice leaves the PDF that was there as it was", async () => {
    soffice.writes = false;
    await fs.writeFile(path.join(chatRoot, "work", "report.pdf"), "%PDF-old");

    const { exitCode, output } = await render();

    expect(exitCode).not.toBe(0);
    expect(output).toContain("LibreOffice wrote no new PDF;");
    expect(output).toContain("report.pdf is from before.");
  });

  it("leaves no page pictures beside a person's files, and keeps two of one name apart", async () => {
    const own = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), "office-own-")),
    );
    for (const year of ["2024", "2025"]) {
      await fs.mkdir(path.join(own, year));
      await fs.writeFile(path.join(own, year, "budget.docx"), "docx");
    }
    const bash = await createBashEnv({
      chatId,
      folders: {
        own: {
          access: "read-write",
          id: MountedFolder.IdSchema.parse("own"),
          path: AbsolutePathSchema.parse(own),
        },
      },
      services: createMockServices(NO_APP),
      sessionId: StoreId.newSessionId(),
    });

    const { exitCode } = await bash.exec(
      `cd '${shellPath(own)}' && office render 2024/budget.docx && office render 2025/budget.docx && office render 2025/budget.docx --out drawn`,
    );

    expect(exitCode).toBe(0);
    const pictures = async (folder: string) =>
      (await fs.readdir(folder, { recursive: true })).filter((name) =>
        name.endsWith(".png"),
      );
    expect(await pictures(own)).toEqual([
      path.join("drawn", "budget-pages", "page-1.png"),
    ]);
    expect(await pictures(workDir(chatId))).toHaveLength(2);
    await fs.rm(own, { force: true, recursive: true });
  });
});

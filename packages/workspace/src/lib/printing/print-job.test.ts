import {
  access,
  mkdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChatIdSchema } from "../../schemas/chat-id";
import {
  createMockChatConfig,
  MOCK_WORKSPACE_DIRS,
} from "../../test/helpers/mock-chat-config";
import { drawnPdf } from "../../test/helpers/drawn-pdf";
import { openedHostPath } from "../host-path";
import { workDir } from "../work-dir";
import { type WorkspacePrinting } from "./workspace-printing";
import { jobDone, reachedPrintFile, sendPrint } from "./print-job";

// The printer as CUPS reports it, which a test sets: the job has left the
// queue, and finished in `ended`.
const cups = vi.hoisted(() => ({
  ended: "completed",
  /** What each look at the queue finds before the job has left it. */
  looks: [] as ("fails" | "waiting")[],
}));
vi.mock(import("./printers"), async (importOriginal) => ({
  ...(await importOriginal()),
  describePrinter: () =>
    Promise.resolve({
      accepting: true,
      isDefault: true,
      label: "Office Laser",
      name: "Office_Laser",
      options: {},
      papers: [],
      reasons: [],
      sides: [],
      state: "idle",
    }),
  finishedJobStates: () =>
    Promise.resolve(new Map([["Office_Laser-12", cups.ended]])),
  printJobs: () => {
    const look = cups.looks.shift();
    return look === "fails"
      ? Promise.reject(new Error("PowerShell timed out"))
      : Promise.resolve(
          look === undefined
            ? []
            : [{ at: "", bytes: 0, id: "Office_Laser-12", state: look }],
        );
  },
}));
// Windows' own list, which PowerShell takes seconds to start and read.
vi.mock(import("./windows"), async (importOriginal) => ({
  ...(await importOriginal()),
  newestWindowsJob: () => Promise.resolve(undefined),
}));

beforeEach(() => {
  cups.ended = "completed";
});

describe("jobDone", () => {
  it.each([
    ["completed", "printed"],
    ["aborted", "failed"],
    ["canceled", "canceled"],
  ])("reads a job CUPS ended as %s as %s", async (ended, result) => {
    cups.ended = ended;
    expect(
      await jobDone("ask-1", "Office_Laser-12", "Office_Laser", () =>
        Promise.resolve(),
      ),
    ).toMatchObject({ result });
  });

  it("goes on following a job after a look that fails", async () => {
    cups.looks = ["waiting", "fails", "waiting"];
    const wait = vi.fn(() => Promise.resolve());
    expect(
      await jobDone("ask-1", "Office_Laser-12", "Office_Laser", wait),
    ).toMatchObject({ result: "printed" });
    expect(wait).toHaveBeenCalledTimes(3);
  });
});

// Windows prints a page through Chromium, so what the page asks for is held
// to the chat's rules there too.
describe("sendPrint on Windows", () => {
  type Job = Parameters<WorkspacePrinting["printSilently"]>[0];
  const platform = vi.spyOn(process, "platform", "get");
  afterEach(() => {
    platform.mockReset();
  });

  /** A chat on Windows whose app prints with `print`, and a file in its work folder. */
  async function chatPrinting(
    name: string,
    bytes: Uint8Array,
    print: WorkspacePrinting["printSilently"],
  ) {
    const { chatId } = createMockChatConfig(
      ChatIdSchema.parse("print-windows"),
    );
    const printing: WorkspacePrinting = {
      pdfOfPage: () =>
        Promise.resolve({
          leftOut: [],
          pdf: drawnPdf([{ content: "", size: 72 }]),
        }),
      printSilently: print,
    };
    const file = path.join(workDir(chatId), name);
    await mkdir(workDir(chatId), { recursive: true });
    await writeFile(file, bytes);
    const source = await reachedPrintFile(chatId, { askers: [], file });
    platform.mockReturnValue("win32");
    return () =>
      sendPrint(
        chatId,
        "ask-1",
        source,
        { copies: 1, printer: "Office_Laser" },
        printing,
      );
  }

  it("opens to a PDF's page the folder it is made in and nothing else", async () => {
    const jobs: Job[] = [];
    const send = await chatPrinting(
      "label.pdf",
      drawnPdf([{ content: "0 0 0 rg 0 0 36 36 re f", size: 72 }]),
      async (job) => {
        await access(path.join(path.dirname(job.file), "page-1.png"));
        jobs.push({
          ...job,
          files: {
            mayNotRead: job.files.mayNotRead,
            mayRead: job.files.mayRead.map((folder) =>
              path.relative(openedHostPath(path.dirname(job.file)), folder),
            ),
          },
        });
        return { leftOut: [] };
      },
    );

    await send();

    expect(jobs.map((job) => job.files)).toEqual([
      { mayNotRead: [], mayRead: [""] },
    ]);
  });

  it("fails naming the files a page asked for that the chat may not read", async () => {
    const send = await chatPrinting("page.html", new Uint8Array(), () =>
      Promise.resolve({ leftOut: ["/private/outside.png"] }),
    );

    await expect(send()).rejects.toThrow("/private/outside.png");
  });
});

// The card reads its file outside every sandbox for each picture, PDF and
// job, after the agent had time to put a link at it.
describe.skipIf(process.platform === "win32")("reachedPrintFile", () => {
  it("answers the file where it is, and refuses one linked into a closed folder", async () => {
    const { chatId } = createMockChatConfig(ChatIdSchema.parse("print-link"));
    const folder = workDir(chatId);
    const closed = path.join(MOCK_WORKSPACE_DIRS.machine, "print-closed");
    await mkdir(folder, { recursive: true });
    await mkdir(closed, { recursive: true });
    await writeFile(path.join(folder, "plain.pdf"), "%PDF");
    await writeFile(path.join(closed, "key.pdf"), "%PDF");
    await symlink(path.join(closed, "key.pdf"), path.join(folder, "card.pdf"));
    const ask = (file: string) => ({
      askers: [],
      file: path.join(folder, file),
    });
    // Answered where it really is, past the temp folder's own link on macOS.
    expect(await reachedPrintFile(chatId, ask("plain.pdf"))).toMatchObject({
      file: await realpath(path.join(folder, "plain.pdf")),
    });
    await expect(reachedPrintFile(chatId, ask("card.pdf"))).rejects.toThrow(
      "Permission denied",
    );
    await rm(folder, { force: true, recursive: true });
    await rm(closed, { force: true, recursive: true });
  });
});

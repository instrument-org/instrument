import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CHAT_FOLDER_NAMES } from "../constants";
import { FileUpload } from "../schemas/file-upload";
import {
  AbsolutePathSchema,
  type ChatDir,
  ChatDirSchema,
  WorkspaceDirSchema,
} from "../schemas/paths";
import { StoreId } from "../schemas/store-id";
import { cloneOrCopyFile } from "./clone-or-copy-file";
import { shellPath } from "./workspace-fs-layout";
import { workspaceHostPath } from "./workspace-relative-path";
import {
  copyDraftFolders,
  writeUploadedAttachments,
} from "./write-uploaded-attachments";
import { usePlaces } from "../test/helpers/use-places";

vi.mock("./clone-or-copy-file", { spy: true });

const CONTENT = "a photo, as far as the record is concerned";

/** A whole one-pixel PNG. */
const PICTURE = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

let root: string;
let recordDir: ChatDir;
/** The message each case attaches its files to. */
let messageId: StoreId.Message;
let outsideDir: string;

beforeEach(async () => {
  root = await fs.mkdtemp(
    path.join(os.tmpdir(), "write-uploaded-attachments-"),
  );
  recordDir = ChatDirSchema.parse(path.join(root, "workspace", "chats", "c"));
  messageId = StoreId.newMessageId();
  // The person's own folder: nothing Instrument made, and nothing it watches.
  outsideDir = path.join(root, "home", "Pictures");
  await fs.mkdir(recordDir, { recursive: true });
  await fs.mkdir(outsideDir, { recursive: true });
});

afterEach(async () => {
  await fs.rm(root, { force: true, recursive: true });
});

async function attach(files: FileUpload.Type[], { copied = false } = {}) {
  const result = await writeUploadedAttachments({
    copied,
    files,
    messageId,
    recordDir,
    sessionId: StoreId.newSessionId(),
  });
  if (result.isErr()) {
    throw result.error;
  }
  return result.value.part.data.files;
}

// Writes `content` at `filePath` and describes it the way the composer does
// for a file the person pointed at.
async function writeSourceFile(
  filePath: string,
  content: Buffer | string = CONTENT,
) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content);
  return FileUpload.Schema.parse({
    filename: path.basename(filePath),
    mimeType: "image/jpeg",
    path: filePath,
    size: Buffer.byteLength(content),
  });
}

// What the composer sends for bytes that came in without a file behind them:
// an image off the clipboard.
function pastedFile(filename: string, content: Buffer | string = CONTENT) {
  return FileUpload.Schema.parse({
    content: Buffer.from(content).toString("base64"),
    filename,
  });
}

/** Every file in the chat's attachments, by its path there. */
async function attachmentsIn(dir: string): Promise<string[]> {
  const attachments = path.join(dir, CHAT_FOLDER_NAMES.attachments);
  const entries = await fs
    .readdir(attachments, { recursive: true, withFileTypes: true })
    .catch(() => []);
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) =>
      path.relative(attachments, path.join(entry.parentPath, entry.name)),
    )
    .toSorted();
}

describe("writeUploadedAttachments", () => {
  // The whole point: the agent opens the file the person pointed at, and an
  // edit it makes is an edit to that file. A copy would fork it, and a long
  // video would be cloned to say so.
  it("records a file from outside every Instrument folder where it lies", async () => {
    const file = await writeSourceFile(path.join(outsideDir, "photo.jpg"));

    const [attached] = await attach([file]);

    expect(attached?.filePath).toBe(path.join(outsideDir, "photo.jpg"));
    await expect(attachmentsIn(recordDir)).resolves.toEqual([]);
  });

  // A file the person keeps working on after attaching it.
  it.each([{ copied: false }, { copied: true }])(
    "sends a file whose size changed after it was attached as it is on disk, copied: $copied",
    async ({ copied }) => {
      const filePath = path.join(outsideDir, "budget.xlsx");
      const file = await writeSourceFile(filePath, "before");
      await fs.writeFile(filePath, "before and after");

      const [attached] = await attach([file], { copied });

      expect(attached?.size).toBe("before and after".length);
    },
  );

  it("names an attached file that is gone", async () => {
    const file = await writeSourceFile(path.join(outsideDir, "budget.xlsx"));
    await fs.rm(path.join(outsideDir, "budget.xlsx"));

    await expect(attach([file])).rejects.toMatchObject({
      message: "“budget.xlsx” was moved or deleted.",
      type: "workspace-file-not-found-error",
    });
  });

  // A file chosen on a card is handed over as a copy: the folder it is in
  // stays closed to the chat, so the agent reads the copy and never the file.
  it("copies a file chosen on a card into the chat's attachments", async () => {
    const file = await writeSourceFile(path.join(outsideDir, "photo.jpg"));

    const [attached] = await attach([file], { copied: true });

    expect(attached?.filePath).toBe(
      `${CHAT_FOLDER_NAMES.attachments}/${messageId}/photo.jpg`,
    );
    await expect(attachmentsIn(recordDir)).resolves.toEqual([
      path.join(messageId, "photo.jpg"),
    ]);
    await expect(
      fs.readFile(
        path.join(
          recordDir,
          CHAT_FOLDER_NAMES.attachments,
          messageId,
          "photo.jpg",
        ),
        "utf8",
      ),
    ).resolves.toBe(CONTENT);
  });

  // The app's temporary folder is emptied at the next launch.
  it("copies a file from the app's temporary folder", async () => {
    const file = await writeSourceFile(path.join(outsideDir, "photo.jpg"));

    const [attached] = await attach([{ ...file, temporary: true }]);

    expect(attached?.filePath).toBe(
      `${CHAT_FOLDER_NAMES.attachments}/${messageId}/photo.jpg`,
    );
    await expect(attachmentsIn(recordDir)).resolves.toEqual([
      path.join(messageId, "photo.jpg"),
    ]);
  });

  // The user's way of saying "this one": reveal a file the chat has already
  // made and drag it back into the composer.
  it("records a file the chat's own work folder holds where it lies", async () => {
    const workDir = path.join(root, "machine", "work", "c");
    const file = await writeSourceFile(
      path.join(workDir, CHAT_FOLDER_NAMES.downloads, "photo.jpg"),
    );

    const [attached] = await attach([file]);

    expect(attached?.filePath).toBe(
      path.join(workDir, CHAT_FOLDER_NAMES.downloads, "photo.jpg"),
    );
    await expect(attachmentsIn(recordDir)).resolves.toEqual([]);
  });

  // A file already in the record folder, sent again, is the same file: there
  // is nothing to copy it to and no second name to give it.
  it("records a file from the chat's own attachments where it lies", async () => {
    const file = await writeSourceFile(
      path.join(recordDir, CHAT_FOLDER_NAMES.attachments, "photo.jpg"),
    );

    const [attached] = await attach([file]);

    expect(attached?.filePath).toBe(
      path.join(recordDir, CHAT_FOLDER_NAMES.attachments, "photo.jpg"),
    );
    await expect(attachmentsIn(recordDir)).resolves.toEqual(["photo.jpg"]);
  });

  // The record syncs with the workspace, so a file in it is kept by its place
  // there and found again on a computer where the workspace is elsewhere.
  it("records a file in the workspace by its place there", async () => {
    const workspaceRoot = path.join(root, "workspace");
    usePlaces({
      rootDir: WorkspaceDirSchema.parse(workspaceRoot),
    });
    const file = await writeSourceFile(
      path.join(workspaceRoot, "Notes", "Trip plan.jpg"),
    );

    const [attached] = await attach([file]);

    expect(attached?.filePath).toBe("workspace:/Notes/Trip plan.jpg");
    // What the model is told is the path as it was when the message was
    // written, which a later move of the workspace leaves alone.
    expect(attached?.agentPath).toBe(
      shellPath(path.join(workspaceRoot, "Notes", "Trip plan.jpg")),
    );
    expect(
      workspaceHostPath(attached?.filePath ?? "", "/Volumes/Other/Instrument"),
    ).toBe("/Volumes/Other/Instrument/Notes/Trip plan.jpg");
    await expect(attachmentsIn(recordDir)).resolves.toEqual([]);
  });

  // Pasted bytes have no file behind them, so they are written into the
  // chat's own folder, where the person can open what they sent.
  // What the person pasted into a draft is the app's own copy, in the
  // draft's folder, and sending the draft takes that folder away. The
  // message has to carry its own copy or it carries nothing.
  it("copies a file pasted into a draft rather than pointing at the draft", async () => {
    usePlaces({
      rootDir: WorkspaceDirSchema.parse(path.join(root, "workspace")),
    });
    const pasted = path.join(
      root,
      "workspace",
      ".instrument",
      "drafts",
      "2026-10-17",
      "photo.jpg",
    );
    const file = await writeSourceFile(pasted);

    const [attached] = await attach([file]);

    expect(attached?.filePath).toBe(
      `${CHAT_FOLDER_NAMES.attachments}/${messageId}/photo.jpg`,
    );
    await expect(
      fs.readFile(
        path.join(
          recordDir,
          CHAT_FOLDER_NAMES.attachments,
          messageId,
          "photo.jpg",
        ),
        "utf8",
      ),
    ).resolves.toBe(CONTENT);
    // The draft's own copy is left for the draft to take away.
    await expect(fs.readFile(pasted, "utf8")).resolves.toBe(CONTENT);
    // Cloned where the disk can, since the message box is shut meanwhile.
    expect(cloneOrCopyFile).toHaveBeenCalledWith(
      pasted,
      expect.stringContaining("photo.jpg"),
    );
  });

  it("copies a folder in a draft into the chat's attachments and leaves one elsewhere where it lies", async () => {
    usePlaces({
      rootDir: WorkspaceDirSchema.parse(path.join(root, "workspace")),
    });
    const inDraft = path.join(
      root,
      "workspace",
      ".instrument",
      "drafts",
      "2026-10-17",
      "Photos",
    );
    await writeSourceFile(path.join(inDraft, "a.jpg"));

    const sent = await copyDraftFolders({
      folders: [{ path: inDraft }, { path: outsideDir }],
      messageId,
      recordDir,
    });

    const copy = path.join(
      recordDir,
      CHAT_FOLDER_NAMES.attachments,
      messageId,
      "Photos",
    );
    expect(sent).toEqual([{ path: copy }, { path: outsideDir }]);
    await expect(fs.readFile(path.join(copy, "a.jpg"), "utf8")).resolves.toBe(
      CONTENT,
    );
    // The draft's own is left for the send to take away once it is written.
    await expect(fs.readdir(inDraft)).resolves.toEqual(["a.jpg"]);
  });

  it("writes pasted bytes into the chat's record folder", async () => {
    const [attached] = await attach([pastedFile("photo.jpg")]);

    expect(attached?.filePath).toBe(
      `${CHAT_FOLDER_NAMES.attachments}/${messageId}/photo.jpg`,
    );
    await expect(
      fs.readFile(
        path.join(
          recordDir,
          CHAT_FOLDER_NAMES.attachments,
          messageId,
          "photo.jpg",
        ),
        "utf8",
      ),
    ).resolves.toBe(CONTENT);
  });

  // An earlier build reads the chat in the workspace folder and its agent
  // may not reach this computer's local copy, so the path the model is told
  // is the copy's place there; this build names it at the local copy.
  it("keeps pasted bytes' path as the workspace folder spells it where chats are kept apart", async () => {
    const workspaceRoot = path.join(root, "folder");
    const local = path.join(root, "workspace", "chats");
    usePlaces({
      chatsDir: AbsolutePathSchema.parse(local),
      rootDir: WorkspaceDirSchema.parse(workspaceRoot),
    });

    const [attached] = await attach([pastedFile("photo.jpg")]);

    expect(attached?.agentPath).toBe(
      shellPath(
        path.join(
          workspaceRoot,
          ".instrument",
          "chats",
          "c",
          CHAT_FOLDER_NAMES.attachments,
          messageId,
          "photo.jpg",
        ),
      ),
    );
  });

  it("gives pasted bytes their own name when the message has one of that name", async () => {
    const [first, second] = await attach([
      pastedFile("photo.jpg"),
      pastedFile("photo.jpg", "the second one"),
    ]);

    expect([first?.filePath, second?.filePath]).toEqual([
      `${CHAT_FOLDER_NAMES.attachments}/${messageId}/photo.jpg`,
      `${CHAT_FOLDER_NAMES.attachments}/${messageId}/photo-1.jpg`,
    ]);
  });

  // A workspace folder on a case-insensitive volume keeps one of two names
  // that differ only by case, though the local copy keeps both.
  it("gives pasted bytes their own name when the message has one differing only by case", async () => {
    const [first, second] = await attach([
      pastedFile("README.md"),
      pastedFile("Readme.md", "the second one"),
    ]);

    expect([first?.filePath, second?.filePath]).toEqual([
      `${CHAT_FOLDER_NAMES.attachments}/${messageId}/README.md`,
      `${CHAT_FOLDER_NAMES.attachments}/${messageId}/Readme-1.md`,
    ]);
  });

  // Two computers attaching a file of one name to the chat before either
  // has the other's: each message keeps its own file.
  it("keeps each message's file of one name apart", async () => {
    const [mine] = await attach([pastedFile("photo.jpg")]);
    const theirs = messageId;
    messageId = StoreId.newMessageId();
    const [later] = await attach([pastedFile("photo.jpg", "another")]);

    expect(mine?.filePath).not.toBe(later?.filePath);
    await expect(attachmentsIn(recordDir)).resolves.toEqual(
      [
        path.join(theirs, "photo.jpg"),
        path.join(messageId, "photo.jpg"),
      ].toSorted(),
    );
  });

  describe("pictures shown to the model", () => {
    const whole = { height: 1, width: 1 };

    beforeEach(() => {
      usePlaces({
        rootDir: WorkspaceDirSchema.parse(path.join(root, "workspace")),
      });
    });

    /** Which of the attached files are shown, by name. */
    async function shownOf(
      files: FileUpload.Type[],
      options?: { copied: boolean },
    ) {
      const attached = await attach(files, options);
      return Object.fromEntries(
        attached.map(({ filename, shown }) => [filename, shown]),
      );
    }

    it("shows a picture the chat has the only copy of", async () => {
      const inDraft = await writeSourceFile(
        path.join(
          root,
          "workspace",
          ".instrument",
          "drafts",
          "2026-10-17",
          "dropped.png",
        ),
        PICTURE,
      );
      const files = [pastedFile("pasted.png", PICTURE), inDraft];

      const expected = { "dropped.png": whole, "pasted.png": whole };
      await expect(shownOf(files)).resolves.toEqual(expected);
      // Copied for another computer to run the turn, it is still the chat's own.
      messageId = StoreId.newMessageId();
      await expect(shownOf(files, { copied: true })).resolves.toEqual(expected);
    });

    it("names the person's own file by path alone, copied or not", async () => {
      const file = await writeSourceFile(
        path.join(outsideDir, "photo.png"),
        PICTURE,
      );

      await expect(shownOf([file])).resolves.toEqual({
        "photo.png": undefined,
      });
      await expect(shownOf([file], { copied: true })).resolves.toEqual({
        "photo.png": undefined,
      });
    });

    it("leaves out a picture cut short and a file that is not one", async () => {
      await expect(
        shownOf([
          pastedFile("cut.png", PICTURE.subarray(0, -20)),
          pastedFile("page.png"),
          pastedFile("whole.png", PICTURE),
        ]),
      ).resolves.toEqual({
        "cut.png": undefined,
        "page.png": undefined,
        "whole.png": whole,
      });
    });

    it("shows four pictures and none of five", async () => {
      const pictures = (count: number) =>
        Array.from({ length: count }, (_, index) =>
          pastedFile(`${index}.png`, PICTURE),
        );

      expect(Object.values(await shownOf(pictures(4)))).toEqual(
        Array(4).fill(whole),
      );
      expect(Object.values(await shownOf(pictures(5)))).toEqual(
        Array(5).fill(undefined),
      );
    });
  });
});

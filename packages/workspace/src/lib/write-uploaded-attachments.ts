import { err, ok, ResultAsync, safeTry } from "neverthrow";
import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

import { CHAT_FOLDER_NAMES } from "../constants";
import { type FileUpload } from "../schemas/file-upload";
import {
  type AbsolutePath,
  type InWorkspacePath,
  type RelativePath,
  RelativePathSchema,
  type ChatDir,
} from "../schemas/paths";
import { type SessionMessageDataPart } from "../schemas/session/message-data-part";
import { type SessionMessagePart } from "../schemas/session/message-part";
import { StoreId } from "../schemas/store-id";
import { absolutePathJoin } from "./absolute-path-join";
import { cloneOrCopyFile } from "./clone-or-copy-file";
import { TypedError } from "./errors";
import { findAvailableName } from "./find-available-name";
import { getMimeType } from "./get-mime-type";
import { type ImageSize } from "./image-view-size";
import { draftsFolderDir } from "./drafts/draft-folder";
import { pathIsWithin } from "./path-is-within";
import { isCompleteImage } from "./probe-media";
import { inWorkspaceFolderChats } from "./record-folders";
import { exceedsDecodeBudget, measureImage } from "./render-image";
import { hasPlaces, workspacePlaces } from "./workspace-places";
import { inWorkspacePath } from "./workspace-relative-path";
import { sanitizeFilename } from "./sanitize-filename";
import { shellPath } from "./shell-path";
import { isMissing } from "./tool-fs";

/** Past this many pictures in one message, all of them go as paths alone. */
const MAX_SHOWN_PICTURES = 4;

/** `read_file`'s own limit for an image. */
const MAX_SHOWN_PICTURE_BYTES = 50 * 1024 * 1024;

type PathFileUpload = Extract<FileUpload.Type, { path: string }>;
interface PreparedUploadedFile {
  filename: string;
  filePath: AbsolutePath;
  input: FileUpload.Type;
  // A file the person attached by path is read where it lies, so there is
  // nothing to write and `filePath` names the file itself.
  inPlace: boolean;
  mimeType: string;
  storedPath: AbsolutePath | InWorkspacePath | RelativePath;
}

export async function writeUploadedAttachments({
  copied = false,
  files,
  messageId,
  recordDir,
  sessionId,
}: {
  /** Every file copied into the chat's `attachments/`, one attached by path too. */
  copied?: boolean;
  files?: FileUpload.Type[];
  /** The chat's record folder, where pasted bytes land. */
  recordDir: ChatDir;
  messageId: StoreId.Message;
  sessionId: StoreId.Session;
}) {
  return safeTry(async function* () {
    let fileInfos: SessionMessageDataPart.FileAttachmentDataPart[] = [];

    if (files && files.length > 0) {
      const preparedFiles = yield* await prepareUploadedFiles({
        copied,
        files,
        messageId,
        recordDir,
      });

      for (const preparedFile of preparedFiles) {
        // Pasted bytes are all there is to write: a file attached by path is
        // already on disk at `filePath`.
        if (!preparedFile.inPlace && "content" in preparedFile.input) {
          const buffer = Buffer.from(preparedFile.input.content, "base64");
          yield* ResultAsync.fromPromise(
            placeWhole(preparedFile.filePath, (temp) =>
              fs.writeFile(temp, buffer),
            ),
            (error) =>
              new TypedError.FileSystem(
                error instanceof Error ? error.message : "Unknown error",
                { cause: error },
              ),
          );
        }
        // A file pasted into a draft, copied out of the folder that is about
        // to go, or one the person picked on a card.
        if (!preparedFile.inPlace && "path" in preparedFile.input) {
          const from = preparedFile.input.path;
          yield* ResultAsync.fromPromise(
            placeWhole(preparedFile.filePath, async (temp) => {
              await cloneOrCopyFile(from, temp);
            }),
            (error) =>
              new TypedError.FileSystem(
                error instanceof Error ? error.message : "Unknown error",
                { cause: error },
              ),
          );
        }

        const stats = yield* ResultAsync.fromPromise(
          fs.stat(preparedFile.filePath),
          (error) =>
            new TypedError.FileSystem(
              error instanceof Error ? error.message : "Unknown error",
              { cause: error },
            ),
        );

        fileInfos.push({
          agentPath: shellPath(inWorkspaceFolderChats(preparedFile.filePath)),
          filename: preparedFile.filename,
          filePath: preparedFile.storedPath,
          mimeType: preparedFile.mimeType,
          modifiedAt: stats.mtimeMs,
          size: stats.size,
        });
      }

      const shown = await picturesToShow(
        preparedFiles.filter(({ input }) => chatHasOnlyACopy(input)),
      );
      fileInfos = fileInfos.map((file) => {
        const size = shown.get(file.filePath);
        return size === undefined ? file : { ...file, shown: size };
      });
    }

    const fileMetadata: SessionMessageDataPart.FileAttachmentDataPart[] =
      fileInfos.map((file) => ({ ...file }));

    const part: SessionMessagePart.Type = {
      data: { files: fileMetadata },
      metadata: {
        createdAt: new Date(),
        id: StoreId.newPartId(),
        messageId,
        sessionId,
      },
      type: "data-attachments",
    };

    return ok({ part });
  });
}

/**
 * Whether the chat's copy of a file is the only one: pasted bytes, or a file
 * the app wrote for the message, which goes. Asked of what was sent
 * rather than of where it landed, since a file picked on a card, or copied for
 * another computer to work on, is still the person's own where it lies.
 */
function chatHasOnlyACopy(input: FileUpload.Type): boolean {
  return "content" in input || isAppsCopy(input);
}

/**
 * The size of each file the message shows the model as a picture, by its
 * stored path: every one a provider would take, or none past
 * `MAX_SHOWN_PICTURES`, when the message is likelier a set of files to work
 * on than something to look at.
 */
async function picturesToShow(
  files: PreparedUploadedFile[],
): Promise<Map<string, ImageSize>> {
  const shown = new Map<string, ImageSize>();
  for (const { filePath, storedPath } of files) {
    const size = await sizeToShow(filePath).catch(() => undefined);
    if (size === undefined) {
      continue;
    }
    if (shown.size === MAX_SHOWN_PICTURES) {
      return new Map();
    }
    shown.set(storedPath, size);
  }
  return shown;
}

/** A picture's own size, or undefined for a file that is not one to send. */
async function sizeToShow(file: string): Promise<ImageSize | undefined> {
  if ((await fs.stat(file)).size > MAX_SHOWN_PICTURE_BYTES) {
    return undefined;
  }
  const bytes = await fs.readFile(file);
  const size = measureImage(bytes);
  return size?.mediaType !== undefined &&
    !exceedsDecodeBudget(size) &&
    isCompleteImage(bytes, size.mediaType)
    ? { height: size.height, width: size.width }
    : undefined;
}

/**
 * The folders a message is sent with, each one in a draft's folder copied
 * into the chat's `attachments/` beside its files and named by that copy.
 * A folder the person pointed at elsewhere is sent where it lies; one in a
 * draft's folder goes with the draft once the message is written, so a
 * message left pointing at it would point at nothing.
 */
export async function copyDraftFolders({
  folders,
  messageId,
  recordDir,
}: {
  folders: { path: string }[];
  messageId: StoreId.Message;
  recordDir: ChatDir;
}): Promise<{ path: string }[]> {
  if (!folders.some((folder) => pastedIntoADraft(folder.path))) {
    return folders;
  }
  const inputDir = messageAttachmentsDir(recordDir, messageId);
  const takenIn = [inputDir];
  await fs.mkdir(inputDir, { recursive: true });
  const reserved = new Set<string>();
  const copied: { path: string }[] = [];
  for (const folder of folders) {
    if (!pastedIntoADraft(folder.path)) {
      copied.push(folder);
      continue;
    }
    const name = await getUniqueFilename(
      takenIn,
      sanitizeFilename(path.basename(folder.path)),
      reserved,
    );
    reserved.add(name);
    const to = path.join(inputDir, name);
    // Links inside are copied as links rather than followed out of the folder.
    await placeWhole(to, (temp) =>
      fs.cp(folder.path, temp, {
        errorOnExist: true,
        force: false,
        recursive: true,
        verbatimSymlinks: true,
      }),
    );
    copied.push({ path: to });
  }
  return copied;
}

/**
 * Where a message's files are copied: a folder of its own in the chat's
 * `attachments/`, so two computers attaching a file of one name to the
 * chat at once each keep their own, and each message names its own.
 */
function messageAttachmentsDir(
  recordDir: ChatDir,
  messageId: StoreId.Message,
): AbsolutePath {
  return absolutePathJoin(
    recordDir,
    `${CHAT_FOLDER_NAMES.attachments}/${messageId}`,
  );
}

/**
 * Makes `to` from what `fill` writes under a temporary name beside it,
 * then renames it into place, so the copier, which passes over temporary
 * names (`isTemporaryOrSystemName`), never sends part of it.
 */
async function placeWhole(
  to: string,
  fill: (temp: string) => Promise<void>,
): Promise<void> {
  await fs.mkdir(path.dirname(to), { recursive: true });
  const temp = path.join(
    path.dirname(to),
    `.${path.basename(to)}.${randomBytes(4).toString("hex")}.tmp`,
  );
  try {
    await fill(temp);
    await fs.rename(temp, to);
  } catch (error) {
    await fs.rm(temp, { force: true, recursive: true });
    throw error;
  }
}

function fileSystemError(error: unknown) {
  return new TypedError.FileSystem(
    error instanceof Error ? error.message : "Unknown error",
    { cause: error },
  );
}

/**
 * A name for a file going into `inputDirs` that no name there or in
 * `reservedFilenames` has, in any case: the copier sends the local copy's
 * files to a workspace folder that may be on a case-insensitive volume,
 * where `Readme.md` beside `README.md` would be one file.
 */
async function getUniqueFilename(
  inputDirs: AbsolutePath[],
  filename: string,
  reservedFilenames: ReadonlySet<string>,
): Promise<string> {
  const lower = (name: string) => name.toLowerCase();
  const reserved = new Set([...reservedFilenames].map(lower));
  const { name } = await findAvailableName({
    isTaken: async (candidate) =>
      reserved.has(lower(candidate)) ||
      (
        await Promise.all(
          inputDirs.map(async (dir) =>
            (await fs.readdir(dir).catch(() => [])).some(
              (each) => lower(each) === lower(candidate),
            ),
          ),
        )
      ).some(Boolean),
    name: filename,
    splitExtension: true,
    startAt: 1,
  });
  return name;
}

function prepareUploadedFiles({
  copied,
  files,
  messageId,
  recordDir,
}: {
  copied: boolean;
  files: FileUpload.Type[];
  messageId: StoreId.Message;
  recordDir: ChatDir;
}) {
  return safeTry(async function* () {
    // Into the chat's record folder, which the rules open for reading, and
    // which the stored path `attachments/<message>/<name>` is resolved
    // against.
    const inputDir = messageAttachmentsDir(recordDir, messageId);
    const takenIn = [inputDir];

    const preparedFiles: PreparedUploadedFile[] = [];
    const reservedFilenames = new Set<string>();

    for (const file of files) {
      // A file the person pointed at is attached where it lies, wherever that
      // is. Copying it into `attachments/` would fork it: the agent would work
      // on the copy while the original the user pointed at silently went
      // stale, and a 2 GB video would be cloned to say so.
      //
      // What they pasted into a draft is the exception. The app wrote that
      // file itself, into the draft's own folder, and sending the draft takes
      // that folder away, so a message left pointing at it would point at
      // nothing. It is copied into the chat like the bytes it came from. So
      // is one written into a temporary folder for a box with no draft, and
      // so is a file picked on a card, which gives the chat a copy and leaves
      // the original closed.
      if ("path" in file && !copied && !isAppsCopy(file)) {
        yield* await validatePathUpload({ file });

        preparedFiles.push({
          filename: file.filename,
          filePath: file.path,
          input: file,
          inPlace: true,
          mimeType: file.mimeType,
          storedPath: attachedInPlaceStoredPath(file.path),
        });
        continue;
      }
      if ("path" in file) {
        yield* await validatePathUpload({ file });
      }

      const sanitized = sanitizeFilename(file.filename);
      const uniqueFilename = yield* ResultAsync.fromPromise(
        getUniqueFilename(takenIn, sanitized, reservedFilenames),
        fileSystemError,
      );

      reservedFilenames.add(uniqueFilename);

      const relativePath = RelativePathSchema.parse(
        `${CHAT_FOLDER_NAMES.attachments}/${messageId}/${uniqueFilename}`,
      );

      preparedFiles.push({
        filename: uniqueFilename,
        filePath: absolutePathJoin(recordDir, relativePath),
        input: file,
        inPlace: false,
        mimeType: getMimeType(uniqueFilename),
        storedPath: relativePath,
      });
    }

    return ok(preparedFiles);
  });
}

/**
 * How the message keeps a file attached where it lies. The record syncs with
 * the workspace and is never rewritten, so a file in the workspace is kept by
 * its place there, which names it on another computer and after the
 * workspace moves; a file outside it has only its absolute path.
 */
function attachedInPlaceStoredPath(
  given: AbsolutePath,
): AbsolutePath | InWorkspacePath {
  if (!hasPlaces()) {
    return given;
  }
  return (
    inWorkspacePath(
      path.resolve(given),
      path.resolve(workspacePlaces().rootDir),
    ) ?? given
  );
}

/** Whether a file is a copy the app wrote for the message, in a draft's folder or a temporary one. */
function isAppsCopy(file: PathFileUpload): boolean {
  return file.temporary === true || pastedIntoADraft(file.path);
}

/**
 * Whether a path names a file in the drafts folder, which is the app's own
 * copy of something pasted rather than a file of the person's that it may
 * point at where it lies.
 */
function pastedIntoADraft(given: string): boolean {
  if (!hasPlaces()) {
    return false;
  }
  return pathIsWithin(given, draftsFolderDir(workspacePlaces().rootDir));
}

function validatePathUpload({ file }: { file: PathFileUpload }) {
  return safeTry(async function* () {
    if (!path.isAbsolute(file.path)) {
      yield* err(
        new TypedError.FileSystem(
          `Uploaded file path is not absolute: ${file.filename}`,
        ),
      );
    }

    const sourceFilename = path.basename(file.path);
    if (sourceFilename !== file.filename) {
      yield* err(
        new TypedError.FileSystem(
          `Uploaded file path does not match filename: ${file.filename}`,
        ),
      );
    }

    const sourceStats = yield* ResultAsync.fromPromise(
      fs.stat(file.path),
      (error) =>
        isMissing(error)
          ? new TypedError.FileNotFound(
              `“${file.filename}” was moved or deleted.`,
              { cause: error },
            )
          : fileSystemError(error),
    );
    if (!sourceStats.isFile()) {
      yield* err(
        new TypedError.FileSystem(`Uploaded path is not a file: ${file.path}`),
      );
    }

    return ok(undefined);
  });
}

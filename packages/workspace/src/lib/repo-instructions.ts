import { type AIGatewayModel } from "@instrument-org/ai-gateway";
import { withoutUnseen } from "@instrument-org/shared";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";

import { type ChatId } from "../schemas/chat-id";
import { type SessionMessage } from "../schemas/session/message";
import { type StoreId } from "../schemas/store-id";
import { filedProjectFolder } from "./chat/folder-reach";
import { effectiveContextLength } from "./effective-context-length";
import { hostPathWithin } from "./host-path";
import { readInstructionsFile } from "./instructions-file";
import { instructionsInContext } from "./instructions-in-context";
import { readModelWindow } from "./model-window";
import { chatReach } from "./permissions/chat-rules";
import { reachOf, type Rules } from "./permissions/rules";
import { roomForRead } from "./room-for-read";
import { estimatedTokensOf } from "./tool-result-clearing";
import { truncateMiddle } from "./truncate-buffer";
import { workDir } from "./work-dir";
import { getWorkspaceConfig } from "./workspace-config";
import { shellPath } from "./workspace-fs-layout";

/**
 * The instructions for agents of the git repositories a call worked in
 * (`AGENTS.md` at the root, or `CLAUDE.md` where there is none), handed over
 * with the result of the first call that works there.
 */
export const RepoInstructionsSchema = z.array(
  z.object({
    /** Absent where only the file is named, for the agent to read. */
    content: z.string().optional(),
    /** The file, as the shell spells its path. */
    file: z.string(),
  }),
);

export type RepoInstructions = z.output<typeof RepoInstructionsSchema>;

/** The most of one repository's instructions inlined, in characters. */
const REPO_INSTRUCTIONS_MAX = 40_000;

/** The most of the model's window one repository's instructions take. */
const REPO_INSTRUCTIONS_WINDOW_SHARE = 0.07;

interface Call {
  chatId: ChatId;
  messageId: StoreId.Message;
  model: AIGatewayModel.Type;
  partId: StoreId.Part;
  sessionId: StoreId.Session;
}

/**
 * The files handed to a session's newest reply, whose results its records may
 * not have yet: a reply can make several calls at once.
 */
const claimed = new Map<
  StoreId.Session,
  { files: Set<string>; messageId: StoreId.Message }
>();

/**
 * The instructions to attach to a call that used `paths`, or nothing
 * where the model can see them already: once for each repository in the window
 * its model is sent, so again after a rollover drops them. A call that worked
 * in several repositories new to the window is given the files' names alone,
 * as is one with no room left for the text. Best effort throughout: a call
 * that did its work never fails over this.
 */
export async function repoInstructionsToDeliver({
  call,
  opened,
  output,
  paths,
}: {
  call: Call;
  /** The file the call read or wrote, whose own text it needs no copy of. */
  opened?: string;
  /** What the call printed. */
  output?: string;
  /** The folders and files the call used, on this computer. */
  paths: readonly string[];
}): Promise<RepoInstructions | undefined> {
  const { chatId, messageId, model, sessionId } = call;
  try {
    const roots = await repoRoots(chatId, paths);
    if (roots.length === 0) {
      return undefined;
    }
    const window = await readModelWindow({
      chatId,
      model: model.canonicalId,
      sessionId,
    });
    if (window === undefined) {
      return undefined;
    }
    const { rules } = await chatReach(chatId);
    const found: { file: string; text: string }[] = [];
    for (const root of roots) {
      const read = await readInstructionsFile(root).catch(() => undefined);
      if (
        read !== undefined &&
        "text" in read &&
        read.file !== opened &&
        withoutUnseen(read.text).trim() !== "" &&
        (await allowed(rules, read.file))
      ) {
        found.push({ file: shellPath(read.file), text: read.text });
      }
    }
    if (found.length === 0) {
      return undefined;
    }

    // No await until the files are claimed, so two calls at once never hand
    // over the same one.
    const before = claimed.get(sessionId);
    const files =
      before?.messageId === messageId ? before.files : new Set<string>();
    const unseen = found.filter(
      ({ file, text }) =>
        !files.has(file) &&
        !output?.includes(text.trim()) &&
        !window.some((message) => shows(message, file, text.trim())),
    );
    if (unseen.length > 1) {
      const unnamed = unseen.filter(
        ({ file }) => !window.some((message) => names(message, file)),
      );
      return unnamed.length > 0
        ? unnamed.map(({ file }) => ({ file }))
        : undefined;
    }
    const [only] = unseen;
    if (only === undefined) {
      return undefined;
    }
    files.add(only.file);
    claimed.set(sessionId, { files, messageId });

    const content = instructionsInContext({
      file: only.file,
      instructions: only.text,
      max: maxCharacters(model),
    });
    if (content === undefined) {
      return undefined;
    }
    const wanted = Math.ceil(estimatedTokensOf(content.length));
    const room = await roomForRead({ ...call, wanted });
    if (room >= wanted) {
      return [{ content, file: only.file }];
    }
    return window.some((message) => names(message, only.file))
      ? undefined
      : [{ file: only.file }];
  } catch (error) {
    getWorkspaceConfig().captureException(error, {
      area: "repo-instructions",
      chatId,
    });
    return undefined;
  }
}

/** How much of a file is inlined for a model: less where its window is small. */
function maxCharacters(model: AIGatewayModel.Type): number {
  const window = effectiveContextLength(model);
  return window === undefined
    ? REPO_INSTRUCTIONS_MAX
    : Math.min(
        REPO_INSTRUCTIONS_MAX,
        Math.floor(
          (window * REPO_INSTRUCTIONS_WINDOW_SHARE) / estimatedTokensOf(1),
        ),
      );
}

/**
 * The repositories `paths` are in, by their roots' real paths. Left out are
 * one around the home folder or the chat's work folder, which keeps the
 * person's settings files and is not where the work is, and a folder whose
 * instructions the chat is told already: its project's, and the workspace.
 */
async function repoRoots(
  chatId: ChatId,
  paths: readonly string[],
): Promise<string[]> {
  const real = await Promise.all(paths.map(realPath));
  const roots = new Set<string>();
  for (const used of new Set(real)) {
    const root = await repoRootOf(used);
    if (root !== undefined) {
      // A path with nothing at it is walked up as spelled, links and all.
      roots.add(await realPath(root));
    }
  }
  if (roots.size === 0) {
    return [];
  }
  const home = await realPath(os.homedir());
  const work = await realPath(workDir(chatId));
  const project = await filedProjectFolder(chatId);
  const told = new Set(
    await Promise.all(
      [
        getWorkspaceConfig().rootDir,
        ...(project === undefined ? [] : [project]),
      ].map(realPath),
    ),
  );
  return [...roots].filter(
    (root) =>
      !told.has(root) &&
      hostPathWithin(root, home) === null &&
      (root === work || hostPathWithin(root, work) === null),
  );
}

/** The nearest folder at or above `used` that git keeps a repository or worktree in. */
async function repoRootOf(used: string): Promise<string | undefined> {
  for (let at = used; ; at = path.dirname(at)) {
    const kept = await fs.stat(path.join(at, ".git")).catch(() => undefined);
    if (kept !== undefined) {
      return at;
    }
    if (path.dirname(at) === at) {
      return undefined;
    }
  }
}

/** Whether the chat may read a file without asking, by its path and where its links lead. */
async function allowed(rules: Rules, file: string): Promise<boolean> {
  return [file, await fs.realpath(file)].every(
    (each) => reachOf(rules, each, "read").level === "allow",
  );
}

/** Where a path is with its links followed, or the path as it is where nothing is there. */
async function realPath(hostPath: string): Promise<string> {
  return fs.realpath(hostPath).catch(() => path.resolve(hostPath));
}

/** Whether a message handed the model `file`'s instructions, or shows the whole text of them. */
function shows(
  message: SessionMessage.WithParts,
  file: string,
  text: string,
): boolean {
  return message.parts.some((part) => {
    if (
      (part.type !== "tool-bash" &&
        part.type !== "tool-edit_file" &&
        part.type !== "tool-read_file" &&
        part.type !== "tool-write_file") ||
      part.state !== "output-available"
    ) {
      return false;
    }
    if (handedIn(part.output, file)?.content !== undefined) {
      return true;
    }
    switch (part.type) {
      case "tool-bash": {
        return (
          part.output.output.includes(text) &&
          truncateMiddle(part.output.output).content.includes(text)
        );
      }
      case "tool-edit_file": {
        return false;
      }
      case "tool-read_file": {
        return (
          part.output.state === "exists" && part.output.content.includes(text)
        );
      }
      case "tool-write_file": {
        return part.output.content.includes(text);
      }
    }
  });
}

/** Whether a message names `file` to the model, with or without its text. */
function names(message: SessionMessage.WithParts, file: string): boolean {
  return message.parts.some(
    (part) =>
      (part.type === "tool-bash" ||
        part.type === "tool-edit_file" ||
        part.type === "tool-read_file" ||
        part.type === "tool-write_file") &&
      part.state === "output-available" &&
      handedIn(part.output, file) !== undefined,
  );
}

function handedIn(
  output: { repoInstructions?: RepoInstructions } | object,
  file: string,
): RepoInstructions[number] | undefined {
  return "repoInstructions" in output
    ? output.repoInstructions?.find((repo) => repo.file === file)
    : undefined;
}

/**
 * The instructions to put on a file tool's result: those of the repository
 * holding `file`, a path on this computer the tool read or wrote.
 */
export async function repoInstructionsForFile(
  call: Call,
  file: string,
): Promise<{ repoInstructions?: RepoInstructions }> {
  const repoInstructions = await repoInstructionsToDeliver({
    call,
    opened: file,
    paths: [file],
  });
  return repoInstructions === undefined ? {} : { repoInstructions };
}

import nodePath from "node:path";

import { type AIGatewayModel, fetchModel } from "@instrument-org/ai-gateway";

import { type ChatId } from "../../schemas/chat-id";
import { type StoreId } from "../../schemas/store-id";
import { chatModelURI } from "../chat-settings";
import { readModelWindow } from "../model-window";
import { type CommandShell } from "./argv";
import { type WorkspaceServices } from "../workspace-services";
import { statReached } from "../reached-fs";
import {
  type ReachedPath,
  reachedPath,
  type WorkspaceFsLayout,
} from "../workspace-fs-layout";
import {
  type CapabilityContext,
  CapabilityFailure,
  type CommandEnd,
  type Role,
  type ShellPath,
} from "./define";
import { recordWindowPicture } from "../shell-commands/window-pictures";
import { report } from "../reporter";
import { type ModelAccess } from "../model-access/model-access";

/** What a shell knows about the bash call it runs, from which each call's context is made. */
export interface CapabilityScope {
  chatId: ChatId;
  /**
   * The shell's folders under the chat's rules, which a file handed to an
   * app is held to; without them no file is handed over.
   */
  layout?: WorkspaceFsLayout;
  model?: string;
  /** The bash call, by its part's id, which a card the call raises names. */
  partId?: StoreId.Part;
  /** What is left of the bash call's yield window, read when a wait starts. */
  remainingYieldMs?: () => number;
  role: Role;
  /**
   * Runs one `agent-browser` command in a shell of the bash call's own, the
   * way that shell runs one typed in it; without it no call drives the
   * browser.
   */
  runBrowser?: (call: BrowserCall) => Promise<CommandEnd>;
  services: WorkspaceServices;
  sessionId: StoreId.Session;
}

/**
 * The shell a script was started from, as the command that started it had
 * it: its folder, in the shell's spelling, and its environment.
 */
export interface ScriptShell {
  cwd: string;
  env: Record<string, string>;
}

/** One `agent-browser` command a script asks for, and the shell it was started from. */
interface BrowserCall {
  args: string[];
  from?: ScriptShell;
  signal?: AbortSignal;
  stdin?: string;
}

/** The ways a file is looked at: the shell's, from its folder, or a script's, by its full path. */
type FileLook = Pick<CommandShell, "cwd" | "fs"> | undefined;

/** What is at `resolved` in the shell's filesystem. */
async function shellFileKind(
  shell: NonNullable<FileLook>,
  resolved: string,
): Promise<"file" | "folder" | "none"> {
  if (!(await shell.fs.exists(resolved))) {
    return "none";
  }
  return (await shell.fs.stat(resolved)).isDirectory ? "folder" : "file";
}

/**
 * A file named for an app to read outside every sandbox, as the absolute
 * path the chat may read: held to the folder rules for reading, as the
 * shell's own commands hold a path, and to them again where a link leads;
 * then it has to be a file. Answered where it really is, so the app hands
 * over what was checked. A shell resolves it from its folder; a script
 * names it by its full path.
 */
async function readableFile(
  named: string,
  layout: WorkspaceFsLayout | undefined,
  shell: FileLook,
): Promise<ReachedPath> {
  if (layout === undefined) {
    throw new Error(`${named}: no folder rules here to hand a file over by.`);
  }
  if (shell === undefined && !nodePath.isAbsolute(named)) {
    throw new Error(`${named}: a script names a file by its full path.`);
  }
  const resolved = shell ? shell.fs.resolvePath(shell.cwd, named) : named;
  const reached = reachedPath(layout, resolved, "read");
  if ("refusal" in reached) {
    throw new Error(`${named}: Permission denied\n${reached.refusal}`);
  }
  const found = shell
    ? await shellFileKind(shell, resolved)
    : await statReached(reached.hostPath).then(
        (each) => (each.isDirectory() ? "folder" : "file"),
        () => "none",
      );
  if (found === "none") {
    throw new Error(`no file at ${named} to attach.`);
  }
  if (found === "folder") {
    throw new Error(`${named} is a folder; attach the files in it instead.`);
  }
  return reached.hostPath;
}

/**
 * A folder named for an app to read or write into outside every sandbox, as
 * the absolute path the chat may reach that way: held to the folder rules
 * for `access`, as the shell's own commands hold a path, and to them again
 * where a link leads; then it has to be a folder. Answered where it really
 * is, so the app hands over what was checked. A shell resolves it from its
 * folder; a script names it by its full path.
 */
async function reachedFolder(
  named: string,
  access: "read" | "write",
  layout: WorkspaceFsLayout | undefined,
  shell: FileLook,
): Promise<ReachedPath> {
  if (layout === undefined) {
    throw new Error(`${named}: no folder rules here to ${access} by.`);
  }
  if (shell === undefined && !nodePath.isAbsolute(named)) {
    throw new Error(`${named}: a script names a folder by its full path.`);
  }
  const resolved = shell ? shell.fs.resolvePath(shell.cwd, named) : named;
  const reached = reachedPath(layout, resolved, access);
  if ("refusal" in reached) {
    throw new Error(`${named}: Permission denied\n${reached.refusal}`);
  }
  const found = shell
    ? await shellFileKind(shell, resolved)
    : await statReached(reached.hostPath).then(
        (each) => (each.isDirectory() ? "folder" : "file"),
        () => "none",
      );
  if (found !== "folder") {
    throw new Error(
      access === "read"
        ? `no folder at ${named}.`
        : `no folder at ${named}; make it with mkdir -p ${named}, then try again.`,
    );
  }
  return reached.hostPath;
}

/** What is at a path the command line names, from the shell's folder. */
async function shellPath(
  shell: NonNullable<FileLook>,
  named: string,
): Promise<ShellPath> {
  const path = shell.fs.resolvePath(shell.cwd, named);
  let found;
  try {
    found = await shell.fs.stat(path);
  } catch {
    return { kind: "none", path };
  }
  return {
    kind: found.isDirectory ? "folder" : found.isFile ? "file" : "other",
    path,
  };
}

/** The model the chat's picker is on, which every session of the chat runs on. */
async function chatsModel(
  models: ModelAccess,
  chatId: ChatId,
): Promise<AIGatewayModel.Type> {
  const modelURI = await chatModelURI(models, chatId);
  if (!modelURI) {
    throw new CapabilityFailure(
      "this conversation has not chosen a model yet, so there is none to work on.",
    );
  }
  const result = await fetchModel({
    captureException: report,
    configs: models.getAIProviderConfigs(),
    modelCache: models.modelCache,
    modelRoutes: models.modelRoutes,
    modelURI,
  });
  if (!result.ok) {
    throw new CapabilityFailure(`model ${modelURI}: ${result.error.message}`);
  }
  return result.value;
}

/**
 * The contexts of the calls one bash call makes, on one surface. The model
 * window is read once, at the first call that asks: it is the same for the
 * whole bash call, since nothing it does is in the window until it returns.
 * The chat's model is read once the same way.
 */
export function capabilityContexts(
  {
    chatId,
    layout,
    model,
    partId,
    remainingYieldMs = () => Number.POSITIVE_INFINITY,
    role,
    runBrowser,
    services,
    sessionId,
  }: CapabilityScope,
  surface: CapabilityContext["surface"],
  readShellFile?: CapabilityContext["readShellFile"],
): (
  signal?: AbortSignal,
  shell?: FileLook,
  from?: ScriptShell,
) => CapabilityContext {
  let window: ReturnType<CapabilityContext["modelWindow"]> | undefined;
  let calling: ReturnType<CapabilityContext["callingModel"]> | undefined;
  const modelWindow = () =>
    (window ??= readModelWindow({ chatId, model, sessionId }));
  const callingModel = () =>
    (calling ??= chatsModel(services.models, chatId).catch((error: unknown) => {
      calling = undefined;
      throw error;
    }));
  return (signal, shell, from) => ({
    asker: {
      chatId,
      ...(partId === undefined ? {} : { partId }),
      sessionId,
      signal,
    },
    ...(runBrowser === undefined
      ? {}
      : {
          browser: (args: string[], stdin?: string) =>
            runBrowser({
              args,
              ...(from === undefined ? {} : { from }),
              ...(signal === undefined ? {} : { signal }),
              ...(stdin === undefined ? {} : { stdin }),
            }),
        }),
    callingModel,
    chatId,
    ...(layout === undefined ? {} : { layout }),
    ...(model === undefined ? {} : { model }),
    modelWindow,
    readableFile: (named) => readableFile(named, layout, shell),
    readableFolder: (named) => reachedFolder(named, "read", layout, shell),
    writableFolder: (named) => reachedFolder(named, "write", layout, shell),
    ...(readShellFile === undefined ? {} : { readShellFile }),
    remainingYieldMs,
    role,
    services,
    sessionId,
    ...(shell === undefined
      ? {}
      : {
          resolveShellPath: (named: string) =>
            shell.fs.resolvePath(shell.cwd, named),
          shellPath: (named: string) => shellPath(shell, named),
        }),
    ...(signal === undefined ? {} : { signal }),
    surface,
    windowPicture: recordWindowPicture,
  });
}

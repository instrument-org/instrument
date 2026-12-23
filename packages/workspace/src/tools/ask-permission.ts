import { APP_NAME } from "@instrument-org/shared";
import { TOOL_NAMES } from "./name";
import ms from "ms";
import { ok } from "neverthrow";
import { existsSync, statSync } from "node:fs";
import os from "node:os";
import nodePath from "node:path";
import { z } from "zod";

import { setTimeout as sleep } from "node:timers/promises";

import { recordAsk } from "../lib/chat/asks";
import { listFolder } from "../lib/chat/folder-look";
import {
  lookAsTheApp,
  macosAppCard,
  macosGuardedRoot,
  macosRefusalStatus,
} from "../lib/permissions/macos";
import { withoutDataVolume } from "../lib/host-path";
import { macAppWithBundleId } from "../lib/mac-apps/bundled-apps";
import {
  appBundleId,
  appDenied,
  appLevel,
  appRefusal,
} from "../lib/permissions/apps";
import {
  APP_COMMAND,
  APPS_ARE_THE_CHATS,
} from "../model-text/commands/app-command";
import { sessionRole } from "../lib/chat/children";
import { chatRules } from "../lib/permissions/chat-rules";
import { folderAsk } from "../lib/permissions/rules-fs";
import { hostPathOf, shellPath } from "../lib/workspace-fs-layout";
import { WINDOW_ID } from "../schemas/window-id";
import { defineCapability, type Role } from "../lib/capabilities/define";
import { modelTool } from "../lib/capabilities/tool";
import { ABOVE_REPLY_BOX, PERMISSION_LEVEL_WORDS } from "../lib/screen-words";

const TIMEOUT_MS = ms("10 seconds");

/**
 * How long a look inside a folder is waited for with no macOS prompt on
 * screen, after which the folder counts as not kept out by macOS (a slow
 * disk), and the call goes on while the look does. Within the call's own
 * limit, so the agent hears what came of it rather than a timeout.
 */
const LOOK_PATIENCE_MS = TIMEOUT_MS / 2;

/**
 * Ask the person to let this chat use a folder or a Mac app, the one way a
 * permission card goes up. The call records the ask and returns at once,
 * and the turn ends on it (`shouldContinueAfterHandingOff`): the card waits
 * on the person, and their answer wakes every session that asked.
 *
 * The folder asked for is the app's to decide, never the agent's: it is the
 * one a refusal would name (`folderAsk`), so no call opens the home
 * folder, a disk, or the app's own data whole.
 */
const askPermissionCapability = defineCapability({
  input: z.object({
    kind: z.enum(["app", "folder"]).meta({
      description: "A folder, or a Mac app such as Shortcuts.",
    }),
    reason: z.string().trim().min(1).max(300).meta({
      description:
        "One sentence to the user saying what you need it for: 'So I can put the copy on your Desktop.'",
    }),
    target: z.string().trim().min(1).meta({
      description:
        "For a folder, its full path, or the path of a file in it. For an app, its name as macOS shows it: 'Shortcuts'.",
    }),
  }),
  name: "asks.permission",
  summary:
    "Asks the person for a folder or a Mac app; the turn ends on the card.",
  surfaces: {
    tool: {
      description:
        "Ask the user to let you use a folder or a Mac app that needs their yes: a card shows them what you asked for and your reason. Your turn ends with this call, and their answer wakes you. Ask for each thing the work needs in one step.",
      execute: async ({ chatId, input, partId, sessionId, signal }) => {
        if (chatId === WINDOW_ID) {
          return ok({
            message: "Nobody can answer a card here.",
            state: "refused" as const,
          });
        }
        const decided =
          input.kind === "folder"
            ? await folderToAsk(chatId, input.target)
            : await appToAsk(
                chatId,
                input.target,
                sessionRole(chatId, sessionId),
              );
        const asker = {
          chatId,
          partId,
          reason: input.reason,
          sessionId,
          signal,
        };
        if (decided.state === "allowed" && decided.macos !== undefined) {
          // The person's rules let it in, so whatever refused it was macOS,
          // which is asking the person, refusing, or keeping it to its own app:
          // the card for that goes up instead of an "allowed" the agent can only
          // run into again.
          const macos = await decided.macos(asker);
          if (macos !== undefined) {
            return ok(askedFor(input.kind, macos));
          }
        }
        if (decided.state !== "ask") {
          return ok(
            decided.state === "allowed"
              ? { state: decided.state, target: decided.target }
              : decided,
          );
        }
        await recordAsk(
          asker,
          input.kind,
          decided.target,
          decided.file && { file: true },
        );
        return ok(askedFor(input.kind, decided.target));
      },
      readOnly: true,
      timeoutMs: () => TIMEOUT_MS,
      toModelOutput: ({ output }) => {
        switch (output.state) {
          case "asked": {
            return {
              type: "text",
              value: `The user now sees a card ${ABOVE_REPLY_BOX} asking for ${JSON.stringify(output.agentTarget ?? shellPath(output.target))}. Their answer reaches you as a message of its own.`,
            };
          }
          case "allowed": {
            return {
              type: "text",
              value: `${JSON.stringify(output.target)} is already allowed in this chat. Run again what needed it.`,
            };
          }
          case "refused": {
            return { type: "error-text", value: output.message };
          }
        }
      },
      name: "ask_permission",
      output: z.discriminatedUnion("state", [
        z.object({
          /** The target as the agent's shell spelled it when asked, which the model is told. */
          agentTarget: z.string().optional(),
          kind: z.enum(["app", "folder"]),
          state: z.literal("asked"),
          /** The folder's absolute path, or the app's name, as the card names it. */
          target: z.string(),
        }),
        z.object({ state: z.literal("allowed"), target: z.string() }),
        z.object({
          message: z.string(),
          state: z.literal("refused"),
          /** A setting of the person's is what keeps it closed. */
          inSettings: z.boolean().optional(),
          /** Why no card could go up, said to the person when they open the step. */
          why: z.string().optional(),
        }),
      ]),
    },
  },
});

export const AskPermission = modelTool(askPermissionCapability);

/**
 * The output for a card raised: a folder also as the shell spells it now,
 * which is what the model is told on every later request.
 */
function askedFor(kind: "app" | "folder", target: string) {
  return {
    ...(kind === "folder" && { agentTarget: shellPath(target) }),
    kind,
    state: "asked" as const,
    target,
  };
}

type Decided =
  | { inSettings?: boolean; message: string; state: "refused"; why?: string }
  | {
      /**
       * Raises the card for macOS's own answer when macOS keeps the app
       * out, answering what the card asks for; nothing when it lets it in.
       */
      macos?: (
        asker: Parameters<typeof recordAsk>[0],
      ) => Promise<string | undefined>;
      state: "allowed";
      target: string;
    }
  | { file?: true; state: "ask"; target: string };

/**
 * The card for a folder the rules allow that macOS keeps the app out of,
 * raised when the look inside is refused, or waits while macOS's prompt
 * about it is on screen; the card that is asking settles on their answer.
 * Its folder, or nothing when macOS lets the app in.
 */
async function macosFolderCard(
  asker: Parameters<typeof recordAsk>[0],
  hostPath: string,
): Promise<string | undefined> {
  const folder =
    existsSync(hostPath) && !statSync(hostPath).isDirectory()
      ? nodePath.dirname(hostPath)
      : hostPath;
  let prompted = () => {};
  const asking = new Promise<"asking">((resolve) => {
    prompted = () => {
      resolve("asking");
    };
  });
  const early = await Promise.race([
    lookAsTheApp(folder, async () => {
      prompted();
    }),
    asking,
    sleep(LOOK_PATIENCE_MS).then(() => "slow" as const),
  ]);
  const status =
    early === "system"
      ? macosRefusalStatus(folder)
      : early === "asking"
        ? "macos-asking"
        : undefined;
  if (status === undefined) {
    return undefined;
  }
  await recordAsk(asker, "folder", folder, { allowed: "allowed", status });
  return folder;
}

/** The folder a card asks for to open `given`, by the rules, or why none can. */
async function folderToAsk(
  chatId: Parameters<typeof chatRules>[0]["chatId"],
  given: string,
): Promise<Decided> {
  const home = os.homedir();
  const spelled =
    given === "~"
      ? home
      : given.startsWith("~/")
        ? nodePath.join(home, given.slice(2))
        : hostPathOf(given);
  if (!nodePath.isAbsolute(spelled)) {
    return {
      message: `${JSON.stringify(given)} is not a full path. Ask for the folder by its full path.`,
      state: "refused",
    };
  }
  const hostPath = withoutDataVolume(nodePath.resolve(spelled));
  const rules = await chatRules({ chatId });
  const decided = folderAsk({
    hostPath,
    rules,
    shown: (path) => JSON.stringify(shellPath(path)),
  });
  if ("refusal" in decided) {
    return {
      message: decided.refusal,
      state: "refused",
      ...(decided.inSettings && { inSettings: true }),
      ...(decided.why !== undefined && { why: decided.why }),
    };
  }
  if (decided.allowed) {
    return {
      ...(process.platform === "darwin" && {
        macos: (asker) => macosFolderCard(asker, hostPath),
      }),
      state: "allowed",
      target: shellPath(hostPath),
    };
  }
  if (!decided.file && (await macosKeepsPrivate(decided.folder))) {
    return {
      message: `macOS keeps ${JSON.stringify(shellPath(decided.folder))} to its own app: only Full Disk Access opens it, which ${APP_NAME} never asks for, so no card can. ${decided.folder === nodePath.join(home, ".Trash") ? `${APP_NAME} moves things to the Trash itself, so a command that couldn't isn't helped by asking. ` : ""}Say in a line what you can't do without it.`,
      state: "refused",
    };
  }
  return {
    ...(decided.file && { file: true }),
    state: "ask",
    target: decided.folder,
  };
}

/**
 * Whether macOS keeps `folder` to its own app (Mail's folder, the Trash, an
 * app's container), so a yes on its card could never open it: looked inside
 * as the app, and only where that look can raise no macOS prompt.
 */
async function macosKeepsPrivate(folder: string): Promise<boolean> {
  return (
    process.platform === "darwin" &&
    macosGuardedRoot(folder) === undefined &&
    (await Promise.race([
      listFolder(folder),
      sleep(LOOK_PATIENCE_MS).then(() => "slow" as const),
    ])) === "system"
  );
}

/** The app a card asks for by `given`, or why none can. */
async function appToAsk(
  chatId: Parameters<typeof chatRules>[0]["chatId"],
  given: string,
  role: Role | undefined,
): Promise<Decided> {
  const bundleId = await appBundleId(given);
  if (bundleId === undefined) {
    return {
      message: `No app called ${JSON.stringify(given)} is on this computer.`,
      state: "refused",
    };
  }
  // A bundled Mac app is an app in Apps, which connecting covers
  // every chat for; its tools raise macOS's card themselves.
  const inApps = macAppWithBundleId(bundleId);
  if (inApps !== undefined) {
    return {
      message: `${inApps.name} is an app in Apps rather than something to ask for here. Use it with \`${APP_COMMAND.name} call ${inApps.server}\`; if it isn't connected, ${role === "chat" ? `\`${APP_COMMAND.name} catalog ${inApps.server}\` has its set-up line, then ${TOOL_NAMES.connectApp}.` : APPS_ARE_THE_CHATS}`,
      state: "refused",
    };
  }
  const app = { bundleId, name: given };
  const level = await appLevel(chatId, app);
  if (level === "allow") {
    return {
      macos: async (asker) =>
        (await macosAppCard(asker, app)) === undefined ? undefined : given,
      state: "allowed",
      target: given,
    };
  }
  if (level === "never") {
    const saidNotNow =
      (await appDenied(chatId, app.name)) ||
      (await appDenied(chatId, app.bundleId));
    return {
      ...(!saidNotNow && { inSettings: true }),
      message: (await appRefusal(chatId, app, undefined)) ?? "",
      state: "refused",
      why: saidNotNow
        ? "You said not now to this app in this chat."
        : `${app.name} is set to ${PERMISSION_LEVEL_WORDS.never} in Settings.`,
    };
  }
  return { state: "ask", target: given };
}

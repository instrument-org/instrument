import { thisDevice } from "../lib/chat/asks";
import { err, ok, safeTry } from "neverthrow";
import { pick } from "radashi";

import { buildAppsContextText } from "../lib/apps/context";
import { buildAvailableSkillsContext } from "../model-text/context/available-skills-context";
import { buildFoldersText } from "../model-text/context/build-folders-text";
import { ChatReads } from "../lib/chat-reads";
import { ChatWrites } from "../lib/chat-writes";
import { folderReach } from "../lib/chat/folder-reach";
import { endOfTurnNote } from "../lib/end-of-turn-checks";
import { keepTurnLinkedTabs } from "../lib/chat/turn-linked-tabs";
import {
  keepTurnFileVersions,
  recordTurnOriginals,
} from "../lib/chat/turn-file-versions";
import { keepTurnEndLayout } from "../lib/chat/turn-end-layout";
import {
  beginTurnFileVersions,
  takeOriginals,
} from "../lib/chat/turn-originals";
import {
  holdFilesChangedBeforeTurn,
  keepHeldOfChanged,
} from "../lib/chat/turn-start-files";
import { keptReader } from "../lib/chat/version-records";
import { currentEnvironment } from "../lib/environment";
import { runningModelText } from "../model-text/notes/model-change-model-text";
import { TypedError } from "../lib/errors";
import { getCurrentDate } from "../lib/get-current-date";
import { getWorkspaceConfig } from "../lib/workspace-config";
import {
  beginBookmarkChangeTracking,
  consumeBookmarkChanges,
} from "../lib/bookmark-changes";
import {
  beginSettingChangeTracking,
  consumeSettingChanges,
} from "../lib/setting-changes";
import {
  beginChatChangeTracking,
  consumeChatChanges,
} from "../lib/chat-changes";
import {
  beginSetupChangeTracking,
  consumeSetupChanges,
} from "../lib/setup-changes";
import {
  appsToldByTurn,
  currentChatApps,
  lastToldApps,
} from "../lib/chat-app-changes";
import { memoryToldByTurn } from "../lib/create-memory-part";
import { grantedFolders } from "../lib/folder-changes";
import {
  currentSkills,
  projectsToldByTurn,
  skillsToldByTurn,
} from "../lib/setup-news";
import { type SessionMessage } from "../schemas/session/message";
import { StoreId } from "../schemas/store-id";
import { TOOLS } from "../tools/all";
import { askedOnCard } from "../tools/connect-app-output";
import {
  FOLDERS_INTRO,
  getSystemInfoText,
  getUserText,
  networkText,
  NO_FOLDERS_TEXT,
} from "../model-text/context/context-message";
import { pythonBaseText, systemPrompt } from "../model-text/system-prompt";
import { setupAgent } from "./create-agent";
import {
  createContextMessage,
  createSystemMessage,
  shouldContinueWithToolCalls,
} from "./shared";

/**
 * The agent the user talks to, and the only one: it does the work itself,
 * with its own files, shell, browser, web search, and skills, and what runs
 * for minutes or splits into parallel jobs it starts as a task, a fork of
 * itself that carries the conversation and works in the same folder
 * (`instrument task new`, in
 * `lib/capabilities/task/fork.ts`). A fork runs this same agent, so its
 * system prompt and tool definitions are the chat's byte for byte and a
 * provider's prefix cache serves the conversation it inherits.
 */
export const instrumentAgent = setupAgent({
  agentTools: pick(TOOLS, [
    "AskPermission",
    "BashTool",
    "Choose",
    "ConnectApp",
    "EditFile",
    "GenerateImage",
    "GenerateVideo",
    "LoadSkill",
    "OfferFeedback",
    "PickFiles",
    "ReadFile",
    "WebFetch",
    "WebSearch",
    "WriteFile",
  ]),
  name: "instrument",
}).create(({ name }) => ({
  getMessages: async ({ sessionId, chatId, model }) => {
    const now = getCurrentDate();

    const systemMessage = createSystemMessage({
      agentName: name,
      now,
      sessionId,
      text: systemPrompt(),
    });

    const reached = Object.values(await folderReach(chatId));
    const foldersText =
      reached.length > 0
        ? buildFoldersText({
            folders: reached.map((folder) => ({ path: folder.path })),
            intro: FOLDERS_INTRO,
          })
        : NO_FOLDERS_TEXT;

    const environment = await currentEnvironment(chatId);
    const userMessage = createContextMessage({
      agentName: name,
      environment,
      now,
      sessionId,
      told: {
        apps: await currentChatApps(),
        folders: await grantedFolders(chatId),
        skills: await currentSkills(),
      },
      textParts: [
        getSystemInfoText({
          environment,
          network: networkText(),
        }),
        runningModelText(model),
        await getUserText(),
        pythonBaseText(),
        foldersText,
        await buildAppsContextText(),
        await buildAvailableSkillsContext(),
      ],
    });

    return [systemMessage, userMessage];
  },
  onFinish: async ({ parentMessageId, sessionId, chatId }) => {
    const chatChanges = consumeChatChanges({ id: chatId, sessionId });
    const settingChanges = consumeSettingChanges({ id: chatId, sessionId });
    const bookmarkChanges = consumeBookmarkChanges({ id: chatId, sessionId });
    const changes = await consumeSetupChanges({ id: chatId, sessionId });
    // What a stopped, failed or step-limited turn kept before changing a
    // file, which it never reached `shouldContinue` to record.
    await keepHeldOfChanged({ chatId, sessionId }).catch((error: unknown) => {
      getWorkspaceConfig().captureException(error, { area: "file-versions" });
    });
    const { files: originals, made } = takeOriginals(sessionId);
    if (
      changes.length === 0 &&
      chatChanges.length === 0 &&
      settingChanges.length === 0 &&
      bookmarkChanges.length === 0 &&
      originals.length === 0 &&
      made.length === 0
    ) {
      return;
    }
    const result = await safeTry(async function* () {
      // This run's messages: the one it answered and the session's own after
      // it. A run whose message the session does not have is one whose steps
      // cannot be placed, and reads as none.
      const { own } = yield* ChatReads.history({ chatId, sessionId });
      const start = own.findIndex(({ id }) => id === parentMessageId);
      const lastAssistantMessage = (
        start === -1 ? [] : own.slice(start)
      ).findLast((message) => message.role === "assistant");
      if (!lastAssistantMessage) {
        return err(new TypedError.NotFound("No assistant message found"));
      }

      if (originals.length > 0 || made.length > 0) {
        await recordTurnOriginals({
          chatId,
          made,
          messageId: lastAssistantMessage.id,
          originals,
          sessionId,
        }).catch((error: unknown) => {
          getWorkspaceConfig().captureException(error, {
            area: "file-versions",
          });
        });
      }

      if (chatChanges.length > 0) {
        yield* ChatWrites.savePart(
          {
            data: { changes: chatChanges },
            metadata: {
              createdAt: new Date(),
              id: StoreId.newPartId(),
              messageId: lastAssistantMessage.id,
              sessionId,
            },
            type: "data-chatChanges",
          },
          chatId,
        );
      }
      if (settingChanges.length > 0) {
        yield* ChatWrites.savePart(
          {
            data: { changes: settingChanges, device: thisDevice() },
            metadata: {
              createdAt: new Date(),
              id: StoreId.newPartId(),
              messageId: lastAssistantMessage.id,
              sessionId,
            },
            type: "data-settingChanges",
          },
          chatId,
        );
      }
      if (bookmarkChanges.length > 0) {
        yield* ChatWrites.savePart(
          {
            data: { changes: bookmarkChanges },
            metadata: {
              createdAt: new Date(),
              id: StoreId.newPartId(),
              messageId: lastAssistantMessage.id,
              sessionId,
            },
            type: "data-bookmarkChanges",
          },
          chatId,
        );
      }
      if (changes.length === 0) {
        return ok(undefined);
      }

      // Told through this part, so the next message's notes do not repeat it.
      const apps = await appsToldByTurn({
        names: changes
          .filter((change) => change.kind === "app")
          .map((change) => change.name),
        told: lastToldApps(yield* ChatReads.history({ chatId, sessionId })),
      });
      const memory = await memoryToldByTurn(changes);
      const projects = await projectsToldByTurn(changes);
      const skills = await skillsToldByTurn(changes);
      const told = {
        ...(apps && { apps }),
        ...(memory && { memory }),
        ...(projects && { projects }),
        ...(skills && { skills }),
      };

      yield* ChatWrites.savePart(
        {
          data: {
            changes,
            ...(Object.keys(told).length > 0 && { told }),
          },
          metadata: {
            createdAt: new Date(),
            id: StoreId.newPartId(),
            messageId: lastAssistantMessage.id,
            sessionId,
          },
          type: "data-setupChanges",
        },
        chatId,
      );

      return ok(undefined);
    });
    if (result.isErr()) {
      getWorkspaceConfig().captureException(result.error);
    }
  },
  onStart: async ({ sessionId, chatId }) => {
    beginSetupChangeTracking({ id: chatId, sessionId });
    beginChatChangeTracking({ id: chatId, sessionId });
    beginBookmarkChangeTracking({ id: chatId, sessionId });
    beginSettingChangeTracking({ id: chatId, sessionId });
    beginTurnFileVersions(sessionId, keptReader(chatId));
    await holdFilesChangedBeforeTurn({ chatId, sessionId }).catch(
      (error: unknown) => {
        getWorkspaceConfig().captureException(error, { area: "file-versions" });
      },
    );
  },
  // A reply whose links open nothing gets one step more to correct them. A
  // turn that ends keeps a version of each file its reply handed over, the page of each tab
  // it linked and the chat's tab group, before the session can start the next.
  shouldContinue: async (options) => {
    const goesOn =
      (await shouldContinueAfterHandingOff(options)) ||
      (await endOfTurnNote(options)) !== undefined;
    if (!goesOn) {
      await keepTurnFileVersions(options).catch((error: unknown) => {
        getWorkspaceConfig().captureException(error, {
          area: "file-versions",
        });
      });
      await keepTurnLinkedTabs(options).catch((error: unknown) => {
        getWorkspaceConfig().captureException(error, { area: "linked-tabs" });
      });
      await keepTurnEndLayout(options).catch((error: unknown) => {
        getWorkspaceConfig().captureException(error, {
          area: "turn-end-layout",
        });
      });
    }
    return goesOn;
  },
  systemPrompt,
}));

/**
 * The turn ends once a task has been created or steered and the user has
 * heard a line, or at once once the user has been asked for a folder, an
 * app or a tab, or asked a question, to connect an app or to choose files
 * on a card: the
 * next word about it comes from the wake, and every model given the chance
 * narrates the hand-off a second time. A step that handed off to a task
 * before saying anything gets one more step, for the line.
 */
export async function shouldContinueAfterHandingOff({
  messages,
}: {
  messages: SessionMessage.WithParts[];
}) {
  const turnStart = messages.findLastIndex(
    (message) => message.role === "user",
  );
  const turn = messages.slice(turnStart + 1);
  const last = turn.findLast((message) => message.role === "assistant");
  if (!last) {
    return shouldContinueWithToolCalls({ messages });
  }
  // A permission card and a sign-in card say why they ask themselves, and a
  // question's card and a pick card are the whole of the ask, so the turn ends on the call
  // with no step after it for a line, which could land after the answer.
  if (
    last.parts.some(
      (part) =>
        (part.type === "tool-ask_permission" &&
          part.state === "output-available" &&
          part.output.state === "asked") ||
        (part.type === "tool-choose" &&
          part.state === "output-available" &&
          "asked" in part.output) ||
        (part.type === "tool-pick_files" &&
          part.state === "output-available" &&
          part.output.state === "asked") ||
        (part.type === "tool-connect_app" &&
          part.state === "output-available" &&
          askedOnCard(part.output).length > 0) ||
        (part.type === "tool-bash" &&
          part.state === "output-available" &&
          (part.output.asks?.length ?? 0) > 0),
    )
  ) {
    return false;
  }
  const handedOff = last.parts.some(
    (part) =>
      // A task started or sent work. One held until the user answers
      // something (the system's folder ask) is not a hand-off: it waits on
      // them, and the turn stays open to say so.
      part.type === "tool-bash" &&
      part.state === "output-available" &&
      (part.output.handOffs?.length ?? 0) > 0,
  );
  if (!handedOff) {
    return shouldContinueWithToolCalls({ messages });
  }
  const saidSomething = turn.some(
    (message) =>
      message.role === "assistant" &&
      message.parts.some(
        (part) => part.type === "text" && part.text.trim() !== "",
      ),
  );
  return !saidSomething;
}

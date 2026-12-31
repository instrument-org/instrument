import {
  type AIGatewayModelURI,
  type ModelChoice,
} from "@instrument-org/ai-gateway";
import { chatAddressOf } from "@instrument-org/shared";
import { extractSkillMentions } from "@instrument-org/shared/skill-mention";
import { err, ok, okAsync, ResultAsync } from "neverthrow";

import { type FileUpload } from "../schemas/file-upload";
import { type LayoutRead } from "../schemas/group-layout";
import { AbsolutePathSchema } from "../schemas/paths";
import { type SessionMessage } from "../schemas/session/message";
import { type SessionMessageDataPart } from "../schemas/session/message-data-part";
import { type SessionMessagePart } from "../schemas/session/message-part";
import { StoreId } from "../schemas/store-id";
import { type ChatId } from "../schemas/chat-id";
import { createBackgroundProcessesPart } from "./create-background-processes-part";
import { createBrowserStatusPart } from "./create-browser-status-part";
import { layoutParts } from "./group-layout-parts";
import { goesUnsaid } from "./state-notes";
import { workspaceInstructionsParts } from "./workspace-instructions";
import { untoldCardEdits, viewingWithEdits } from "./card-edits-part";
import { changesSinceTold } from "./changes-since-told";
import { detectDiskSpaceChange } from "./chat-disk-space";
import { ChatReads } from "./chat-reads";
import { mapHistory, ownHistory, type SessionHistory } from "./records/fold";
import { detectMessageGap } from "./message-gap";
import { createActionsPart } from "./actions/actions-part";
import { pathExists } from "./path-exists";
import { listProjects } from "./chat/projects";
import { primaryFolderFields } from "./project-part";
import { projectMentionIds } from "./project-mentions";
import { tabHolders } from "./chat/chat-tabs";
import { cardsClosedBy, openAdminCommands } from "./chat/asks";
import { chatDir, resolveChat } from "./record-folders";
import { setChatModel, setChatModelChoice } from "./chat-settings";
import { type ModelAccess } from "./model-access/model-access";
import { grantFile, grantFolder } from "./chat/grants";
import { sessionRole } from "./chat/children";
import { report } from "./reporter";
import { shellPath } from "./workspace-fs-layout";
import { TypedError } from "./errors";
import {
  copyDraftFolders,
  writeUploadedAttachments,
} from "./write-uploaded-attachments";
import { type WorkspaceServices } from "./workspace-services";

/**
 * Makes the model a message is sent on the chat's: the composer sending is
 * what picks it. A task's message runs on the chat's and picks nothing.
 */
export function pickSentModel({
  chatId,
  modelChoice,
  models,
  modelURI,
  sessionId,
}: {
  chatId: ChatId;
  modelChoice?: ModelChoice | null | undefined;
  models: ModelAccess;
  modelURI: AIGatewayModelURI.Type;
  sessionId: StoreId.Session;
}) {
  if (sessionRole(chatId, sessionId) !== "chat") {
    return okAsync();
  }
  const modelSet = setChatModel(models, chatId, modelURI);
  return modelChoice === undefined
    ? modelSet
    : modelSet.andThen(() => setChatModelChoice(chatId, modelChoice));
}

export async function newMessage({
  asks,
  cardEditsLeftOut,
  elsewhere = false,
  files,
  folders,
  fromChat,
  fromDraft,
  guideStep,
  layout,
  listAnswer,
  messageAction,
  modelChoice,
  modelURI,
  picked,
  prompt,
  services,
  sessionId,
  chatId,
  startedFrom,
  suggestions,
  viewing,
  waited,
  without,
}: {
  /** Places in files the user marked, with what to change at each; see the asks part. */
  asks?: SessionMessageDataPart.AsksDataPart;
  /** The edited message cards the person took out of the message; every other edit goes along. */
  cardEditsLeftOut?: SessionMessageDataPart.EditedMessage["card"][] | undefined;
  /**
   * The message runs on another computer, which writes what it says about
   * itself in a message of its own (`computerNotesMessage`): this one writes
   * only what the person chose, with copies of their files, and the cards it
   * closed, and grants and sets nothing.
   */
  elsewhere?: boolean;
  /** Files the user sent with the message, each from the disk granted to the chat where it is. */
  files?: FileUpload.Type[];
  /** Folders the user sent with the message, each granted to the chat. */
  folders?: { path: string }[];
  /**
   * Words the chat wrote to this task, in place of a prompt; see the
   * from-chat part.
   */
  fromChat?: SessionMessageDataPart.FromChatDataPart;
  /** The draft this was sent from, by its id; see the message's metadata. */
  fromDraft?: string;
  /** The guide step the message's request came from; see the guide-step part. */
  guideStep?: SessionMessageDataPart.GuideStepDataPart;
  /** The tab group the chat works in, as the window read it at the send; see `layoutParts`. */
  layout?: LayoutRead;
  /** The list in a reply the message answers; see the list-answer part. */
  listAnswer?: SessionMessageDataPart.ListAnswerDataPart;
  /** The button the person pressed on a message card, for the agent to do; see the message-action part. */
  messageAction?: SessionMessageDataPart.MessageActionDataPart;
  /** What the composer chose for the model, `null` for its defaults; left out, the chat's stands. */
  modelChoice?: ModelChoice | null;
  modelURI: AIGatewayModelURI.Type;
  /**
   * The card the files were picked on, for a message sent by choosing them
   * there: each file is copied into the chat rather than granted where it
   * lies; see the attachments part.
   */
  picked?: SessionMessageDataPart.PickedFiles;
  prompt: string;
  services: WorkspaceServices;
  sessionId: StoreId.Session;
  chatId: ChatId;
  /** The chat whose agent opens this one with the message; see the started-from-chat part. */
  startedFrom?: SessionMessageDataPart.StartedFromChatDataPart;
  /** The next messages suggested when it was sent, and the one pressed; see the suggestions part. */
  suggestions?: SessionMessageDataPart.SuggestionsDataPart;
  /** What the sending surface had on screen; see the view-context part. */
  viewing?: SessionMessageDataPart.ViewContextDataPart;
  /**
   * It waited for a turn to end before it was written, so its model was
   * picked as it was sent (`pickSentModel`), and one picked since stands.
   */
  waited?: boolean;
  /**
   * Messages this one takes the place of, which the session will not have
   * been told: what only they said is said again.
   */
  without?: ReadonlySet<StoreId.Message>;
}) {
  // Throws for a chat that is deleted, before any file of the message's is
  // copied into it.
  chatDir(chatId);
  const messageId = StoreId.newMessageId();
  const createdAt = new Date();
  const parts: SessionMessagePart.Type[] = [];
  const stored = await ChatReads.history({ chatId, sessionId });
  if (stored.isErr()) {
    // What to tell the agent is best-effort; never block sending.
    report(stored.error);
  }
  // What the session has been told, which the notes on this message are
  // worked out from.
  const history = mapHistory(stored.unwrapOr(ownHistory([])), (message) =>
    without?.has(message.id) === true ? undefined : message,
  );
  const at = { createdAt, messageId, sessionId };
  if (!elsewhere) {
    parts.push(...(await workspaceInstructionsParts(at)));
  }
  if (prompt.trim()) {
    parts.push({
      metadata: {
        createdAt,
        id: StoreId.newPartId(),
        messageId,
        sessionId,
      },
      text: prompt.trim(),
      type: "text",
    });
  }

  if (messageAction) {
    parts.push({
      data: messageAction,
      metadata: {
        createdAt,
        id: StoreId.newPartId(),
        messageId,
        sessionId,
      },
      type: "data-messageAction",
    });
  }

  if (listAnswer) {
    parts.push({
      data: listAnswer,
      metadata: {
        createdAt,
        id: StoreId.newPartId(),
        messageId,
        sessionId,
      },
      type: "data-listAnswer",
    });
  }

  if (guideStep) {
    parts.push({
      data: guideStep,
      metadata: {
        createdAt,
        id: StoreId.newPartId(),
        messageId,
        sessionId,
      },
      type: "data-guideStep",
    });
  }

  if (fromChat) {
    parts.push({
      data: fromChat,
      metadata: {
        createdAt,
        id: StoreId.newPartId(),
        messageId,
        sessionId,
      },
      type: "data-fromChat",
    });
  }

  if (startedFrom) {
    parts.push({
      data: startedFrom,
      metadata: {
        createdAt,
        id: StoreId.newPartId(),
        messageId,
        sessionId,
      },
      type: "data-startedFromChat",
    });
  }

  const mentionedSkills = extractSkillMentions(prompt);
  if (mentionedSkills.length > 0) {
    parts.push({
      data: { names: mentionedSkills },
      metadata: {
        createdAt,
        id: StoreId.newPartId(),
        messageId,
        sessionId,
      },
      type: "data-skillMentions",
    });
  }

  if (suggestions) {
    parts.push({
      data: suggestions,
      metadata: {
        createdAt,
        id: StoreId.newPartId(),
        messageId,
        sessionId,
      },
      type: "data-suggestions",
    });
  }

  const projectMentionsPart = elsewhere
    ? undefined
    : await createProjectMentionsPart({
        chatId,
        createdAt,
        messageId,
        prompt,
        sessionId,
      });
  if (projectMentionsPart) {
    parts.push(projectMentionsPart);
  }

  const edits = await untoldCardEdits({
    chatId,
    history,
    leftOut: cardEditsLeftOut,
    pressing: messageAction,
    sessionId,
  });
  const onScreen = elsewhere ? undefined : viewingWithEdits(viewing, edits);
  // What was on screen names places on this computer, which another one
  // would read as its own.
  if (onScreen) {
    parts.push({
      data: withAgentPaths(
        await withTabHolders(
          {
            browser: services.browser,
            chatId,
            tabHost: services.tabHost,
            workspace: services.workspace,
          },
          onScreen,
        ),
      ),
      metadata: {
        createdAt,
        id: StoreId.newPartId(),
        messageId,
        sessionId,
      },
      type: "data-viewContext",
    });
  }

  // What the person put on the message by its address, another chat or a
  // web page, and what they edited in the chat, means the same on every computer, so it goes along for the
  // computer that runs the turn to tell its model, as this one would.
  const carried = elsewhere
    ? viewingWithEdits(viewing && carriedViewing(viewing), edits)
    : undefined;
  if (carried) {
    parts.push({
      data: carried,
      metadata: {
        createdAt,
        id: StoreId.newPartId(),
        messageId,
        sessionId,
      },
      type: "data-viewContext",
    });
  }

  parts.push(
    ...(elsewhere
      ? []
      : await layoutParts({
          chatId,
          createdAt,
          history: history.messages,
          messageId,
          read: layout,
          sessionId,
        })),
  );

  if (asks) {
    parts.push({
      data: asks,
      metadata: {
        createdAt,
        id: StoreId.newPartId(),
        messageId,
        sessionId,
      },
      type: "data-asks",
    });
  }

  if ((files && files.length > 0) || (folders && folders.length > 0)) {
    // A message another computer runs takes copies of its files along, as
    // the files themselves are on this one.
    const uploadResult = await writeUploadedAttachments({
      copied: picked !== undefined || elsewhere,
      files,
      messageId,
      recordDir: chatDir(chatId),
      sessionId,
    });

    if (uploadResult.isErr()) {
      return uploadResult;
    }
    const sentFolders = await ResultAsync.fromPromise(
      copyDraftFolders({
        folders: folders ?? [],
        messageId,
        recordDir: chatDir(chatId),
      }),
      (error) =>
        new TypedError.FileSystem(
          error instanceof Error ? error.message : "Unknown error",
          { cause: error },
        ),
    );
    if (sentFolders.isErr()) {
      return err(sentFolders.error);
    }

    // A picked file is a copy in the chat's own folder: the file it came
    // from stays closed.
    for (const file of picked || elsewhere ? [] : (files ?? [])) {
      if ("path" in file) {
        await grantFile({ chatId, path: file.path });
      }
    }
    for (const folder of elsewhere ? [] : sentFolders.value) {
      await grantAttachedFolder(chatId, folder.path);
    }

    const { part } = uploadResult.value;
    parts.push(
      sentFolders.value.length > 0 || picked
        ? {
            ...part,
            data: {
              ...part.data,
              ...(sentFolders.value.length > 0 && {
                folders: sentFolders.value.map((folder) => ({
                  path: folder.path,
                })),
              }),
              ...(picked && { picked }),
            },
          }
        : part,
    );
  }
  if (!elsewhere) {
    for (const item of chippedPaths(viewing)) {
      await grantChipped(chatId, item);
    }
    for (const path of viewing?.groupFiles ?? []) {
      await grantChipped(chatId, { kind: "file", path });
    }
  }

  const isChat = sessionRole(chatId, sessionId) === "chat";
  if (isChat && !fromChat) {
    // Every card of the chat's but one to run a command as an administrator
    // goes once the person writes, which only this message tells the agent.
    // One from another chat closes none.
    // Whichever computer sends knows it: the chat's records have every ask.
    const closedCardsPart = await createClosedCardsPart({
      answers: picked?.ask,
      chatId,
      createdAt,
      messageId,
      sessionId,
    });
    if (closedCardsPart) {
      parts.push(closedCardsPart);
    }
  }
  if (!elsewhere) {
    parts.push(
      ...(await computerNoteParts({
        chatId,
        fromChat,
        history,
        services,
        ...at,
      })),
    );
  }

  // An empty picture the session never had anything in says nothing to any
  // reader, so it is not stored; one that cannot be checked is.
  const message: SessionMessage.UserWithParts = {
    id: messageId,
    metadata: {
      createdAt,
      ...(fromDraft ? { fromDraft } : {}),
      sessionId,
    },
    parts: stored.isOk()
      ? parts.filter((part) => !goesUnsaid(part, history.messages))
      : parts,
    role: "user",
  };

  // A message another computer runs has its model set there, from that
  // computer's own connections.
  if (!elsewhere && !waited) {
    const modelPicked = await pickSentModel({
      chatId,
      modelChoice,
      models: services.models,
      modelURI,
      sessionId,
    });
    if (modelPicked.isErr()) {
      return err(modelPicked.error);
    }
  }

  return ok(message);
}

/**
 * The notes about this computer for a turn it runs on a message another
 * computer wrote (`newMessage` with `elsewhere`): a text-less user message
 * after it, with the workspace's instructions, the projects its words name
 * and what `computerNoteParts` says, worked out from what the session has
 * been told, that message included, with the gap and the person's actions
 * measured from the message before it, as its own send would. Not written.
 */
export async function computerNotesMessage({
  asked,
  chatId,
  movedFrom,
  services,
  turnAsk,
}: {
  /** The person's message the turn answers. */
  asked: SessionMessage.UserWithParts;
  chatId: ChatId;
  /** The computer that was on the message before this one. */
  movedFrom?: SessionMessageDataPart.MovedFromDataPart | undefined;
  services: WorkspaceServices;
  /** The turn ask the notes run the turn for, recorded on them. */
  turnAsk?: string;
}): Promise<SessionMessage.UserWithParts> {
  const sessionId = asked.metadata.sessionId;
  const messageId = StoreId.newMessageId();
  const createdAt = new Date();
  const at = { createdAt, messageId, sessionId };
  const stored = await ChatReads.history({ chatId, sessionId });
  if (stored.isErr()) {
    report(stored.error);
  }
  const history = stored.unwrapOr(ownHistory([]));
  const prompt = asked.parts
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n");
  const mentions = await createProjectMentionsPart({ chatId, prompt, ...at });
  const parts = [
    ...(await workspaceInstructionsParts(at)),
    ...(mentions ? [mentions] : []),
    ...(await computerNoteParts({
      asked,
      chatId,
      history,
      services,
      ...at,
    })),
    ...(movedFrom
      ? [
          {
            data: movedFrom,
            metadata: { ...at, id: StoreId.newPartId() },
            type: "data-movedFrom" as const,
          },
        ]
      : []),
  ];
  return {
    id: messageId,
    metadata: { createdAt, sessionId, ...(turnAsk ? { turnAsk } : {}) },
    parts: stored.isOk()
      ? parts.filter((part) => !goesUnsaid(part, history.messages))
      : parts,
    role: "user",
  };
}

/**
 * What a message says about the computer that runs its turn, after what the
 * person chose: its background processes and tabs, the date, disk space and
 * environment when they changed, and, on a chat's own message, the gap since
 * the last one, open admin cards, the person's actions, the project, memory,
 * skills and apps. Worked out from what the session has been told.
 */
async function computerNoteParts({
  asked,
  chatId,
  createdAt,
  fromChat,
  history,
  messageId,
  services,
  sessionId,
}: {
  /**
   * The person's message another computer wrote, when these notes follow
   * it: the gap and their actions are measured to it from the one before.
   */
  asked?: SessionMessage.WithParts;
  chatId: ChatId;
  createdAt: Date;
  fromChat?: SessionMessageDataPart.FromChatDataPart;
  history: SessionHistory;
  messageId: StoreId.Message;
  services: WorkspaceServices;
  sessionId: StoreId.Session;
}): Promise<SessionMessagePart.Type[]> {
  const parts: SessionMessagePart.Type[] = [];
  const backgroundProcessesPart = await createBackgroundProcessesPart({
    chatId,
    createdAt,
    history,
    messageId,
    sessionId,
  });
  if (backgroundProcessesPart) {
    parts.push(backgroundProcessesPart);
  }

  const isChat = sessionRole(chatId, sessionId) === "chat";
  // The tabs the session holds, the chat's own conversation included: the
  // tabs it opened itself and those no task drives. A task's first message
  // has the tab group with them, which its inherited history never said as
  // it stands now.
  const browserStatusPart = await createBrowserStatusPart({
    browser: services.browser,
    createdAt,
    messageId,
    sessionId,
    chatId,
    tabHost: services.tabHost,
    withGroup: fromChat?.kind === "assignment",
    workspace: services.workspace,
  });
  if (browserStatusPart) {
    parts.push(browserStatusPart);
  }

  // A disk the chat writes to running low is something no command shows
  // until one fails, so it is said once it crosses the line, and once again
  // when it has room.
  const diskSpace = await detectDiskSpaceChange({
    chatId,
    history,
    messageId,
    sessionId,
  });
  if (diskSpace) {
    parts.push(diskSpace);
  }

  // Nothing in the context says what time it is, so a message sent a day after
  // the one before it is otherwise indistinguishable from one sent a moment
  // later.
  //
  // Only where a person is the one who went quiet. A task's messages come from
  // the chat by way of `instrument task send`, so the same gap there measures how
  // long the app took to say something back, which is neither the task's to
  // reason about nor what its instructions tell it to do with the answer.
  if (isChat) {
    const before = asked
      ? history.messages.filter(({ id }) => id < asked.id)
      : history.messages;
    const messageGap = detectMessageGap({
      history: before,
      messageId,
      sentAt: asked?.metadata.createdAt ?? createdAt,
      sessionId,
    });
    if (messageGap) {
      parts.push(messageGap);
    }

    // A card to run a command as an administrator stays up through a message,
    // which is often a question about it.
    const adminAskOpenPart = await createAdminAskOpenPart({
      chatId,
      createdAt,
      messageId,
      sessionId,
    });
    if (adminAskOpenPart) {
      parts.push(adminAskOpenPart);
    }

    // What the user did in the app since they last wrote here, as the kinds
    // of things done: the names stay on this computer, behind
    // `instrument activity`.
    const actionsPart = await createActionsPart({
      apps: services.apps,
      chatId,
      createdAt,
      history: before,
      messageId,
      personData: services.personData,
      preferences: services.preferences,
      sessionId,
    });
    if (actionsPart) {
      parts.push(actionsPart);
    }

    // The user's projects ride on every message too, so one added, renamed,
    // removed or described since the last note is told on this one.
    const projectsInUse = (await listProjects()).filter(
      (project) => project.retired !== true,
    );
    parts.push({
      data: {
        names: projectsInUse.map((project) => project.name),
        projects: projectsInUse.map(({ about, folder, name }) => ({
          ...(about ? { about } : {}),
          ...(folder === undefined ? {} : { folder: shellPath(folder) }),
          name,
        })),
      },
      metadata: { createdAt, id: StoreId.newPartId(), messageId, sessionId },
      type: "data-projects",
    });
  }

  // Runs after the grants above, so a folder sent with this message is told,
  // and so are its skills.
  parts.push(
    ...(await changesSinceTold({
      apps: services.apps,
      chatId,
      createdAt,
      history,
      messageId,
      models: services.models,
      services,
      sessionId,
    })),
  );

  return parts;
}

/**
 * The files and folders the person put on the message as chips over the
 * words (`viewContext.attached`): one asked about or attached from Files,
 * one a draft names by its path, one taken from what the window offered.
 * What goes with a message without a chip of its own, such as the chat's own
 * tab up beside it or what is selected there, is not among them, and neither
 * is an offer the person never took, which goes with nothing.
 */
function chippedPaths(
  viewing: SessionMessageDataPart.ViewContextDataPart | undefined,
): { kind: "file" | "folder"; path: string }[] {
  return (viewing?.attached ?? []).flatMap((chip) =>
    chip.kind === "paths" ? chip.items : [],
  );
}

/**
 * Grants the chat a file or folder sent as a chip: a folder as one attached
 * is, and a file where it is on disk, as one sent with the picker is, which
 * opens that file alone and not its folder. A path not on this disk grants
 * nothing.
 */
async function grantChipped(
  chatId: ChatId,
  item: { kind: "file" | "folder"; path: string },
) {
  if (item.kind === "folder") {
    await grantAttachedFolder(chatId, item.path);
    return;
  }
  const parsed = AbsolutePathSchema.safeParse(item.path);
  if (parsed.success && (await pathExists(parsed.data))) {
    await grantFile({ chatId, path: parsed.data });
  }
}

/**
 * Grants the chat a folder the person put on a message, on this computer:
 * attaching one with the folder picker, dropping it in, or sending it as a
 * chip they added or took says where the work is and opens it to the chat.
 * A folder that only went with the message because a screen showed it is a
 * hint, which the agent still asks for.
 * A path not on this disk, such as one a draft synced from another computer
 * names, grants nothing.
 */
async function grantAttachedFolder(chatId: ChatId, folderPath: string) {
  const parsed = AbsolutePathSchema.safeParse(folderPath);
  if (parsed.success && (await pathExists(parsed.data))) {
    await grantFolder({ chatId, path: parsed.data, source: "attached" });
  }
}

/** The commands whose admin cards are up as the message is sent, if any. */
async function createAdminAskOpenPart({
  chatId,
  createdAt,
  messageId,
  sessionId,
}: {
  chatId: ChatId;
  createdAt: Date;
  messageId: StoreId.Message;
  sessionId: StoreId.Session;
}): Promise<SessionMessagePart.Type | undefined> {
  // What to tell the agent is best-effort; never block sending.
  const commands = await openAdminCommands(chatId).catch((error: unknown) => {
    report(error);
    return [];
  });
  return commands.length === 0
    ? undefined
    : {
        data: { commands },
        metadata: { createdAt, id: StoreId.newPartId(), messageId, sessionId },
        type: "data-adminAskOpen",
      };
}

/** The cards the message closes unanswered, if any. */
async function createClosedCardsPart({
  answers,
  chatId,
  createdAt,
  messageId,
  sessionId,
}: {
  answers: string | undefined;
  chatId: ChatId;
  createdAt: Date;
  messageId: StoreId.Message;
  sessionId: StoreId.Session;
}): Promise<SessionMessagePart.Type | undefined> {
  // What to tell the agent is best-effort; never block sending.
  const closed = await cardsClosedBy(chatId, {
    ...(answers !== undefined && { answers }),
    at: createdAt,
    id: messageId,
    session: sessionId,
  }).catch((error: unknown) => {
    report(error);
    return [];
  });
  const cards = closed.flatMap(
    (ask): SessionMessageDataPart.ClosedCardsDataPart["cards"] => {
      if (ask.kind === "pick") {
        return [{ for: "files", target: ask.what }];
      }
      if (ask.on === "admin") {
        return [];
      }
      const title = ask.askers.find((asker) => asker.title)?.title;
      return [{ for: ask.on, target: ask.target, ...(title && { title }) }];
    },
  );
  return cards.length === 0
    ? undefined
    : {
        data: { cards },
        metadata: { createdAt, id: StoreId.newPartId(), messageId, sessionId },
        type: "data-closedCards",
      };
}

/**
 * The projects the message names besides the one the chat is filed under,
 * whose note already gives that one's instructions; none for a message that
 * names no other.
 */
async function createProjectMentionsPart({
  chatId,
  createdAt,
  messageId,
  prompt,
  sessionId,
}: {
  chatId: ChatId;
  createdAt: Date;
  messageId: StoreId.Message;
  prompt: string;
  sessionId: StoreId.Session;
}): Promise<SessionMessagePart.Type | undefined> {
  const ids = projectMentionIds(prompt);
  if (ids.length === 0) {
    return undefined;
  }
  const session = await ChatReads.session({ chatId, sessionId });
  const filedId =
    session.isOk() && session.value.parentId === undefined
      ? session.value.project
      : undefined;
  const known = await listProjects();
  const projects = await Promise.all(
    ids.flatMap((id) => {
      const project = known.find((entry) => entry.id === id);
      return project && project.id !== filedId
        ? [
            primaryFolderFields(project).then((place) => ({
              ...(project.emoji ? { emoji: project.emoji } : {}),
              ...place,
              id: project.id,
              ...(project.instructions
                ? { instructions: project.instructions }
                : {}),
              name: project.name,
            })),
          ]
        : [];
    }),
  );
  return projects.length > 0
    ? {
        data: { projects },
        metadata: { createdAt, id: StoreId.newPartId(), messageId, sessionId },
        type: "data-projectMentions",
      }
    : undefined;
}

/**
 * What of the screen goes with a message another computer runs: the chats
 * and web pages put on it, as chips and by their addresses (a chip opened in
 * a tab here has no address of its own, so it gets one), on the chat's own
 * conversation or a new chat's. Nothing when there are none.
 */
function carriedViewing(
  viewing: SessionMessageDataPart.ViewContextDataPart,
): SessionMessageDataPart.ViewContextDataPart | undefined {
  const attached = (viewing.attached ?? []).filter(
    (chip) => chip.kind === "chat" || chip.kind === "page",
  );
  const links = (viewing.links ?? []).filter(
    (link) => !link.url.toLowerCase().startsWith("file:"),
  );
  for (const chip of attached) {
    const url = chip.kind === "chat" ? chatAddressOf(chip.id) : chip.url;
    if (!links.some((link) => link.url === url)) {
      links.push({ title: chip.title, url });
    }
  }
  if (links.length === 0) {
    return undefined;
  }
  return {
    ...(attached.length > 0 ? { attached } : {}),
    links,
    screen: viewing.screen === "home" ? "home" : "conversation",
  };
}

/**
 * What the user had on screen, with each file and folder it names also as
 * the agent's shell spells it on this computer: stored with the message, so
 * the note says the same thing wherever the chat is read later.
 */
function withAgentPaths(
  viewing: SessionMessageDataPart.ViewContextDataPart,
): SessionMessageDataPart.ViewContextDataPart {
  return {
    ...viewing,
    ...(viewing.chosen && {
      chosen: viewing.chosen.map((entry) => ({
        ...entry,
        agentPath: shellPath(entry.path),
      })),
    }),
    ...(viewing.file && {
      file: { ...viewing.file, agentPath: shellPath(viewing.file.path) },
    }),
  };
}

/**
 * The note on what the user had on screen, with each tab marked with the task
 * at work in it: read when the message is stored, since the note is rendered
 * from what is stored and must say the same thing every time it is read.
 */
async function withTabHolders(
  options: Parameters<typeof tabHolders>[0],
  viewing: SessionMessageDataPart.ViewContextDataPart,
): Promise<SessionMessageDataPart.ViewContextDataPart> {
  if (!viewing.tabs?.length && !viewing.page?.tabs?.length) {
    return viewing;
  }
  if (!resolveChat(options.chatId)) {
    return viewing;
  }
  const holders = await tabHolders(options);
  if (holders.size === 0) {
    return viewing;
  }
  const mark = <Tab extends { id?: string }>(tab: Tab) => {
    const holder = tab.id === undefined ? undefined : holders.get(tab.id);
    return holder
      ? { ...tab, heldBy: { id: holder.id, title: holder.title } }
      : tab;
  };
  return {
    ...viewing,
    ...(viewing.tabs ? { tabs: viewing.tabs.map(mark) } : {}),
    ...(viewing.page
      ? {
          page: {
            ...viewing.page,
            ...(viewing.page.tabs ? { tabs: viewing.page.tabs.map(mark) } : {}),
          },
        }
      : {}),
  };
}

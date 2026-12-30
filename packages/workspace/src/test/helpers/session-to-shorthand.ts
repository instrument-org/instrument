import type { Result } from "neverthrow";

import type { Session } from "../../schemas/session";
import type { SessionMessage } from "../../schemas/session/message";

import { isToolPart } from "../../lib/is-tool-part";
import { type SessionMessagePart } from "../../schemas/session/message-part";

export function sessionToShorthand(
  sessionResult: Result<Session.WithMessagesAndParts, unknown>,
): string {
  if (sessionResult.isErr()) {
    return `<session-error>${JSON.stringify(sessionResult.error)}</session-error>`;
  }

  const session = sessionResult.value;
  const messageCount = ` count="${session.messages.length}"`;
  const title = ` title="${session.title}"`;
  const messages = session.messages.map(messageToShorthand);

  return `<session${title}${messageCount}>\n${indent(messages.join("\n"))}\n</session>`;
}

/** A chat change's value: a schedule as its JSON. */
function changeValue(value: unknown): string {
  return typeof value === "object" && value !== null
    ? JSON.stringify(value)
    : String(value);
}

function indent(text: string, level = 1): string {
  const spaces = "  ".repeat(level);
  return text
    .split("\n")
    .map((line) => (line ? `${spaces}${line}` : line))
    .join("\n");
}

function messagePartToShorthand(part: SessionMessagePart.Type): string {
  if (isToolPart(part)) {
    const toolName = ` tool="${part.type.replace("tool-", "")}"`;
    const state = ` state="${part.state}"`;
    const callId = ` callId="${part.toolCallId}"`;

    let content = "";

    switch (part.state) {
      case "input-available":
      case "input-streaming": {
        if (part.input !== undefined) {
          content = `\n${indent("<input>")}\n${indent(JSON.stringify(part.input, null, 2), 2)}\n${indent("</input>")}\n`;
        }

        break;
      }
      case "output-available": {
        // Tool outputs are intentionally generic in this snapshot serializer.
        // oxlint-disable-next-line typescript/no-unsafe-assignment -- tool outputs are generic in this snapshot serializer
        const output =
          part.type === "tool-generate_image" && part.output.state === "success"
            ? {
                ...part.output,
                sourceImages: undefined,
              }
            : part.output;
        content += `\n${indent("<input>")}\n${indent(JSON.stringify(part.input, null, 2), 2)}\n${indent("</input>")}`;
        content += `\n${indent("<output>")}\n${indent(
          JSON.stringify(
            output,
            // oxlint-disable-next-line typescript/no-unsafe-return -- a JSON.stringify replacer passes values through
            (key, value) => (key === "modifiedAt" ? undefined : value),
            2,
          ),
          2,
        )}\n${indent("</output>")}\n`;

        break;
      }
      case "output-error": {
        content += `\n${indent("<input>")}\n${indent(JSON.stringify(part.input || "none", null, 2), 2)}\n${indent("</input>")}`;
        content += `\n${indent(`<error>${part.errorText}</error>`)}\n`;

        break;
      }
      // No default
    }

    return `<tool${toolName}${state}${callId}>${content}</tool>`;
  }

  switch (part.type) {
    case "data-scheduledRun": {
      return `<data-scheduledRun by="${part.data.by}" />`;
    }
    case "data-pageTakeover": {
      return `<data-pageTakeover ${part.data.stage}="${part.data.tab}" />`;
    }
    case "data-adminAskOpen": {
      return `<data-adminAskOpen commands="${part.data.commands.join(", ")}" />`;
    }
    case "data-closedCards": {
      return `<data-closedCards for="${part.data.cards.map((card) => `${card.for} ${card.target}`).join(", ")}" />`;
    }
    case "data-openQuestions": {
      return `<data-openQuestions questions="${part.data.questions.map(({ question }) => question).join(", ")}" />`;
    }
    case "data-permissionAnswer": {
      return `<data-permissionAnswer ${part.data.kind}="${part.data.target}" answer="${part.data.answer}" />`;
    }
    case "data-printAnswer": {
      return `<data-printAnswer file="${part.data.file}" result="${part.data.result}" />`;
    }
    case "data-questionAnswer": {
      const answer = part.data.answer.replies
        .map((reply) =>
          "skipped" in reply ? "skipped" : reply.picked.join(", "),
        )
        .join(" | ");
      return `<data-questionAnswer question="${part.data.questions.join(" | ")}" answer="${answer}" />`;
    }
    case "data-jobEvent": {
      return `<data-jobEvent events="${part.data.events.map((event) => `${event.id}:${event.status}`).join(",")}" />`;
    }
    case "data-videoEvent": {
      return `<data-videoEvent videos="${part.data.videos.map((video) => `${video.path}:${video.status}`).join(",")}" />`;
    }
    case "data-signedIn": {
      return `<data-signedIn waitedFor="${part.data.waitedFor}" />`;
    }
    case "data-actions": {
      return `<data-actions rows="${part.data.rows.map((row) => `${row.minutes}m:${row.kind}x${row.count}`).join(",")}" />`;
    }
    case "data-appEvent": {
      return `<data-appEvent events="${part.data.events.map((event) => `${event.slug}:${event.event}`).join(",")}" />`;
    }
    case "data-asks": {
      return `<data-asks count="${part.data.asks.length}" />`;
    }
    case "data-folderChanges": {
      const foldersList = part.data.removed
        .map((folder) => `<folder path="${folder.path}" />`)
        .join("\n");
      return `<data-folderChanges>\n${indent(foldersList)}\n</data-folderChanges>`;
    }
    case "data-attachments": {
      const filesList = part.data.files
        .map((file) => {
          const filename = ` filename="${file.filename}"`;
          const mimeType = ` mimeType="${file.mimeType}"`;
          const size = ` size="${file.size}"`;
          return `<file${filename}${mimeType}${size} />`;
        })
        .join("\n");
      return `<data-attachments>\n${indent(filesList)}\n</data-attachments>`;
    }
    case "data-backgroundProcesses": {
      const describe = (
        processes: { command: string; id: string }[],
        tag: string,
      ) =>
        processes
          .map(({ command, id }) => `<${tag} id="${id}">${command}</${tag}>`)
          .join("\n");
      const entries = [
        describe(part.data.running, "running"),
        describe(part.data.elsewhere ?? [], "elsewhere"),
        describe(part.data.ended, "ended"),
      ]
        .filter(Boolean)
        .join("\n");
      return `<data-backgroundProcesses>\n${indent(entries)}\n</data-backgroundProcesses>`;
    }
    case "data-browserStatus": {
      return `<data-browserStatus status="${part.data.status}" />`;
    }
    case "data-chatContext": {
      return `<data-chatContext>${part.data.chats.map((chat) => chat.title).join(",")}</data-chatContext>`;
    }
    case "data-workspaceInstructions": {
      return `<data-workspaceInstructions>${part.data.instructions ?? ""}</data-workspaceInstructions>`;
    }
    case "data-project": {
      return `<data-project>${part.data.project?.name ?? ""}</data-project>`;
    }
    case "data-projects": {
      return `<data-projects>${part.data.names.join(",")}</data-projects>`;
    }
    case "data-schedule": {
      return `<data-schedule>${part.data.schedule?.name ?? ""}</data-schedule>`;
    }
    case "data-folderSkills": {
      return `<data-folderSkills>${part.data.skills.map((skill) => skill.name).join(",")}</data-folderSkills>`;
    }
    case "data-contextRollover": {
      const retained = ` retainedUserMessages="${part.data.retainedUserMessages}"`;
      const dropped = ` droppedMessages="${part.data.droppedMessages}"`;
      return `<data-contextRollover${retained}${dropped} />`;
    }
    case "data-toolResultsCleared": {
      return `<data-toolResultsCleared through="${part.data.through}" results="${part.data.results}" />`;
    }
    case "data-dateChange": {
      return `<data-dateChange date="${part.data.date}" />`;
    }
    case "data-diskSpace": {
      const disks = part.data.disks
        .map((disk) => `${disk.folder}:${disk.low ? "low" : "ok"}`)
        .join(" ");
      return `<data-diskSpace disks="${disks}" />`;
    }
    case "data-environmentChange": {
      const facts = Object.entries(part.data)
        .map(([fact, value]) => `${fact}="${value}"`)
        .join(" ");
      return `<data-environmentChange ${facts} />`;
    }
    case "data-fileChanges": {
      const files = part.data.files
        .map((file) => `${file.filePath} (${file.status})`)
        .join(", ");
      return `<data-fileChanges>${files}</data-fileChanges>`;
    }
    case "data-branchedFrom": {
      return `<data-branchedFrom chat="${part.data.chat}">${part.data.title}</data-branchedFrom>`;
    }
    case "data-startedFromChat": {
      return `<data-startedFromChat chat="${part.data.chat}">${part.data.title}</data-startedFromChat>`;
    }
    case "data-openedByApp": {
      return "<data-openedByApp />";
    }
    case "data-fromChat": {
      return `<data-fromChat kind="${part.data.kind}">${part.data.text}</data-fromChat>`;
    }
    case "data-intent": {
      return `<data-intent>${part.data.text}</data-intent>`;
    }
    case "data-maxSteps": {
      return `<data-maxSteps maxStepCount="${part.data.maxStepCount}" />`;
    }
    case "data-memory": {
      return `<data-memory>${part.data.memories.map((memory) => memory.name).join(",")}</data-memory>`;
    }
    case "data-movedFrom": {
      return `<data-movedFrom computer="${part.data.computer}" standing="${part.data.standing}" />`;
    }
    case "data-messageGap": {
      return `<data-messageGap minutes="${part.data.minutes}" />`;
    }
    case "data-checklistTicks": {
      return `<data-checklistTicks>${part.data.items.map(({ checked, item }) => `${checked ? "x" : " "} ${item}`).join(",")}</data-checklistTicks>`;
    }
    case "data-modelAnswered": {
      return `<data-modelAnswered model="${part.data.modelId}" />`;
    }
    case "data-modelChange": {
      return `<data-modelChange from="${part.data.from.modelId}" to="${part.data.to.modelId}" />`;
    }
    case "data-outputLimit": {
      return `<data-outputLimit continuations="${part.data.continuations}" />`;
    }
    case "data-chatChanges": {
      const changes = part.data.changes
        .map(
          (item) =>
            `${item.chat}:${item.field}:${changeValue(item.before)}>${changeValue(item.after)}`,
        )
        .join(",");
      return `<chat-changes changes="${changes}" />`;
    }
    case "data-bookmarkChanges": {
      const changes = part.data.changes
        .map(
          ({ after, before }) => `${before?.title ?? ""}>${after?.title ?? ""}`,
        )
        .join(",");
      return `<bookmark-changes changes="${changes}" />`;
    }
    case "data-settingChanges": {
      const changes = part.data.changes
        .map((item) => `${item.id}:${item.before.value}>${item.after.value}`)
        .join(",");
      return `<setting-changes changes="${changes}" />`;
    }
    case "data-setupChanges": {
      const changes = part.data.changes
        .map((item) => `${item.change}:${item.kind}:${item.name}`)
        .join(",");
      return `<setup-changes changes="${changes}" />`;
    }
    case "data-setupNews": {
      const changes = part.data.changes
        .map((item) => `${item.change}:${item.kind}:${item.name}`)
        .join(",");
      return `<setup-news changes="${changes}" />`;
    }
    case "data-summarizing": {
      return "<data-summarizing />";
    }
    case "data-stepFacts": {
      return `<data-stepFacts step="${part.data.step}" />`;
    }
    case "data-listAnswer": {
      return `<data-listAnswer list="${part.data.list.title}" />`;
    }
    case "data-suggestions": {
      return `<data-suggestions${part.data.picked === undefined ? "" : ` picked="${String(part.data.picked)}"`}>${part.data.lines.join(",")}</data-suggestions>`;
    }
    case "data-linkedTabs": {
      return `<data-linkedTabs tabs="${String(part.data.tabs.length)}" />`;
    }
    case "data-fileVersions": {
      return `<data-fileVersions files="${String(part.data.files.length)}" />`;
    }
    case "data-replyQuestion": {
      return `<data-replyQuestion>${part.data.question}</data-replyQuestion>`;
    }
    case "data-workSummary": {
      return `<data-workSummary>${part.data.words}</data-workSummary>`;
    }
    case "data-messageAction": {
      return `<data-messageAction action="${part.data.action}" cards="${part.data.messages.map(({ card }) => `${card.partId}:${String(card.fence)}`).join(",")}" />`;
    }
    case "data-messageSend": {
      return `<data-messageSend card="${part.data.card.partId}:${String(part.data.card.fence)}" />`;
    }
    case "data-guideStep": {
      return `<data-guideStep step="${part.data.step}" />`;
    }
    case "data-skillMentions": {
      return `<data-skillMentions>${part.data.names.join(",")}</data-skillMentions>`;
    }
    case "data-projectMentions": {
      return `<data-projectMentions>${part.data.projects.map((one) => one.name).join(",")}</data-projectMentions>`;
    }
    case "data-ratingCard": {
      return `<data-ratingCard${part.data.outcome ? ` outcome="${part.data.outcome}"` : ""} />`;
    }
    case "data-requestFailure": {
      return `<data-requestFailure />`;
    }
    case "data-requestNote": {
      return `<data-requestNote kind="${part.data.kind}" />`;
    }
    case "data-taskEvent": {
      const events = part.data.events
        .map((event) => `${event.sessionId}:${event.status}`)
        .join(",");
      return `<data-taskEvent>${events}</data-taskEvent>`;
    }
    case "data-unknown": {
      return `<data-unknown originalType="${part.data.originalType}" />`;
    }
    case "data-turnEndLayout": {
      return `<data-turnEndLayout sides="${part.data.sides.map((side) => side.tabs.map((tab) => (tab.isThisChat ? "@" : tab.id)).join(" ")).join(" | ")}" />`;
    }
    case "data-groupLayout": {
      return `<data-groupLayout sides="${part.data.sides.map((side) => side.tabs.map((tab) => (tab.isThisChat ? "@" : tab.id)).join(" ")).join(" | ")}" />`;
    }
    case "data-layoutChanges": {
      return `<data-layoutChanges>${part.data.changes.map((one) => one.change).join(",")}</data-layoutChanges>`;
    }
    case "data-viewContext": {
      return `<data-viewContext screen="${part.data.screen}"${part.data.folder ? ` folder="${part.data.folder.display}"` : ""}${part.data.page ? ` page="${part.data.page.url}"` : ""} />`;
    }
    case "file": {
      const filename = part.filename ? ` filename="${part.filename}"` : "";
      const mediaType = ` mediaType="${part.mediaType}"`;
      return `<file${filename}${mediaType}>${part.url}</file>`;
    }
    case "reasoning": {
      const state = ` state="${part.state ?? "unknown"}"`;
      return `<reasoning${state}>${part.text}</reasoning>`;
    }
    case "source-document": {
      const filename = part.filename ? ` filename="${part.filename}"` : "";
      const mediaType = ` mediaType="${part.mediaType}"`;
      return `<source-document${filename}${mediaType}>${part.title}</source-document>`;
    }
    case "source-url": {
      const title = part.title ? ` title="${part.title}"` : "";
      return `<source-url${title}>${part.url}</source-url>`;
    }
    case "step-start": {
      const stepCount = ` step="${part.metadata.stepCount}"`;
      return `<step-start${stepCount} />`;
    }
    case "text": {
      const state = part.state ? ` state="${part.state}"` : "";
      return `<text${state}>${part.text}</text>`;
    }
    default: {
      const unknownPart: never = part;
      return `<unknown-part type="${(unknownPart as { type: string }).type}" />`;
    }
  }
}

function messageToShorthand(message: SessionMessage.WithParts): string {
  const parts = message.parts.map(messagePartToShorthand);

  switch (message.role) {
    case "assistant": {
      const error = message.metadata.error
        ? ` errorKind="${message.metadata.error.kind}" errorMessage="${message.metadata.error.message}"`
        : "";
      const finishReason = ` finishReason="${message.metadata.finishReason}"`;
      const usage = message.metadata.usage;
      const tokens = usage ? ` tokens="${usage.totalTokens || 0}"` : "";
      const modelId = ` model="${message.metadata.modelId}"`;
      const provider = ` provider="${message.metadata.providerId}"`;
      const base = `assistant${finishReason}${tokens}${modelId}${provider}${error}`;

      return parts.length > 0
        ? `<${base}>\n${indent(parts.join("\n"))}\n</assistant>`
        : `<${base} />`;
    }
    case "session-context": {
      return `<session-context ${message.metadata.agentName} realRole="${message.metadata.realRole}" />`;
    }
    case "system": {
      return parts.length > 0
        ? `<system>\n${indent(parts.join("\n"))}\n</system>`
        : `<system />`;
    }
    case "user": {
      return parts.length > 0
        ? `<user>\n${indent(parts.join("\n"))}\n</user>`
        : `<user />`;
    }
    default: {
      const unknownMessage: never = message;
      return `<unknown-message role="${(unknownMessage as { role: string }).role}" />`;
    }
  }
}

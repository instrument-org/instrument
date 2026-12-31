import { type SessionMessage } from "../../schemas/session/message";
import { type SessionMessagePart } from "../../schemas/session/message-part";
import { type TranscriptPart } from "./transcript-message";

/**
 * Whether a message opens a turn: the person wrote or sent something, or the
 * chat wrote to its task. A user message with none of that is a wake, the app
 * telling the agent what happened.
 */
export function opensTurn(message: {
  parts: readonly (SessionMessagePart.Type | TranscriptPart)[];
  role: SessionMessage.WithParts["role"];
}): boolean {
  if (message.role !== "user") {
    return false;
  }
  return message.parts.some((part) => {
    switch (part.type) {
      case "text": {
        return part.text.trim() !== "";
      }
      case "data-asks":
      case "data-fromChat": {
        return true;
      }
      case "data-attachments": {
        return (
          part.data.files.length > 0 || (part.data.folders?.length ?? 0) > 0
        );
      }
      case "data-viewContext": {
        return (part.data.attached?.length ?? 0) > 0;
      }
      case "data-actions":
      case "data-adminAskOpen":
      case "data-appEvent":
      case "data-backgroundProcesses":
      case "data-bookmarkChanges":
      case "data-branchedFrom":
      case "data-browserStatus":
      case "data-chatChanges":
      case "data-chatContext":
      case "data-checklistTicks":
      case "data-closedCards":
      case "data-contextRollover":
      case "data-dateChange":
      case "data-diskSpace":
      case "data-environmentChange":
      case "data-fileChanges":
      case "data-fileVersions":
      case "data-folderChanges":
      case "data-folderSkills":
      case "data-groupLayout":
      case "data-guideStep":
      case "data-intent":
      case "data-jobEvent":
      case "data-layoutChanges":
      case "data-linkedTabs":
      case "data-listAnswer":
      case "data-maxSteps":
      case "data-memory":
      case "data-messageAction":
      case "data-messageGap":
      case "data-messageSend":
      case "data-modelAnswered":
      case "data-modelChange":
      case "data-movedFrom":
      case "data-openQuestions":
      case "data-openedByApp":
      case "data-outputLimit":
      case "data-pageTakeover":
      case "data-permissionAnswer":
      case "data-printAnswer":
      case "data-project":
      case "data-projectMentions":
      case "data-projects":
      case "data-questionAnswer":
      case "data-ratingCard":
      case "data-replyQuestion":
      case "data-requestFailure":
      case "data-requestNote":
      case "data-schedule":
      case "data-scheduledRun":
      case "data-settingChanges":
      case "data-setupChanges":
      case "data-setupNews":
      case "data-signedIn":
      case "data-skillMentions":
      case "data-startedFromChat":
      case "data-stepFacts":
      case "data-suggestions":
      case "data-summarizing":
      case "data-taskEvent":
      case "data-toolResultsCleared":
      case "data-turnEndLayout":
      case "data-unknown":
      case "data-videoEvent":
      case "data-workSummary":
      case "data-workspaceInstructions":
      case "file":
      case "reasoning":
      case "source-document":
      case "source-url":
      case "step":
      case "step-start":
      case "tool-ask_permission":
      case "tool-bash":
      case "tool-choose":
      case "tool-connect_app":
      case "tool-edit_file":
      case "tool-generate_image":
      case "tool-generate_video":
      case "tool-load_skill":
      case "tool-offer_feedback":
      case "tool-pick_files":
      case "tool-read_file":
      case "tool-send_to_user":
      case "tool-unavailable":
      case "tool-web_fetch":
      case "tool-web_search":
      case "tool-write_file":
      default: {
        return false;
      }
    }
  });
}

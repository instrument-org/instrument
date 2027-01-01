import { type SessionMessage } from "../schemas/session/message";

/**
 * What the user typed, and nothing else.
 *
 * Deliberately blind to attachments. Anything naming a message's files or
 * folders has to say so itself, at its own call site, so a helper this generic
 * can never be the route by which a folder's location reaches the model
 * without the check on whether the agent may reach it.
 */
export function textForMessage(message: SessionMessage.WithParts) {
  return message.parts
    .flatMap((part) => {
      switch (part.type) {
        case "text": {
          return [part.text];
        }
        case "data-actions":
        case "data-adminAskOpen":
        case "data-appEvent":
        case "data-asks":
        case "data-attachments":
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
        case "data-fromChat":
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
        case "data-viewContext":
        case "data-workSummary":
        case "data-workspaceInstructions":
        case "file":
        case "reasoning":
        case "source-document":
        case "source-url":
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
          return [];
        }
      }
    })
    .join("\n");
}

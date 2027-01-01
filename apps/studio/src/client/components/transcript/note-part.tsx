import {
  type ChatId,
  dataPartVisibility,
  isAddressableChatFilePath,
  isTaskNoteShown,
  type SessionMessagePart,
} from "@instrument-org/workspace/client";
import { type ReactNode } from "react";

export { dataPartVisibility };

import { FilePathsGrid } from "../agent-files-block";
import { ChatChangesNote } from "../chat-changes-note";
import { BookmarkChangesNote } from "../bookmark-changes-note";
import { SettingChangesNote } from "../setting-changes-note";
import { FolderChangesNote } from "../folder-changes-note";
import { PermissionAnswerNote } from "../permission-asks";
import { PrintAnswerNote } from "../print-ask-card";
import { StartedFromLine } from "./started-from-line";
import { ScheduledRunNote } from "../scheduled-run-note";
import { ScheduleStoppedLine } from "../schedule-stopped-line";
import { SetupChangesNote } from "../setup-changes-note";
import { TaskEventNote } from "../task-event-note";
import { VideoOutcomeNote } from "../video-outcome-note";
import { SentAsksNote } from "../window/ask-pills";

/**
 * The note a row of the transcript draws for a part `turnsOf` kept. With the
 * chat it is in, a changes card can mark itself undone.
 */
export function renderDataPart(
  part: SessionMessagePart.DataPart,
  chatId?: ChatId,
): ReactNode {
  if (dataPartVisibility(part) !== "always") {
    return null;
  }
  const card = chatId && {
    chatId,
    messageId: part.metadata.messageId,
    partId: part.metadata.id,
    sessionId: part.metadata.sessionId,
  };
  switch (part.type) {
    case "data-permissionAnswer": {
      return <PermissionAnswerNote data={part.data} key={part.metadata.id} />;
    }
    case "data-printAnswer": {
      return <PrintAnswerNote data={part.data} key={part.metadata.id} />;
    }
    case "data-asks": {
      return <SentAsksNote data={part.data} key={part.metadata.id} />;
    }
    case "data-folderChanges": {
      return <FolderChangesNote data={part.data} key={part.metadata.id} />;
    }
    case "data-fileChanges": {
      // Only the `output/` folder tasks wrote deliverables to when this part
      // was live. The watcher behind it reported everything a turn touched,
      // and the overwhelming majority of that is `work/`: the scripts the
      // agent wrote to make the deliverable, not the deliverable. Showing
      // those is what made the card worth deleting in the first place.
      //
      // A deleted file has nothing to show.
      const paths = part.data.files
        .filter(
          (file) =>
            file.status !== "deleted" &&
            file.filePath.startsWith("output/") &&
            isAddressableChatFilePath(file.filePath),
        )
        .map((file) => file.filePath);

      return paths.length === 0 ? null : (
        <FilePathsGrid key={part.metadata.id} paths={[...new Set(paths)]} />
      );
    }
    case "data-chatChanges": {
      if (part.data.by === "person" && chatId) {
        return (
          <ScheduleStoppedLine
            chatId={chatId}
            data={part.data}
            isLast={false}
            key={part.metadata.id}
          />
        );
      }
      return (
        <ChatChangesNote
          changes={part.data.changes}
          key={part.metadata.id}
          {...(card && { card })}
          {...(part.data.undone && { undone: true })}
        />
      );
    }
    case "data-bookmarkChanges": {
      return (
        <BookmarkChangesNote
          changes={part.data.changes}
          key={part.metadata.id}
          {...(card && { card })}
          {...(part.data.undone && { undone: true })}
        />
      );
    }
    case "data-settingChanges": {
      return (
        <SettingChangesNote
          changes={part.data.changes}
          device={part.data.device}
          key={part.metadata.id}
          {...(card && { card })}
          {...(part.data.undone && {
            left: part.data.undone.left,
            undone: true,
          })}
        />
      );
    }
    case "data-setupChanges": {
      return (
        <SetupChangesNote
          changes={part.data.changes}
          key={part.metadata.id}
          {...(card && { card })}
          {...(part.data.undone && { undone: true })}
          {...(part.data.memoryUndone && { memoryUndone: true })}
        />
      );
    }
    case "data-scheduledRun": {
      return (
        <ScheduledRunNote
          data={part.data}
          key={part.metadata.id}
          ranAt={part.metadata.createdAt.getTime()}
        />
      );
    }
    case "data-startedFromChat": {
      return <StartedFromLine key={part.metadata.id} part={part} />;
    }
    case "data-taskEvent": {
      return isTaskNoteShown(part.data) ? (
        <TaskEventNote data={part.data} key={part.metadata.id} />
      ) : null;
    }
    case "data-videoEvent": {
      return <VideoOutcomeNote data={part.data} key={part.metadata.id} />;
    }
    case "data-actions":
    case "data-adminAskOpen":
    case "data-appEvent":
    case "data-attachments":
    case "data-backgroundProcesses":
    case "data-branchedFrom":
    case "data-browserStatus":
    case "data-chatContext":
    case "data-checklistTicks":
    case "data-closedCards":
    case "data-contextRollover":
    case "data-dateChange":
    case "data-diskSpace":
    case "data-environmentChange":
    case "data-fileVersions":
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
    case "data-project":
    case "data-projectMentions":
    case "data-projects":
    case "data-questionAnswer":
    case "data-ratingCard":
    case "data-replyQuestion":
    case "data-requestFailure":
    case "data-requestNote":
    case "data-schedule":
    case "data-setupNews":
    case "data-signedIn":
    case "data-skillMentions":
    case "data-stepFacts":
    case "data-suggestions":
    case "data-summarizing":
    case "data-toolResultsCleared":
    case "data-turnEndLayout":
    case "data-unknown":
    case "data-viewContext":
    case "data-workSummary":
    case "data-workspaceInstructions": {
      return null;
    }
  }
}

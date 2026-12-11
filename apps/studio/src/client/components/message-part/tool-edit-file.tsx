import {
  isHandoffNotesPath,
  type SessionMessagePart,
} from "@instrument-org/workspace/client";

import { FileToolCard } from "./file-tool-card";
import { StepSentence } from "./step-sentence";
import { stripPatchHeader } from "./tool-call-utils";
import { ToolCardEmpty } from "./tool-card";

type EditFilePart = Extract<
  SessionMessagePart.ToolPart,
  { type: "tool-edit_file" }
>;

export function ToolEditFile({ part }: { part: EditFilePart }) {
  const filePath =
    part.state === "output-available"
      ? part.output.filePath
      : (part.input?.filePath ?? "");

  if (!filePath) {
    return (
      <ToolCardEmpty message="The file being edited has not arrived yet." />
    );
  }

  if (isHandoffNotesPath(filePath)) {
    return (
      <StepSentence>
        Saved a summary of the chat so far, so it can keep going.
      </StepSentence>
    );
  }

  const isDone = part.state === "output-available";

  // When done show the diff, while streaming show the replacement string being
  // written.
  let content: string;
  let language: string | undefined;

  if (isDone && part.output.diff) {
    content = stripPatchHeader(part.output.diff);
    language = "diff";
  } else {
    content = part.input?.newString ?? "";
  }

  return (
    <FileToolCard
      content={content}
      filePath={filePath}
      language={language}
      modifiedAt={isDone ? part.output.modifiedAt : undefined}
    />
  );
}

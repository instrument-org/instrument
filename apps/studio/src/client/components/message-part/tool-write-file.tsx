import {
  isHandoffNotesPath,
  type SessionMessagePart,
} from "@instrument-org/workspace/client";

import { FileToolCard } from "./file-tool-card";
import { StepSentence } from "./step-sentence";
import { ToolCardEmpty } from "./tool-card";

type WriteFilePart = Extract<
  SessionMessagePart.ToolPart,
  { type: "tool-write_file" }
>;

export function ToolWriteFile({ part }: { part: WriteFilePart }) {
  const filePath =
    part.state === "output-available"
      ? part.output.filePath
      : (part.input?.filePath ?? "");

  const content = part.input?.content ?? "";
  const modifiedAt =
    part.state === "output-available" ? part.output.modifiedAt : undefined;

  if (!filePath) {
    return (
      <ToolCardEmpty message="The file being written has not arrived yet." />
    );
  }

  if (isHandoffNotesPath(filePath)) {
    return (
      <StepSentence>
        Saved a summary of the chat so far, so it can keep going.
      </StepSentence>
    );
  }

  return (
    <FileToolCard
      content={content}
      filePath={filePath}
      modifiedAt={modifiedAt}
    />
  );
}

import { type SessionMessagePart } from "@instrument-org/workspace/client";
import { FilmSlateIcon } from "@phosphor-icons/react/FilmSlate";

import { filenameFromFilePath } from "../../lib/path-utils";
import {
  ToolCard,
  ToolCardEmpty,
  ToolCardHeader,
  ToolCardSection,
} from "./tool-card";
import { PromptText } from "./prompt-text";

/**
 * A video call's card in its opened step: what was asked for and of which
 * model, or why it was turned away. A call that was taken draws its video's
 * space in place of this step (`video-space.tsx`).
 */
export function ToolGenerateVideo({
  part,
}: {
  part: Extract<SessionMessagePart.ToolPart, { type: "tool-generate_video" }>;
}) {
  if (!part.input) {
    return <ToolCardEmpty message="The prompt has not arrived yet." />;
  }
  const output = part.state === "output-available" ? part.output : undefined;
  if (output?.state === "failure") {
    return (
      <ToolCard>
        <ToolCardSection collapsedHeight={256}>
          <p className="text-sm text-muted-foreground">{output.errorMessage}</p>
        </ToolCardSection>
      </ToolCard>
    );
  }
  const facts = output
    ? [
        output.videoModel.name,
        `${output.settings.duration.toString()} seconds`,
        output.settings.resolution,
        output.settings.aspectRatio,
      ].filter((fact) => fact !== undefined)
    : [];
  return (
    <ToolCard>
      <ToolCardHeader className="flex items-center gap-2">
        <FilmSlateIcon className="size-3 shrink-0 text-muted-foreground" />
        <span className="truncate text-xs font-medium text-muted-foreground">
          {filenameFromFilePath(output?.filePath ?? part.input.filePath ?? "")}
        </span>
      </ToolCardHeader>
      <ToolCardSection collapsedHeight={128}>
        {facts.length > 0 && (
          <div className="mb-2 flex flex-wrap gap-1">
            {facts.map((fact) => (
              <span
                className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-foreground/80"
                key={fact}
              >
                {fact}
              </span>
            ))}
          </div>
        )}
        <PromptText prompt={part.input.prompt ?? ""} />
      </ToolCardSection>
    </ToolCard>
  );
}

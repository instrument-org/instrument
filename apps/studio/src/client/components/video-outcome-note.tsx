import {
  type SessionMessageDataPart,
  videoOutcomeLine,
} from "@instrument-org/workspace/client";
import { FilmSlateIcon } from "@phosphor-icons/react/FilmSlate";

import { RowLine } from "./transcript/activity-row";

/**
 * The line over the reply a finished video woke the chat for: that it was
 * made, and with which model, or that it couldn’t be, one for each.
 */
export function VideoOutcomeNote({
  data: { videos },
}: {
  data: SessionMessageDataPart.VideoEventDataPart;
}) {
  return (
    <div className="flex flex-col">
      {videos.map((video) => (
        <RowLine
          key={video.id}
          label={videoOutcomeLine(video)}
          mark={<FilmSlateIcon className="size-4 text-muted-foreground" />}
        />
      ))}
    </div>
  );
}

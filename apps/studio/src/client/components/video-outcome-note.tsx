import {
  type SessionMessageDataPart,
  videoOutcomeLine,
} from "@instrument-org/workspace/client";
import { FilmSlateIcon } from "@phosphor-icons/react/FilmSlate";

import { RowLine } from "./transcript/activity-row";

/**
 * What came of the videos a note tells the chat of, a line for each. A
 * transcript's turns draw a video that was made as the clip itself, and pass
 * only the ones that weren't.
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

import { eventIterator } from "@orpc/server";
import { z } from "zod";

import {
  VideoInTheMakingSchema,
  videosInTheMaking,
} from "../../../lib/chat/video-jobs";
import { ChatIdSchema } from "../../../schemas/chat-id";
import { base } from "../../base";
import { liveRead, where } from "../../live-read";
import { publisher } from "../../publisher";

/** The videos this computer asked for in a chat and has not told it of yet, oldest first. */
export const liveVideosInTheMaking = base
  .input(z.object({ id: ChatIdSchema }))
  .output(eventIterator(VideoInTheMakingSchema.array()))
  .handler(async function* ({ input: { id }, signal }) {
    yield* liveRead({
      changes: [
        where(
          publisher.subscribe("videoJobs.changed", { signal }),
          (event) => event.id === id,
        ),
      ],
      read: () => videosInTheMaking(id),
    });
  });

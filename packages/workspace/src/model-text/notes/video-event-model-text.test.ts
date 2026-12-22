import { describe, expect, it } from "vitest";

import { StoreId } from "../../schemas/store-id";
import { videoEventModelNote } from "./video-event-model-text";

const video = {
  id: StoreId.newPartId(),
  model: { connection: "Grok", name: "Grok Imagine Video 1.5" },
  path: "clip.mp4",
};

// The words the model reads, kept so a change to them shows in review.
describe("videoEventModelNote", () => {
  it("hands over what was made and says what was not", () => {
    expect(
      videoEventModelNote({
        videos: [
          {
            ...video,
            askedPath: "clip.mp4",
            path: "clip-2.mp4",
            status: "made",
          },
          { ...video, reason: "The prompt was blocked.", status: "failed" },
          { ...video, status: "unknown" },
        ],
      }),
    ).toMatchInlineSnapshot(`
      "
      <instrument-system-note>
      Videos this chat asked for have finished:
      - \`clip-2.mp4\` is made, with Grok Imagine Video 1.5 on Grok. It could not be saved as \`clip.mp4\`, where something else was by then or you may no longer write.
      - \`clip.mp4\` was not made with Grok Imagine Video 1.5 on Grok: The prompt was blocked.
      - \`clip.mp4\`: the app closed as Grok Imagine Video 1.5 on Grok was being asked for it, so it may or may not have been started and charged for, and there is no file to get.
      Nobody typed anything; this note is why you are awake. Hand each finished file to the user in your reply, with one short line naming the video, and go on with anything that waited for it. The chat shows the model's name under the video, so leave it out. Tell the user plainly what went wrong and link [Video model](instrument://settings/video-model) when another model might make it. Do not ask for a video again unless they say to: every try can cost them.
      </instrument-system-note>"
    `);
  });
});

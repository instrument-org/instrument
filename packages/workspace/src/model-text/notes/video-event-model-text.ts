import { type SessionMessageDataPart } from "../../schemas/session/message-data-part";
import { VIDEO_MODEL_SETTING_LINK } from "../context/environment-model-text";
import { systemNote } from "./system-note";

/**
 * The note a chat is woken with when videos it asked for finish: where each
 * file is, or why there is none.
 */
export function videoEventModelNote({
  videos,
}: SessionMessageDataPart.VideoEventDataPart): string {
  const made = videos.some(({ status }) => status === "made");
  const unmade = videos.some(({ status }) => status !== "made");
  return systemNote`
    ${videos.length === 1 ? "A video this chat asked for has finished:" : "Videos this chat asked for have finished:"}
    ${videos.map((video) => `- ${whatCameOf(video)}`).join("\n")}
    ${[
      "Nobody typed anything; this note is why you are awake.",
      made &&
        "Hand each finished file to the user in your reply, with one short line naming the video, and go on with anything that waited for it. The chat shows the model's name under the video, so leave it out.",
      unmade &&
        `Tell the user plainly what went wrong and link ${VIDEO_MODEL_SETTING_LINK} when another model might make it. Do not ask for a video again unless they say to: every try can cost them.`,
    ]
      .filter((line) => typeof line === "string")
      .join(" ")}
  `;
}

function whatCameOf({
  askedPath,
  model,
  path,
  reason,
  status,
}: SessionMessageDataPart.VideoOutcome): string {
  const by = `${model.name} on ${model.connection}`;
  switch (status) {
    case "failed": {
      return `\`${path}\` was not made with ${by}: ${reason ?? "it gave no reason."}`;
    }
    case "made": {
      return `\`${path}\` is made, with ${by}.${askedPath === undefined ? "" : ` It could not be saved as \`${askedPath}\`, where something else was by then or you may no longer write.`}`;
    }
    case "unknown": {
      return `\`${path}\`: the app closed as ${by} was being asked for it, so it may or may not have been started and charged for, and there is no file to get.`;
    }
  }
}

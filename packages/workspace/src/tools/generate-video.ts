import { resolveVideoSettings } from "@instrument-org/ai-gateway";
import ms from "ms";
import { err, ok } from "neverthrow";
import path from "node:path";
import { dedent } from "radashi";
import { z } from "zod";

import { TOOL_EXPLANATION_PARAM_NAME } from "../constants";
import { defineCapability } from "../lib/capabilities/define";
import { modelTool } from "../lib/capabilities/tool";
import { sessionRole } from "../lib/chat/children";
import { waitForConnection } from "../lib/chat/sign-in-wake";
import { askForVideo } from "../lib/chat/video-jobs";
import { type ExecuteError, executeError } from "../lib/execute-error";
import { normalizePath } from "../lib/normalize-path";
import { sanitizeFilename } from "../lib/sanitize-filename";
import { prepareSourceImage } from "../lib/prepare-source-image";
import { measureImage } from "../lib/render-image";
import {
  selectedModelWords,
  selectVideoModel,
} from "../lib/select-media-model";
import { isMissing, sessionToolFs, type ToolFs } from "../lib/tool-fs";
import { getWorkspaceConfig } from "../lib/workspace-config";
import {
  ADD_PROVIDER_LINK,
  VIDEO_MODEL_SETTING_LINK,
} from "../model-text/context/environment-model-text";
import { type ChatId } from "../schemas/chat-id";
import { type StoreId } from "../schemas/store-id";
import { type WorkspaceServices } from "../lib/workspace-services";

const INPUT_PARAMS = {
  aspectRatio: "aspectRatio",
  duration: "duration",
  filePath: "filePath",
  prompt: "prompt",
  resolution: "resolution",
  startImage: "startImage",
} as const;

const InputSchema = z.object({
  [INPUT_PARAMS.filePath]: z.string().meta({
    description: `Path with filename but WITHOUT extension, relative to your work folder (e.g. ./launch/opening-shot) or the full path in a folder you may write to; .mp4 is added. A file already at that path is kept, and the video is saved beside it under a number. Generate after ${TOOL_EXPLANATION_PARAM_NAME}.`,
  }),
  [INPUT_PARAMS.prompt]: z.string().meta({
    description:
      "Detailed description of the video to generate: what happens in it, the camera, the light, and any speech, music or effects.",
  }),
  [INPUT_PARAMS.aspectRatio]: z.string().optional().meta({
    description:
      "Width to height, as 16:9 or 9:16. Leave it unset for a wide video, or for the shape of the starting picture.",
  }),
  [INPUT_PARAMS.duration]: z.number().optional().meta({
    description:
      "Length in seconds. Leave it unset for about 6. A longer video costs the user more.",
  }),
  [INPUT_PARAMS.resolution]: z.string().optional().meta({
    description:
      "As 720p. Leave it unset for 720p. A higher one costs the user more.",
  }),
  [INPUT_PARAMS.startImage]: z.string().optional().meta({
    description:
      "A picture the video starts from, as a path relative to your work folder or the full path of an image in one of the user's folders.",
  }),
});

const OutputSchema = z.discriminatedUnion("state", [
  z.object({
    /** Asked for by one of the chat's tasks, whose chat hears of it in its place. */
    byTask: z.boolean().optional(),
    // Where the file goes once it is made, as the file tools name one.
    filePath: z.string(),
    // The settings it was asked for with, and which of the call's the model
    // does not take as asked.
    ignored: z.array(z.string()),
    settings: z.object({
      aspectRatio: z.string().optional(),
      duration: z.number(),
      resolution: z.string().optional(),
    }),
    state: z.literal("started"),
    videoModel: z.object({ connection: z.string(), name: z.string() }),
  }),
  z.object({
    errorMessage: z.string(),
    // `no-video-model`: nothing connected makes videos. `api-call`: the
    // provider turned the request away, or never answered it.
    errorType: z.enum(["api-call", "no-video-model", "provider-limitation"]),
    // The request may have reached the provider, which charges for it.
    mayHaveStarted: z.boolean().optional(),
    state: z.literal("failure"),
    // The video model Settings names, as the person knows it. Absent where
    // none is set.
    videoModel: z
      .object({ connection: z.string(), name: z.string() })
      .optional(),
  }),
]);

type Output = z.output<typeof OutputSchema>;

const generateVideoCapability = defineCapability({
  input: InputSchema,
  name: "videos.generate",
  summary: "Makes a video with an AI video model and saves it.",
  surfaces: {
    tool: {
      description: dedent`
        Makes a short video with an AI video model. It is made in the background: the call returns once the provider has taken the request, and the finished file reaches the chat by itself some minutes later.

        Use it when the user wants a video of something that has to look real or imagined: a scene, a shot, a photo brought to life. Make motion that is exact with code instead: a chart or diagram that animates, an animated explainer, titles, a screen recording cut or captioned, clips joined or trimmed, a slideshow.

        The user pays for every video, on their own subscription or key. Make one per call and only as many as they asked for, and never ask again for one that failed or came out wrong unless they say so.

        To bring a picture to life, pass it in ${INPUT_PARAMS.startImage}. A look nobody has seen yet is cheaper to settle as a picture first, which then goes in ${INPUT_PARAMS.startImage}.

        The lengths, shapes and resolutions the selected video model takes are in your system information, or in the latest note that changed them.
      `,
      execute: ({ chatId, input, partId, sessionId, signal }, services) =>
        startVideo({ chatId, input, partId, services, sessionId, signal }),
      name: "generate_video",
      output: OutputSchema,
      readOnly: false,
      // Well past what a provider gets to take the request, so the call has its
      // answer to give unless the work before the request is what is slow.
      timeoutMs: () => ms("5 minutes"),
      toModelOutput: ({ output }) =>
        output.state === "started"
          ? { type: "text", value: startedForModel(output) }
          : { type: "error-text", value: failureForModel(output) },
    },
  },
});

export const GenerateVideo = modelTool(generateVideoCapability);

async function startVideo({
  chatId,
  input,
  partId,
  services,
  sessionId,
  signal,
}: {
  chatId: ChatId;
  input: z.output<typeof InputSchema> & { explanation?: string };
  partId: StoreId.Part;
  services: WorkspaceServices;
  sessionId: StoreId.Session;
  signal: AbortSignal;
}) {
  const files = await sessionToolFs({ chatId, partId, sessionId, signal });
  const typed = files.resolve(input.filePath);
  if (typed.isErr()) {
    return err(typed.error);
  }
  // Strip an extension if mistakenly provided. The name is one every system
  // stores, so none is refused once the video is paid for.
  const { dir, name: typedName } = path.posix.parse(typed.value);
  const name = sanitizeFilename(typedName);
  // A folder the rules keep closed refuses here, before the video is paid
  // for, with the note that says what to ask for.
  try {
    await files.fs.mkdir(dir, { recursive: true });
  } catch (error) {
    return files.failure(error, dir);
  }
  const resolved = path.posix.join(dir, `${name}.mp4`);
  const shown = normalizePath(files.shown(resolved));

  const selected = await selectVideoModel(getWorkspaceConfig());
  if (selected.isErr()) {
    const unmade = selected.error;
    if (unmade.type === "workspace-no-media-provider-error") {
      waitForConnection("video", { chatId, sessionId });
      return ok<Output>({
        errorMessage: "No AI provider that makes videos is connected.",
        errorType: "no-video-model",
        state: "failure",
      });
    }
    return ok<Output>({
      errorMessage: unmade.message,
      errorType: "provider-limitation",
      state: "failure",
      videoModel: unmade.model,
    });
  }
  const { model } = selected.value;
  const videoModel = selectedModelWords(selected.value);

  let picture: Picture | undefined;
  if (input.startImage !== undefined) {
    if (!model.params.startImage) {
      return ok<Output>({
        errorMessage: `${model.name} makes videos from words only and can’t start from a picture.`,
        errorType: "provider-limitation",
        state: "failure",
        videoModel,
      });
    }
    const read = await readPicture(files, input.startImage, signal);
    if ("error" in read) {
      return err(read.error);
    }
    picture = read;
  }

  const { ignored, settings } = resolveVideoSettings({
    asked: {
      aspectRatio: input.aspectRatio,
      duration: input.duration,
      resolution: input.resolution,
    },
    params: model.params,
    ...(picture && { startImage: picture.size }),
  });

  // Stopped before anything was asked for. After this the call's own signal
  // is left out: a request cut off halfway may still be charged for, so it
  // is always seen through and its video always followed.
  if (signal.aborted) {
    return executeError("The video was stopped before it was asked for.");
  }
  const asked = await askForVideo(
    {
      id: partId,
      job: {
        chatId,
        label: input.explanation?.trim() || path.posix.basename(shown),
        path: { resolved, shown },
        sessionId,
      },
      request: {
        prompt: input.prompt,
        settings,
        ...(picture && {
          startImage: {
            data: picture.bytes,
            mediaType: picture.mediaType,
            size: picture.size,
          },
        }),
      },
      selected: selected.value,
    },
    services,
  );
  if (asked.isErr()) {
    const { message, status } = asked.error;
    return ok<Output>({
      errorMessage: message,
      errorType: "api-call",
      // Only a refusal says it took nothing. No answer, one that can't be
      // read, or trouble on the provider's side leaves that open.
      ...((status === undefined || status < 400 || status >= 500) && {
        mayHaveStarted: true,
      }),
      state: "failure",
      videoModel,
    });
  }
  return ok<Output>({
    ...(sessionRole(chatId, sessionId) === "task" && { byTask: true }),
    filePath: shown,
    ignored,
    settings,
    state: "started",
    videoModel,
  });
}

interface Picture {
  bytes: Uint8Array;
  mediaType: string;
  size: { height: number; width: number };
}

/** The picture a video starts from, read as the file tools read one and made ready to send. */
async function readPicture(
  files: ToolFs,
  typed: string,
  signal: AbortSignal,
): Promise<{ error: ExecuteError } | Picture> {
  const resolved = files.resolve(typed);
  if (resolved.isErr()) {
    return { error: resolved.error };
  }
  const source = await files.existing(resolved.value);
  const displayPath = files.shown(source);
  let bytes: Uint8Array;
  try {
    bytes = await files.fs.readFileBuffer(source);
  } catch (error) {
    const refused = isMissing(error)
      ? executeError(`Starting picture not found: ${displayPath}`)
      : await files.failure(error, source);
    return { error: refused.error };
  }
  const prepared = await prepareSourceImage({
    bytes: Buffer.from(bytes),
    displayPath,
    signal,
  });
  const size = prepared.isOk() ? measureImage(prepared.value) : undefined;
  if (prepared.isErr() || !size) {
    return {
      error: executeError(
        prepared.isErr()
          ? prepared.error
          : `Starting picture ${displayPath} is not readable as an image.`,
      ).error,
    };
  }
  return {
    bytes: prepared.value,
    mediaType: size.mediaType ?? "image/png",
    size,
  };
}

/** What the agent is told of a video on its way, so it neither waits for it nor asks twice. */
function startedForModel({
  byTask,
  filePath,
  ignored,
  settings,
  videoModel,
}: Extract<Output, { state: "started" }>): string {
  const how = [
    `${settings.duration.toString()} seconds`,
    settings.aspectRatio,
    settings.resolution,
  ]
    .filter((each) => each !== undefined)
    .join(", ");
  return [
    `${videoModel.name} on ${videoModel.connection} is making the video (${how}). It is not made yet. It will be saved to ${filePath}, usually within a few minutes.`,
    ignored.length > 0 &&
      `The model does not take what you asked for ${ignored.join(" and ")}, so it uses what is given above.`,
    byTask === true
      ? "The chat that started this task is woken with the file when it is ready, so do not wait for it: finish what else you were given and say in your result that the video is being made and where it will be."
      : "You are woken with the file when it is ready, so do not wait for it, check on it or link it yet. Tell the user in a line that it is being made and that they can keep chatting, and go on with anything else they asked for.",
  ]
    .filter((line) => typeof line === "string")
    .join("\n");
}

/**
 * What the agent is told of a video that was not started. With nothing
 * connected, a card under its reply offers a sign-in, and the session is
 * woken once something that makes videos is connected.
 */
function failureForModel({
  errorMessage,
  errorType,
  mayHaveStarted,
  videoModel,
}: Extract<Output, { state: "failure" }>): string {
  if (errorType === "no-video-model") {
    return `No AI video model is connected. A card under your reply lets the user sign in to Grok with their own paid Grok or X subscription, and you are woken to make the video once they do. Say in a sentence or two that you need a video model, that they can sign in to Grok below if they pay for it, or ${ADD_PROVIDER_LINK} such as Google or OpenRouter. In the same reply, offer the nearest thing you can make with what is connected: a simple animation made with code, or a still picture if an image model is set. The card stays where it is, so once they turn it down or move on, the video is settled.`;
  }
  return [
    errorType === "api-call" && videoModel
      ? `${videoModel.connection} did not take the video: ${errorMessage}`
      : errorMessage,
    videoModel &&
      `The video model is ${videoModel.name} on ${videoModel.connection}, which the user picks at ${VIDEO_MODEL_SETTING_LINK}.`,
    mayHaveStarted === true &&
      "The provider may have taken the request and charged for it all the same. Say so.",
    "Tell the user plainly what went wrong, and link that setting when another model might make it. Do not ask for the video again unless they say to: every try can cost them.",
  ]
    .filter((line) => typeof line === "string")
    .join("\n");
}

import {
  APP_NAME,
  OUR_MODELS,
  OUR_PROVIDER_CONFIG,
  type PlanRefusal,
} from "@instrument-org/shared";
import {
  type ChooseQuestion,
  RelativePathSchema,
  StoreId,
  type VideoInTheMaking,
} from "@instrument-org/workspace/client";

import { call, type DataPart, type ToolCall, type ToolOutput } from "./script";

// A fixed mtime. Nothing here writes a file, so it is only ever the version
// stamp the asset URL a card builds depends on, and a fixed one means a
// scenario reads the same every time it is built.
const MODIFIED_AT = 1_718_198_400_000;

const OUR_PROVIDER = {
  displayName: "Instrument",
  id: OUR_PROVIDER_CONFIG.id,
  type: OUR_PROVIDER_CONFIG.type,
};

const NO_USAGE = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };

/**
 * Questions put to the user on a card, and the answer that came back: one
 * question with bare `choices`, or a card of `questions`.
 */
export function chose({
  answer,
  explanation,
  ...asked
}: {
  answer: ToolOutput<"tool-choose">;
  explanation?: string;
} & (
  | { choices: string[]; question: string }
  | { questions: ChooseQuestion[] }
)): ToolCall {
  return call({
    input: {
      explanation,
      questions:
        "questions" in asked
          ? asked.questions
          : [
              {
                choices: asked.choices.map((label) => ({ label })),
                header: "",
                question: asked.question,
              },
            ],
    },
    output: answer,
    type: "tool-choose",
  });
}

export function edited({
  explanation,
  filePath,
  newString,
  oldString,
  streamedPath,
}: {
  explanation?: string;
  filePath: string;
  newString: string;
  oldString: string;
  /** Half a path, for watching the chip a row draws fill itself in. */
  streamedPath?: string;
}): ToolCall {
  return call({
    input: { explanation, filePath, newString, oldString },
    output: {
      // The shape `createTwoFilesPatch` writes, preamble included, because the
      // card strips that preamble before drawing. A bare pair of +/- lines is
      // not what the tool returns, and a card fed one drew nothing at all.
      diff: [
        `Index: ${filePath}`,
        "===================================================================",
        `--- ${filePath}`,
        `+++ ${filePath}`,
        "@@ -1,1 +1,1 @@",
        `-${oldString}`,
        `+${newString}`,
      ].join("\n"),
      filePath,
      modifiedAt: MODIFIED_AT,
    },
    streamed: streamedPath
      ? { explanation, filePath: streamedPath }
      : undefined,
    type: "tool-edit_file",
  });
}

export function fetched({
  explanation,
  streamedUrl,
  text,
  url,
}: {
  explanation?: string;
  /** Half a URL, for watching the source link a row draws fill itself in. */
  streamedUrl?: string;
  text: string;
  url: string;
}): ToolCall {
  return call({
    input: { explanation, url },
    output: {
      contentType: "text/html",
      format: "markdown",
      state: "success",
      text,
      truncated: false,
      url,
    },
    streamed: streamedUrl ? { explanation, url: streamedUrl } : undefined,
    type: "tool-web_fetch",
  });
}

export function generated({
  explanation,
  filePath,
  prompt,
  quality,
  sourceImages = [],
}: {
  explanation?: string;
  filePath: string;
  prompt: string;
  quality?: string;
  sourceImages?: string[];
}): ToolCall {
  return call({
    input: { explanation, filePath, prompt, quality, sourceImages },
    output: {
      appliedParameters: quality === undefined ? undefined : { quality },
      images: [
        {
          filePath: RelativePathSchema.parse(`${filePath}.png`),
          height: 1024,
          modifiedAt: MODIFIED_AT,
          sizeBytes: 245_760,
          width: 1024,
        },
      ],
      modelId: OUR_MODELS.image.id,
      provider: OUR_PROVIDER,
      quality: "low",
      sourceImages: sourceImages.map((path) => ({
        filePath: RelativePathSchema.parse(path),
        modifiedAt: MODIFIED_AT,
      })),
      state: "success",
      usage: NO_USAGE,
    },
    type: "tool-generate_image",
  });
}

/**
 * A call that reached the tool and got a refusal from it, rather than throwing.
 *
 * The row this draws says the agent tried and could not, which is a different
 * thing from the tool breaking: nothing connected makes images, and no
 * Instrument account is signed in.
 */
export function imageUnavailable({
  explanation,
  filePath,
  prompt,
}: {
  explanation?: string;
  filePath: string;
  prompt: string;
}): ToolCall {
  return call({
    input: { explanation, filePath, prompt },
    output: {
      errorMessage: `Making images needs a free ${APP_NAME} account.`,
      errorType: "no-image-model",
      state: "failure",
    },
    type: "tool-generate_image",
  });
}

/**
 * A call Instrument turned away for the account's plan: its usage spent
 * until `resetsAt`, or no plan that covers images.
 */
export function imageRefused({
  explanation,
  filePath,
  prompt,
  refusal,
}: {
  explanation?: string;
  filePath: string;
  prompt: string;
  refusal: PlanRefusal;
}): ToolCall {
  return call({
    input: { explanation, filePath, prompt },
    output: {
      errorMessage:
        refusal.code === "usage-limit-exceeded"
          ? `Your ${APP_NAME} usage has run out for now.`
          : `Your ${APP_NAME} account needs a plan to make images.`,
      errorType: "refused",
      refusal,
      state: "failure",
    },
    type: "tool-generate_image",
  });
}

const VIDEO_MODEL = { connection: "Grok", name: "Grok Imagine Video 1.5" };

/** A video asked for, which the provider took and makes in the background. */
export function askedForVideo({
  aspectRatio = "16:9",
  explanation,
  filePath,
  id,
  prompt,
}: VideoAsk & { aspectRatio?: string }): ToolCall {
  return call(
    {
      input: { explanation, filePath, prompt },
      output: {
        filePath: `${filePath}.mp4`,
        ignored: [],
        settings: { aspectRatio, duration: 6, resolution: "720p" },
        state: "started",
        videoModel: VIDEO_MODEL,
      },
      type: "tool-generate_video",
    },
    id,
  );
}

interface VideoAsk {
  explanation: string;
  filePath: string;
  /** The call's part, which the job and what comes of it go by. */
  id: StoreId.Part;
  prompt: string;
}

/** A video whose call was stopped before the provider had answered it. */
export function videoCallCutOff({
  explanation,
  filePath,
  id,
  prompt,
}: VideoAsk): ToolCall {
  return call(
    {
      error: "The user stopped this.",
      input: { explanation, filePath, prompt },
      type: "tool-generate_video",
    },
    id,
  );
}

/** A video as this computer has it while it is being made. */
export function videoJob({
  explanation,
  id,
}: VideoAsk): Omit<VideoInTheMaking, "startedAt"> {
  return { id, label: explanation, model: VIDEO_MODEL };
}

/** A video nothing connected makes. */
export function videoUnavailable({
  explanation,
  filePath,
  prompt,
}: {
  explanation: string;
  filePath: string;
  prompt: string;
}): ToolCall {
  return call({
    input: { explanation, filePath, prompt },
    output: {
      errorMessage: "No AI provider that makes videos is connected.",
      errorType: "no-video-model",
      state: "failure",
    },
    type: "tool-generate_video",
  });
}

/** The note videos that finished wake the chat with. */
export function videoEvent(
  ...outcomes: ({ id: StoreId.Part; path: string } & (
    | { reason: string; status: "failed" }
    | { status: "made" | "unknown" }
  ))[]
): DataPart {
  return {
    data: {
      videos: outcomes.map((outcome) => ({ ...outcome, model: VIDEO_MODEL })),
    },
    type: "data-videoEvent",
  };
}

export function loadedSkill({
  content,
  explanation,
  name,
  streamedName,
}: {
  /** The document itself, for a case that is about how a skill is drawn. */
  content?: string;
  explanation?: string;
  name: string;
  /** Half a name, for the row drawn before the skill is known. */
  streamedName?: string;
}): ToolCall {
  return call({
    input: { explanation, name },
    output: {
      content:
        content ?? `# ${name}\n\nWhat this skill is for and how to use it.`,
      contentTruncated: false,
      files: ["scripts/run.py"],
      name,
      origin: "workspace",
      skillDir: `/Users/casey/Documents/Instrument/Skills/${name}`,
      skillName: name,
      state: "success",
      truncated: false,
    },
    streamed: streamedName ? { explanation, name: streamedName } : undefined,
    type: "tool-load_skill",
  });
}

export function ran({
  command,
  explanation,
  output = "",
}: {
  command: string;
  explanation?: string;
  output?: string;
}): ToolCall {
  return call({
    input: { command, explanation },
    output: {
      command,
      commands: [command.split(" ")[0] ?? command],
      durationMs: 120,
      exitCode: 0,
      omittedBytes: 0,
      output,
    },
    type: "tool-bash",
  });
}

/** A command the shell moved to the background, still going as the call returned. */
export function ranInBackground({
  command,
  explanation,
  processId,
}: {
  command: string;
  explanation?: string;
  processId: string;
}): ToolCall {
  return call({
    input: { command, explanation },
    output: {
      backgrounded: true,
      command,
      commands: [command.split(" ")[0] ?? command],
      durationMs: 120,
      omittedBytes: 0,
      output: "",
      processId,
    },
    type: "tool-bash",
  });
}

/** A command that ran and came back non-zero, which is not a tool failure. */
export function ranAndFailed({
  command,
  explanation,
  output,
}: {
  command: string;
  explanation?: string;
  output: string;
}): ToolCall {
  return call({
    input: { command, explanation },
    output: {
      command,
      commands: [command.split(" ")[0] ?? command],
      durationMs: 90,
      exitCode: 1,
      omittedBytes: 0,
      output,
    },
    type: "tool-bash",
  });
}

export function read({
  content = "region,revenue\nnorth,48200\nsouth,51150",
  explanation,
  filePath,
  streamedPath,
}: {
  content?: string;
  explanation?: string;
  filePath: string;
  /** Half a path, for watching the chip a row draws fill itself in. */
  streamedPath?: string;
}): ToolCall {
  return call({
    input: { explanation, filePath },
    output: fileContents(filePath, content),
    streamed: streamedPath
      ? { explanation, filePath: streamedPath }
      : undefined,
    type: "tool-read_file",
  });
}

/** A read of a picture, which the model is shown and the card can draw. */
export function readImage({
  explanation,
  filePath,
}: {
  explanation?: string;
  filePath: string;
}): ToolCall {
  return call({
    input: { explanation, filePath },
    output: {
      base64Data: "",
      filePath,
      height: 600,
      mimeType: "image/png",
      modifiedAt: MODIFIED_AT,
      state: "image",
      viewHeight: 600,
      viewWidth: 1000,
      width: 1000,
    },
    type: "tool-read_file",
  });
}

/** A read of something that is not there, which draws as a failed row. */
export function readMissing({
  explanation,
  filePath,
}: {
  explanation?: string;
  filePath: string;
}): ToolCall {
  return call({
    input: { explanation, filePath },
    output: { filePath, state: "does-not-exist", suggestions: [] },
    type: "tool-read_file",
  });
}

export function searched({
  explanation,
  query,
  results,
}: {
  explanation?: string;
  query: string;
  /** What it found, in place of the stand-in sources below. */
  results?: { title: string; url: string }[];
}): ToolCall {
  return call({
    input: { explanation, query },
    output: {
      results: {
        kind: "excerpts",
        // A real host apiece, and enough of them to fill the summary chip's
        // stack. The chip draws one favicon per distinct hostname, so sources
        // sharing a domain collapse to a single icon; a reserved domain draws
        // the favicon service's placeholder, which is the one icon that never
        // looks like the site it stands for. Between them that is the whole of
        // what the row's favicons do -- a request apiece, each landing when it
        // answers -- so a scenario that keeps them is a scenario the treatment
        // can be watched in.
        sources: results?.map((result) => ({
          ...result,
          text: `What ${result.title} says.`,
        })) ?? [
          {
            text: "Legends belong outside the plot area when the series count is small.",
            title: "Color legend",
            url: "https://observablehq.com/@d3/color-legend",
          },
          {
            publishedDate: "2026-02-11",
            text: "A stacked bar chart answers a different question from a grouped one, and the two are not interchangeable.",
            title: "Stacked shapes",
            url: "https://d3js.org/d3-shape/stack",
          },
          {
            text: "An axis that does not start at zero is honest only when the baseline is labeled.",
            title: "Misleading graph",
            url: "https://en.wikipedia.org/wiki/Misleading_graph",
          },
          {
            publishedDate: "2026-01-04",
            text: "Color alone cannot carry a distinction, which puts a ceiling on how many series one categorical palette can separate.",
            title: "Use of color",
            url: "https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html",
          },
          {
            text: "A gridline is there to be measured against, which means it belongs behind the data and below it in contrast.",
            title: "Styling axes",
            url: "https://www.chartjs.org/docs/latest/axes/styling.html",
          },
        ],
      },
      state: "success",
    },
    type: "tool-web_search",
  });
}

/** The other search backend: prose written by a search model, not excerpts. */
export function searchedForSummary({
  explanation,
  query,
  text,
}: {
  explanation?: string;
  query: string;
  text: string;
}): ToolCall {
  return call({
    input: { explanation, query },
    output: {
      results: {
        kind: "summary",
        modelId: OUR_MODELS.text.id,
        provider: OUR_PROVIDER,
        sources: [
          {
            title: "Color legend",
            url: "https://observablehq.com/@d3/color-legend",
          },
        ],
        text,
        usage: { inputTokens: 50, outputTokens: 80, totalTokens: 130 },
      },
      state: "success",
    },
    type: "tool-web_search",
  });
}

/** Nothing is configured to search, which the tool says rather than throws. */
export function searchUnavailable({
  explanation,
  query,
}: {
  explanation?: string;
  query: string;
}): ToolCall {
  return call({
    input: { explanation, query },
    output: {
      errorMessage: "No web search backend is available.",
      errorType: "no-search-backend",
      state: "failure",
    },
    type: "tool-web_search",
  });
}

/** A call the runtime could not complete: the row that says the tool broke. */
export function threw({
  error,
  explanation,
  filePath,
}: {
  error: string;
  explanation?: string;
  filePath: string;
}): ToolCall {
  return call({
    error,
    input: { content: "", explanation, filePath },
    type: "tool-write_file",
  });
}

export function wrote({
  content,
  explanation,
  filePath,
  streamedPath,
}: {
  content: string;
  explanation?: string;
  filePath: string;
  /** Half a path, for watching the chip a row draws fill itself in. */
  streamedPath?: string;
}): ToolCall {
  return call({
    input: { content, explanation, filePath },
    output: { content, filePath, isNewFile: true, modifiedAt: MODIFIED_AT },
    streamed: streamedPath
      ? { content: "", explanation, filePath: streamedPath }
      : undefined,
    type: "tool-write_file",
  });
}

function fileContents(
  filePath: string,
  content: string,
): ToolOutput<"tool-read_file"> {
  const lines = content.split("\n").length;
  return {
    content,
    displayedLines: lines,
    filePath,
    hasMoreLines: false,
    modifiedAt: MODIFIED_AT,
    offset: 1,
    state: "exists",
    totalLines: lines,
    truncatedByBytes: false,
  };
}

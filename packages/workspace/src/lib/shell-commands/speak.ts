import {
  DEFAULT_SPEECH_VOICE,
  SPEECH_SAMPLE_RATE,
  speechVoice,
  type SpeechVoiceId,
} from "@instrument-org/shared/speech";
import { type CommandContext, defineCommand } from "just-bash";
import nodePath from "node:path";
import { Readable } from "node:stream";

import {
  readingProgress,
  SPEAK_COMMAND,
  SPEAK_NOT_ENGLISH,
  SPEAK_USAGE,
  speechDownloaded,
  speechDownloading,
  speechNotDownloaded,
  voicesList,
} from "../../model-text/commands/speak-command";
import { type ChatId } from "../../schemas/chat-id";
import { FFMPEG_PATH } from "../ffmpeg";
import { speechDownload, SpeechDownloadError } from "../speech/download";
import {
  createSpeechEngine,
  DEFAULT_SPEECH_SEED,
  DEFAULT_SPEECH_TEMPERATURE,
  type SpeechEngine,
  speakPiece,
} from "../speech/engine";
import { speechModelDir } from "../speech/files";
import { workspacePlaces } from "../workspace-places";
import { hostPathOf } from "../workspace-fs-layout";
// oxlint-disable-next-line studio/native-command-helper -- ffmpeg is fed the speech as it is made, never the command's own stdin
import { execShim } from "./exec-shim";
import { currentShellOutputSink } from "./output-sink";
import {
  type Delivery,
  isInAnotherAlphabet,
  numberBetween,
  PACE_RANGE,
  type Passage,
  passagesOfScript,
  passagesOfText,
  SEED_RANGE,
  SpeakUsageError,
  VARIATION_RANGE,
  voiceNamed,
} from "./speak-script";
import { resolveCommandContext, subprocessStdin } from "./utils";

/** How ffmpeg writes each kind of file. */
const ENCODINGS: Partial<Record<string, readonly string[]>> = {
  ".mp3": ["-c:a", "libmp3lame", "-q:a", "3", "-f", "mp3"],
  ".wav": ["-c:a", "pcm_s16le", "-f", "wav"],
};

const PROGRESS_EVERY_MS = 15_000;

const VALUED = [
  "--as",
  "--file",
  "--out",
  "--pace",
  "--script",
  "--seed",
  "--variation",
  "--voice",
] as const;
type Option = (typeof VALUED)[number];
const isOption = (name: string): name is Option =>
  VALUED.some((option) => option === name);

let engine: SpeechEngine | undefined;

/**
 * Speech from text, made by the app's own voice model and written by the
 * bundled ffmpeg. The text is read and the file named through the shell's own
 * filesystem, so what the chat may not read or write is refused here as
 * anywhere.
 */
export function createSpeakCommand(chatId: ChatId) {
  return defineCommand(SPEAK_COMMAND.name, async (args, ctx) => {
    if (args.length === 0 && !subprocessStdin(ctx.stdin)) {
      return { exitCode: 2, stderr: "", stdout: SPEAK_USAGE };
    }
    if (["--help", "-h", "help"].includes(args[0] ?? "")) {
      return { exitCode: 0, stderr: "", stdout: SPEAK_USAGE };
    }
    if (args.length === 1 && args[0] === "voices") {
      return { exitCode: 0, stderr: "", stdout: `${voicesList()}\n` };
    }
    try {
      const line = await speak(chatId, ctx, args);
      return { exitCode: 0, stderr: "", stdout: `${line}\n` };
    } catch (error) {
      ctx.signal?.throwIfAborted();
      const message = error instanceof Error ? error.message : String(error);
      return {
        exitCode: error instanceof SpeakUsageError ? 2 : 1,
        stderr: `speak: ${message}\n`,
        stdout: "",
      };
    }
  });
}

function parseArgs(args: readonly string[]) {
  const given = new Map<Option, string[]>();
  const words: string[] = [];
  for (let at = 0; at < args.length; at++) {
    const arg = args[at] ?? "";
    const [name = "", inline] = arg.split(/=(.*)/s, 2);
    if (isOption(name)) {
      const value = inline ?? args[++at];
      if (value === undefined) {
        throw new SpeakUsageError(`${name} needs a value`);
      }
      given.set(name, [...(given.get(name) ?? []), value]);
    } else if (/^--?\p{L}/u.test(arg)) {
      throw new SpeakUsageError(`unknown option ${arg}`);
    } else {
      words.push(arg);
    }
  }
  return {
    all: (name: Option) => given.get(name) ?? [],
    one: (name: Option) => given.get(name)?.at(-1),
    words: words.join(" "),
  };
}

type Args = ReturnType<typeof parseArgs>;

function deliveryOf({ one }: Args): Delivery {
  const voice = one("--voice");
  const pace = one("--pace");
  const seed = one("--seed");
  const variation = one("--variation");
  return {
    pace: pace === undefined ? 0 : numberBetween("--pace", pace, PACE_RANGE),
    seed:
      seed === undefined
        ? DEFAULT_SPEECH_SEED
        : numberBetween("--seed", seed, SEED_RANGE, { isWhole: true }),
    temperature:
      variation === undefined
        ? DEFAULT_SPEECH_TEMPERATURE
        : numberBetween("--variation", variation, VARIATION_RANGE),
    voice: voice === undefined ? DEFAULT_SPEECH_VOICE : voiceNamed(voice),
  };
}

function castOf({ all }: Args): Map<string, SpeechVoiceId> {
  return new Map(
    all("--as").map((pair) => {
      const [, name, voice] = /^\s*([^=]+?)\s*=\s*(.+)$/.exec(pair) ?? [];
      if (name === undefined || voice === undefined) {
        throw new SpeakUsageError(`--as takes <Name>=<voice>, not ${pair}`);
      }
      return [name.toLowerCase(), voiceNamed(voice)];
    }),
  );
}

async function readPassages(
  ctx: CommandContext,
  options: Args,
): Promise<Passage[]> {
  const file = options.one("--file");
  const script = options.one("--script");
  const words = options.words === "-" ? "" : options.words;
  if ([file, script, words || undefined].filter(Boolean).length > 1) {
    throw new SpeakUsageError("takes one of: text, --file or --script");
  }
  const named = script ?? file;
  let text = words;
  if (named !== undefined && named !== "-") {
    const at = ctx.fs.resolvePath(ctx.cwd, named);
    if (!(await ctx.fs.exists(at))) {
      throw new Error(`${named}: no such file`);
    }
    text = await ctx.fs.readFile(at);
  } else if (!words) {
    text = subprocessStdin(ctx.stdin)?.toString("utf8") ?? "";
  }
  if (isInAnotherAlphabet(text)) {
    throw new Error(SPEAK_NOT_ENGLISH);
  }
  const how = deliveryOf(options);
  const passages =
    script === undefined
      ? passagesOfText(text, how)
      : passagesOfScript(text, how, castOf(options));
  if (!passages.some((passage) => passage.text !== "")) {
    throw new SpeakUsageError("there are no words to say");
  }
  return passages;
}

async function speak(chatId: ChatId, ctx: CommandContext, args: string[]) {
  const options = parseArgs(args);
  const out = options.one("--out");
  if (out === undefined) {
    throw new SpeakUsageError("name the file to write with --out");
  }
  const target = ctx.fs.resolvePath(ctx.cwd, out);
  const { base, dir, ext } = nodePath.posix.parse(target);
  const encoding = ENCODINGS[ext.toLowerCase()];
  if (!encoding) {
    throw new SpeakUsageError(
      `--out takes a .wav or .mp3 file, not ${out}; ffmpeg converts a .wav to anything else`,
    );
  }
  const passages = await readPassages(ctx, options);
  const downloaded = await getVoices(passages, ctx.signal);

  await ctx.fs.mkdir(dir, { recursive: true });
  const isReplacing = await ctx.fs.exists(target);
  // Written beside it and moved into place once whole. Making it here is what
  // asks whether the chat may write in the folder.
  const partial = nodePath.posix.join(dir, `.${base}.partial${ext}`);
  await ctx.fs.writeFile(partial, "");
  let seconds: number;
  try {
    seconds = await write({ chatId, ctx, encoding, partial, passages });
    await ctx.fs.mv(partial, target);
  } catch (error) {
    await ctx.fs.rm(partial, { force: true });
    throw error;
  }
  const voices = [...new Set(passages.map(({ how }) => how.voice))].map(
    (id) => speechVoice(id)?.name ?? id,
  );
  return `${downloaded}✓ ${out}  ${clock(seconds)}, ${voices.join(", ")}${isReplacing ? ` (replaced the ${base} that was there)` : ""}`;
}

/**
 * Waits for the model and the passages' voices, which a computer downloads
 * once. Answers the line that says it did, or nothing where they were here.
 */
async function getVoices(
  passages: readonly Passage[],
  signal: AbortSignal | undefined,
): Promise<string> {
  const sink = currentShellOutputSink();
  let told = -1;
  let megabytes = 0;
  await speechDownload(workspacePlaces().runtimeDir)
    .get([...new Set(passages.map(({ how }) => how.voice))], {
      onProgress: ({ received, total }) => {
        megabytes = Math.max(1, Math.round(total / 1e6));
        const tenths = Math.floor((received / total) * 10);
        if (tenths > told) {
          const line = speechDownloading(told === -1 ? 0 : tenths, megabytes);
          told = tenths;
          void sink?.(`${line}\n`);
        }
      },
      signal,
    })
    .catch((error: unknown) => {
      signal?.throwIfAborted();
      const why = error instanceof Error ? error.message : String(error);
      throw new Error(
        speechNotDownloaded(
          why,
          error instanceof SpeechDownloadError ? error.needsMb : undefined,
        ),
      );
    });
  return megabytes > 0 ? `${speechDownloaded(megabytes)}\n` : "";
}

/** Makes the speech and hands it to ffmpeg as it is made; how many seconds it came to. */
async function write({
  chatId,
  ctx,
  encoding,
  partial,
  passages,
}: {
  chatId: ChatId;
  ctx: CommandContext;
  encoding: readonly string[];
  partial: string;
  passages: readonly Passage[];
}) {
  const voices = (engine ??= createSpeechEngine({
    modelDir: speechModelDir(workspacePlaces().runtimeDir),
    workerPath: workspacePlaces().speechWorkerPath,
  }));
  const sink = currentShellOutputSink();
  let failure: unknown;
  let samples = 0;
  let toldAt = Date.now();
  async function* sound() {
    try {
      for (const [index, { how, pause, text }] of passages.entries()) {
        const parts = text
          ? speakPiece(voices, { pause, text }, how, ctx.signal)
          : [new Int16Array(Math.round(pause * SPEECH_SAMPLE_RATE))];
        for await (const part of parts) {
          samples += part.length;
          yield Buffer.from(part.buffer, part.byteOffset, part.byteLength);
        }
        if (sink && Date.now() - toldAt > PROGRESS_EVERY_MS) {
          toldAt = Date.now();
          const length = clock(samples / SPEECH_SAMPLE_RATE);
          void sink(`${readingProgress(index + 1, passages.length, length)}\n`);
        }
      }
    } catch (error) {
      // Ends the sound rather than breaking ffmpeg's input, which would hide
      // why behind an error of its own.
      failure = error;
    }
  }
  const { env, hostCwd } = resolveCommandContext(chatId, ctx);
  const result = await execShim(
    FFMPEG_PATH,
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-f",
      "s16le",
      "-ar",
      `${SPEECH_SAMPLE_RATE}`,
      "-ac",
      "1",
      "-i",
      "pipe:0",
      ...encoding,
      hostPathOf(partial),
    ],
    {
      cancelSignal: ctx.signal,
      cwd: hostCwd,
      env: { ...workspacePlaces().nodeExecEnv, ...env },
      input: Readable.from(sound(), { objectMode: false }),
    },
  );
  ctx.signal?.throwIfAborted();
  if (failure) {
    throw failure instanceof Error ? failure : new Error("no speech was made");
  }
  if (result.exitCode !== 0) {
    throw new Error(
      `the file could not be written${result.stderr ? `:\n${result.stderr.trim()}` : ""}`,
    );
  }
  return samples / SPEECH_SAMPLE_RATE;
}

/** Seconds as `1:07`, or `1:02:03` past an hour. */
function clock(seconds: number) {
  const whole = Math.round(seconds);
  const parts = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60];
  const shown = parts[0] ? parts : parts.slice(1);
  return [...shown, whole % 60]
    .map((part, index) =>
      index === 0 ? `${part}` : `${part}`.padStart(2, "0"),
    )
    .join(":");
}

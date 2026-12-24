import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";

import { type ReplayFrame } from "./prompt";
import { SESSION_CWD, transcriptPath } from "./resume-record";

/** The entry of a Claude Code transcript a process goes on from. */
export interface TranscriptEntry {
  /** The entry's uuid. */
  at: string;
  claudeSessionId: string;
}

/**
 * Writes `frames`, history of ours, as a Claude Code transcript for a process
 * to resume, on their own or `onto` an entry of a transcript Claude Code
 * wrote, and returns the last entry. The program takes assistant messages
 * only from a transcript: the Agent SDK is to refuse them on its input.
 *
 * Claude Code's transcript format is its own and undocumented, so an entry
 * carries only what the program needs to read it back: its place in the
 * chain and the message as the API takes it. The caller resumes at the entry
 * returned: when Claude Code read no such entry it fails, where a resume that
 * names none would go on as an empty conversation. It says nothing of an entry
 * it reads and passes over, which `replay-transcript-claude-code.test.ts` looks
 * for before a release ships, and `unreadHistory` once it has.
 */
export async function writeReplayTranscript(
  configDir: string | undefined,
  frames: ReplayFrame[],
  onto?: TranscriptEntry,
): Promise<TranscriptEntry> {
  const claudeSessionId = randomUUID();
  const lines =
    onto === undefined
      ? []
      : await entriesUpTo(configDir, onto, claudeSessionId);
  let parentUuid = onto?.at ?? null;
  for (const frame of frames) {
    const uuid = randomUUID();
    lines.push(
      JSON.stringify({
        cwd: SESSION_CWD,
        isSidechain: false,
        message:
          frame.role === "user"
            ? { content: frame.content, role: frame.role }
            : {
                content: frame.content,
                // Claude Code joins neighboring entries of one id into one
                // message.
                id: randomUUID(),
                ...(frame.model && { model: frame.model }),
                role: frame.role,
                type: "message",
              },
        parentUuid,
        sessionId: claudeSessionId,
        timestamp: new Date().toISOString(),
        type: frame.role,
        userType: "external",
        uuid,
      }),
    );
    parentUuid = uuid;
  }
  if (parentUuid === null) {
    throw new Error("There is no history to write.");
  }
  const file = fileOf(configDir, claudeSessionId);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, lines.map((line) => `${line}\n`).join(""), {
    mode: 0o600,
  });
  return { at: parentUuid, claudeSessionId };
}

const BlocksSchema = z.array(z.looseObject({ type: z.string() }));
const MessageEntrySchema = z.object({
  message: z.object({
    content: BlocksSchema.or(
      z.string().transform((text) => [{ text, type: "text" }]),
    ),
  }),
  uuid: z.string(),
});

/** The messages in a transcript Claude Code may still be writing. */
async function messageEntries(file: string) {
  const text = await readFile(file, "utf8").catch(() => "");
  return text.split("\n").flatMap((line) => {
    let entry: unknown;
    try {
      entry = JSON.parse(line);
    } catch {
      return [];
    }
    const parsed = MessageEntrySchema.safeParse(entry);
    return parsed.success ? [parsed.data] : [];
  });
}

/** What tells a message's blocks apart: a call's or result's id, or the words. */
function blockKeys(blocks: z.output<typeof BlocksSchema>) {
  return blocks.flatMap((block) => {
    switch (block.type) {
      case "text": {
        const text = String(block.text).trim();
        return text === "" ? [] : [`text ${text}`];
      }
      case "tool_result": {
        return [`result ${String(block.tool_use_id)}`];
      }
      case "tool_use": {
        return [`call ${String(block.id)}`];
      }
      // Claude Code leaves out thinking it has no use for.
      default: {
        return [];
      }
    }
  });
}

/** How long Claude Code has to write the entries of a step that has ended. */
const WRITTEN_WITHIN_MS = 2000;

/**
 * How many blocks of `frames`, history a process started on, Claude Code did
 * not read. It writes the conversation it read into the transcript of the
 * session it goes on in, ahead of `sent`, the message it was then given, so
 * what is not there the model never saw. Undefined when the transcript does
 * not hold `sent` in time, which says nothing either way.
 */
export async function unreadHistory(
  configDir: string | undefined,
  frames: ReplayFrame[],
  sent: TranscriptEntry,
): Promise<{ blocks: number; unread: number } | undefined> {
  const file = fileOf(configDir, sent.claudeSessionId);
  const deadline = Date.now() + WRITTEN_WITHIN_MS;
  let kept = await messageEntries(file);
  // Its notes on the session name `sent` before the messages are written.
  while (!kept.some((entry) => entry.uuid === sent.at)) {
    if (Date.now() > deadline) {
      return undefined;
    }
    await sleep(50);
    kept = await messageEntries(file);
  }
  const read = new Set(
    kept.flatMap((entry) => blockKeys(entry.message.content)),
  );
  const keys = frames.flatMap((frame) =>
    blockKeys(BlocksSchema.parse(frame.content)),
  );
  return {
    blocks: keys.length,
    unread: keys.filter((key) => !read.has(key)).length,
  };
}

function fileOf(configDir: string | undefined, claudeSessionId: string) {
  const file = transcriptPath(configDir, claudeSessionId);
  if (file === undefined) {
    throw new Error("The working folder's path is too long to name its own.");
  }
  return file;
}

/**
 * The lines of a transcript up to the entry `at`, as the session
 * `claudeSessionId`'s own. Entries past it are left out, so what is added
 * after it is the file's one line of entries. The rest of the file's lines
 * are Claude Code's notes on the session and stay, wherever they are, but for
 * the ones naming the entry it was last at, which may be left out.
 */
async function entriesUpTo(
  configDir: string | undefined,
  { at, claudeSessionId: from }: TranscriptEntry,
  claudeSessionId: string,
) {
  const text = await readFile(fileOf(configDir, from), "utf8");
  const lines: string[] = [];
  let past = false;
  // What follows the last newline is a write still going on, or cut off.
  for (const line of text.split("\n").slice(0, -1)) {
    if (line.length === 0) {
      continue;
    }
    const entry: unknown = JSON.parse(line);
    if (typeof entry !== "object" || entry === null) {
      continue;
    }
    if (
      Reflect.get(entry, "type") === "last-prompt" ||
      (past && "parentUuid" in entry)
    ) {
      continue;
    }
    lines.push(JSON.stringify({ ...entry, sessionId: claudeSessionId }));
    past ||= Reflect.get(entry, "uuid") === at;
  }
  if (!past) {
    throw new Error(`Transcript ${from} has no entry ${at}.`);
  }
  return lines;
}

import { createHash } from "node:crypto";
import {
  mkdir,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { realpathSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import { z } from "zod";

/**
 * The last step of a Claude Code session that finished, so a later request
 * can resume its transcript instead of replaying ours into a new one. Kept
 * beside Claude Code's own transcripts, one file per slot, and written only
 * when a step finishes: a step stopped or failed after it leaves the record
 * naming the step before, and a resume cuts the transcript back to `leaf`,
 * so whatever the stopped step left there is dropped.
 */
const ResumeRecordSchema = z.object({
  /** The tool calls the step ended on, waiting on our loop. */
  awaitingToolCallIds: z.array(z.string()),
  claudeSessionId: z.string(),
  /**
   * The transcript entry that ends the step's input, just before its reply:
   * where a session branching off this one at that step forks it.
   */
  forkPoint: z.string().optional(),
  /** The transcript entry the step's reply ended on. */
  leaf: z.string(),
  /** A fingerprint of each of our messages the step answered, in order. */
  seen: z.array(z.string()),
  /**
   * The fingerprints the transcript holds at `forkPoint`, when fewer than
   * `seen`: what was said beside the step's tool results comes after it.
   */
  seenAtForkPoint: z.array(z.string()).optional(),
});

export type ResumeRecord = z.output<typeof ResumeRecordSchema>;

/** The folders of a Claude Code config folder a session resumes from. */
export const RESUME_FOLDERS = ["projects", "instrument-sessions"] as const;

/**
 * The working folder every process runs in. Claude Code files a session's
 * transcript under it, so it has to stay the same for a resume to find one.
 */
export const SESSION_CWD = homedir();

function realCwd() {
  try {
    return realpathSync(SESSION_CWD);
  } catch {
    return SESSION_CWD;
  }
}

/**
 * Claude Code's config folder: the one named, or its default under the
 * user's real home, which is where it looks even when this process runs
 * with another `HOME` (as an eval's sandbox does).
 */
function configRoot(configDir: string | undefined) {
  return configDir ?? join(userInfo().homedir, ".claude");
}

function recordPath(configDir: string | undefined, slot: string) {
  const name = createHash("sha256").update(slot).digest("hex");
  return join(configRoot(configDir), "instrument-sessions", `${name}.json`);
}

/**
 * Where Claude Code keeps a session's transcript: its config folder's
 * `projects/`, under the working folder with every character but letters and
 * digits turned to `-`. Names past 200 characters are hashed in a way the
 * docs do not spell out, so those are not checked.
 */
export function transcriptPath(
  configDir: string | undefined,
  claudeSessionId: string,
) {
  // Claude Code names the folder by the working folder's real path, which
  // differs where it runs through a symlink (macOS's /var is /private/var).
  const project = realCwd().replaceAll(/[^a-zA-Z0-9]/g, "-");
  return project.length > 200
    ? undefined
    : join(
        configRoot(configDir),
        "projects",
        project,
        `${claudeSessionId}.jsonl`,
      );
}

/** What a user or assistant entry of Claude Code's transcript must carry. */
const MessageEntrySchema = z.object({
  message: z.object({
    content: z.union([z.string(), z.array(z.object({ type: z.string() }))]),
    role: z.enum(["assistant", "user"]),
  }),
  type: z.enum(["assistant", "user"]),
  uuid: z.string().optional(),
});

/**
 * Why a Claude Code transcript cannot be gone on from at `wanted`, the entry
 * the caller goes on from, or nothing when it can: it has to read as a
 * conversation this build understands (every line JSON, every user and
 * assistant entry a message with content) and hold that entry. A last line
 * with no newline after it is a write a process ended in the middle of,
 * past anything a record names, and is left out. A transcript in a shape it
 * does not know (a newer Claude Code's, or a damaged one) can resume as an
 * empty conversation without a word from Claude Code, so it is refused here
 * and the session starts over from our own records instead.
 */
async function transcriptRefusal(file: string, wanted: string) {
  const text = await readFile(file, "utf8").catch(() => undefined);
  if (text === undefined) {
    return "missing" as const;
  }
  const lines = text.split("\n");
  // Empty when the file ends on a newline, else the unfinished write.
  lines.pop();
  let hasEntry = false;
  for (const line of lines) {
    if (line.length === 0) {
      continue;
    }
    let entry: unknown;
    try {
      entry = JSON.parse(line);
    } catch {
      return "unreadable" as const;
    }
    const type: unknown =
      typeof entry === "object" && entry !== null
        ? Reflect.get(entry, "type")
        : undefined;
    if (type !== "user" && type !== "assistant") {
      continue;
    }
    const parsed = MessageEntrySchema.safeParse(entry);
    if (!parsed.success) {
      return "unreadable" as const;
    }
    hasEntry ||= parsed.data.uuid === wanted;
  }
  return hasEntry ? undefined : ("without the entry" as const);
}

/** A slot's record, or why it has none to resume. */
export type RecordRead = { missing: string } | { record: ResumeRecord };

/**
 * The slot's record, when it has one whose transcript is still there and
 * still reads as the conversation it was, or why it has none. The transcript
 * has to hold the entry the record is read for: its `leaf`, which resuming
 * the slot cuts back to, or for a session branching off, its `forkPoint`.
 *
 * A resume reads the transcript once `settled` says nothing still writes it:
 * Claude Code writes a step's entries a moment after it reports them, and its
 * last ones as it exits. A fork reads its parent's as it is, since the
 * parent's process is waiting on the branch and its fork point was written as
 * its step began.
 */
export async function readResumeRecord(
  configDir: string | undefined,
  slot: string,
  options:
    | { readFor: "fork" }
    | {
        readFor: "resume";
        settled: (claudeSessionId: string) => Promise<void>;
      },
): Promise<RecordRead> {
  const text = await readFile(recordPath(configDir, slot), "utf8").catch(
    () => undefined,
  );
  if (text === undefined) {
    return { missing: "no resume record" };
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { missing: "a resume record that is not JSON" };
  }
  const parsed = ResumeRecordSchema.safeParse(json);
  if (!parsed.success) {
    return { missing: "a resume record in a shape this build does not read" };
  }
  const { claudeSessionId, forkPoint, leaf } = parsed.data;
  if (options.readFor === "resume") {
    await options.settled(claudeSessionId);
  }
  const file = transcriptPath(configDir, claudeSessionId);
  if (file === undefined) {
    return { record: parsed.data };
  }
  const entry = options.readFor === "fork" ? (forkPoint ?? leaf) : leaf;
  switch (await transcriptRefusal(file, entry)) {
    case undefined: {
      return { record: parsed.data };
    }
    case "missing": {
      return { missing: `no transcript ${claudeSessionId}` };
    }
    case "unreadable": {
      return {
        missing: `transcript ${claudeSessionId}, which is not a conversation this build reads`,
      };
    }
    case "without the entry": {
      return {
        missing: `transcript ${claudeSessionId}, without the entry its record names`,
      };
    }
  }
}

/**
 * Writes the slot's record. Returns the transcript the record it replaces
 * named, when that is another one, which nothing goes on from any more.
 */
export async function writeResumeRecord(
  configDir: string | undefined,
  slot: string,
  record: ResumeRecord,
) {
  const path = recordPath(configDir, slot);
  const before = await recordedTranscript(path);
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, JSON.stringify(record));
  return before === record.claudeSessionId ? undefined : before;
}

/**
 * Forgets the slot's record. Done as a cold start begins, since the slot goes
 * on in a new transcript and the one the record names no longer matches it.
 * Returns that transcript, which nothing goes on from any more.
 */
export async function removeResumeRecord(
  configDir: string | undefined,
  slot: string,
) {
  const path = recordPath(configDir, slot);
  const before = await recordedTranscript(path);
  await rm(path, { force: true });
  return before;
}

/**
 * Removes a transcript of ours and the folder Claude Code keeps beside it.
 * A record names a transcript no other record does, since a resume, a branch
 * and a cold start each go on in one of their own, so once its record names
 * another or is gone, nothing reads it again.
 */
export async function removeTranscript(
  configDir: string | undefined,
  claudeSessionId: string,
) {
  const file = transcriptPath(configDir, claudeSessionId);
  if (file === undefined) {
    return;
  }
  await rm(file, { force: true });
  await rm(file.slice(0, -".jsonl".length), { force: true, recursive: true });
}

/** How long a record lasts with no step written to it. */
const RECORD_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * Removes every record no step has written for `RECORD_LIFETIME_MS`, with
 * the transcript it names: a chat deleted in the app, a slot its chat's tools
 * or prompt moved on from, or one an earlier build named another way. A chat
 * left that long starts over from our own records of it, and its cache is
 * long gone either way. Leaves the records of the slots in `keep`, read
 * afresh for each record, which are ones a step is starting on. Returns how
 * many records it removed.
 */
export async function sweepResumeRecords(
  configDir: string | undefined,
  now = Date.now(),
  keep: ReadonlySet<string> = new Set(),
) {
  const folder = join(configRoot(configDir), "instrument-sessions");
  const names = await readdir(folder).catch(() => []);
  let removed = 0;
  for (const name of names) {
    const path = join(folder, name);
    const written = await stat(path).catch(() => undefined);
    if (
      !name.endsWith(".json") ||
      written === undefined ||
      now - written.mtimeMs < RECORD_LIFETIME_MS ||
      [...keep].some((slot) => recordPath(configDir, slot) === path)
    ) {
      continue;
    }
    const transcript = await recordedTranscript(path);
    await rm(path, { force: true });
    if (transcript !== undefined) {
      await removeTranscript(configDir, transcript);
    }
    removed += 1;
  }
  return removed;
}

/** The transcript the record at `path` names, if it is one this build reads. */
async function recordedTranscript(path: string) {
  const text = await readFile(path, "utf8").catch(() => undefined);
  if (text === undefined) {
    return undefined;
  }
  try {
    const parsed = ResumeRecordSchema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data.claudeSessionId : undefined;
  } catch {
    return undefined;
  }
}

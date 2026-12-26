import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import { z } from "zod";

import { writeReplayTranscript } from "./replay-transcript";
import { transcriptPath } from "./resume-record";

const EntrySchema = z.looseObject({ sessionId: z.string(), type: z.string() });

function fileOf(configDir: string, claudeSessionId: string) {
  const file = transcriptPath(configDir, claudeSessionId);
  if (file === undefined) {
    throw new Error("No file for the transcript.");
  }
  return file;
}

async function readTranscript(configDir: string, claudeSessionId: string) {
  const text = await readFile(fileOf(configDir, claudeSessionId), "utf8");
  return text
    .trimEnd()
    .split("\n")
    .map((line) => EntrySchema.parse(JSON.parse(line)));
}

/** A config folder with the transcript `lines` of a session `theirs`. */
async function withTranscript(lines: string) {
  const configDir = await mkdtemp(join(tmpdir(), "replay-transcript-"));
  const file = fileOf(configDir, "theirs");
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, lines);
  return configDir;
}

const THEIRS = [
  { mode: "normal", type: "mode" },
  { parentUuid: null, type: "user", uuid: "one" },
  { parentUuid: "one", type: "assistant", uuid: "two" },
  { parentUuid: "two", type: "user", uuid: "past" },
  { leafUuid: "past", type: "last-prompt" },
  { replacements: [], type: "content-replacement" },
]
  .map((entry) => `${JSON.stringify({ ...entry, sessionId: "theirs" })}\n`)
  .join("");

it("chains history after an entry of a transcript, without what followed it", async () => {
  // The last line is one Claude Code was still writing.
  const configDir = await withTranscript(`${THEIRS}{"type":"us`);

  const written = await writeReplayTranscript(
    configDir,
    [
      { content: [{ text: "again", type: "text" }], role: "user" },
      {
        content: [{ text: "hello", type: "text" }],
        model: "claude-test",
        role: "assistant",
      },
    ],
    { at: "two", claudeSessionId: "theirs" },
  );
  const entries = await readTranscript(configDir, written.claudeSessionId);

  expect(
    entries.map(({ parentUuid, type, uuid }) => ({ parentUuid, type, uuid })),
  ).toEqual([
    { type: "mode" },
    { parentUuid: null, type: "user", uuid: "one" },
    { parentUuid: "one", type: "assistant", uuid: "two" },
    { type: "content-replacement" },
    { parentUuid: "two", type: "user", uuid: entries.at(-2)?.uuid },
    {
      parentUuid: entries.at(-2)?.uuid,
      type: "assistant",
      uuid: written.at,
    },
  ]);
  expect(new Set(entries.map((entry) => entry.sessionId))).toEqual(
    new Set([written.claudeSessionId]),
  );
  // Signed thinking is read back only as its own model's.
  expect(entries.at(-1)?.message).toMatchObject({ model: "claude-test" });
  expect(await readFile(fileOf(configDir, "theirs"), "utf8")).toBe(
    `${THEIRS}{"type":"us`,
  );
});

it("refuses to go on from an entry the transcript does not have", async () => {
  const configDir = await withTranscript(THEIRS);

  await expect(
    writeReplayTranscript(
      configDir,
      [{ content: [{ text: "again", type: "text" }], role: "user" }],
      { at: "gone", claudeSessionId: "theirs" },
    ),
  ).rejects.toThrow("no entry gone");
});

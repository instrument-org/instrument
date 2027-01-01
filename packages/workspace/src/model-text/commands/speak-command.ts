import {
  DEFAULT_SPEECH_VOICE,
  SPEECH_VOICES,
} from "@instrument-org/shared/speech";

/**
 * The `speak` command's description in the bash tool, its usage, and what it
 * says when it cannot read what it was given.
 */
export const SPEAK_COMMAND = {
  description:
    'Speech from English text, made on this computer with no key: `speak "Hello" --out hello.mp3`, `--file <text file>` for long text, `--script <file>` for several voices, `speak voices` lists the 42 voices. Read the `text-to-speech` skill before a script or a long reading.',
  name: "speak",
} as const;

export const SPEAK_USAGE = `Usage:
  speak "<text>" --out <file.wav|file.mp3> [options]
  speak --file <text file> --out <file> [options]
      Plain text, a blank line between paragraphs. Text piped in works too.
  speak --script <file> --out <file> [--as <Name>=<voice>]... [options]
      Each line opens with who says it, "Harper: Welcome back."; a line with no name goes on in
      the last voice. "Harper (pace 0.2, seed 4): ..." changes one line. --as gives a name of the
      script's own a voice.
  speak voices
Options:
  --voice <voice>      ${DEFAULT_SPEECH_VOICE} unless set
  --pace <n>           -0.5 (quick) to 0.5 (slow), 0 unless set
  --seed <n>           another take of the same words, 1 unless set
  --variation <n>      0 (even) to 1 (varied), 0.3 unless set
A line of its own "[pause 1.5]" adds that many seconds of silence, in text and scripts.
English only: the local-ml skill has voices for other languages.
`;

export const SPEAK_NOT_ENGLISH =
  "this text is not in English, the only language these voices speak; the local-ml skill has voices for others";

/** What is said while the voices are downloaded, which happens once on a computer. */
export function speechDownloading(tenths: number, megabytes: number): string {
  return tenths === 0
    ? `Downloading the voices (${megabytes} MB), once for this computer…`
    : `  ${tenths * 10}% of ${megabytes} MB`;
}

export function speechDownloaded(megabytes: number): string {
  return `Downloaded the voices (${megabytes} MB), once for this computer.`;
}

export function speechNotDownloaded(why: string, needsMb?: number): string {
  const ask =
    needsMb === undefined
      ? "check their internet connection"
      : `free up ${needsMb} MB on this computer's disk`;
  return `the voices could not be downloaded: ${why}. The app downloads them once, and what has arrived is kept. Tell the user to ${ask}, then run this again.`;
}

/** Every voice, one a line, by accent. */
export function voicesList(): string {
  return SPEECH_VOICES.map(
    ({ about, gender, group, id }) =>
      `${id.padEnd(12)}${group.padEnd(11)}${gender.padEnd(8)}${about}`,
  ).join("\n");
}

export function unknownVoice(name: string): string {
  return `no voice called ${name}; \`speak voices\` lists them`;
}

/** Why a script stopped at a line that opens with a name no voice has. */
export function unknownSpeaker(line: number, name: string): string {
  return `line ${line}: no voice called ${name}. Give it one with --as "${name}=<voice>", or, where it is part of what is said, start the line with who says it.`;
}

/** What is said of a long reading as it is made. */
export function readingProgress(made: number, all: number, length: string) {
  return `  ${made} of ${all} passages made, ${length} so far`;
}

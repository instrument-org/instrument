---
name: text-to-speech
description: "Turn text into spoken audio, English only: narration, voiceovers, documents read aloud, podcasts with several voices."
---

# Text to speech

`speak` makes English speech on the person's computer, with nothing to install or pay for. The app downloads its voices once, about 75 MB, usually before they are needed: when they aren't here yet, `speak` waits for them and says so. After that it works offline.

```bash
speak "Your table is ready." --out ready.mp3
speak --file chapter.txt --voice sterling --out chapter.mp3
speak --script episode.txt --as Host=harper --as Guest=miles --out episode.mp3
speak voices
```

It writes `.wav` or `.mp3`, mono at 24 kHz, and prints the length. `speak --help` has every option.

**Other languages:** these voices speak only English, and read anything else as if it were English. Use the `local-ml` skill, which has voices for other languages.

## Write for the ear

`speak` says the words it is given, Markdown marks and all. Turn a document into plain sentences first:

- Drop headings' `#`, asterisks, links' addresses, code, tables and footnotes. Say a table's point in a sentence.
- Put a blank line between paragraphs in `--file`, which is where the voice rests. Line breaks inside a paragraph don't matter.
- Spell out what could be read two ways: `Dr.`, `St.`, `1/2`, `3-5`, `Q3`, version numbers, units, and an acronym said as letters (`F.A.Q.`). Respell a name the voice gets wrong (`Siobhan` as `Shivawn`).
- Punctuation shapes the delivery: a comma is a short rest, `?` and `!` are heard.

You cannot hear the result. Say so when a name or a tone matters, and offer another voice or take rather than claiming how it sounds.

## Choosing a voice

`speak voices` lists 42: American, British and characters, each with a few words on how it sounds. When the person has not said, pick one that suits the piece and say which; a short sample of three voices is cheap when the choice matters.

## Several voices

A script has a line for each thing said, opening with who says it:

```text
Host: Welcome back. Today we are planting garlic.
Guest (pace 0.15): It is the easiest thing you will ever grow.
[pause 1]
Truly.
Host: Note: leave the skins on.
```

- A name that isn't a voice's own gets one with `--as Name=voice`. A line with no name goes on in the last voice.
- `[pause 1]` on a line of its own adds a second of silence. It works in `--file` too.
- `(pace …, seed …, variation …)` after a name changes that line alone.
- Give speakers voices that are easy to tell apart, such as one woman and one man, or two accents.

## Another take

- `--pace` from -0.5 (quick) to 0.5 (slow) changes how it is spoken. 0.1 to 0.2 suits a tutorial or a meditation. For one exact length, change the pace first, then stretch the rest with ffmpeg's `atempo`.
- `--seed 2` says the same words another way. Use it when a take has a stumble. The same words, voice, pace and seed give the same take.
- `--variation` up to 1 is livelier and less steady; near 0 is even.

To fix one paragraph of a long reading, make that paragraph alone and join the parts with ffmpeg.

## Long readings

Speech is made about 2 to 8 times faster than it plays, by computer: an hour of audio takes 8 to 30 minutes. Try the first paragraph before the whole, and run anything past a few minutes of audio in the background, where it reports how far it is.

## With other tools

- A voiceover: make the speech first, since its length sets the video's, then `ffmpeg -i video.mp4 -i voice.wav -map 0:v -map 1:a -c:v copy -c:a aac -shortest out.mp4`.
- Quieter music under speech, chapters, other formats, stereo: the `ffmpeg` skill. Give it a `.wav`, so the speech is compressed only once.

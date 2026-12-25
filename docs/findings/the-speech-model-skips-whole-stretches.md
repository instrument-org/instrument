# The speech model gives no words for whole stretches of clear speech

**Status:** worked around in `apps/studio/src/dictation-engine/take.ts`. The causes are in the models or the engine and have not been looked for.

Parakeet Unified English 0.6B (8-bit, through transcribe.cpp 0.6.0) sometimes returns nothing for audio a person hears plainly. One 28.9 second stretch and one 15.6 second stretch of clearly read speech came back with zero words and no error. The result is the same on every run. The same audio cut in two, or with its edges moved by a few seconds, came back whole.

It shows up when a long recording is read in pieces, as missing sentences in the middle of a good transcript. Read whole, the same recordings had every word, but then Stop waits for all of it.

## What works

A gap of over 3 seconds between two words is read again, in halves when it was most of the piece.

Reading every such gap again brings a second problem: a cough, a bark or a sneeze read alone comes out as “Yeah.” On 61 recordings without speech, 9 came back with words. Loudness doesn't tell those apart from speech. A speech detector (Silero VAD) does, so a gap is read again only when the detector hears more than a second of speech in it. A piece where it hears none is not read at all.

## Readings that open in the middle of a word

Parakeet TDT 0.6B v3, which reads the other European languages, also gives nothing for a reading that opens in the middle of speech. From 42 starting points in clear recordings:

| The reading opens | Came back empty |
| --- | --- |
| anywhere | 6 |
| anywhere, after 0.3 s of quiet | 1 |
| at the quietest moment nearby | 2 |
| at the quietest moment nearby, after 0.3 s of quiet | 0 |

Parakeet Unified English was empty in none of them either way, but doing both for it too left fewer wrong words. On the same 120 clear English recordings (2,734 words) v3 went from 112 wrong to 58, and Unified English from 45 to 37.

## Whisper drops a sentence next to a pause

Whisper large-v3-turbo, given up to 24 seconds with a pause of a few seconds between sentences, sometimes leaves out a whole one. It says nothing about it: the times it gives cover the missing words too, so a skip can't be found from them. Ten joined Japanese recordings (2,005 characters), of about a minute each:

| How it is read | Wrong characters |
| --- | --- |
| Each sentence as a recording of its own | 82 |
| Pieces of 24 s | 192, with three sentences gone |
| The same, cut at pauses of a second or more | 123, with one sentence gone |
| Cut at pauses, and asked for the times of its sentences | 84, with none gone |

It still happens now and then: with the last of these, one short sentence was missing from ten joined English recordings. Qwen3-ASR loses nothing this way.

## What was tried and not kept

- **Other piece lengths.** Pieces of 10, 15 and 20 seconds, with 2 to 5 seconds of what is around them, all had skips. Which stretches were skipped changed, and none did away with them.
- **Cutting at pauses, with no overlap.** About twice the wrong words in noise, 8.8% against 4.2%.

## Missing punctuation

The model also leaves some long sentences without commas, capitals or a period, in about one in seven short clips of read prose. It is the same with every piece length and with a clip read whole, and the engine's `pnc` option isn't supported for this model.

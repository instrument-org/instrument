# The speech model gives no words for whole stretches of clear speech

**Status:** worked around in `apps/studio/src/dictation-engine/take.ts`. The cause is in the model or the engine and has not been looked for.

Parakeet Unified English 0.6B (8-bit, through transcribe.cpp 0.6.0) sometimes returns nothing for audio a person hears plainly. One 28.9 second stretch and one 15.6 second stretch of clearly read speech came back with zero words and no error. The result is the same on every run. The same audio cut in two, or with its edges moved by a few seconds, came back whole.

It shows up when a long recording is read in pieces, as missing sentences in the middle of a good transcript. Read whole, the same recordings had every word, but then Stop waits for all of it.

## What works

A gap of over 3 seconds between two words is read again, in halves when it was most of the piece.

Reading every such gap again brings a second problem: a cough, a bark or a sneeze read alone comes out as “Yeah.” On 61 recordings without speech, 9 came back with words. Loudness doesn't tell those apart from speech. A speech detector (Silero VAD) does, so a gap is read again only when the detector hears more than a second of speech in it. A piece where it hears none is not read at all.

## What was tried and not kept

- **Other piece lengths.** Pieces of 10, 15 and 20 seconds, with 2 to 5 seconds of what is around them, all had skips. Which stretches were skipped changed, and none did away with them.
- **Cutting at pauses, with no overlap.** About twice the wrong words in noise, 8.8% against 4.2%.

## Missing punctuation

The model also leaves some long sentences without commas, capitals or a period, in about one in seven short clips of read prose. It is the same with every piece length and with a clip read whole, and the engine's `pnc` option isn't supported for this model.

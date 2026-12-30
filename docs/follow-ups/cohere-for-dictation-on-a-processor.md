# Whether Cohere's small model should do the dictation on computers without a graphics chip it can use

**Status:** open · **Check after:** 2027-02-01, or at the first `transcribe-cpp` release after 0.6.0 · **Last checked:** 2026-12-30

## What we're waiting to learn

On an Intel Mac, Windows and Linux, dictation reads on the processor alone ([dictation](../architecture/dictation.md)). Cohere Transcribe 2 Nano (Apache 2.0, a 528 MB file) could take over there from the English and European models, and would add Japanese without an account. Dictation ships with the models it has, because the engine release it uses has a memory problem with Cohere on Windows and Cohere was measured on one computer only.

Apple silicon is not part of the question: Cohere can't show words as they are heard. Russian, Hindi and Auto-detect keep their models too.

What one 2018 Intel MacBook showed, on small sets of clips, as wrong words and the typical wait after the recording ends:

| Clips | Today's model | Cohere |
| --- | --- | --- |
| English, 24 | 3.5%, 2.2 s | 3.5%, 1.5 s |
| Spanish, 12 | 3.1%, 4.5 s | 1.6%, 2.9 s |
| German, 12 | 2.9%, 3.1 s | 1.7%, 3.0 s |
| Short English replies, 20 | 0%, 0.49 s | 0%, 0.29 s |
| Japanese, 24 | needs the account | 2.4% of characters, 2.1 s |
| Memory | 1.2 GB | 0.6 GB |

## The signal

Switch only when the first three all hold:

1. **The memory fix is released.** [anomalyco/transcribe.cpp#13](https://github.com/anomalyco/transcribe.cpp/pull/13) cuts what a reading reserves on Windows from about 662 MiB to 165 MiB, and makes running out of memory an error instead of a crash. It was open on the last check. It has to be in a published `transcribe-cpp`.
2. **Empty results are explained.** [Handy#2648](https://github.com/cjpais/Handy/issues/2648) reports this model sometimes returning nothing for good audio, on a processor too. It was open on the last check. Our clips never showed it. Either it is fixed, or a few hundred readings on Windows and Linux return none.
3. **It wins on more than one computer.** Cohere is at least as accurate as today's model and its wait no longer, on a Windows PC and a Linux one. ARM processors are checked on their own, since an older Cohere model has a step that is very slow there by default ([transcribe.cpp#317](https://github.com/handy-computer/transcribe.cpp/issues/317)).

What makes it worth doing sooner is people: reports from Windows, Linux or an Intel Mac that dictation is slow, or that ask for Japanese without an account.

## Where to look

- The three links above, and the releases of `transcribe-cpp`.
- Problem reports that mention dictation, by platform. The app's log in each has `Dictation of <n> s ready <n> ms after Stop` and `Dictation engine ready on <device>`. Compare the wait with the length of the recording, and count the recordings as well as the slow ones.
- `apps/studio/scripts/measure-dictation.ts` times a model on a computer.

## What each answer means

- **All three hold:** change the engine first. It takes a model that gives word times as one that reads long gaps again, and never passes it the language (`timesWords` and `takesHint` in `apps/studio/src/dictation-engine/engine.ts`, the second reading in `take.ts`). With Cohere that wrote Japanese sentences twice: 52% of characters wrong against 2.4% for the model by itself. Recordings that mix two languages need that second reading, though: English and Spanish together went from 7% wrong with it to 31% without. Then offer Cohere for new downloads on those computers, and leave a model someone already has.
- **The fix is released and nobody reports slow dictation or asks for Japanese:** the gain is under two seconds a recording and a smaller memory use. Move the date rather than spend the testing.
- **People report it before the fix is released:** the offer to use their account covers them meanwhile. Ask upstream for a release.
- **It loses on Windows, Linux or ARM:** keep today's models there, and close this unless Japanese alone is worth it.

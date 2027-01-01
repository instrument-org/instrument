# Dictation

A mic button turns speech into text in the reply box, the problem report, topic instructions and a question card's note. There are two ways a recording becomes words, and a press takes exactly one of them.

- **On this computer**, once the speech model for the language picked is downloaded, unless the person picked the account. It works signed out and offline and uses no plan.
- **Through the API**, for a language whose model isn't downloaded or can't be used on this computer, Auto-detect among them, and for every language once the account is picked. It needs an Instrument account. [The dictation plan](../plans/dictation.md) has its shape.

`dictationPlace` in [`shared/dictation.ts`](../../apps/studio/src/shared/dictation.ts) is the one place that chooses, asked at each press through `dictation.press`. A model writes nonsense for a language it doesn't know without a sign that it did, so a recording reaches only the model `MODEL_FOR`, in the same file, pairs with the language picked. Nobody picks a model: the app offers the one for the language, and says the language.

For someone who has picked no language and has no model yet, the offer is for the computer's own language where dictation has it (`offeredLanguage`), and a finished download sets the language to it, unless the person changed it meanwhile. The toast that says dictation is ready names the language and opens its setting. With nothing picked otherwise, the setting is Auto-detect, which has a model of its own. The offer at the microphone has the language setting in it, so the download follows the language picked there. It lists only what this computer can read, and leaves out Auto-detect while picking that would bring back the computer's own language.

A recording that belongs here is never uploaded. It has its own calls (`dictation.here.*`), and a failure keeps the audio and offers to read it here again.

Someone signed in is offered the download at a press until they answer it with Not now or Download, on this computer alone (`dictationOfferAnswered` in the machine state). A download that stopped isn't brought up at a press either. Signed out, every press comes to the offer, since there is no other way to dictate.

A model that has been here is remembered as kept (`dictationModelsKept`), until Remove. When its file is missing, as after an update that pins another, a press offers the download again whatever was answered before, so recordings don't start going to the account unannounced. Not now ends that too.

## The account in place of this computer

Settings › General has **Transcribe with** while the language's model is here: this computer, or the Instrument account (`dictationUsesAccount` in the machine preferences). The download stays either way. With the account picked, a press still comes to this computer while the account can't be used: signed out, offline, Instrument's server not answering, or a plan with no dictation left. Asking for a download picks this computer again.

The microphone brings the account up by itself only for someone whose computer does badly. [`account-offer.ts`](../../apps/studio/src/electron-main/dictation/account-offer.ts) notes how each recording read here went, and the offer is due when the one that just ended took more than 5 seconds after Done, and so did another of the last three. Two of the last three with no words at all make it due too, in other words. A recording canceled after 5 seconds of waiting counts as slow. The offer comes up over the composer's microphone once the words are in, never at a press, while recording, while waiting or over another tab. It isn't made offline, or to someone whose plan has no dictation left.

An answer, there or in Settings, is for good: after Not now, dictation stays on this computer however slow it is. An offer closed without an answer is made once more, a week later at the earliest, and then never again. It counts as shown once it has been up for a second.

## The parts

| Part | Where | What it does |
| --- | --- | --- |
| Capture | [`lib/dictation-capture.ts`](../../apps/studio/src/client/lib/dictation-capture.ts), `SampleCapture` | 16 kHz mono samples from an audio worklet, sent from the first one while the engine is still loading |
| Hook | [`hooks/use-dictation.ts`](../../apps/studio/src/client/hooks/use-dictation.ts), [`lib/dictation-here.ts`](../../apps/studio/src/client/lib/dictation-here.ts) | One session per press, whichever way it goes |
| Main | [`electron-main/dictation/`](../../apps/studio/src/electron-main/dictation/dictation-here.ts) | A file (`ModelDownload`) and an engine's process (`SpeechEngine`) for each model |
| Engine | [`dictation-engine/`](../../apps/studio/src/dictation-engine/engine.ts) | A utility process that loads the model and reads the takes |

The engine is [transcribe.cpp](https://github.com/handy-computer/transcribe.cpp) through its Node binding, `transcribe-cpp`. The live words' pauses and the wait after Stop are ported from [Hex](https://github.com/anomalyco/hex), named at the top of each file.

## The models

Each is the 8-bit file Hex recommends for the language, except Russian, for which Hex has a model of its own. The European one reads Russian about as well, which saves a third download.

| `SpeechModelId` | Model | Languages | Live words | Times its words | Told the language |
| --- | --- | --- | --- | --- | --- |
| `english` | NVIDIA Parakeet Unified English 0.6B | English | on a graphics chip | yes | knows one |
| `european` | NVIDIA Parakeet TDT 0.6B v3 | Spanish, French, German, Portuguese, Italian, Dutch, Russian | no | yes | no, it works it out |
| `hindi` | Qwen3-ASR 0.6B | Hindi | no | no | yes |
| `multilingual` | OpenAI Whisper large-v3-turbo | Japanese, Several languages, Auto-detect | no | no | for Japanese |

The engine asks the loaded model what it can do (`capabilities`) rather than keeping this table. The European model reads English nearly as well, but gets more words wrong and has no live words, so English keeps its own.

Whisper always reads 30 seconds, padded with silence, so a two-word reply costs it as much as a long one: about 24 seconds of processor time on a fast Mac, where the others take 1 to 4 for 5 seconds of speech. It is offered only where there is a graphics chip to run it (Apple silicon). Elsewhere its status is `unavailable`, and Japanese, Several languages and Auto-detect stay with the account.

## A model's file

`<userData>/runtime/dictation/` holds them, so they belong to the computer and not to a workspace. Each one's revision, size and SHA-256 are pinned in [`speech-model.ts`](../../packages/workspace/src/lib/speech-model.ts), and a file there that is no pinned model's is deleted. It comes from Instrument's download mirror first and Hugging Face second, signed in or not. The second host goes on from the bytes the first gave, since the file is the same at both. When the finished file's checksum is wrong nobody can say whose bytes were bad, so it is deleted and the next host, or Hugging Face again when it only sent the end, sends the whole of it. The log says which host failed and why. The model's license and notice are on the mirror beside it.

[`ModelDownload`](../../apps/studio/src/electron-main/dictation/model-download.ts) checks for space first, goes to a `.part` file, resumes from what is there by a Range request, and takes the final name only once its checksum is right. The transfer lives in main, so it goes on with Settings or its window closed. A `.part` file found at launch is a download that didn't finish, shown with Try again, which picks it up, and Cancel. Remove waits for the recordings under way to have their words, then ends the engine, which has the file open. It waits up to 30 seconds, so an engine that never ends doesn't hold up a later download. At launch only the size of a finished file is looked at. When the engine can't load one, its checksum is taken again, and a file deleted or damaged by hand is offered as a new download. Settings shows the row for the language picked, and under it a row for any other model that takes up room.

## A take

While the person talks, the engine reads the recording in pieces of about 10 seconds, each with 3 seconds of what is around it, cut at the quietest moment near the piece's end. Neighboring pieces overlap, and [`join-pieces.ts`](../../apps/studio/src/dictation-engine/join-pieces.ts) joins them by the time each word began. Stop then waits for the last piece alone, however long the recording. Reading pieces with nothing around them, cut at pauses, doubled the wrong words in noise.

The models that don't say when a word began can't be joined that way, so for them the pieces only meet: about 24 seconds each, since Whisper hears 30 at most, cut at the quietest moment in the last 12. Only the speech in it is read, with half a second around it, because these models fill a silence with words nobody said. Speech on either side of a pause of a second or more is read separately, once there are 5 seconds of it, and Whisper is asked for the times of its sentences though nothing uses them: read together and without times, it [dropped whole sentences](../findings/the-speech-model-skips-whole-stretches.md). No space is put between two pieces that meet in Japanese.

Every reading starts at a pause and is given 0.3 seconds of quiet first. One that opens in the middle of a word can come back with nothing at all.

The browser hands on zeros until a microphone that was just opened sends its first audio, which takes about half a second on some displays, and words said then are lost. So the start tone waits for the first sample that isn't zero, or 800 ms, while the recording itself starts at once. A recording for the API has no samples to look at, and its tone plays as soon as the recorder starts.

Stop goes on recording for a moment ([`ReleaseTail`](../../apps/studio/src/client/lib/dictation-release-tail.ts)), since people press it while the last word is still being said: 40 ms when it was already quiet, about 200 ms as a rule, and up to 600 ms for someone still talking. Without it, a Stop a quarter of a second early lost the last word of one recording in four.

The microphone keeps the browser's echo cancellation, noise suppression and gain control, though the model reads as well without them, so that the sound played at Stop and anything else the speakers play stay out of the recording.

In English on a graphics chip (Apple silicon) the box also shows words as they are heard, from the model's streaming mode. They are for showing only and are replaced at Stop: a streamed read mostly loses the last period and gets more words wrong. The engine gives a model one processor thread there: only its last step runs on the processor, and split over several threads that step now and then held Stop up for seconds on a busy computer. The model can't stream and read at the same time, so the stream is closed for each piece and starts over where the piece ends. Live words that fall more than a second behind are dropped for that take. On a processor (Windows, Linux, Intel Macs), and in every other language, there are none. The box says Listening… and the words arrive at Stop.

The models that time their words now and then give none for a long stretch of clear speech ([the finding](../findings/the-speech-model-skips-whole-stretches.md)). A stretch of over 3 seconds with no word is given to a small speech detector, Silero VAD, which ships in `resources/`. When it hears speech there, the stretch is read again in shorter parts. A piece with no speech in it at all is not given to the model, which writes “Yeah.” for a cough. Without times there is no telling what was skipped, so the other models' pieces are read once.

`SpeechEngine.#land` is where final words leave for the box, and where any step over them would go.

## The process

- **Started** by the first recording and ended after five minutes without one, which gives back the model's memory. Each model has a process of its own, and a recording for one ends the others once their takes have their words, so one model is in memory at a time.
- **A failure** costs nothing said: main keeps a take's audio until its words are out. A take's first failure, whether the engine reports it, its process ends or it goes quiet, has a process that uses only the processor read it from the first sample, without live words. The second gives up, and the person can try again. When the processor reads what the graphics chip failed, that counts against the chip for that model, and at two in a row the model stays off the chip for this version of the app on this computer (`dictationEngine` in the machine state). Until then the next take goes to the chip again. Whisper goes on here without it, slowly, since its recordings would otherwise start going to the account unannounced.
- **Stuck** is saying nothing for 90 seconds on the graphics chip, or 5 minutes on a processor, while it owes an answer. The engine sends `progress` after every reading, so the limit is on one reading and not on the recording: after a long one, Stop can take minutes. The ✕ stays beside the microphone meanwhile, and a cancel is taken between two readings.
- **Stopped** by asking. The process finishes the step in hand first: one killed while the graphics chip worked for it was left stuck in macOS's kernel, and the restart after that ended in a panic. Quit waits up to five seconds. Only a stuck process that uses the processor alone is killed, with SIGKILL, since the engine catches SIGTERM.
- **Offered** only where the engine loads. To find out, main starts the process once without a model. A Mac has everything the engine needs, so the offer doesn't wait for the answer there; elsewhere the microphone shows that it is starting for up to 5 seconds. A no that comes later takes the offer back, or cancels the download. The start also runs beside each download. Once the model has arrived, main loads it and lets it go after the usual idle time: on a Mac the first load in each copy of the app compiles the engine's Metal shaders, seconds of work that macOS then keeps, and the first recording would otherwise wait for it. An older Windows without a recent enough Visual C++ runtime fails that, and dictation stays with the account. The app doesn't ship that runtime, because [its installed versions would refuse the update](../findings/a-microsoft-signed-library-stops-every-windows-update.md).

## Packaging

The engine's libraries are in `@transcribe-cpp/<platform>`, unpacked from the asar because the system loads them, with the Vulkan one left out. `electron-builder/verify-dictation-engine.ts` checks a package has them and that they load. The Windows ones are signed by name, listed there. The licenses folder carries the engine's, Hex's, and each model's license and notice.

## Measuring

`node scripts/measure-dictation.ts` in `apps/studio` runs prepared recordings through the engine's own process and writes what it heard and how long Stop waited. Its header has the format, and `--language` tells the model one. Check a change to `dictation-engine/` on clear speech, speech in noise, recordings longer than a piece, and sounds with no speech in them, which must come back empty.

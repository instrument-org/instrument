# Dictation

A mic button turns speech into text in the reply box, the problem report, topic instructions and a question card's note. There are two ways a recording becomes words, and a press takes exactly one of them.

- **On this computer**, for English once the speech model is downloaded. It works signed out and offline and uses no plan.
- **Through the API**, for every other language and Auto-detect, and for English without the model. It needs an Instrument account. [The dictation plan](../plans/dictation.md) has its shape.

`dictationPlace` in [`shared/dictation.ts`](../../apps/studio/src/shared/dictation.ts) is the one place that chooses, asked at each press through `dictation.press`. The model knows English alone and writes nonsense for anything else without a sign that it did, so nothing but the language set to English may reach it. That is why a finished download sets the language to English, unless the person changed it meanwhile.

A recording that belongs here is never uploaded. It has its own calls (`dictation.here.*`), and a failure keeps the audio and offers to read it here again.

## The parts

| Part | Where | What it does |
| --- | --- | --- |
| Capture | [`lib/dictation-capture.ts`](../../apps/studio/src/client/lib/dictation-capture.ts), `SampleCapture` | 16 kHz mono samples from an audio worklet, sent from the first one while the engine is still loading |
| Hook | [`hooks/use-dictation.ts`](../../apps/studio/src/client/hooks/use-dictation.ts), [`lib/dictation-here.ts`](../../apps/studio/src/client/lib/dictation-here.ts) | One session per press, whichever way it goes |
| Main | [`electron-main/dictation/`](../../apps/studio/src/electron-main/dictation/dictation-here.ts) | The model's file (`ModelDownload`) and the engine's process (`SpeechEngine`) |
| Engine | [`dictation-engine/`](../../apps/studio/src/dictation-engine/engine.ts) | A utility process that loads the model and reads the takes |

The engine is [transcribe.cpp](https://github.com/handy-computer/transcribe.cpp) through its Node binding, `transcribe-cpp`, and the model is NVIDIA's Parakeet Unified English 0.6B, 8-bit. The live words' pauses and the wait after Stop are ported from [Hex](https://github.com/anomalyco/hex), named at the top of each file. Hex reads with the same model file.

## The model's file

`<userData>/runtime/dictation/` holds it, so it belongs to the computer and not to a workspace. Its revision, size and SHA-256 are pinned in [`speech-model.ts`](../../packages/workspace/src/lib/speech-model.ts). It comes from Instrument's download mirror first and Hugging Face second, signed in or not. The second host goes on from the bytes the first gave, since the file is the same at both. When the finished file's checksum is wrong nobody can say whose bytes were bad, so it is deleted and the next host, or Hugging Face again when it only sent the end, sends the whole of it. The log says which host failed and why. The model's license and notice are on the mirror beside it.

[`ModelDownload`](../../apps/studio/src/electron-main/dictation/model-download.ts) checks for space first, goes to a `.part` file, resumes from what is there by a Range request, and takes the final name only once its checksum is right. The transfer lives in main, so it goes on with Settings or its window closed. Remove waits for the recordings under way to have their words, then ends the engine, which has the file open.

## A take

While the person talks, the engine reads the recording in pieces of about 10 seconds, each with 3 seconds of what is around it, cut at the quietest moment near the piece's end. Neighboring pieces overlap, and [`join-pieces.ts`](../../apps/studio/src/dictation-engine/join-pieces.ts) joins them by the time each word began. Stop then waits for the last piece alone, however long the recording. Reading pieces with nothing around them, cut at pauses, doubled the wrong words in noise.

Stop goes on recording for a moment ([`ReleaseTail`](../../apps/studio/src/client/lib/dictation-release-tail.ts)), since people press it while the last word is still being said: 40 ms when it was already quiet, about 200 ms as a rule, and up to 600 ms for someone still talking. Without it, a Stop a quarter of a second early lost the last word of one recording in four.

The microphone keeps the browser's echo cancellation, noise suppression and gain control, though the model reads as well without them, so that the sound played at Stop and anything else the speakers play stay out of the recording.

On a graphics chip (Apple silicon) the box also shows words as they are heard, from the model's streaming mode. They are for showing only and are replaced at Stop: a streamed read mostly loses the last period and gets more words wrong. The engine gives the model one processor thread there: only its last step runs on the processor, and split over several threads that step now and then held Stop up for seconds on a busy computer. The model can't stream and read at the same time, so the stream is closed for each piece and starts over where the piece ends. Live words that fall more than a second behind are dropped for that take. On a processor (Windows, Linux, Intel Macs) there are none. The box says Listening… and the words arrive at Stop.

The model now and then gives no words for a long stretch of clear speech ([the finding](../findings/the-speech-model-skips-whole-stretches.md)). A stretch of over 3 seconds with no word is given to a small speech detector, Silero VAD, which ships in `resources/`. When it hears speech there, the stretch is read again in shorter parts. A piece with no speech in it at all is not given to the model, which writes “Yeah.” for a cough.

`SpeechEngine.#land` is where final words leave for the box, and where any step over them would go.

## The process

- **Started** by the first recording and ended after five minutes without one, which gives back the model's memory.
- **A crash** costs nothing said: main keeps a take's audio until its words are out and gives it to the next process from the first sample. A second failure under the same take turns the graphics chip off for this version of the app on this computer (`dictationEngine` in the machine state).
- **Stopped** by asking. The process finishes the step in hand first: one killed while the graphics chip worked for it was left stuck in macOS's kernel, and the restart after that ended in a panic. Quit waits up to five seconds.
- **Offered** only where the engine loads. To find out, main starts the process once without a model. A Mac has everything the engine needs, so the offer doesn't wait for the answer there; elsewhere the microphone shows that it is starting for up to 5 seconds. A no that comes later takes the offer back, or cancels the download. The start also runs beside each download, because on a Mac the first one compiles the engine's Metal shaders, many seconds of work that macOS then keeps, and it should be over before the first recording. An older Windows without a recent enough Visual C++ runtime fails that, and dictation stays with the account. The app doesn't ship that runtime, because [its installed versions would refuse the update](../findings/a-microsoft-signed-library-stops-every-windows-update.md).

## Packaging

The engine's libraries are in `@transcribe-cpp/<platform>`, unpacked from the asar because the system loads them, with the Vulkan one left out. `electron-builder/verify-dictation-engine.ts` checks a package has them and that they load. The Windows ones are signed by name, listed there. The licenses folder carries the engine's, Hex's, and the model's license and notice.

## Measuring

`node scripts/measure-dictation.ts` in `apps/studio` runs prepared recordings through the engine's own process and writes what it heard and how long Stop waited. Its header has the format. Check a change to `dictation-engine/` on clear speech, speech in noise, recordings longer than a piece, and sounds with no speech in them, which must come back empty.

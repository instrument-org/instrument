# Speech

Instrument makes speech from English text on the person's own computer, with a voice model the app downloads once. Two things use it: **Listen**, which reads a reply aloud, and the agent's `speak` command, which writes audio files. Neither needs a key or an account, or a connection once the model is here.

## The model and the engine

- **The model** is Gradium's Phonon, English, with 42 voices. Its files are pinned by commit, size and SHA-256 in [`speech/release.ts`](../../packages/workspace/src/lib/speech/release.ts). The voices a person picks from are in [`packages/shared/src/speech.ts`](../../packages/shared/src/speech.ts).
- **The engine** is the `phonon-tts` package's WebAssembly, on the processor, so every platform runs the same bytes. A new engine is tested with this model and a new model with this engine.
- [`createSpeechEngine`](../../packages/workspace/src/lib/speech/engine.ts) runs it in a worker thread, which its first request starts and a quiet minute ends, since the loaded model takes a few hundred MB. It makes one request at a time, 80 ms of sound a step, so a caller plays or writes the start while the rest is made. `speakPiece` drops the quiet the model leaves at the end of each stretch and puts the pause asked for in its place.
- Text goes to the model a paragraph at a time, and a long paragraph in runs of its sentences (`speechPieces`), since a voice drifts over a long stretch.
- Main and the shell's process each have an engine of their own, so an agent writing an audiobook never holds up a reply being read.

## Getting the model

The model is 65 MB and the 42 voices 11 MB more. No build carries them, so nobody waits for them with an installer or gets them again with a reinstall. The engine's WebAssembly is in the app.

- **Where they are:** the runtime folder's `speech/<version>/`, shared by every workspace on the computer, where the version names the model's and the voices' commits (`speechVersion`). A new pin is a new folder, and the old one is deleted once the new one is whole.
- **In the background:** [`download-speech-files.ts`](../../apps/studio/src/electron-main/lib/download-speech-files.ts) gets every file about a minute after the Python base is installed, the person's own voice before the others. Offline, it waits for a connection. A failure goes only in the log, and it tries again after 10 minutes, then after twice as long each time, up to 6 hours.
- **When someone asks first:** Listen, a voice's sample in Settings and `speak` each call `SpeechDownload.get` ([`speech/download.ts`](../../packages/workspace/src/lib/speech/download.ts)), which starts the download or joins the one under way, puts the model and the voice asked for ahead of the rest, and answers once those are here. Whoever leaves before then leaves the download going.
- **One at a time:** main and the shell's process share `speech/download.lock`, which its holder touches every two seconds. The other waits for the same files, reading how far they are from their sizes, and takes over a lock nobody has touched for 15 seconds.
- **What can be trusted:** each file comes from Instrument's mirror, then Hugging Face ([`pinned-download.ts`](../../packages/workspace/src/lib/pinned-download.ts)), as `<name>.part`, which a later try goes on from. It takes its own name only once its SHA-256 matched. `get` takes the model's and the voice's again the first time a process uses each, about 70 ms, and downloads one that was damaged on the disk since: the engine makes noise or silence with most damage, and no error. The disk's free space is checked before the first file and again after one fails, since a full disk otherwise reads as a lost connection.

A checkout has the files in `apps/studio/resources/speech/`, vendored by [`download-speech.ts`](../../apps/studio/scripts/download-speech.ts) when dependencies are installed, and dev, tests and evals read them there with no download. Move that folder away to see a dev app download them. After a pin moves, run the "Sync download mirror" workflow.

## Listen

**What is read.** [`spoken-words.tsx`](../../apps/studio/src/client/components/listen/spoken-words.tsx) renders the reply with the plugins the transcript uses and walks the result, so there is no second reading of Markdown to keep in step. A table is said a row at a time, each cell after its column's heading. Code, files, pictures, charts, palettes and footnotes are left out. The voices read any language as if it were English, so [`other-language.ts`](../../apps/studio/src/client/components/listen/other-language.ts) checks the words at the press and a toast says when the reply is plainly in another one.

**How it plays.** The window calls `listen.read` with the pieces and the voice, and the call lasts as long as the reading: main makes the pieces in order and keeps them ([`electron-main/lib/listen.ts`](../../apps/studio/src/electron-main/lib/listen.ts)), and a window that closes or reloads ends its reading with its call. The sound comes over the app's own protocol, `reading/<id>/<piece>.wav`, whose handler answers with what is made and waits for the rest, so pitch at any speed, seeking and the media keys are Chromium's own.

- A source opens with three seconds of silence, which the player skips: Chromium reads that much of a sound before it plays any, and the words would otherwise wait on it.
- An address names the piece it starts at. Going to words that are made moves within the source; going to words that aren't takes a new one, and main makes that piece next.
- The total is a guess from the pieces made so far until all of them are ([`reading-lengths.ts`](../../apps/studio/src/client/components/listen/reading-lengths.ts)).

**Before the voice is here.** `listen.read` tells how far the download is before the reading begins. The button under the reply turns into a spinner that cancels, as a sample's does in Settings, and after half a second a toast shows the progress as an update's does ([`voice-download-toast.tsx`](../../apps/studio/src/client/components/listen/voice-download-toast.tsx)), so a download that fails at once, as with no connection, shows only that it failed. The player comes up once the voice is here. A download that fails ends the reading with a toast that says whether to check the connection or free up space.

**One sound at a time.** There is one reply and one voice sample at most, across windows: a new one of a kind replaces the old, and a sample, a page's sound, a dictation or another player in the app pauses the reply.

**Where it shows.** The button under the reply is Pause while its reply is read. The player is over the top of the chat ([`reply-player.tsx`](../../apps/studio/src/client/components/listen/reply-player.tsx)), and the transcript's top padding grows to clear it, with the scroll moved by as much so nothing under the pointer shifts. Away from the chat, the reply has a Now Playing card at the sidebar's foot, over a page's own; with the sidebar hidden nothing shows. The reading ends when no tab has the chat and no pane shows it ([`listen-host.tsx`](../../apps/studio/src/client/components/listen/listen-host.tsx)).

The voice and speed are this computer's preferences, in Settings › General and by `instrument settings`.

## The agent's `speak`

[`speak`](../../packages/workspace/src/lib/shell-commands/speak.ts) takes words, a text file or a script with a voice on each line ([`speak-script.ts`](../../packages/workspace/src/lib/shell-commands/speak-script.ts)), and writes a WAV or MP3. The voice model runs in the app's own process rather than under the native sandbox: it reads only the model's files and never the agent's. Text is read and the output file made through the shell's filesystem, which holds both to the chat's rules, and the bundled ffmpeg writes the sound under the sandbox, to a file beside the one asked for that takes its name once whole.

Where the voices aren't here yet, `speak` waits for them before it writes anything, says how far they are in its output, and says at the end that it downloaded them. When they can't be had, its error tells the agent what to tell the person.

The `text-to-speech` system skill says how to write for the ear and points at `local-ml` for other languages.

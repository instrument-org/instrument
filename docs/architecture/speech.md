# Speech

Instrument makes speech from English text on the person's own computer, with a voice model that ships in the app. Two things use it: **Listen**, which reads a reply aloud, and the agent's `speak` command, which writes audio files. Neither needs a connection, a key or an account.

## The model and the engine

- **The model** is Gradium's Phonon, English, with 42 voices. Its files are pinned by commit and SHA-256 in [`speech-release.ts`](../../apps/studio/electron-builder/speech-release.ts), fetched from Hugging Face by [`download-speech.ts`](../../apps/studio/scripts/download-speech.ts) and packed into every build. The voices a person picks from are in [`packages/shared/src/speech.ts`](../../packages/shared/src/speech.ts).
- **The engine** is the `phonon-tts` package's WebAssembly, on the processor, so every platform runs the same bytes. A new engine is tested with this model and a new model with this engine.
- [`createSpeechEngine`](../../packages/workspace/src/lib/speech/engine.ts) runs it in a worker thread, which its first request starts and a quiet minute ends, since the loaded model takes a few hundred MB. It makes one request at a time, 80 ms of sound a step, so a caller plays or writes the start while the rest is made. `speakPiece` drops the quiet the model leaves at the end of each stretch and puts the pause asked for in its place.
- Text goes to the model a paragraph at a time, and a long paragraph in runs of its sentences (`speechPieces`), since a voice drifts over a long stretch.
- Main and the shell's process each have an engine of their own, so an agent writing an audiobook never holds up a reply being read.

## Listen

**What is read.** [`spoken-words.tsx`](../../apps/studio/src/client/components/listen/spoken-words.tsx) renders the reply with the plugins the transcript uses and walks the result, so there is no second reading of Markdown to keep in step. A table is said a row at a time, each cell after its column's heading. Code, files, pictures, charts, palettes and footnotes are left out. The voices read any language as if it were English, so [`other-language.ts`](../../apps/studio/src/client/components/listen/other-language.ts) checks the words at the press and a toast says when the reply is plainly in another one.

**How it plays.** The window calls `listen.read` with the pieces and the voice, and the call lasts as long as the reading: main makes the pieces in order and keeps them ([`electron-main/lib/listen.ts`](../../apps/studio/src/electron-main/lib/listen.ts)), and a window that closes or reloads ends its reading with its call. The sound comes over the app's own protocol, `reading/<id>/<piece>.wav`, whose handler answers with what is made and waits for the rest, so pitch at any speed, seeking and the media keys are Chromium's own.

- A source opens with three seconds of silence, which the player skips: Chromium reads that much of a sound before it plays any, and the words would otherwise wait on it.
- An address names the piece it starts at. Going to words that are made moves within the source; going to words that aren't takes a new one, and main makes that piece next.
- The total is a guess from the pieces made so far until all of them are ([`reading-lengths.ts`](../../apps/studio/src/client/components/listen/reading-lengths.ts)).

**One sound at a time.** There is one reply and one voice sample at most, across windows: a new one of a kind replaces the old, and a sample, a page's sound, a dictation or another player in the app pauses the reply.

**Where it shows.** The button under the reply is Pause while its reply is read. The player is over the top of the chat ([`reply-player.tsx`](../../apps/studio/src/client/components/listen/reply-player.tsx)), and the transcript's top padding grows to clear it, with the scroll moved by as much so nothing under the pointer shifts. Away from the chat, the reply has a Now Playing card at the sidebar's foot, over a page's own; with the sidebar hidden nothing shows. The reading ends when no tab has the chat and no pane shows it ([`listen-host.tsx`](../../apps/studio/src/client/components/listen/listen-host.tsx)).

The voice and speed are this computer's preferences, in Settings › General and by `instrument settings`.

## The agent's `speak`

[`speak`](../../packages/workspace/src/lib/shell-commands/speak.ts) takes words, a text file or a script with a voice on each line ([`speak-script.ts`](../../packages/workspace/src/lib/shell-commands/speak-script.ts)), and writes a WAV or MP3. The voice model runs in the app's own process rather than under the native sandbox: it reads only the model's files and never the agent's. Text is read and the output file made through the shell's filesystem, which holds both to the chat's rules, and the bundled ffmpeg writes the sound under the sandbox, to a file beside the one asked for that takes its name once whole.

The `text-to-speech` system skill says how to write for the ear and points at `local-ml` for other languages.

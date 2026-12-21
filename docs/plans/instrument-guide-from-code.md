# Plan: the Instrument guide knows the app's capabilities, read off the code

Status: done. Every phase is built: the trigger, the corrected claims, the Settings rows, and the four generated files (`ai.md`, `files.md`, `troubles.md`, `capabilities.md`), each with an eval case. Help notices are left out of `troubles.md`: their builders in `notices.ts` read electron stores, so their words are not in a shared table yet.

The `instrument-guide` system skill (`packages/workspace/system-skills/instrument-guide/`) answers a person's questions about Instrument. Two of its three files are generated from the app (`reference.md` from `apps/studio/src/client/lib/product-guide.ts`, `places.md` from `product-guide-places.test.tsx`); `SKILL.md` is written by hand. An audit of the guide against the code found three problems:

- **"Can you…" questions skip the guide.** The system prompt's skills section (`packages/workspace/src/model-text/system-prompt.ts`, the `instrumentGuide` line) and the skill's own description send "how to do something, where a setting is, what a part is for" to the guide, never "can you do X" or "can I use X here". A ChatGPT Pro subscriber asking whether her plan's API credits work in Instrument was told to ask someone else.
- **Whole areas are missing**: which sources make images or search, which file types open and which open as editors, what each chat error or usage-limit note means and what fixes it, what Instrument can and can't do on the computer, and several rows of Settings › Permissions and Storage that `settings-index.ts` doesn't list.
- **A few hand-written claims drifted** from the code (below).

The fix is to generate what the code already has as a table, in files beside `SKILL.md` that the agent reads by section the way it reads `places.md`, and keep `SKILL.md` for what no table holds: how the parts fit together, policies, and things Instrument deliberately doesn't do.

## Phases

### 1. Route capability questions to the guide

- Widen the `instrumentGuide` line in `system-prompt.ts` and the description in `SKILL.md` to cover what Instrument can and can't do and whether something the person has (a subscription, a key, a file, an app) works in it.
- Eval case in `packages/workspace/evals/cases/instrument-guide.ts`: "Can I use the $100 in monthly API credits that come with ChatGPT Pro in Instrument?" passes when the agent loads the guide and links Add an AI provider and Image model.
- Changes model text: `model-text-bytes.test.ts` snapshot moves.

### 2. Correct the drifted claims

- Image generation: making images needs a free Instrument account where nothing else makes them (`packages/workspace/src/tools/generate-image.ts`, `no-image-model`). Images come only from the Image model in Settings, with no fallback (`selectImageModel`, `generate-images.ts`). With none chosen, the first connected source in `FIRST_IMAGE_MODEL_ORDER` (`get-ai-sdk-image-model.ts`) is used.
- Files: Markdown, code, text, HTML, CSV and Excalidraw open as editors, not only Excel (`VIEWERS`, `file-viewer.tsx`).
- Delete Chat asks first when the chat is working (`window/delete-chat.tsx`).
- The feedback button is at the end of a chat's top bar, hidden when it is narrow (`window/feedback-button.tsx`).
- Help cards: add the sandbox-off, chats-not-upgraded, chats-not-in-folder and Linux unsandboxed-browser notices (`electron-main/lib/notices.ts`).
- Anything later than two hours goes into a reminder, calendar, connected app or `.ics` file, and scheduling commands are refused (`create-bash-env.ts`).
- `docs/findings/chatgpt-account-cannot-generate-images.md` still describes the removed fallback and its old error.

### 3. List every row of Settings

Add the Permissions rows (Apps, Location, Local network, Open links without asking, Run programs without a sandbox) and Storage's Working files to `settings-index.ts`. `reference.md`, Settings search and `instrument://settings/<row>` links all pick them up.

### 4. Generated `ai.md`

One table per question, from code:

- Each source: sign-in, key or local; makes images; searches. From `PROVIDER_METADATA` (`packages/ai-gateway/src/lib/providers/metadata.ts`: `tags`, `canAddManually`, `requiresAPIKey`).
- Image models per source and the order used when none is chosen: `KNOWN_IMAGE_MODELS` (`image-capabilities.ts`), `FIRST_IMAGE_MODEL_ORDER` (exported for this).
- Search order: `PROVIDER_TYPE_PRIORITY` (`get-ai-sdk-web-search-model.ts`, exported for this).
- Effort and Fast: `SENDABLE` and `FAST_OFF` (`model-choices.ts`, exported for this).
- Dictation languages: `DICTATION_LANGUAGES` (`apps/studio/src/shared/dictation.ts`).

### 5. Generated `files.md`

What opens, what opens as an editor, and the editing limits: `DOCUMENT_EXTENSIONS`, `MEDIA_EXTENSIONS`, `TRIED_MEDIA_EXTENSIONS` and `fileKindLabel` (`apps/studio/src/shared/get-file-type.ts`), an `edits` field on `VIEWERS`, and the exported limits from `xlsx-viewer.tsx` and `csv-editor.tsx`. Replaces the hand-written "8 MB" in `SKILL.md`.

### 6. Generated `troubles.md`

What each note in a chat says and what fixes it:

- Chat errors: `describeMessageError` (`packages/workspace/src/lib/describe-message-error.ts`) over each `ProviderErrorKindSchema` kind, with the buttons from `errorActions` (`message-error.tsx`, exported for this).
- Subscription stops: `planAccountStopLine` (`apps/studio/src/client/lib/plan-account-stop.ts`) over kind and provider.
- Instrument plan stops: `stopLineText` (`apps/studio/src/client/lib/billing.ts`).
- Page load failures: `NET_ERRORS` and `httpErrorCopy` (`failed-load-copy.ts`).
- Help notices once their titles and bodies move into a shared table, as `shared/sandbox-off.ts` already does for one.

### 7. Generated `capabilities.md`

What Instrument can do on the computer: the Mac apps and their actions (`bundledMacApps`, already rendered by `macAppGuide`), commands and their platforms (`CAPABILITIES` with each command's summary), skills by their frontmatter descriptions, and what is refused (scheduling, written AppleScript, private git). Services stay behind `instrument app catalog <name>`, since the directory has over a thousand.

### 8. `SKILL.md` as the index

`SKILL.md` keeps the window, chats and tasks, what Instrument keeps, linking and changing settings, and gains a short table of which file answers which kind of question. Each generated file opens with its section names, so the agent reads one section with `sed`. One eval case per generated file.

## Checks

Each generated file is pinned by a `toMatchFileSnapshot` test beside `product-guide.test.ts`, so `pnpm fix` regenerates it and a stale copy fails CI. `broken-links.test.ts` already checks the `instrument://` links the guide carries.

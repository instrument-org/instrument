# The image model is a setting

Status: open. Steps 2 to 5 are built: the catalog, the setting and its runtime, the Settings row and picker, and which model made it; step 1 is the API's. Where the image model appears in the composer's model picker is undecided and left out; everything else below is agreed.

## Why

Which model makes a chat's images is decided out of sight today. `selectImageProviderConfigs` (`packages/ai-gateway/src/lib/get-ai-sdk-image-model.ts`) takes the chat's own connection when it makes images, otherwise the first connection of each kind in `OWN_PROVIDER_TYPE_PRIORITY`, then Instrument's, and `streamImages` (`packages/workspace/src/lib/generate-images.ts`) moves on to the next when Instrument refuses. So:

- the person never sees or picks the model, and a chat on another account can make images with a different one;
- with two accounts of one kind (two Grok accounts), nothing chooses which is used;
- a refusal can quietly spend from another connection the person never meant for images;
- the image catalog (`image-capabilities.ts`) knows one model per provider kind, so a connection that runs several (OpenRouter, an OpenAI key) offers only the one the code chose.

## What it becomes

One image model for the workspace, chosen in Settings like the Default model, and used for every image a chat makes, from `generate_image` and from `instrument.images.generate` alike. There is no fallback: the setting always wins, and when its model fails the agent says so and links the setting.

### The setting

- Stored as a model URI beside `defaultModelURI` in the workspace's preferences (`stores/workspace/preferences.ts`): `imageModelURI`. The URI names the model and the connection (`providerConfigId`), so it says which of two Grok accounts makes the images. Preferences are per computer, as the Default model is.
- Set by the app once, the first time it is needed with none stored, to what today's order would pick, and recorded in the action log as the app's change (as `setDefaultModelAsApp` does). After that it moves only when the person picks.
- A connection signed out keeps the pick, and the agent's error says to sign in again. A connection removed clears it, with a toast that offers Change; the next image sets it again as above.
- Instrument's own entries are Auto (`instrument/auto-image`, routed by the API) and pinned models without version numbers (ChatGPT images, Nano Banana), served by the API. Auto is Instrument's default and never goes out of date; a pinned model that is replaced gets the same upgrade banner the chat model picker shows (`lib/model-status.ts`).

### Settings

- An Image model row under Default model, opening the chat model picker's panel with image models: connections down the rail, each connection's image models in the list, the maker's icon and the model's name on one line (`ModelMakerIcon`). No "Replaced by" rows.
- Add a provider from this panel offers only providers that make images, and returns with the new connection's model picked.
- The Grok rail entry switches between Grok accounts with the existing account menu.
- Signed out with nothing that makes images, the panel offers the trial and Add a provider.

### Runtime

- `WorkspaceConfig` gains the stored image model URI beside `getAIProviderConfigs`. The image tool resolves exactly that model on that connection; `selectImageProviderConfigs`, the chat-connection-first rule and the refusal loop in `streamImages` are deleted.
- A failure returns the provider's error with the model and connection named, and the Settings link `instrument://settings/image-model` (a Settings link like `instrument://settings/version`, opening on the Image model row), so the agent can tell the person in plain words what to change.
- The system information's image options (`imageOptionsFor` in `packages/workspace/src/lib/environment.ts`) describe the setting's model rather than one derived from the chat's model, and a change of the setting reaches a running chat as the environment change it already carries for `imageOptions`.

### Catalog

`image-capabilities.ts` is keyed by model rather than provider kind: each image model a connection runs, with the aspect ratios, quality and background values it takes. Each connection lists its image models (OpenRouter's from its catalog's image output modality, the others from known lists), which is what the picker shows and what `describeImageParameters` reads.

### Which model made it

- An image step's model is already stored on its output (`modelId`, `provider`) and named by `resolveImageModelName`. The folded turn's Worked row shows that model's maker icon among its badges, and the work summary's facts (`factLines` in `packages/workspace/src/lib/chat/work-summary.ts`) gain an images line with the model and count, so the summary can name it.
- An image a script makes leaves no image step, so its model goes into the shell call's step facts as a new field inside the `stepFacts` data part, which older builds read without it.

## Compatibility

- Old chats: tool parts are read loosely, and the image card already reads both the old and the new input shapes.
- Older builds reading `preferences.json` with `imageModelURI` in it: check that their schema read and electron-store's whole-file write keep a key they do not know, as the Default model's later keys needed.
- Older builds keep calling `instrument/auto-image`, which keeps its id.

## Order

1. API: Instrument's image lineup (private repo).
2. Catalog keyed by model, with each connection's image models.
3. The setting, its first-time value, reset on removal, and the runtime with the fallback deleted.
4. Settings row and picker.
5. Which model made it: Worked row badge, summary fact, script step facts.

## Later

- Where the image model shows in the composer's model picker.
- Several image models switched on, the person naming one in a message ("use Grok for this").
- The agent asking the person to sign in to a provider account through the apps sign-in, as it does for an app.

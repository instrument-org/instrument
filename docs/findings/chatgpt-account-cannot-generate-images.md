# A ChatGPT account cannot generate images, so a plan-only user has no image tool

**Status:** known, by design upstream. Checked 2026-10-04 against OpenAI's [preview limitations](https://developers.openai.com/siwc/token-sharing-open-source/preview-limitations) for Sign in with ChatGPT.

## What OpenAI allows

The plan token works only on `POST /v1/responses`, with `store: false` and `stream: true`. The preview limitations list what it refuses: "Image generation, file search, Code Interpreter, native computer use, hosted MCP/connectors, and Responses `tool_search`". There is no `/v1/images` either. Hosted `web_search` is accepted, which is why the plan is a search provider and not an image one.

## What we do

The `chatgpt-account` entry in [`metadata.ts`](../../packages/ai-gateway/src/lib/providers/metadata.ts) carries only the `webSearch` tag, so `filterImageGenerationConfigs` never offers it. Images are made with the Image model in Settings; with none chosen, the first connected source in `FIRST_IMAGE_MODEL_ORDER` in [`get-ai-sdk-image-model.ts`](../../packages/ai-gateway/src/lib/get-ai-sdk-image-model.ts), Instrument's own last. With only a ChatGPT account signed in and no Instrument account, there is none, and the tool says "Making images needs a free Instrument account." A ChatGPT subscriber gets GPT Image by adding an OpenAI key, which the API credits ChatGPT Pro and Business include can pay for.

## What might change it

- OpenAI adding the `image_generation` tool to the plan route. Recheck the preview limitations page when it changes.
- Another image provider alongside the plan. Under the Sign in with ChatGPT Terms §2 the plan must work without any other paid service, so that can only be an optional addition.

# Local models on common hardware cannot run the product

**Status:** closed, measured 2026-12-22 and 2026-12-23 on seven of the product's own evals, three runs each. The model a computer with 16 GB of memory can just run (Gemma 4 12B) passed 14 of 21 and reported broken work as done. A model that is good enough (Qwen 4 35B, 20 of 21) needs about 24 GB to itself. Reopen when a model needing 12 GB or less passes about as many as Qwen 4 35B did, using the method below.

Companion reading: [Local models stay behind a provider the person sets up](../decisions/2026-12-23-local-models-stay-behind-a-provider-the-person-sets-up.md), what we do about it. [Apple's Foundation Models cannot run the product](apple-foundation-models-cannot-run-the-product.md) and [which Workers AI models can run the product](which-workers-ai-models-can-run-the-product.md) ask the same question of other models.

## The short answer

| | Gemma 4 12B | Qwen 4 35B | Haiku 5.5, the control |
| --- | --- | --- | --- |
| Full passes of 21 | 14 | 20 | 21 |
| Download | 7.2 GB | 32.0 GB | |
| Graphics memory with a 131,072-token window | 10.9 GB | 22.1 GB | |
| Computer it needs | a Mac with 32 GB, or 16 to 24 GB with other work closed; a PC with a 12 GB card | a Mac with 64 GB, or 36 GB with nearly everything closed; a PC with a 24 GB card | |
| Trustworthy on multi-step work | no | yes, on these jobs | yes |

The memory figures include about 0.8 GB for Windows. The computers in the fourth row are worked out for a 65,536-token window, not tried one by one. An 8 GB Mac and a PC with an 8 GB card and 16 GB of memory fit none of these models. A PC without a graphics card has room for some of these models but takes many minutes to read a chat's first message, so none is usable there.

## Method

The product's own agent, prompt, tools and evals, with the model swapped. The models ran in llama.cpp's server (build b13171) on a Windows PC with a 24 GB graphics card, one job at a time, with a 131,072-token window and one chat slot. Haiku 5.5 had done the same jobs three times each with the same agent. Thinking was left at each model's default.

| Model | File | Revision |
| --- | --- | --- |
| Gemma 4 12B | `ggml-org/gemma-4-12B-it-GGUF`, `Q4_0` | `501d13dba70e3c02b1b12c78fd9e6b08ad413960` |
| Qwen 4 35B | `unsloth/Qwen4-35B-A3B-GGUF`, `UD-IQ4_XS` | `3260a77d6f04ad2a5b227b1915b6a1d148140fad` |
| Qwen 3.8 27B | `ggml-org/Qwen3.8-27B-GGUF`, `Q4_K_M` | `04022f64f79dd60cc01a1916a0021683f6bf5a06` |

All three are Apache-2.0. Web searches went through the search Haiku used, so every model saw the same results. Neither Gemma nor Qwen 4 was given its vision file, so neither could look at a picture or at its own pages.

## What they did

Full passes out of three:

| Eval | Job | Haiku 5.5 | Gemma 4 12B | Qwen 4 35B |
| --- | --- | --- | --- | --- |
| `app-scripting-errand-google` | Edit three Google Docs, add a calendar event, draft an email | 3 | 0 | 3 |
| `browser-playlist-build` | Build a 16-song playlist on a website | 3 | 3 | 2 |
| `cost-downloads-cleanup` | Sort a Downloads folder | 3 | 3 | 3 |
| `cost-hacker-news-digest` | Write a digest of Hacker News | 3 | 3 | 3 |
| `cost-headphones-comparison` | Compare two headphones on a page | 3 | 2 | 3 |
| `cost-research-brief` | Write a one-page research brief | 3 | 3 | 3 |
| `document-design-report` | Make a PDF report for a board | 3 | 0 | 3 |
| **Total** | | **21** | **14** | **20** |

No counted run failed because of the setup. Qwen 3.8 27B was a spare: 7 of 8 runs passed and one hit the 25-minute limit, too few to compare. It needs 21.3 GB, so it doesn't change the answer for common hardware.

### Gemma's count flatters it

The digest, headphones, brief and Downloads checks mostly ask whether something was delivered, so the results were read too.

- In all three email runs it saved an unreadable draft and told the person the email was ready. This is the failure that rules it out: the person has no reason to look.
- One board report showed a region's revenue as $17,700 instead of $717,700.
- It searched once or twice, opened almost no pages, and wrote thin briefs. One listed a rebate from a power company that doesn't serve the city in question.
- One report run ended when the model repeated itself until the app stopped it. One headphones run stopped before making the page.

Qwen 4 opened its sources, got the board report's totals right in all three runs, and said what it could not check. Its one failure stopped partway through thinking, with one song added and no reply.

### Small tasks don't predict this

On the eight small tasks from the [Apple finding](apple-foundation-models-cannot-run-the-product.md), rebuilt from its descriptions, with a two-sentence prompt and four tools, Gemma passed 24 of 24 where Apple's model passed 9. The same model then failed a third of the product's jobs. A model that looks fine in a short demo has shown nothing about a long chat.

## Memory and speed

- **A chat needs a large window.** The first message is about 25,000 tokens. Runs that went past 65,536 tokens: 2 of 21 for Gemma, 7 of 21 for Qwen 4, 10 of 21 for Haiku. How well either model does once a chat has to be condensed was not tested.
- **The file's size is not the memory it needs.** 11.5 GB of Qwen 4's 32 GB is a lookup table read from disk as needed, and its conversation costs only 1.3 GB for 65,536 tokens.
- **Speed on a fast Mac is bearable.** On an M5 Max with 36 GB, busy with other work, Gemma wrote 35 to 38 tokens a second in a short chat and 26 to 30 after 30,000 tokens. The first word of a 30,000-token chat took 31 to 33 seconds, and the next message 1 second. Base chips have far less memory bandwidth: a 16 GB M4 is predicted to write about 14 tokens a second. None was measured.
- **A model can take the whole computer down.** Qwen 4 was predicted to need 23.7 GB with a 65,536-token window. Loaded on that 36 GB Mac beside other heavy work, it helped freeze it, with 3% of memory left. A graphics chip pins a model's memory, so everything else is squeezed out.

## What building it in would take

llama.cpp already does the running, chat format, tool calls and reuse of what a chat has read. The rest is ours to build:

- **A short list of models kept by hand**, each pinned to a commit, a size and a SHA-256. Hugging Face serves the files and expects apps to use it that way, so we host only the list.
- **A downloader** that resumes, notices a stall and checks the hash, and an engine build chosen for each platform.
- **A memory check that counts the whole conversation**, not the file alone. LlamaBarn sized for 4,096 tokens and suggested models that made its users' Macs swap.
- **Protection while it runs.** Refuse to start unless the larger of 6 GB or a fifth of memory stays free, watch free memory from before loading, and stop the engine below 15%. Unload it when idle, and leave nothing running after a crash.
- **A suggestion rule.** Offer the strongest model that writes at least 10 tokens a second, and recommend one only when it uses at most a third of all memory, since people have other things open.

## For people who connect their own server today

- Ollama's default window is 4,096 tokens on a computer with under 23 GB of graphics memory, smaller than a chat's first message. The provider form warns about a small window.
- The app reads token counts and the loaded window from a server the person runs (`packages/ai-gateway/src/lib/note-context-length.ts`), so a long chat is condensed before the server refuses it. That was checked against a real `llama-server`, not against LM Studio, Jan, LocalAI, vLLM or Ollama.

## Limits of this measurement

One model of the size common hardware can run was tested properly, on seven jobs with three runs each. Gemma 4 26B, which needs about 16 GB and so a 32 GB Mac, was never run on these jobs and is the first one to try next. The result is about multi-step agent work. A narrow job with one input and one output may suit a small local model well.

## When to look again

Rerun the same seven evals, three runs each, with a 131,072-token window, and read the results as well as the counts. The bar is a model needing 12 GB or less that passes about 20 of 21 and never reports broken work as done. Memory that common computers come with counts too: if 32 GB becomes ordinary, Qwen 4's size is within reach.

# A ChatGPT account's default thinking level is its own

**Status:** working as designed, measured 2026-12-16 on 3.1.3; three edges below are open.

## What was seen

On the same release, the level picker for GPT-6.3 Astra said "Default (Medium)" for one ChatGPT account and "Default (Light)" for another. Each account's catalog (`/v1/models` on the plan) names a different `default_reasoning_level` for the same model:

| Model | Account A | Account B (Plus) |
| --- | --- | --- |
| `gpt-6.3-astra` | medium | low |
| `gpt-6.2-astra` | low | low |
| `gpt-6-astra` | medium | low |

Account A's plan was not checked. Account B's catalog said low at 12:52, 15:05 and 15:43 that day, and A's said medium at 13:08, so this is not a default that changed over the day. Account B's lists back to early November also say low for `gpt-6-astra`. OpenAI sets the default per account, by plan or by experiment.

## Why the app follows it

Nothing in the app names a default for a ChatGPT plan, and none should:

- `fetch-models/chatgpt.ts` copies each model's `default_reasoning_level` and `supported_reasoning_levels` from the account's catalog, which is read fresh on every model list.
- With no level chosen, `turnRequest` asks for `catalogEffort(model)` (`reasoning-effort.ts`), which is that same default, so the request names the level the account would have run at anyway.
- The picker labels its default from it too (`modelChoicesFor` in `model-choices.ts`). Our API's `/models/settings` serves a ChatGPT plan only level labels (low reads "Light") and `refusedEfforts`, no per-model default.

So two accounts on one build can see and send different defaults, and each matches what Codex does for that account.

## Open edges

- **No `client_version`.** Codex asks for `/v1/models?client_version=<its version>`; the app asks with none. On account B both answered the same, but the catalog could vary by client version on other accounts.
- **A default off our ladder is dropped.** `catalogEffort` keeps only none, low, medium, high and max. A catalog default of `xhigh` sends no level (the plan's own default then stands, unverified) and the picker shows no default label. No ChatGPT model defaults to `xhigh` today.
- **A failed list falls back without a word.** When the catalog fetch fails, `fetchModelsForProvider` serves the last list saved in `model-cache.json` (`fetch-models.ts`), so a stale default would look current. Account A's saved list was last written before the release it was running was published; whether its fetches were failing or no picker had opened since the update was not settled.

## Checking an account

Codex CLI keeps the same catalog in its models cache. The app's copy is `model-cache.json` in Electron's userData, keyed by connection, with each model's `reasoning.defaultEffort`. A chat cannot read either: the app's own data is closed to every chat ([agent-sandbox.md](../architecture/agent-sandbox.md)).

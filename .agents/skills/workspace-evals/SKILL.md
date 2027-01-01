---
name: workspace-evals
description: Run, write, or read Instrument agent evals (`pnpm eval`) against real models, including chat evals that hand work to tasks. Use once an eval is the chosen check (the validate-changes skill decides that), or when adding a case under packages/workspace/evals/cases/ or reading eval-results.local.
---

# Workspace evals

`packages/workspace/evals/` boots the real workspace and runs the actual agent loop against real models. `evals/cases/` holds committed cases with assertions; `--prompt` runs a throwaway one.

The harness is the agents' own tool. Nobody runs evals by hand, so it serves whatever check you need next: when a behavior cannot be expressed as a case (a state the run never reaches, a wait it cannot script, an assertion with no helper), change the harness until it can, rather than recording the behavior as untested.

Writing a case, extending the harness, and running a few cases on Claude Haiku 5.5 need no ask: run them serially under the default cost cap, and report what they cost. Any other model, or a run of the whole suite, waits for the go-ahead: propose it with the cases, models, why, and rough cost. A subagent runs one of those only when its brief carries that go-ahead, and stays inside it.

`pnpm eval` also exists at the repo root, so none of these need a `cd` first.

```bash
pnpm eval models [pattern]                        # what the providers can run today
pnpm eval list                                    # committed cases
pnpm eval run [pattern] --model <model> --paid     # run them
pnpm eval run --yes --prompt "..." --model <model> --paid # one ad-hoc case
pnpm eval --help                                  # every option
pnpm eval report <workspace-dir>                  # re-report a past run, at no cost
```

`--model` is required and repeats to build a case by model matrix: `claude:<id>` is the signed-in Claude account, `cf:<id>` Workers AI, a bare slug OpenRouter, and a full model URI pins any configured provider. `--paid` is required before any metered model runs. `--repeat <n>` runs each case that many times, `--effort` sets the reasoning effort on every task, and `--dry-run` prints the plan.

Read [references/harness.md](references/harness.md) before you:

- compare a run with and without a note (`--without`), or score an edited bundled or registry skill (`--fresh-runtime`, `APP_REGISTRY_DIR_PATH`)
- run on the ChatGPT account, a second Claude account, or with another price step
- script against the results, rescore an old run, or chase where a run's files and disk space went
- measure hand-offs between a chat and its tasks

## Choosing models

**Claude Haiku 5.5 on the Claude account is the model to test on, and the only one to run unless the person names others**: `pnpm eval run <cases> --model claude:haiku-5.5 --paid`. It is the lowest intelligence level the product supports: what works for it works at least as well on every model above it, so a second or third model adds cost rather than confidence. A case that hinges on the agent's own judgment gets `--repeat 3` or more, since the spread between runs of one model outweighs most differences between models. Haiku may also run through OpenRouter (`--model anthropic/claude-haiku-5.5`); a bigger Claude model never does.

Workers AI (`cf:<id>`) runs without `--paid`, but every model on it leaves finished work in the chat's folder rather than the person's, so a run on one says nothing about where work goes.

Say which models you ran in the same breath as the result: one that does not name its models is not a result anyone can weigh. `pnpm eval models [pattern]` lists what the providers can run today, each spelled the way `--model` takes it.

## Writing a case

A case built from a problem report reproduces the failure's shape, never the person's words, files or an identifying subject: reword every prompt, change the subject, use public-domain or drawn fixtures, and say where a fixture came from. Running the verbatim wording locally to confirm a reproduction is fine; committing it is not.

People never ask for work "in the background" or "as a task": whether work forks is the harness's call. A case's prompt never cues it, and no case fails a run only because no task started; judge forking by what the person gets (the chat stays free, stop stops it, the result lands). A low fork rate is fine, so never add prompt lines that push forking up.

## Running

A run stops itself at `--max-run-cost` ($2, its model requests and searches together) or `--max-run-seconds` (1800, for the whole run, follow-ups included); `0` disables either. Such a run is reported as `Stopped`, which is not a failure.

Every run gets a home directory of its own, and each folder a case attaches is copied into it, since a chat reaches the person's whole home and would otherwise write to their actual files. Still run a few cases at a time, one after another (`--concurrency 1`): each run is a whole workspace on a computer other sessions share.

Cases without `macApps` reach this Mac's real apps (`osascript` is a sandbox command), so a run can leave reminders or calendar events, or install a LaunchAgent in the real home. After a run, check `~/Library/LaunchAgents`, `crontab -l` and `atq`, remove what it installed, and report what it left. Never run a case that could send a real message unless the send waits on a choice.

## Reading the results

Results land in `eval-results.local/<timestamp>/<case>/<model>/`. Read `session.md`, the rendered transcript, with `transcript-digest <session.md>` before opening it whole: the tool sequence is the result, not the agent's closing summary. `assertions.json` and `stats.json` are beside it, and `summary.json` at the top holds every result (`--json` prints the same).

- **Errored**: a model request was refused, or the run ended mid-call. Its assertions describe a run that never happened, so they are left out of the pass rate. Look for these first.
- **Unscored** (`?`): the judge model that scores some assertions had no key, failed or gave no verdict. A run whose assertions are all unscored measured nothing.
- `run` and `report` exit non-zero when an assertion failed or a request was refused.
- Each run's cost is `billed` (what the provider reported) or an `estimate` from the catalog price, with searches apart.

After changing an assertion, `pnpm eval report <workspace-dir>` scores the recorded run again at no cost; the run prints the path, which lasts 30 days.

## Chat evals

`kind: "chat"` (or `--chat` with `--prompt`) runs a case through the agent the user talks to, which does quick work itself and hands the rest to tasks with `instrument task new`, each a child session in the chat's records. Write assertions that pass either way: score what landed and what the user was told, reading the chat's own session beside its tasks'. These things differ from an ordinary case:

- The run is not over when the conversation's turn ends. If it started tasks, they are still running and the wake that carries their results back is 1.5s behind them. The harness waits for the whole tree to go quiet, so `usage` is the conversation alone and `treeUsage` is what the run actually cost.
- Assertions get `childSessions()` alongside `sessions`, because the work being scored may have happened in a task rather than in the conversation.
- `finishesAs` stands in for the tasks when only the conversation's reply to a finish is being scored: each task it starts is stopped once the first turn settles, and the conversation is woken through the real wake path with the receipt and the window tabs the case scripts. It is also the only way a finish note names a window tab, since a run's tasks browse in a Chrome of their own.

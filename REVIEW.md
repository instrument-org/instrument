# Review instructions

How to calibrate a review of this repo, whether of a pull request, a branch, or the last few days of commits. Correctness and user impact come first; the rest of this file only tunes what gets flagged and how.

## What counts as Important

A concrete defect that should be fixed before it ships: a correctness bug, a security hole, a regression. These areas deserve the most attention here:

- **Security.** Judge a finding against [`docs/architecture/threat-model.md`](docs/architecture/threat-model.md). One that crosses a line it protects is Important; one its "Do not fix" list names is not reported.
- **Containment.** Anything that lets the agent reach further than Settings › Permissions allows, at any layer: the in-process rules the shell and file tools follow, the operating system's sandbox around the programs it starts, and what the app runs outside the sandbox on the agent's behalf. Narrowing is fine; widening is Important.
- **The person's data.** A change must not lose, overwrite, or strand what a workspace keeps: a chat's records and its work folder, the person's own folders at the workspace's top level, this computer's files in the workspace's machine folder, and what earlier builds left for the migrations to read. A changed stored shape still reads what the previous release wrote, or ships a migration. The root `CLAUDE.md` describes the layout.
- **Privacy.** Prompts, messages, file contents, paths, keys, and `.env` values must not reach telemetry, logs, or a network destination they were not meant for.
- **Agent turns.** Deterministic tool, prompt, message-assembly, or state defects that make a turn fail, hang, or silently drop state.
- **Studio's privilege boundary.** The renderer reaches Electron, Node, and the remote API only through the preload API and main-process RPC. No lint rule catches a direct import.
- **Packaging.** A change that works under `pnpm dev` but breaks or bloats the packaged app, such as a dependency in the wrong list or a native binary left inside the asar.
- **Brittleness.** Correctness that rests on something nothing in the repo can check: control flow that matches text we don't own (another program's stderr, a provider's error message, a model's phrasing) where a code, exit status or structured field exists; a timeout or frame count standing in for an event; a read error taken as "missing" and the default then written back over the real file; a path check that only knows `/`. Report it with the input that breaks it: a reworded CLI message, a slow disk, a file another program holds, a Windows path.

- **Copy that misstates what happens.** A confirmation, warning or error the code contradicts: it leaves out something the press deletes, promises a restore that doesn't happen, or can be read as the opposite. Compare the line with the handler behind it, in every state the line appears in. A change to what a press deletes checks the words on the button and dialog too.

Naming, structure, refactors, other prose, and test layout are Nits at most.

## Outgrown structure

State grows one field, flag or map per fix until its pieces stop agreeing, and the next fix is then a bug in the gap between them. Ask these of a diff that adds a piece to existing state, and of a whole area when auditing it on purpose (the [2026-12-12 review](docs/reviews/2026-12-12-outgrown-structures.md) is the worked example, and the commits named here are the repo's own fixes of each shape). A shape is Important when you can give the sequence it breaks on; without one it is a Nit, worth naming when the diff adds the next piece to it.

- **Parallel maps or sets keyed by one id.** Are they one object's state? Does every delete clear all of them, and should they survive when the same id comes back (a remount, a reopen)? (`d325c9555`)
- **Several `useState`s, refs or flags whose combination decides what shows.** Would one reducer or stage make the bad combinations unrepresentable? (`0aa798f76`)
- **Two writers of one value.** Can one side ask by name instead? (`28544eadb`)
- **Several parties deciding one fact at different times.** Who owns it, and is its rule pure? (`cd7c8ab71`)
- **The same switch over a kind in several files, or a hand list of a closed set a registry already answers.** Type the reader as an exhaustive record. (`9f9f6e402`)
- **Booleans or optional fields standing for one stage or kind.** Is it a stage enum or a discriminated union? A stored shape keeps its bytes and is classified on read. (`7348495df`)
- **A feature building its own copy of a mechanism.** Did one copy get a guard the siblings lack? (`3a79c7a20`)
- **A whole record read, changed in one field and saved, where the save diffs against current state.** Every stale field then reads as an intended change; write the one change by name.
- **Module state changed inside a read-modify-write updater.** What if the write after it fails?
- **A child's "already asked" set over a parent's cache, or a selection kept by index in a live list.** What happens when the parent drops an entry, or the list re-ranks?
- **A fallback that means something else** (`?? true` on "is approved"), or a clear-once step at the end of an `a || b || set.delete(x)` chain that an earlier test skips.
- **An entity whose id is its current state's id.** Which fields survive each transition, and who picks?
- **An invariant run only in one party's effect, with a second repair elsewhere.** Can the owner of the data run it after every change?
- **A file whose history is a chain of "keep X when Y" fixes around one concept** (`git log --format='%h %s' -- <file>`). What structure makes each rule a row?

## Do not report

- What `pnpm check-and-test` already enforces: formatting, lint, types, spelling, unused code, the lockfile, and its other checks.
- Anything in `registry/`, generated files, and version bumps in release commits.
- A tradeoff a record in `docs/decisions/` already accepts.
- A what-if outside the threat model, such as the agent writing a file that a later agent then reads, and speculative performance worries with no measured cost. A link the agent planted that the app then follows across one of the threat model's lines is inside it ([`threat-model.md`](docs/architecture/threat-model.md)), so report that. Report what breaks on given inputs, or a design flaw that will cost a migration later.
- Documentation style or completeness. A doc claim the code contradicts is worth reporting.
- General requests for more tests. Name a missing test only when the behavior matters and an existing test project could observe it.

## Evidence and shape

- Cite `file:line` for each claim about behavior and give the concrete scenario where it goes wrong. Docs describe intent, so trace the code before reporting.
- A static trace that proves the path is enough. Leave out what reading cannot settle rather than building a reproduction for every hunch, and say which findings were confirmed by running something.
- Report the root cause once, not once per call site.
- Keep it to five Nits; mention the rest as "plus N similar".
- On a second pass over the same work, raise only new Important findings and Nits in code added since.
- Past reviews and what came of each finding are in [`docs/reviews/`](docs/reviews/README.md). A finding that reverses a declined one there, a `Rejected:` or `Commits-to:` trailer on the lines it cites, or a record in `docs/decisions/` names that record and says why its reason no longer holds.
- A finding that would change a line under a `copy:` mark (AGENTS.md › UI copy), or undo a teammate's recent deliberate change (wording they rewrote, a line they cut, a layout they iterated on) goes to whoever asked for the review as a question, listed apart from the fixes, so it is ruled on alone rather than approved with a batch. `git log -L` on the lines shows who changed them and why.

## Review bots on a pull request

Copilot reviews only when requested (`gh api -X POST repos/instrument-org/instrument/pulls/<n>/requested_reviewers -f 'reviewers[]=copilot-pull-request-reviewer[bot]'`) and can answer with a quota notice that reads as a review, so read its body. CodeRabbit reviews automatically but is rate limited; after a "Review limit reached" comment, comment `@coderabbitai review`. Check every bot finding against the source. CI also runs the workspace package's tests on Windows; for a branch with no PR, start it with `gh workflow run ci.yml --ref <branch>`.

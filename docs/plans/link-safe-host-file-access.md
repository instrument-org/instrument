# Plan: link-safe host file access

Status: done.

The app does file work outside every sandbox for a chat: it loads skills and memories, writes previews and `.pth` files into folders the agent can change, and hands files to Mail, the browser and the printer. Twenty-five times since July such code checked one path and then used another a link put somewhere the check never saw (the list is in the commit that lands this plan's first step). Each fix was local, and three earlier commits promised "one way in" (`a2662d9be`, `c3fea4756`, `a20f8a148`) without anything that stopped the next file going around it.

## The ways in

Code that touches a path a chat names or can change uses one of three, by what it does:

1. **For a chat, by the chat's rules: `reachedPath`** (`lib/workspace-fs-layout.ts`). Takes the layout, the path and `read` or `write`, and answers the path where it really is, checked by the rules there, or the refusal. A path that cannot be resolved is refused. The caller does its work, or hands the path to another program, at the answer and never at the spelling it was given. `unsandboxedOperandRefusal` answers only yes or no, for a caller that hands nothing over (the CDP bridge's file filter).
2. **For a session's file tools: `ToolFs`** (`lib/tool-fs.ts`), the shell's filesystem under the session's rules, as now. A file read into the model's context goes through it.
3. **The app's own files in a folder a chat can change: `own-file.ts`** (`ownFolder`, `ownWorkFolder`, `openOwnFile`, `openOwnFileToRead`), as now: nothing from that folder down may be a link, and the last name is opened without following one.

A link the agent planted is in the threat model ([`threat-model.md`](../architecture/threat-model.md)); a race with another program acting at the same moment is not, and Node has no `openat` to close one.

## Enforcement

An oxlint `no-restricted-imports` override forbids `node:fs` and `node:fs/promises` in the code that acts for a chat: `src/tools/`, `src/lib/capabilities/`, `src/lib/chat/`, `src/lib/shell-commands/`, `src/lib/memory/`, `src/lib/printing/`, `src/lib/apps/`, and `src/lib/skills.ts`. Its message names the three ways in. A file there that touches only the app's or the person's own places is listed in the override after it, grouped by reason, as `studio/no-sync-content-read` lists its files; the list only shrinks. The compiler does the rest: `reached-fs.ts` takes only a `ReachedPath`, so a reader that skips the check does not build.

Most of `src/lib/chat/` is records (`ChatWrites`) and the person's own Files views, listed under their own reason; Undo's restore moved onto `reachedPath`. The rest of `src/lib/` stays outside the rule.

## Steps

1. Add `reachedPath`, answering a `ReachedPath` only it makes, and `reached-fs.ts`, which acts only on one; move `readableFile`, `writableFolder`, the print card's reads, the browser's file operands and the venv `.pth` write onto it. Folder skills keep their own check in `skills.ts`, outside the linted folders: they canonicalize the skill's folder and ask `mayRead` there.
2. Add the lint override; list every file it reports, each with its reason or a fix.
3. Move each listed file that acts on a chat's paths onto a way in, shrinking the list.
4. Tests: `reachedPath` against a link at the name, a link in a parent, a link out of an allowed folder into a closed one, a path that does not resolve; plus each moved call site's own case where one is missing.
5. Update `docs/architecture/agent-sandbox.md` with the three ways in.

## Not covered

Studio main's own file policies (`refused-files.ts`, `local-file-policy.ts`), the just-bash mounts, programs that do their own I/O after the app hands them a checked path, hard links, and launch sweeps that run for no chat.

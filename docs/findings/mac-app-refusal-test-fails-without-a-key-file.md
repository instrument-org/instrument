# The Mac app refusal test fails on a Mac with no `~/.ssh/id_ed25519`

**Status:** open, seen 2026-12-13. Cause not traced.

`mac-app.test.ts` › "refuses a file outside the chat's folders before anything runs" attaches `~/.ssh/id_ed25519` from the real home folder to an `apple-mail send_message` call and expects `Permission denied` on stderr. On a Mac whose home folder has no file at that path it fails with:

```
instrument app: no file at <home>/.ssh/id_ed25519 to attach.
```

That line comes from `readableFile` in [`capabilities/context.ts`](../../packages/workspace/src/lib/capabilities/context.ts), which asks `reachedPath` for a refusal first and only then looks for the file. So in the test's layout the folder rules did not refuse the path, and the missing file answered instead.

The test runs only on macOS (`it.runIf(process.platform === "darwin")`), so CI's Linux and Windows runs never see it; it shows up in the end-of-turn `vitest related` run on a developer's Mac whenever a change reaches `packages/workspace/src/lib/capabilities/`.

## What is not known

- Whether the rules refuse the path on a Mac that does have the key file. If they do, the refusal depends on the file being there, and a chat can tell a protected file that exists from one that doesn't by which answer it gets.
- Whether the test passed on this kind of machine before `9c856ba93` (act on a chat's files only at a path its rules answered), which last changed `readableFile`.

## What would settle it

Run the test with a temporary home folder that has a `.ssh/id_ed25519` and one that doesn't, at the current tip and at the commit before `9c856ba93`. If only the file's presence changes the answer, the test wants a fixture home rather than the real one, and the rule check wants to refuse a protected path whether or not anything is there.

---
name: studio-dev-logs
description: Read Studio main-process logs written during local development. Use when you want to inspect what happened during a Studio session — errors, warnings, or info messages from the Electron main process.
---

# Studio Dev Logs

When Studio runs in development (`NODE_ENV=development`), the Electron main process writes every `console.debug/info/warn/error` call to a newline-delimited JSON file under `apps/studio/.logs/`. What Studio prints (the `logFile` in `studio-drive boot`'s output, or the terminal for a hand-started one) has only warnings and errors; `STUDIO_LOG_LEVEL=info` (or any electron-log level) shows more there. The file always gets everything.

## File layout

```plaintext
apps/studio/.logs/
  2026-06-01T20-03-00Z.jsonl   ← one file per boot, named by start time
  2026-06-01T21-14-55Z.jsonl
  current.jsonl -> 2026-06-01T21-14-55Z.jsonl   ← symlink to the most recent boot (macOS/Linux only)
```

## Reading logs

On macOS/Linux, read `current.jsonl` for the most recent session:

```bash
cat apps/studio/.logs/current.jsonl
```

`current.jsonl` follows the last instance to boot from this checkout, which may be another session's. Each file names its workspace near the top, so find yours by its fixture or clean room name, and use that file in the commands below:

```bash
rg -l '"msg":"Workspace .*<fixture or clean room name>' -g '2*.jsonl' apps/studio/.logs
```

On Windows there is no symlink — pick the newest timestamped file instead:

```bash
ls -t apps/studio/.logs/*.jsonl | head -1
```

Each line is a JSON object:

```jsonl
{"level":"info","time":"2026-06-01T21:14:55.123Z","msg":"Quit teardown started"}
{"level":"error","time":"2026-06-01T21:15:02.456Z","msg":{"name":"Error","message":"connect ECONNREFUSED","stack":"Error: connect..."}}
```

Fields:

- `level` — `debug` | `info` | `warn` | `error`
- `time` — ISO 8601 timestamp
- `scope`: the scoped logger's name (`boot`, `appUpdater`, `rpc`, ...). Absent for plain `console.*` calls.
- `source` — present only on entries forwarded from the **renderer** process (value `"renderer"`). Absent on main-process entries.
- `msg` — string for plain messages; object for `Error` instances (`name`, `message`, `stack`, optional `cause`); array when multiple arguments were passed

What the person did in the app (folders opened, file actions, settings, errors shown) is also in the dev log as entries with scope `Actions`, so you can read what they did between the main process's lines. The action log itself is in the workspace's machine folder, a file per local day: `<userData>/machine/<local id>/actions/<YYYY-MM-DD>.jsonl`, where a development run's userData is `Instrument (Dev)`. The pages they visited and the files they opened are not in it: the app's history keeps those, in `browser/history.db` in the same folder.

Most entries are from the Electron **main** process. Renderer errors (uncaught exceptions, unhandled promise rejections, and explicit `logger.error` calls) are forwarded over IPC and tagged `"source":"renderer"`; other renderer `console.*` output still only lands in the DevTools console, not this file.

Filter to errors only:

```bash
grep '"level":"error"' apps/studio/.logs/current.jsonl | jq .
```

Filter to renderer-forwarded entries:

```bash
grep '"source":"renderer"' apps/studio/.logs/current.jsonl | jq .
```

Tail the live log while Studio is running:

```bash
tail -f apps/studio/.logs/current.jsonl | jq .
```

## Notes

- These JSONL logs are only written when `NODE_ENV=development`. Packaged builds use rotating diagnostic logs under the app's userData directory.
- The `.logs/` directory is gitignored.
- Each boot keeps up to 10 earlier boot files within a 128 MiB directory budget, reserving 8 MiB for its own file. Each boot stops writing at 8 MiB of UTF-8 output. Oversized entries are truncated, and output is dropped while pending writes reach 1 MiB.

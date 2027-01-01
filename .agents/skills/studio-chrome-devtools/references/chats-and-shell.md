# Chats and the sandbox shell

## Running a chat without touching the UI

Two routes start a chat and send its first prompt, the way the window's composer does, and no part of this has to go through the composer. The chat's session id is the caller's to choose: `ses_` and a ULID.

```bash
scripts/studio-drive rpc workspace.models.list                  # pick one; build <author>/<canonicalId>?provider=…&providerConfigId=…
SES="ses_0$(LC_ALL=C tr -dc '0-9A-HJKMNP-TV-Z' </dev/urandom | head -c 25)"
scripts/studio-drive rpc workspace.chats.ensure "{\"sessionId\":\"$SES\",\"firstWords\":\"smoke\"}"   # -> {id}
scripts/studio-drive rpc workspace.message.create "{\"id\":\"<chat-id>\",\"newSessionId\":\"$SES\",\"modelURI\":\"<uri>\",\"prompt\":\"…\"}"
scripts/studio-drive wait --idle --chat <chat-id>
scripts/studio-drive rpc workspace.message.list "{\"id\":\"<chat-id>\",\"sessionId\":\"$SES\"}"
```

`chat-turn.mjs` does all of that in one `run`, and returns the turn as one short line per step (text, tool call, refusal) rather than the full `message.list`, stopping early when one of the chat's own cards is waiting (`waitingOn` lists them): `scripts/studio-drive run .agents/skills/studio-chrome-devtools/scripts/chat-turn.mjs --quiet --args '{"prompt":"…"}'`, then `{"chat":"<id>","prompt":"…"}` to follow up, `{"chat":"<id>","answer":"allowed"}` (or `always`, `declined`) to answer its cards and read on, or just `{"chat":"<id>"}` to read the latest turn. `"wait": false` returns once the prompt is sent, for a turn that starts a long task. Cards and turns are read per chat over RPC, so several chats can be driven at once.

`message.create` with `sessionId` instead of `newSessionId` sends a follow-up into the same session. Tasks the chat starts show up in `chats.tasks`; read one's transcript with `message.list` and its session. A seeded fixture workspace holds no credentials unless booted with `--with-sign-ins`: a turn there runs on the stand-in model.

### Waiting for a turn

`wait --idle` polls the chat's routes until nothing in it is at work, which is the signal the app itself uses. Without `--chat` it takes the chat or task the active tab is showing.

```bash
scripts/studio-drive wait --idle --chat <chat-id>                       # blocks for the turn, default timeout 10m
scripts/studio-drive wait --idle --chat <chat-id> --task <session-id>   # one task in it
```

Two things about that status are worth knowing before trusting a wait built on it by hand:

- A chat is busy while `chats.byId` reports `working: true`: its own turn is under way, a task it started is moving, or a wake is on its way to start a turn. Read `working`, not `status`, which says `waiting` over work while a card waits on the person. A task is busy while its `chats.tasks` row is `stoppable`, meaning its session carries the `agent.alive` tag, which every non-final state of the session machine does. A turn that is over reports not working rather than `agent.done`, because the workspace drops the ref when the session finishes.
- Which makes "not working" also what a chat or task reports _before_ its turn starts. `wait --idle` covers that by requiring idle to hold for `--settle` (2s) until it has seen it busy, and reports `sawBusy` so you can tell which happened. `sawBusy: false` on a wait that was meant to follow a prompt means the prompt never started an agent.

## Running a command in the app's own sandbox

`bash` runs one command in a chat's real sandbox and returns `stdout`, `stderr`, `exitCode`, and `durationMs`, through `workspace.debug.runBash`:

```bash
scripts/studio-drive bash 'curl -sS -o /dev/null -w "%{http_code}" https://example.com' --chat <chat-id>
scripts/studio-drive bash 'ffprobe /nope.mp4 2>/dev/null; echo exit=$?' --chat <chat-id> --task <session-id>
```

It runs as the chat's own session unless `--task` names one of its tasks by session. Without `--chat` it takes the chat or task the active tab is showing. With no chat up, a fixture, clean room or scenario runs it in the newest chat, or one made for it, and says which on stderr; the developer's own workspace needs `--chat`, and so does a packaged build, whose active tab cannot be read.

This is not `run-bash`, and the difference decides which one answers a question. `run-bash` builds its own sandbox from a checkout's dependencies, with no task and no app, which makes it fast and makes it blind to anything about a package: a command missing from a bundle resolves fine from `node_modules` and reports success. `bash` runs the mounts, shims, network policy, and bundled binaries of the build that is actually running. Verifying a shipped release wants this one; iterating on a shell fix wants the other.

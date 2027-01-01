# Windows host enrollment

Use this only when `windows-studio-host.mjs status` reports a missing profile or scheduled task. Host enrollment changes persistent machine state, so inspect the host first and keep all debugging endpoints on loopback.

## Host profile

Create `%USERPROFILE%\.instrument\studio-host.json` on Windows with host-local values:

```json
{
  "schemaVersion": 1,
  "repo": "C:\\path\\to\\instrument",
  "nodeHome": "C:\\path\\to\\node-installation",
  "dev": {
    "taskName": "Instrument Studio Dev",
    "cdpPort": 48160
  },
  "installed": {
    "taskName": "Instrument Studio Installed Test",
    "cdpPort": 48161,
    "executable": "C:\\path\\to\\Instrument.exe"
  },
  "preview": {
    "taskName": "Instrument Studio Preview",
    "cdpPort": 48163
  }
}
```

`preview` is optional. Its task is not created at enrollment: each preview build installs under its own name, so `start --target preview` registers the task again with that build's executable.

Keep this file off Git. It is the only place the helper should learn machine-specific checkout, runtime, executable, task, and port values. Each target needs its own CDP port and its own task name; the helper refuses a profile that shares either.

## Scheduled task contract

Create each task for the logged-in validation user with interactive logon, limited privileges, no execution time limit, battery operation allowed, and additional instances ignored.

The development task must:

- Use `<repo>\apps\studio` as its working directory.
- Prepend `nodeHome` to `PATH`.
- Set `REMOTE_DEBUGGING_PORT` to `dev.cdpPort`.
- Run `pnpm.cmd run dev` directly from `apps\studio`; the root Turbo command can re-enter Corepack with the wrong pnpm version on Windows.
- Redirect output to a host-local log outside the checkout.

The installed task must:

- Use the executable's directory as its working directory.
- Set `INSTRUMENT_TEST_COPY=1`, which keeps the host's own data but checks for updates only when asked and is never counted as a copy in use.
- Launch the configured executable with `--remote-debugging-port=<installed.cdpPort>`.
- Redirect output to a host-local log outside the checkout.

Do not add firewall rules for either CDP port. The app must listen only on `127.0.0.1`; connect through SSH forwarding.

Noninteractive SSH does not initialize `fnm`. Prepend `nodeHome` to `PATH` before invoking `pnpm.cmd` manually as well as inside the development task.

## Validation

Run these from the controlling machine after enrollment:

```bash
HOST_HELPER=.agents/skills/test-studio-on-windows/scripts/windows-studio-host.mjs
node "$HOST_HELPER" status --host <ssh-host>
node "$HOST_HELPER" start --host <ssh-host> --target dev
node "$HOST_HELPER" start --host <ssh-host> --target installed
```

Confirm `status` reports the expected checkout SHA, every task action, and `cdpConfigured`, `commandConfigured`, `loopback`, `ownerMatches`, `rendererReady`, and `workingDirectoryMatches` as `true`. The installed target must also report `testCopy: true`.

# A script's python at a first launch is not the shell's

**Status:** open. `npx`, `pnpx`, `pnx`, `pip` and `pip3` started by name are the app's own on macOS and Linux (`packages/workspace/src/lib/bin-programs.ts`), checked in the sandbox runner from a Python `subprocess`, a `nohup sh -c` and a package script; what is below is not, and nothing on Windows was run.

The shell's own commands and a program a script starts by name find the same binary for `node`, `python`, `python3`, `git`, `rg`, `ffmpeg`, `ffprobe`, `pnpm` and `uv`: each is on the `PATH` every native command gets (`resolveCommandContext`, `packages/workspace/src/lib/shell-commands/utils.ts`), by a link in the runtime folder's `bin/` or by its own folder. `npx`, `pnpx`, `pnx`, `pip` and `pip3` are programs in `bin/` that do what the shell's commands of those names do. Three cases still differ:

| Name | In the shell | Started by a wrapper or a script |
| --- | --- | --- |
| `python`, `python3` at a first launch | Waits for the managed Python to install | Until the managed Python is installed and uv has said where (`foundManagedPython`), the computer's own `python3`, or on a Mac without Apple's Command Line Tools the stub in `/usr/bin`, which the sandbox keeps from raising the installer |
| `npx`, `pnpx`, `pnx`, `pip`, `pip3` on Windows | The shell's command | A batch file in `bin/`, which a shell finds by name and a program started without one (`subprocess.run(["pip", …])`) does not. Under MXC the shell's `npx` installs outside the sandbox, which refuses the links pnpm makes, and runs the program inside (`dlx-outside.ts`); the batch file runs `pnpm dlx` inside it |
| `pip install` from a Python that is already running | The next `python` is the virtualenv's | Installs into the virtualenv the shell's `pip` would, making the work folder's where none is near, but the Python that called it, and any `python` later in the same command, started without that virtualenv and does not import the package. `pip` says so on stderr and names the virtualenv's interpreter |

`soffice` is linked into `bin/` once LibreOffice is downloaded, by the first `office` or `soffice` command, and `office`, `agent-browser` and `instrument` are the shell's alone: the last two have stubs in `bin/` that say so, which `npx agent-browser` from a script reaches too, since a first word naming another program in `bin/` runs that program.

By design, and not part of this: a `node` or `python` a script starts has no `instrument` module and no script channel, which the shell's own command opens per call.

```bash
pnpm --filter @instrument-org/workspace run --silent script:run-bash -- --python-base \
  "nohup sh -c 'command -v npx pnpx pnx pip pip3 python3; pip --version' 2>&1"
```

The runner's `bin/` has `node`, these five and the two stubs, so it shows the computer's `pnpm` and `uv` where the app shows its own.

## What might resolve it

- The first-launch case closes itself once the install finishes; nothing but waiting on the download would close it sooner.
- On Windows, an `.exe` for each name, as `node`, `rg` and `uv` have, would be found without a shell. None of the five is a program that can be hardlinked, so it would be a launcher the app ships.
- A Python that installs and then imports in one run needs the virtualenv before it starts: `pip install` as its own command first, or the script run with the interpreter `pip` names.

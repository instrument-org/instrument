# Native and builtin commands

Which commands in the agent's shell run as real programs and which run as just-bash builtins (TypeScript inside the shell), per platform, and how a name is routed to one or the other. The table of native commands below is generated from the code, so it is what runs. Why it is shaped this way, with the measurements, is in [the uutils finding](../findings/gnu-text-commands-on-bundled-uutils.md); how native programs are held to the rules is in [agent-sandbox.md](agent-sandbox.md).

## How a name is routed

`create-bash-env.ts` builds the shell. A command name resolves in this order:

1. **The shell's own builtins and keywords** (`cd`, `export`, `printf`, `test`, `[[`, functions the script defines). Nothing shadows these.
2. **Our custom commands**, registered after just-bash's bundled commands so each shadows the bundled command of the same name: the native commands in the table below, `rg`, `du`, `git`, the interpreters, the Mac helpers, `which`, `jobs`/`fg`/`kill`, and `instrument`, whose subcommands are Instrument's own: `app`, `memory`, `task`, `window` and `x`, where a task's shell only reads with `memory` and `window` and has no `task`.
3. **just-bash's bundled commands** (`cat`, `ls`, `cp`, `yq`, ...), less `which`, which ours replaces.
4. **Any program on the computer's PATH**, through the `resolveExternalCommand` hook our just-bash patch adds (`shell-commands/path-program.ts`): the first regular file this user may execute, or on Windows the name with each PATHEXT extension. A name with a `/` runs natively when it names a `#!` script or a Mach-O, ELF or PE binary.

A name found nowhere is `command not found`, status 127. `command -v`, `type` and our `which` answer from the same lookup, naming a native command by the program it runs.

Since step 4 reaches every program on the PATH, a name in step 2 hides the real program by that name. Commands about Instrument itself rather than a tool are therefore words under one `instrument` command (`shell-commands/instrument.ts`): a bare `chat` or `task` at the top level would hide `/usr/sbin/chat` or a Taskwarrior install. Wrappers of real tools keep the tool's own name, since hiding the real one is what they are for.

## Preference order

For a command more than one implementation could answer, the shell uses the one that answers most like GNU on the corpus in [the uutils finding](../findings/gnu-text-commands-on-bundled-uutils.md):

1. **uutils**, for every command in the table below marked `uutils`.
2. **The computer's own program**, where it scores measurably better than the builtin and every platform it is routed on carries one; the table marks these `system`, and the paragraphs under it give the scores.
3. **The just-bash builtin** for everything else it has.

The order is re-checked on each uutils release and whenever a builtin is patched: run the corpus against each implementation and move a command when its scores change.

The routed set came from three passes. The first corpus held only the commands models write often or that failed in the record, and those were routed where uutils scored better; a second pass added the coreutils just-bash lacks (below); a third scored the commands both just-bash and uutils have that the first had left out (`sha1sum`, `base64`, `basename`, `dirname`, `expand`, `unexpand`, `fold`, `mktemp`, `nl`, `paste`, `readlink`, `split`, `tac`). uutils answered every one of those at least as GNU does where the builtin did not, so all are routed but `mktemp`, which ties the builtin (scores in [the uutils finding](../findings/gnu-text-commands-on-bundled-uutils.md#the-commands-both-have)). Scoring another is the same corpus run.

## Native commands: uutils, bundled programs and the system's

The commands below run the bundled uutils (MIT; `apps/studio/scripts/download-uutils.ts` vendors them into `resources/uutils`, pinned by sha256, from [instrument-org/uutils-build](https://github.com/instrument-org/uutils-build), which builds the upstream releases with the patches listed in its README) on the platforms marked, and the just-bash builtin elsewhere, or the computer's PATH for a command just-bash lacks. Each runs as a native command: under the native sandbox, with the shell's working directory, environment, stdin and cancellation, and every argument that names an existing path is first held to the rules, so a card names the exact path a builtin would. On Windows every argument goes to uutils quoted, since it expands `*`, `?` and `[...]` in an unquoted one, and the backslashes `realpath`, `readlink`, `basename` and `dirname` print become slashes. A row marked `bundled` runs its own project's build (`apps/studio/scripts/download-data-tools.ts` vendors them into `resources/data-tools`, pinned by hash). A row marked `system` runs the computer's own program from a fixed location (`/usr/bin`, `/bin` on Linux, `System32` on Windows) the same way, and the builtin answers on a computer without it.

<!-- generated: native-text routes; `pnpm fix` writes this -->

| Command | macOS | Linux | Windows | From | Builtin with |
| --- | --- | --- | --- | --- | --- |
| `arch` | uutils | uutils | uutils | uutils coreutils |  |
| `awk` | bundled | bundled | bundled | GNU awk |  |
| `b2sum` | uutils | uutils | uutils | uutils coreutils |  |
| `base32` | uutils | uutils | uutils | uutils coreutils |  |
| `base64` | uutils | uutils | uutils | uutils coreutils |  |
| `basename` | uutils | uutils | uutils | uutils coreutils |  |
| `basenc` | uutils | uutils | uutils | uutils coreutils |  |
| `cksum` | uutils | uutils | uutils | uutils coreutils |  |
| `cmp` | uutils | uutils | uutils | uutils diffutils |  |
| `comm` | uutils | uutils | uutils | uutils coreutils |  |
| `curl` | system | system | system | system |  |
| `cut` | uutils | uutils | uutils | uutils coreutils |  |
| `date` | uutils | uutils | uutils | uutils coreutils |  |
| `dd` | uutils | uutils | uutils | uutils coreutils |  |
| `df` | uutils | uutils | uutils | uutils coreutils |  |
| `diff` | system | system | builtin | system |  |
| `dirname` | uutils | uutils | uutils | uutils coreutils |  |
| `expand` | uutils | uutils | uutils | uutils coreutils |  |
| `factor` | uutils | uutils | uutils | uutils coreutils |  |
| `file` | system | system | builtin | system |  |
| `find` | uutils | uutils | uutils | uutils findutils |  |
| `fmt` | uutils | uutils | uutils | uutils coreutils |  |
| `fold` | uutils | uutils | uutils | uutils coreutils |  |
| `gawk` | bundled | bundled | bundled | GNU awk |  |
| `grep` | uutils | uutils | uutils | uutils grep |  |
| `gsed` | bundled | bundled | bundled | GNU sed |  |
| `head` | uutils | uutils | uutils | uutils coreutils |  |
| `id` | uutils | uutils | PATH | uutils coreutils |  |
| `join` | uutils | uutils | uutils | uutils coreutils |  |
| `jq` | bundled | bundled | bundled | jq |  |
| `log` | system | PATH | PATH | system |  |
| `md5sum` | uutils | uutils | uutils | uutils coreutils |  |
| `nl` | uutils | uutils | uutils | uutils coreutils |  |
| `nproc` | uutils | uutils | uutils | uutils coreutils |  |
| `numfmt` | uutils | uutils | uutils | uutils coreutils |  |
| `od` | uutils | uutils | uutils | uutils coreutils |  |
| `paste` | uutils | uutils | uutils | uutils coreutils |  |
| `pr` | uutils | uutils | uutils | uutils coreutils |  |
| `ps` | system | system | PATH | system |  |
| `readlink` | uutils | uutils | uutils | uutils coreutils |  |
| `realpath` | uutils | uutils | uutils | uutils coreutils |  |
| `sed` | bundled | bundled | bundled | GNU sed |  |
| `seq` | uutils | uutils | uutils | uutils coreutils |  |
| `sha1sum` | uutils | uutils | uutils | uutils coreutils |  |
| `sha224sum` | uutils | uutils | uutils | uutils coreutils |  |
| `sha256sum` | uutils | uutils | uutils | uutils coreutils |  |
| `sha384sum` | uutils | uutils | uutils | uutils coreutils |  |
| `sha512sum` | uutils | uutils | uutils | uutils coreutils |  |
| `shuf` | uutils | uutils | uutils | uutils coreutils |  |
| `sort` | uutils | uutils | uutils | uutils coreutils |  |
| `split` | uutils | uutils | uutils | uutils coreutils |  |
| `sqlite3` | system | system | bundled | SQLite |  |
| `stat` | uutils | uutils | builtin | uutils coreutils |  |
| `tac` | uutils | uutils | uutils | uutils coreutils |  |
| `tail` | uutils | uutils | uutils | uutils coreutils |  |
| `tar` | system | system | system | system |  |
| `tasklist` | PATH | PATH | system | system |  |
| `top` | system | system | PATH | system |  |
| `tsort` | uutils | uutils | uutils | uutils coreutils |  |
| `uname` | uutils | uutils | uutils | uutils coreutils |  |
| `unexpand` | uutils | uutils | uutils | uutils coreutils |  |
| `uniq` | uutils | uutils | uutils | uutils coreutils |  |
| `wc` | uutils | uutils | uutils | uutils coreutils |  |
| `xargs` | uutils | uutils | uutils | uutils findutils | `-P`, `--max-procs`, starting `kill` |

<!-- end generated -->

Most of the table replaces a builtin. The rest fills gaps: `arch`, `b2sum`, `base32`, `basenc`, `cksum`, `df`, `factor`, `fmt`, `id`, `nproc`, `pr`, `sha224sum`, `sha384sum`, `sha512sum`, `tsort` and `uname` are commands just-bash does not have, which would otherwise reach the PATH: the BSD versions on macOS, with their own flags, and on Windows usually nothing. Only the ones that print are routed. The coreutils that change the system or act on other processes (`shred`, `chown`, `chgrp`, `chroot`, `mknod`, `mkfifo`, `stty`, `install`, `link`, `unlink`, `sync`, `nice`, `nohup`, `timeout`, `kill`) and the ones that report on the computer's users (`who`, `users`, `pinky`, `uptime`, `hostid`, `logname`) stay with the PATH. `id` falls to the PATH on Windows, since uutils does not build it there.

`diff` runs the system's: BSD diff on macOS answers 9 of the corpus's 11 diff cases against GNU, where the builtin answers 5 and uutils diffutils 3, and Linux carries GNU diff itself. The two BSD misses are `-u` and `-ru`, whose file headers print the time without GNU's nanoseconds and zone. Re-scored through the agent's shell after routing, it still answers 9 of 11.

`file` runs the system's too, which macOS and Linux both carry; it is the same program on both, so there is no corpus score, and the comparison is against what it reports. Over 27 files of common types the builtin named 3 wrong (64 random bytes as UTF-8 text, UTF-8 text as ASCII, an SVG as XML), went by the extension for CSV and Markdown, and gave no image size, page count or architecture, which the system's does. In 33 real `file` calls the builtin's failures were not wrong answers: five were a `process.env` error the env-write patch since fixed, two an old stub's "file is not available", and two files that really were missing; where it ran, it named every PNG, JPEG, PDF and text file right.

`tar` runs the system's on every platform: bsdtar on macOS and in Windows' `System32` (Windows 10 and later), GNU tar on Linux. The builtin builds the whole archive in memory, refuses any file over the shell's 256 MB read cap (`EFBIG`), and has no xz without `node-liblzma`'s native build; the system's streams, and reads xz and zstd. The failures in older real calls (`tar czf` answering "You must specify one of -c, -r, -u, -x, or -t", or "non-functional in the sandboxed environment") came from earlier builds, and the current builtin answers those calls. What tar writes is held to the rules before it starts: the archive it creates or adds to, and the folder it extracts into (`-C`, or the working directory), so extracting into a closed folder raises the card rather than failing on the sandbox's `Operation not permitted`. It runs with `--exclude=.instrument` when it creates or extracts, as `find` gets its prune, and on macOS with `COPYFILE_DISABLE=1`, so no `._` file of metadata lands beside each file. Extraction is held by the OS sandbox like any native command: Seatbelt, bubblewrap, or MXC on Windows where its canary passed. An archive written to stdout (`-f -`, or no `-f`, which it is given as `-f -` since bsdtar on Windows would write to a tape drive) runs natively too and reaches the shell as bytes even when it decodes as UTF-8, as an uncompressed archive of text does, so the redaction text gets never touches it; reading one from stdin works natively. `gzip`, `gunzip` and `zcat` stay builtins.

`awk`, `sed`, `jq`, `sqlite3` and `curl` run as the real programs because just-bash's are rewrites that answer some calls wrong without saying so, or not at all. What they print is data, so it reaches a file, a pipe and the reader byte for byte, and each has a parser beside it naming the arguments that are paths (`awk-args.ts`, `sed-args.ts`, `jq-args.ts`, `sqlite3-args.ts`, `curl-args.ts`), since a jq filter like `..` would otherwise be held to the rules as a folder.

- **`awk`** is GNU awk, bundled on every platform from our own builds (instrument-org/gawk-build), and answers to `gawk` too. Of 6,429 awk programs agents wrote, run over one set of files, the builtin answered 97 differently from it at exit 0 (`print` of a fraction, `int` of a small negative, `%7.2f` of a large number) and could not read 10. The candidates under permissive licenses answer wrong in ways that matter on ordinary data: goawk, wak and macOS's own awk read the log level `INFO` as infinity, so summing a column that holds it prints `inf`, and `0x1F` as 31. The original awk gets both right but has no `strftime`, arrays of arrays or `gensub`. gawk refuses some programs the builtin ran, as every other awk does: `$(NF-2)` on a line with one field, and `print a>b?c:d`, where `>` is a redirect. It runs with a UTF-8 `LC_CTYPE`, or `length` would count bytes in an app started from the Dock, and on Windows with `BINMODE=3`, or it would drop each CR it reads and add one to each line it prints. What its program writes for itself (`print > "file"`) is held by the OS sandbox, and a refusal there raises the card. A command it starts on Windows runs in `cmd.exe`, not a Unix shell.
- **`sed`** is GNU sed, bundled on every platform from our own builds (instrument-org/sed-build), and answers to `gsed` too. Of 28,776 sed programs agents wrote, run over one set of files, the builtin answered 643 differently from it at exit 0 (a range whose end matches the line that starts it, backslashes in a replacement, `-E` addresses, `\|`) and failed 33 it runs; uutils sed 0.3.0 differed on 236 and macOS's own on 558, whose patterns have no `\s`, `\b` or `\|`. macOS's `sed -i ''`, which 18,246 of those programs are written with, is read as `-i` (`gnuSedArgs`). It edits copies: GNU sed puts a new file in the place of the one it edits, which would replace a link and lose the file's tags and the original Undo needs, so the shell hands it a copy of each file and writes back what changed through its own filesystem (`in-place-copies.ts`), with the backups `-i.bak` asks for. It edits bytes, so a file that is not UTF-8 keeps what it does not change. A start costs about 6 ms on macOS against under 1 for the builtin, and 500,000 lines take 28 ms against 300. On Windows it runs with `-b`, or it would take the CR off each line it reads, and it has no `e` command; a `/tmp` path inside a script is not respelled there, and fails.
- **`jq`** is bundled on every platform. The builtin differed from jq 1.8 on 42 of 123 cases, several at exit 0 (`del(.[] | select(...))` left matches, `walk`, a `sort_by` on several keys); the shell's now answers all 123 as jq does. On Windows it gets `-b`, or each line would end in CR LF. A start costs about 10 ms on macOS, which a loop of a hundred pays as a second.
- **`sqlite3`** is macOS's own and the distribution's on Linux, where a computer without one keeps the builtin, and bundled on Windows, which has none. sqlite.org's builds for the other two need macOS 26 and glibc 2.38, newer than many computers the app runs on. The builtin loads the database file alone, so it missed rows still in another app's `-wal`, and it has no dot commands. A database the chat may only read opens with `-readonly`, and one in WAL mode with nothing waiting in its `-wal` as `immutable`, since opening it otherwise means creating a `-shm` file beside it, which the sandbox refuses. A failed write is followed by what to ask for. An empty `-init` keeps the person's `~/.sqliterc` out.
- **`curl`** is the computer's own on every platform. The builtin fetched only the last of several URLs, refused many options and reported every failed connection as `fetch failed`. It runs with `-q`, which keeps the person's `~/.curlrc` out, and `-sS` unless the call asks for silence, since curl draws a progress meter whenever its output is not a terminal. It goes the way the system's proxy settings send the first URL's origin (`curlProxyEnv`), as the app's own requests do, where other native programs get one proxy for every site. On Windows a certificate whose revocation list can't be reached passes (`--ssl-revoke-best-effort`), and `/dev/null` is `NUL`.

On Windows `find` and `grep` run with `UUTILS_PATH_SEPARATOR=slash`, which the uutils-build patch reads: the paths they walk come back joined with `/`, as the shell spells them, and `-path` and `-prune` patterns written with `/` match (uutils/findutils#907, uutils/grep#143). `stat` stays the builtin there, since uutils does not build it for Windows. `xargs` runs natively there with a folder of hard links to the coreutils binary first on its PATH (`echo.exe`, `printf.exe`, `basename.exe`; not `expand`, `hostname`, `more`, `timeout` or `whoami`, which System32 also has), then the bundled `find` and `grep`, since what it starts is a program on the PATH and Windows has none of those. The app hands it that program's full path, because under MXC a coreutils link looked up by bare name often comes back `Command not found`, though `git` and `python` found the same way do not. `rg` is left off that PATH, so `xargs rg` is not found: started that way it would skip the flags the shell's `rg` refuses. `find -exec`, `-execdir`, `-ok` and `-okdir` find what they start the same way.

The `awk`, `gawk`, `sed` and `gsed` that `xargs` and `find` start are the bundled ones on every platform, named by full path with the arguments the shell gives them (`startingBundledPrograms`). By name they would be the computer's: BSD's on macOS, whose `sed -i` takes the next argument as a suffix, the distribution's on Linux, and none on Windows. One started further down, by `xargs sh -c 'sed …'`, is still the computer's.

The last column names the arguments that send one call to the builtin on every platform. uutils xargs 0.11.0 accepts `-P` but runs its commands one at a time, while the builtin runs that many at once, so an `xargs` with `-P N`, `-ON` or `--max-procs` in its options (`xargsRunsParallel`) is the builtin's. Drop the rule once a uutils release runs `-P` in parallel.

Only `find`'s start points are held to the rules as paths, and it gets no prune: a chat's folder holds nothing the app keeps from the agent, and the workspace's `.instrument` is closed by the rules, which the sandbox enforces; each folder the sandbox refuses on the way is counted in one stderr line. `basename` and `dirname` hold none of their operands to the rules, since they take the names apart and never open them, so `basename ~/.ssh/config` asks nothing. `split` holds its prefix (`x`, or the second operand) to the rules as a write, since every piece it makes is the prefix with a suffix that has no `/`, so splitting into a closed folder raises the card. Without `uutilsDir` in the workspace config (a checkout that never ran `uutils:download`, most tests) every command in the table is the builtin, or the PATH's where just-bash has none.

## Other native programs

| Command | Program | Platforms |
| --- | --- | --- |
| `rg` | ripgrep from `@vscode/ripgrep`, with flags that run other programs refused | all |
| `git` | dugite's git, with our argv policy and an isolated environment | all |
| `python`, `pip`, `uv` | the chat's virtualenv interpreter and the bundled uv; `python` scripts get the `instrument` module over loopback | all |
| `node` | Electron run as Node, with an `instrument` global over loopback | all |
| `pnpm`, `pnx`, `pnpx`, `npx` | the bundled pnpm (`npx` and `pnpx` are `pnpm dlx`, whose install takes pnpm's install step outside the sandbox where MXC holds commands) | all |
| `npm` | npm itself, one pinned major version fetched and run by `pnpm dlx`, for a project that keeps a `package-lock.json`. The person's own npm is not used, except by a package script or another program under MXC, which refuses the links dlx makes: `npm` there is the one the shell's `npm` installed outside the sandbox, or the person's where it has installed none | all |
| `ffmpeg`, `ffprobe` | GPL FFmpeg from instrument-org/ffmpeg-build, vendored into `resources/ffmpeg/` by `ffmpeg:download` | all |
| `agent-browser` | the agent-browser CLI, spawned directly with its own flag policy rather than under the native sandbox | all |
| `instrument app call apple-calendar` and the other Mac apps | the Mac apps' MCP server the app ships (`lib/mac-apps`), run as a local MCP app's server outside the sandbox; it runs the Mac helper (`instrument-mac`) for Calendar, Reminders and Contacts, and `/usr/bin/osascript` with the app's own scripts for Mail, Notes and Messages | macOS |
| `osascript` | refused by its bare name; by its path, `/usr/bin/osascript` in the profile, where no app takes its events | macOS |
| `shortcuts` | `/usr/bin/shortcuts`, found on the PATH like any other program, after asking for Shortcuts; the profile closes the services a shortcut runs in until it is allowed | macOS |
| `launchctl` (macOS), `schtasks` (Windows), `crontab`, `at`, `atq`, `atrm`, `batch` | refused by their bare names, so a scheduled or background job never runs outside the sandbox. macOS's boundary is the profile's `(deny job-creation)`, which holds a job started any other way; Linux's is the read-only root and non-elevating setuid; on Windows MXC's process container is expected to refuse the Task Scheduler service, unverified | all |
| anything else on the PATH | itself | all |

`du` is ours but not a process: it walks the real folders in a worker thread.

## When a pipeline streams

just-bash runs a pipeline's stages one after another and hands each stage the previous one's whole stdout, so a builtin stage starts only once the stage before it has finished. Two native programs side by side are the exception: the producer returns while it is still running, and the consumer takes its stdout as its own fd 0, so the bytes go from program to program through an OS pipe and never through the shell (`shell-commands/pipe-stage.ts`, on the `pipe handoffs` part of the just-bash patch). That gives the shell what a real one does for those stages:

- A consumer that stops early ends the producer: `rg … | head -5` stops the walk, and the producer's status is 141 (SIGPIPE), as in bash.
- Nothing between them is held in memory or counted against the output limits, so `rg`'s 8 MB cap and the 256 MiB output bound apply only to what the pipeline collects at its end or hands to a builtin. A piped stage collected there is stopped once its stdout or stderr passes the longest string V8 allows (512 MB), and a command with no pipe at 100 MB (execa's `maxBuffer`). Either way its output is dropped, a `> file` redirect's included, and the error names the ways around it (`tooMuchOutput`).
- Bytes cross unchanged, binary included. The buffered path carries them unchanged too, unless they are UTF-8 text the command renders (below).
- A background run's live output carries what the last stage prints and every stage's stderr, never what one stage hands the next.

A command of ours that runs a program is defined with `defineNativeCommand` (`shell-commands/pipe-stage.ts`), which makes it stream; the `studio/native-command-helper` lint rule refuses one that starts a program another way. Every command in the table above streams where it runs as uutils, and so do `rg`, `git`, `python`, `pip`, `uv`, `node`, `ffmpeg`, `ffprobe`, `7z`, `darkline` and any program on the PATH. `pnpm`, `npx` and their aliases do not take a stream: what is piped into them is collected first. A stage that is a builtin, a function or a compound command (`while read`, `{ …; }`) gets the bytes instead, as before: the producer's output is collected when that stage starts. So does a consumer whose fd 0 a redirection replaces, and a producer that redirects its stdout or merges stderr into it (`> file`, `2>&1`, `|&`); `2>/dev/null` on a producer keeps it streaming, and a consumer may redirect its own output. Each stage is its own process under its own sandbox wrap, so a refused path is still attributed to the stage that hit it, and a kill or an abort stops every stage through its own process tree.

A program a signal ended reports 128 plus the signal's number, piped or not, and its stderr ends with a line naming the signal (`python3 was killed by signal 11 (SIGSEGV).`), as bash prints `Segmentation fault: 11`; SIGPIPE gets no line. One the app itself stopped with its call reports no status of its own: a lone command exits 1, as one that never started does. Windows ends a program with an exit code rather than a signal, which is reported as it is.

What a native command hands the shell itself, to a redirect, a builtin, or the shell's own output, is one of two things (`binaryStdout` in `shell-commands/exec-shim.ts`). Output that is UTF-8 is text, after the command's rendering for the agent: a carriage-return progress line collapsed to its last state, and on Windows drive paths respelled (`shellSpelledOutput`, `collapseProgress`); the shell encodes it back as UTF-8. Credentials are masked only in what the call shows (`shownAs`), so a redirect, a pipe and a variable get them as the program printed them. Anything else is the program's exact bytes, marked as bytes, so `python gen.py > out.png`, `ffmpeg … -f image2pipe - > frame.png` and `head -c 512 file.bin | base64` get what the program wrote, and only the shell's final output decodes them for display, as it shows a builtin `cat` of a binary file: UTF-8 as text, and each byte outside a UTF-8 sequence as the Latin-1 character of its value (`héllo` and a stray 0x89 read `héllo\u0089`; the lenient display part in [just-bash-upstream.md](just-bash-upstream.md)). A program's stderr and a background run's live view are decoded the same way (`decodeForDisplay` in `shell-commands/output-sink.ts`), so the live view matches the final output and a background run does not report it twice. A compound command's redirect (`{ …; } > f`, a loop's `> f`) still writes such bytes altered, a just-bash gap listed there.

On Windows the bytes take one step through the app instead of going straight from program to program: the end of the producer's pipe that Node holds is opened for overlapped I/O, and a program that reads its stdin synchronously (uutils, ripgrep) can abort on it, so each consumer gets a pipe of its own and the app copies into it, still a stream with backpressure. Windows has no SIGPIPE either, so a producer whose reader stopped early complains on stderr (`write failed: 'standard output': Broken pipe`); that line is dropped and the producer reports 141, so `PIPESTATUS` and `pipefail` read as they do on macOS and Linux. `readlink`, `realpath`, `basename` and `dirname` do not stream there: they print `C:\Users\...`, so the next program gets their output once the shell has spelled it `/c/Users/...`.

Measured when streaming landed: a 34 MB `sort | uniq -c | wc -l` went from 3.6 s to 0.78 s on macOS (0.91, 0.71 and 1.8 s on the macOS VM, Linux VM and Windows PC); `rg needle tree | head` over 140 MB of matches, which had hit the 8 MB cap, took 0.11 s on macOS and Linux and 0.83 s on Windows; an endless producer into `head -3` ended in under 0.2 s rather than 23 s. The signed previews passed 21 of 21 pipe checks on macOS and Windows and 19 of 21 on Linux arm64, both misses the check script's own process-id test. Linux x64 was not run, and promotion and kill mid-pipeline were checked by tests on macOS and Windows only.

`INSTRUMENT_NATIVE_PIPES=0` in the app's environment turns streaming off, which is how to compare a pipeline against the buffered path. Holding a producer's stdout unread until the consumer starts uses a private member of Node's child stdio streams (`_handle.readStop`); where it is missing, the stage falls back to the buffered path on its own, and `pipe-stage.test.ts` fails if a Node or Electron upgrade changes it.

## What stays a builtin, and why

- `cat`, `ls`, `cp`, `mv`, `rm`, `touch`, `mkdir`, `ln`, `chmod`, `tee`: not for access. The shell's filesystem hides no entries, and the OS sandbox compiles the same rules (the workspace's `.instrument` closed, the chats' records in it read-only), so a native program reaches what the builtin does. What keeps them is work not yet done: every one but `cat` and `ls` writes, so routing it needs a `writes` hook naming each operand it changes (an `mv` source included), and a recursive `rm`, `cp` or `mv` is held inside the tree only by the OS sandbox, so on Windows without MXC, where a native command runs unwrapped, it would reach what only its top path was checked against. Writes into `Skills/` also reach the skill index only through the shell's filesystem. `cat` and `ls` run in loops, where a native start costs more, and `ls -l`'s columns have not been scored.
- `tr`: it answers as GNU does on the corpus but for `tr '\0'`, and it runs in loops, where a native start per iteration costs more.
- `mktemp`: the builtin answers all 11 of its corpus cases as GNU does, `$TMPDIR`, `-t`, `-p` and `--suffix` included, so a native start buys nothing. On Windows uutils 0.13.0 also drops the `/` before the X's of a template (`mktemp out/XXXXXX` creates `outA1b2C3` in the working folder).
- `diff` on Windows, which has no diff of its own: uutils diffutils refuses `-r`, `-w` and `-i` (its `cmp` is in the table).
- `yq`, `xan` and the other bundled commands with no program the build carries.
- `printf`, `echo`, `test` and the rest of the shell's own: they are the interpreter's and cannot be shadowed.

## Calls that skip the OS sandbox

Starting a program under the OS sandbox costs a few milliseconds on macOS and over a hundred under MXC on Windows, and a loop of `head -1 "$f"` or a pipeline of text tools pays it for every program it starts. So a call of the bundled uutils, or of `sed`, that cannot reach a file runs unwrapped (`shell-commands/unsandboxed-uutils.ts`). Over 3,614 recorded `bash` calls, 832 of 1,053 native text stages qualify (752 tier A, 80 tier B), 75% of the calls with a native text stage start no sandboxed text process, and 57 of the 85 loops holding one qualify; most of what is left is `find`. A uutils program reaches the disk only through a path it is given, an option that names a file, its environment, or its own files, and the rules close each of those:

- **Tier A, no file.** Every option is on a closed list per command, read against the sources of the release `REVIEWED` names, and the call names no file: `| head -5`, `sort -rn`, `wc -l`, `grep -c foo`, `date +%F`, `seq 10`. Long options count only in their exact spelling, because clap takes any unambiguous prefix (`--files0` is `--files0-from`, `--comp` is `--compress-program`). Options that read or write a file (`--files0-from`, `--random-source`, `sort -o`/`-T`/`--compress-program`, `grep -f`/`-r`/`-d`/`--exclude-from`, `date -f`/`-r`, `sha256sum -c`) and anything not on the list keep the call sandboxed.
- **Tier B, one file the shell opens.** A call that names exactly one file (`head -n 1 notes.txt`, `wc -l notes.txt`, `grep -n foo notes.txt`) runs unwrapped only when the shell can open that file for it: after every link is followed it is a regular file with one name, inside a folder the chat reaches and not one of the app's own, that the rules let the agent read (allow, not ask or hidden), with no NTFS stream; and the file opened has the device and inode that were checked, before and after. The open file becomes the program's stdin and the name leaves its arguments, so the program opens nothing. Its output is made byte for byte what it prints for the file by name: grep gets `--label=<name>`, and wc with one count gets ` <name>` after the count. Two files, a second `uniq` operand (which it writes), wc with two counts (whose width comes from the file's size), `head -v` and `grep -T` stay sandboxed, as does a stage whose stdin is the previous program's pipe, and a wc whose output goes straight to the next program.
- **The environment is built from nothing**: locale variables that read as locale names (for `sed` with the `LC_CTYPE` its sandboxed run gets), `TZ` only as a zone name (a path is a file the time zone library would read), `TMPDIR` set to the app's own folder for sort's spill, `NO_COLOR`, `TERM=dumb`, and `SystemRoot` on Windows. Nothing the agent exported reaches the program: no `PATH`, `DYLD_*`, `LD_*`, `POSIXLY_CORRECT` or `_POSIX2_VERSION` (they change how arguments parse, and the list is the parser that matters).
- **The binary is the reviewed one.** Each is hashed once per launch against the sha256 `REVIEWED` holds for this target, which `download-uutils.ts` pins as well, and before each later run its identity on disk (device, inode, size, times) is compared with what was hashed. The hashes live in the app's code rather than beside the binaries, which whoever could change a binary could change too.

`sed` follows the same two tiers, environment and hash check (`REVIEWED_SED`, held equal to `download-data-tools.ts`), and its script is read as well (`shell-commands/unsandboxed-sed.ts`), because a script opens files (`r`, `R`, `w`, `W`, `s///w`) and starts programs (`e`, `s///e`) by itself. Of 612 recorded `sed` calls in chats, 478 qualify, and 133 of the rest are `-i`.

- **The reader is a list of what may run**, following sed's own parser character by character: line numbers, `$` and patterns as addresses, `{}`, `s` with `g`, `p`, `i`, `m` and a number, `y`, `a`, `i`, `c`, `= d D g G h H n N p P q Q x z`, labels and comments. The options are `-n`, `-E`, `-r`, `-s`, `-z` and `-e`. Anything else runs sandboxed: `-i` and `-f` always, `F` because it prints the file's name, `l` because its lines end where `COLS` says, any call while `POSIXLY_CORRECT` is set, and a script the reader cannot follow.
- **sed's own `--sandbox` goes first** in the arguments. It covers only scripts compiled after it, and refuses `r`, `w` and `e` while it compiles, before sed reads input or prints, so a command the reader missed ends in an error rather than in half an output.
- **What a memory bug would reach.** sed is C, and a chat can give it both a script and a file that someone else wrote. Code run through a bug in it would run as the person: their files, their network, their keychain prompts, none of the chat's folder settings. `grep` carries the same risk, since it links Oniguruma, a C library, and takes its patterns the same way. Back-references in a pattern stay sandboxed to keep the most fragile part of sed's matcher out, where a twenty-character script can recurse until the stack runs out.

`awk` always runs sandboxed. gawk's `--sandbox` is no wall to stand on: it refuses `system`, redirections and `getline <` only when a program reaches them, after it may have printed; it does not apply to `-f`, `@include`, `-d` or `-o`; and an `ARGV` that was deleted, or filled by `split`, `match`, `patsplit` or `asort`, opens any file it names. A list of allowed programs could close those, but not what is under them: gawk is an interpreter in C whose memory a program shapes at will, 5.4.2 frees a value twice in a two-line program, and its regular expression matcher is new in 5.4 and aborts on a pattern that starts with a broken UTF-8 character.

Anything that fails a check runs sandboxed exactly as before, so the tiers change how fast a call starts, never what it prints. `find`, `xargs`, `grep -r`, `cmp`, `comm`, `join`, `dd`, `stat`, `realpath`, `readlink`, `split`, `df`, `diff`, `file` and `tar` always run sandboxed, and so do `paste`, `nl`, `fold`, `tac`, `expand` and `unexpand`, whose options have not been read against the sources. In a pipeline each stage decides for itself, so unwrapped stages and wrapped ones join by the same pipes, and a stage cut off by its reader still reports 141.

The workspace config's `uutilsOutsideSandbox` turns this on; Studio, `run-bash` and the eval harness set it, and a test gets the sandboxed path unless it asks. Changing the uutils release in `download-uutils.ts` fails `unsandboxed-uutils.test.ts` until the rules are read again against the new sources and `REVIEWED` is updated. On macOS `unsandboxed-uutils-canary.test.ts` runs every corpus call under a Seatbelt profile that refuses reading any file but the binaries' folders and the system's libraries and time zones, and holds its output equal to the plain run, so a release that starts reading a file of its own shows up there. A release can also read an old spelling differently, which only the sources show: `tail -cf FILE` was an error in coreutils 0.12.0 and follows the file in 0.13.0, so it is sandboxed.

`ps` and `top` skip the sandbox for a different reason: to read the person's process list (`shell-commands/unsandboxed-process-list.ts`). On macOS both are setuid root, which Seatbelt refuses to exec, and a non-root copy is killed on exec; on Linux procps is not setuid and runs under bubblewrap, but its pid namespace and fresh `/proc` show only the command's own processes, so the same outside run applies there. Each is the route marked `system` in the table: the fixed path (`/bin/ps` and `/usr/bin/top` on macOS, `/usr/bin` then `/bin` on Linux), refused unless it is root-owned and writable by no one else, run with the uutils environment above (so no `PS_FORMAT`, `PS_SYSMAP`, `COLUMNS`, or `HOME` for top's rc file), and only with options on a closed list per platform. Neither program has an option that writes a file or changes a process; the lists leave out the rest:

- **macOS `ps`**: its getopt letters `aACcdefhjLlMmrSTvwx`, with values `gGOoptUu`, or with a first argument that has no dash (`ps aux`) the old-style letters, where `g` and `u` take none. Not `-E` (other processes' environments) and no operand.
- **Linux `ps`** (procps): UNIX letters `AacdeFfHjLlMmNPTVwxy` with values `CDGgOopqstUu`; BSD letters `acfhHjLlmnrSsTuVvwXxZ` with values `kOopqtU`, a value letter last in its cluster; and `--sort`, `--format`, `--pid`, `--ppid`, `--quick-pid`, `--sid`, `--tty`, `--user`, `--User`, `--group`, `--Group`, `--cols`, `--columns`, `--width`, `--rows`, `--lines`, `--forest`, `--headers`, `--no-headers`, `--deselect`, `--cumulative`, `--signames`, `--context`, `--version`. Not BSD `e` (the environment), `-n`/`N` (a namelist file), or a bare pid.
- **Both `ps`**: a format (`-o`, `-O`, `--format`) naming anything with `env` in it (procps' `environ`) is refused, and a tty name that starts with `/` or holds `..`.
- **macOS `top`**: logging mode only, `-l <samples>` with at least one sample, plus `-a -d -e -F -f -h -R -r -S -u` and the values of `-c -i -l -n -O -o -s -U -ncols -pid -stats -user`.
- **Linux `top`**: batch mode only, `-b` with `-n <iterations>` of at least one, plus `-1 -c -H -h -i -O -S -s -V` and the values of `-d -E -e -o -p -U -u`, and `-w` with or without its width.

A call with anything else is refused before it runs, with a line naming what was refused and what the command takes; it never falls back to the sandbox, where on macOS it cannot start. A program or script that starts `ps` or `top` itself still runs under the profile and is refused, and `setuidRefusalNote` tells the agent to run the command in the shell instead. Windows has neither route: `ps` there is a program on the PATH.

macOS `log` skips the sandbox too (`shell-commands/unsandboxed-log.ts`): it declines to run inside one ("Cannot run while sandboxed"), and the unified log is where a hang that left no crash report shows up. It runs from `/usr/bin/log` under the same ownership check and environment as `ps`, with the verbs that read (`show`, `stats`, `stream`, `help`) and each one's options from `log help <verb>`, spelled in full or as a lone short letter, since getopt_long would take a prefix (`--arch` for `--archive`) or a cluster. Nothing that names a file runs: not `--archive`, `--directory`, `--file` or an operand, and not `--pager`, which starts `less`. A predicate holding `FUNCTION(`, `CAST(` or `SUBQUERY(` is refused, though `log` rejects those forms itself, since NSPredicate reaches Objective-C through them. Private fields stay redacted as macOS redacts them for any reader. Linux's `journalctl` runs sandboxed as it is. A program that starts `log` itself runs under the profile, and `selfSandboxNote` says why it fails.

`tasklist` is Windows' route of the same kind, since under MXC a program sees only the processes in its own container, `Get-Process` and `tasklist` alike. It runs from `%SystemRoot%\System32\tasklist.exe`, refused unless it is in `System32` (the owner and mode `stat` reports there say nothing about who may write), with the same environment, and only with `/v`, `/svc`, `/m [module]`, `/apps`, `/fi <filter>`, `/fo table|list|csv`, `/nh` and `/?`, after `/` or `-` in any case. Not `/s`, `/u` or `/p`, which reach another computer with an account and password. `taskkill` stays a program on the PATH, held like any other, so it still cannot end a process outside its container.

What it gives up: on Linux an unwrapped program loses bubblewrap's PID namespace and the step that closes the app's inherited descriptors, which is safe only because no call on the list names `/dev/fd/N` and tier B refuses paths outside the chat's folders. The CPU and memory a program may use are what they were, since the sandbox never limited them.

## The launcher and the sandbox

On macOS every native command starts through `instrument-seatbelt` (`apps/studio/native/mac-helper/seatbelt`, built with the Mac helper): the chat's Seatbelt profile is compiled to bytecode once per set of rules, held in memory, and handed to the launcher, which applies it and execs the program, about 6 ms a start. It exits 126 without running anything when the bytecode cannot be applied. Where the launcher is missing or cannot compile a profile, the command starts through `/usr/bin/sandbox-exec`, about 22 ms a start. Linux wraps each command in bubblewrap, and Windows in MXC's launcher where its canary passed, about 55 ms a start ([windows-sandbox.md](windows-sandbox.md)).

The OS sandbox refuses; it does not hide. A program it holds gets `Operation not permitted` (Seatbelt) or an empty folder (bubblewrap) for a closed path, and it still sees the app's own entries that the shell's filesystem hides, which is why `find` carries the prune above and why `ls` stays a builtin. On macOS the sandbox is consulted before macOS's own privacy check, so a folder the rules close never raises macOS's dialog; the Photos, Music and TV libraries are places for that reason.

## What a session log records

Every `bash` tool result carries `ran`, a list of what answered each command the shell ran and under which sandbox, so a session log shows which of the routes above a call took without reading it back out of the output. It is stored with the result and never shown to the model. The schema and the collector are in `shell-commands/command-runs.ts`; each row is one distinct answer with a `count`, so a loop that runs `wc` ten thousand times the same way is one row, and a call keeps at most 64 distinct rows.

The record is not kept from the agent. A chat's records are readable to it, so it can find `ran` in its own sessions and in other chats'. That is deliberate: a row says nothing the agent could not learn from `command -v`, a refusal or running the command again, and an agent stuck on a command can read which program answered it and under which sandbox.

- `name`: the command as the shell dispatched it, after the `wait` alias.
- `source`: `bundled` for a program the app ships (uutils, `rg`, `git`, the chat's `python`, `uv`, `node`, `pnpm`, `ffmpeg`, `agent-browser`), `system` for a route that runs the computer's own program (`diff`, `file`, `tar`, `ps`, `top`, `tasklist`), `path` for a program found on the PATH or named by its path, `builtin` for just-bash's TypeScript command, and `instrument` for the app's own commands that are not programs (`instrument`, `du`, `which`, `jobs`, `fg`, `kill`, the refusing stubs).
- `program`: the program's path on this computer, when a process ran. A command that started more than one (an environment build before `python`) has a row for each.
- `sandbox`: `seatbelt`, `bwrap` or `mxc` for what held the process; `none` where no sandbox could (Windows without MXC, the person's choice to run programs without one, no rules in force); `skipped` where the call was chosen to run outside it (the uutils calls the reviewed rules allow, a process listing, an app the person allowed, `agent-browser`, `pnpm`'s install step outside the sandbox).
- `reason`: set when a builtin answered a name the app routes to a program: `builtin-args` for arguments the route hands back (`xargs -P`), `no-bundled-program` or `no-system-program` where the program is missing.
- `failed` and `exitCode`: how many of the row's runs ended in failure and the status of the last one, so a stage that failed behind a pipe shows though the call exited 0. A producer its reader stopped early (141) is not a failure, and just-bash's own commands have no end to read, so a row with no `failed` says none was seen failing. A row with no `failed` in an older log says nothing either way.
- `stderr`: the last 500 characters of what the row's last failed run wrote to stderr, the same for every program, and never its stdout. It is read as the command returns, so `2>/dev/null` does not hide it. A feedback report sends it as written, so what a program quotes there goes too (a Python traceback's source line, the line `sort -c` stopped at), with the redactor over it.

The result itself also has `stderr`, when the call exited non-zero: the last 500 characters of what the shell's stderr ended up with, whatever wrote it. It is the only error text for just-bash's own commands, and it is what's left after the script's redirects, so `2>/dev/null` and `2>&1` take it away.

Shell keywords, the interpreter's own builtins and what bash implements as one (`cd`, `export`, `echo`, `printf`, `test`), functions, and lookups (`type`, `command -v`, `hash`) are not runs and are not recorded.

Each row is recorded where the decision is made. Our commands are wrapped as they are registered (`recordingRuns` in `create-bash-env.ts`), so a command that starts no process is a row of its own when it returns; `wrapNativeCommand` records the program and sandbox of each process a command starts; `createNativeTextCommand` records a builtin answering for its route, with the reason; and just-bash's bundled commands are told through the `onCommandStart` hook our patch adds, since just-bash keeps them private. The bash worker collects its own rows and sends them to the main thread as each new row appears and once more before its result, where they merge with the rows of the commands that run there (`agent-browser`, `instrument`, `jobs`, `fg`, `kill`). A command moved to the background reports what it had started when the call returned; rows recorded after that are not kept.

## Known divergences from GNU

What uutils answers differently from GNU, from a corpus of 245 model-written invocations and a later battery of 559 cases run against GNU's own: where `fmt` breaks a line, the tabs `pr` pads its columns with, `fold -b` splitting a character, a `Capacity` column `df` adds on macOS, `find -ls`'s column widths, `find -daystart -mtime 0`, `xargs -d '\n'` dropping an empty line, `numfmt --to=si` rounding 10.5 down, and on Windows `stat` (not built), `find -newerct` (Windows has no change time, so it reports each file and matches none) and `find -printf` times, which uutils prints in local time there whatever `TZ` says. The builtins that remain diverge in their own ways (`tr '\0'`). To re-score after a uutils release, run the corpus in the finding against GNU on Linux and against each platform's build; the method and the last scores are in [the uutils finding](../findings/gnu-text-commands-on-bundled-uutils.md).
